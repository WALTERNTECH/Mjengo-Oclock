import { db, many, one, type Q } from "../config/db.js";
import { haversineSql } from "../utils/geo.js";
import { badRequest, conflict, forbidden, notFound } from "../utils/http.js";
import { kes, shortName, whenEAT } from "../utils/kenya.js";
import { shortRef } from "../utils/security.js";
import { areaOf } from "./dispatch.js";
import { membership, must, MPESA_MAX_KES, type Membership } from "./employers.js";
import { insertJob, prepareJob, type NewJob } from "./jobflow.js";
import { notify } from "./notify.js";
import { startPayment } from "./payments.js";
import { pct } from "./pricing.js";

// The jobs board. A client or a company posts work at the platform's rates; approved
// workers of that trade apply; the poster picks who to hire. Hiring creates ordinary
// bookings paid into escrow with one M-Pesa prompt, and once paid each goes straight to
// the chosen worker instead of to the nearest one.
//
// The public sees the area, never the address, and nobody's phone number: contact happens
// through the booking once someone is hired.

export const MAX_APPLICATIONS = 30;
const MAX_OPEN_POSTS = 20;
const MAX_POSTS_PER_DAY = 10;
/** Posts stop taking applications this long before the start, so there's time to hire and pay. */
const CUTOFF = "interval '30 minutes'";

export type PostRow = {
  id: string; ref: string; poster_id: string; employer_id: string | null; site_id: string | null; service_id: string; service_name: string; category_id: string;
  title: string; description: string; hours: number | null; quantity: number | null; overtime_hours: number | null;
  address: string; lat: number; lng: number; address_notes: string; area: string; scheduled_for: Date; workers: number;
  base_kes: number; total_kes: number; earn_kes: number; po_number: string | null; status: "open" | "filled" | "closed" | "removed";
  closed_reason: string | null; closed_at: Date | null; views: number; created_at: Date; updated_at: Date;
};

export type NewPost = Omit<NewJob, "clientKey"> & { title: string; workers: number; scheduledFor: string; siteId?: string | null; poNumber?: string | null; forCompany?: boolean };

/** Phone numbers and emails come out of public text: hiring happens through the app. */
export function scrubContact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email hidden]")
    .replace(/(?:\+?254|0)[\s.-]?[17](?:[\s.-]?\d){8}/g, "[number hidden]")
    .replace(/\b\d(?:[\s.-]?\d){8,}\b/g, "[number hidden]");
}

/** How much work one hire is, in words: "3 days", "8-hour shift + 2 h overtime", "120 feet". */
export function workAmount(r: { pricing: string; unit_label: string; shift_hours: number | null; hours: number | null; quantity: number | null; overtime_hours: number | null }) {
  const n = (v: number | null) => Number(v ?? 0);
  const unit = (label: string, v: number) => (label === "ft" ? (v === 1 ? "foot" : "feet") : `${label || "unit"}${v === 1 ? "" : "s"}`);
  if (r.pricing === "hourly") return `${n(r.hours)} hours`;
  if (r.pricing === "per_unit") return `${n(r.quantity)} ${unit(r.unit_label, n(r.quantity))}`;
  if (r.pricing === "shift") return `${r.shift_hours ?? 8}-hour shift${n(r.overtime_hours) ? ` + ${n(r.overtime_hours)} h overtime` : ""}`;
  return "One visit";
}

const bookingOf = (p: PostRow): NewJob => ({
  serviceId: p.service_id,
  hours: p.hours ?? undefined,
  quantity: p.quantity ?? undefined,
  overtimeHours: p.overtime_hours ?? undefined,
  address: p.address,
  lat: p.lat,
  lng: p.lng,
  addressNotes: p.address_notes,
  // One paragraph: booking pages show the description as running text.
  description: /[.!?:]$/.test(p.title) ? `${p.title} ${p.description}` : `${p.title}. ${p.description}`,
  scheduledFor: new Date(p.scheduled_for).toISOString(),
});

// ——— Posting ———

export async function createPost(userId: string, input: NewPost): Promise<PostRow> {
  const u = await one<{ full_name: string; worker_status: string | null }>(db(), `select u.full_name, w.status as worker_status from users u left join worker_profiles w on w.user_id = u.id where u.id = $1`, [userId]);
  if (!u?.full_name) throw badRequest("Add your name in Account before posting a job");
  let m: Membership | null = null;
  let b: NewPost = input;
  let siteId: string | null = null;
  if (input.forCompany) {
    m = await membership(userId);
    if (!m) throw forbidden("You're not on a company account", "no_employer");
    must(m, "book");
    if (b.siteId) {
      const site = await one<{ id: string; address: string; lat: number; lng: number; notes: string; archived_at: Date | null }>(db(), `select * from employer_sites where id = $1 and employer_id = $2`, [b.siteId, m.employerId]);
      if (!site || site.archived_at) throw badRequest("Choose one of your sites", [{ path: "siteId", message: "Not found" }]);
      siteId = site.id;
      b = { ...b, address: site.address, lat: site.lat, lng: site.lng, addressNotes: b.addressNotes?.trim() || site.notes };
    }
  }
  if (!b.address || b.lat == null || b.lng == null) throw badRequest("Choose where the work is", [{ path: "address", message: "Required" }]);
  const start = new Date(b.scheduledFor);
  if (start.getTime() < Date.now() + 2 * 3_600_000) throw badRequest("Set a start at least 2 hours away, so workers have time to apply", [{ path: "scheduledFor", message: "Too soon" }]);

  const recent = await one<{ open: number; today: number }>(
    db(),
    `select count(*) filter (where status = 'open')::int as open, count(*) filter (where created_at > now() - interval '1 day')::int as today from job_posts where poster_id = $1`,
    [userId],
  );
  if ((recent?.open ?? 0) >= MAX_OPEN_POSTS) throw conflict(`You have ${MAX_OPEN_POSTS} open posts. Close one before posting another.`, "too_many_posts");
  if ((recent?.today ?? 0) >= MAX_POSTS_PER_DAY) throw conflict("That's the most posts for one day. Try again tomorrow.", "too_many_posts");

  const title = scrubContact(b.title.trim());
  const description = scrubContact(b.description.trim());
  const p = await prepareJob({ ...b, description, scheduledFor: b.scheduledFor });
  if (p.qt.total * b.workers > MPESA_MAX_KES)
    throw badRequest(`Hiring all ${b.workers} would come to ${kes(p.qt.total * b.workers)}, over the ${kes(MPESA_MAX_KES)} M-Pesa limit for one payment. Ask for fewer workers or days.`, [{ path: "workers", message: "Over the M-Pesa limit" }]);
  const earn = p.qt.base - pct(p.qt.base, p.s.worker_fee_pct);
  const row = await one<PostRow>(
    db(),
    `insert into job_posts (ref, poster_id, employer_id, site_id, service_id, service_name, category_id, title, description, hours, quantity, overtime_hours,
                            address, lat, lng, address_notes, area, scheduled_for, workers, base_kes, total_kes, earn_kes, po_number)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) returning *`,
    [
      shortRef("JP-"), userId, m?.employerId ?? null, siteId, p.svc.id, p.svc.name, p.svc.category_id, title, description,
      p.svc.pricing === "hourly" ? p.qt.hours : null, p.svc.pricing === "per_unit" ? p.qt.quantity : null, p.svc.pricing === "shift" ? p.qt.overtimeHours : null,
      b.address, b.lat, b.lng, b.addressNotes ?? "", areaOf(b.address, b), start, b.workers, p.qt.base, p.qt.total, earn, b.poNumber ?? null,
    ],
  );
  return row!;
}

/** Tells approved workers of the trade who live or work nearby, in the app only. */
export async function announcePost(post: PostRow) {
  const near = await many<{ user_id: string }>(
    db(),
    `select wp.user_id from worker_profiles wp join users u on u.id = wp.user_id
      where wp.status = 'approved' and u.status = 'active' and wp.category_id = $1 and wp.user_id <> $2
        and coalesce(wp.last_lat, u.home_lat) is not null
        and ${haversineSql("coalesce(wp.last_lat, u.home_lat)", "coalesce(wp.last_lng, u.home_lng)", "$3::float8", "$4::float8")} <= 30
      order by ${haversineSql("coalesce(wp.last_lat, u.home_lat)", "coalesce(wp.last_lng, u.home_lng)", "$3::float8", "$4::float8")} limit 40`,
    [post.category_id, post.poster_id, post.lat, post.lng],
  );
  for (const w of near)
    await notify(w.user_id, {
      kind: "post",
      title: `New job post near you: ${post.title}`,
      body: `${post.area} · ${whenEAT(post.scheduled_for)} · you earn ${kes(post.earn_kes)}`,
      link: `/board/${post.id}`,
    }).catch(() => {});
}

// ——— Who may do what ———

export type Access = { post: PostRow; m: Membership | null; canManage: boolean };

/** The poster, or for a company post anyone on the company's team (viewers read only). */
export async function postAccess(userId: string, postId: string): Promise<Access> {
  const post = await one<PostRow>(db(), `select * from job_posts where id = $1`, [postId]);
  if (!post) throw notFound("Post not found");
  if (post.employer_id) {
    const m = await membership(userId);
    if (!m || m.employerId !== post.employer_id) throw notFound("Post not found");
    return { post, m, canManage: m.role !== "viewer" && m.status === "active" };
  }
  if (post.poster_id !== userId) throw notFound("Post not found");
  return { post, m: null, canManage: true };
}

function mustManage(a: Access) {
  if (!a.canManage) throw forbidden(a.m?.status === "suspended" ? "This company account is paused" : "Viewers can't change job posts", "employer_role");
}

// ——— Applying ———

export async function applyTo(workerId: string, postId: string, note: string) {
  const w = await one<{ status: string; category_id: string | null; user_status: string }>(
    db(),
    `select w.status, w.category_id, u.status as user_status from worker_profiles w join users u on u.id = w.user_id where w.user_id = $1`,
    [workerId],
  );
  if (!w || w.status !== "approved" || w.user_status !== "active") throw forbidden("Only approved workers can apply. Apply to work with us first.", "not_approved");
  const post = await one<PostRow>(db(), `select * from job_posts where id = $1`, [postId]);
  if (!post || post.status === "removed") throw notFound("Post not found");
  if (post.status !== "open" || new Date(post.scheduled_for).getTime() < Date.now() + 30 * 60_000) throw conflict("This post isn't taking applications any more", "post_closed");
  if (post.poster_id === workerId) throw badRequest("You can't apply to your own post");
  if (w.category_id !== post.category_id) throw forbidden("This post is for another trade", "wrong_trade");
  if (post.employer_id && (await one(db(), `select 1 from employer_members where employer_id = $1 and user_id = $2`, [post.employer_id, workerId])))
    throw badRequest("You're on this company's team");
  const open = await one<{ n: number }>(
    db(),
    `select count(*)::int as n from post_applications a join job_posts p on p.id = a.post_id where a.worker_id = $1 and a.status = 'applied' and p.status = 'open'`,
    [workerId],
  );
  if ((open?.n ?? 0) >= MAX_APPLICATIONS) throw conflict(`You have ${MAX_APPLICATIONS} open applications. Withdraw some before applying again.`, "too_many_applications");
  const clean = scrubContact(note.trim());
  const prior = await one<{ id: string; status: string }>(db(), `select id, status from post_applications where post_id = $1 and worker_id = $2`, [postId, workerId]);
  if (prior) {
    if (prior.status === "applied") {
      await db().query(`update post_applications set note = $2, updated_at = now() where id = $1`, [prior.id, clean]);
      return { id: prior.id, updated: true };
    }
    if (prior.status !== "withdrawn") throw conflict("You've already applied to this post");
    await db().query(`update post_applications set status = 'applied', note = $2, updated_at = now() where id = $1`, [prior.id, clean]);
  } else {
    await db().query(`insert into post_applications (post_id, worker_id, note) values ($1, $2, $3)`, [postId, workerId, clean]);
  }
  const who = await one<{ full_name: string }>(db(), `select full_name from users where id = $1`, [workerId]);
  const count = await one<{ n: number }>(db(), `select count(*)::int as n from post_applications where post_id = $1 and status = 'applied'`, [postId]);
  const path = post.employer_id ? `/employer/posts/${post.id}` : `/posts/${post.id}`;
  await notify(post.poster_id, {
    kind: "post",
    title: `${shortName(who!.full_name)} applied: ${post.title}`,
    body: `${count?.n ?? 1} ${count?.n === 1 ? "applicant" : "applicants"} so far`,
    link: path,
  }).catch(() => {});
  return { updated: false };
}

export async function withdrawApplication(workerId: string, postId: string) {
  const r = await one(db(), `update post_applications set status = 'withdrawn', updated_at = now() where post_id = $1 and worker_id = $2 and status = 'applied' returning id`, [postId, workerId]);
  if (!r) throw conflict("There's no open application to withdraw");
}

// ——— Hiring ———

type Applicant = { id: string; worker_id: string; status: string; full_name: string; worker_status: string; user_status: string; category_id: string };

/** Creates a booking per chosen applicant and sends one M-Pesa prompt for them all. */
export async function hire(userId: string, postId: string, applicationIds: string[], phone: string) {
  const a = await postAccess(userId, postId);
  mustManage(a);
  const post = a.post;
  if (post.status !== "open") throw conflict("This post is closed", "post_closed");
  const ids = [...new Set(applicationIds)];
  if (!ids.length) throw badRequest("Choose who to hire");
  const apps = await many<Applicant>(
    db(),
    `select a.id, a.worker_id, a.status, u.full_name, w.status as worker_status, u.status as user_status, w.category_id
       from post_applications a join users u on u.id = a.worker_id join worker_profiles w on w.user_id = a.worker_id
      where a.post_id = $1 and a.id = any($2::uuid[])`,
    [post.id, ids],
  );
  if (apps.length !== ids.length) throw notFound("Applicant not found");
  for (const x of apps) {
    const name = shortName(x.full_name);
    if (x.status !== "applied") throw conflict(`${name} is no longer available on this post`);
    if (x.worker_status !== "approved" || x.user_status !== "active" || x.category_id !== post.category_id) throw conflict(`${name} can't take jobs right now`);
    const pending = await one(db(), `select 1 from jobs where post_id = $1 and hire_worker_id = $2 and status = 'PENDING_PAYMENT'`, [post.id, x.worker_id]);
    if (pending) throw conflict(`${name}'s hire is waiting for payment. Finish that payment, or wait 30 minutes for it to lapse.`, "hire_pending");
    const clash = await one(
      db(),
      `select 1 from jobs b where b.worker_id = $1 and b.status in ('ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS')
          and abs(extract(epoch from (coalesce(b.scheduled_for, b.accepted_at) - $2::timestamptz))) < 10800`,
      [x.worker_id, post.scheduled_for],
    );
    if (clash) throw conflict(`${name} already has a job around that time`);
  }
  const taken = await one<{ hired: number; pending: number }>(
    db(),
    `select (select count(*) from post_applications where post_id = $1 and status = 'hired')::int as hired,
            (select count(*) from jobs where post_id = $1 and status = 'PENDING_PAYMENT')::int as pending`,
    [post.id],
  );
  const left = post.workers - (taken?.hired ?? 0) - (taken?.pending ?? 0);
  if (apps.length > left) throw badRequest(left > 0 ? `You need ${left} more ${left === 1 ? "worker" : "workers"} on this post` : "Every place on this post is taken");

  const b = bookingOf(post);
  const p = await prepareJob(b);
  const total = p.qt.total * apps.length;
  if (total > MPESA_MAX_KES) throw badRequest(`That comes to ${kes(total)}, over the ${kes(MPESA_MAX_KES)} M-Pesa limit. Hire fewer at once.`);
  const org = { employerId: post.employer_id, siteId: post.site_id, poNumber: post.po_number };
  const made = await db().tx(async (q: Q) => {
    let crewId: string | null = null;
    let crewRef: string | null = null;
    if (apps.length > 1) {
      const c = await one<{ id: string; ref: string }>(
        q,
        `insert into crews (ref, employer_id, site_id, service_id, service_name, size, booked_by, total_kes, po_number, post_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id, ref`,
        [shortRef("CR-"), post.employer_id, post.site_id, p.svc.id, p.svc.name, apps.length, userId, total, post.po_number, post.id],
      );
      crewId = c!.id;
      crewRef = c!.ref;
    }
    const jobs: { id: string; ref: string; total: number }[] = [];
    for (const x of apps) {
      const j = await insertJob(q, userId, b, p, { ...org, crewId }, null);
      await q.query(`update jobs set post_id = $2, hire_worker_id = $3 where id = $1`, [j.id, post.id, x.worker_id]);
      jobs.push({ id: j.id, ref: j.ref, total: j.total_kes });
    }
    return { crewId, crewRef, jobs };
  });
  const payment =
    made.crewId
      ? await startPayment({
          userId, purpose: "CREW_HOLD", jobId: null, crewId: made.crewId, phone, amount: total, accountRef: made.crewRef!.replace("-", ""),
          description: "Mjengo hire", meta: { jobs: made.jobs.map((j) => ({ id: j.id, amount: j.total })) },
        })
      : await startPayment({ userId, purpose: "JOB_HOLD", jobId: made.jobs[0].id, phone, amount: total, accountRef: made.jobs[0].ref.replace("-", ""), description: "Mjengo hire" });
  return { payment, jobs: made.jobs.map((j) => j.id), amount: total };
}

export async function declineApplication(userId: string, postId: string, applicationId: string) {
  const a = await postAccess(userId, postId);
  mustManage(a);
  const r = await one<{ worker_id: string }>(
    db(),
    `update post_applications set status = 'declined', updated_at = now() where id = $1 and post_id = $2 and status = 'applied' returning worker_id`,
    [applicationId, postId],
  );
  if (!r) throw conflict("That application isn't open");
  await notify(r.worker_id, { kind: "post", title: `Not this time: ${a.post.title}`, body: "The poster chose other workers. Keep an eye on the board for more.", link: "/board/mine" }).catch(() => {});
}

export async function closePost(userId: string, postId: string, reason = "closed by poster") {
  const a = await postAccess(userId, postId);
  mustManage(a);
  if (a.post.status !== "open") throw conflict("This post is already closed");
  await closeWith(db(), postId, "closed", reason);
}

async function closeWith(q: Q, postId: string, status: "closed" | "removed", reason: string) {
  await q.query(`update job_posts set status = $2, closed_reason = $3, closed_at = now(), updated_at = now() where id = $1`, [postId, status, reason]);
  await q.query(`update post_applications set status = 'closed', updated_at = now() where post_id = $1 and status = 'applied'`, [postId]);
}

export async function removePost(postId: string, reason: string) {
  const post = await one<PostRow>(db(), `select * from job_posts where id = $1`, [postId]);
  if (!post) throw notFound("Post not found");
  if (post.status === "removed") throw conflict("Already removed");
  await closeWith(db(), postId, "removed", reason);
  await notify(post.poster_id, { kind: "post", title: `Your post was taken down: ${post.title}`, body: reason, link: post.employer_id ? "/employer/posts" : "/posts" }).catch(() => {});
}

/** Housekeeping: posts whose start has come stop taking applications. */
export async function closeStartedPosts() {
  const rows = await many<{ id: string }>(db(), `select id from job_posts where status = 'open' and scheduled_for < now() + ${CUTOFF}`);
  for (const r of rows) await closeWith(db(), r.id, "closed", "start time reached");
}
