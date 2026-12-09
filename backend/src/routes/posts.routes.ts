import { Router } from "express";
import { z } from "zod";
import { db, many, one } from "../config/db.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import { membership, MAX_CREW } from "../services/employers.js";
import {
  announcePost, applyTo, closePost, createPost, declineApplication, hire, postAccess, withdrawApplication, workAmount, type PostRow,
} from "../services/posts.js";
import { background } from "../utils/background.js";
import { haversineKm } from "../utils/geo.js";
import { notFound } from "../utils/http.js";
import { shortName } from "../utils/kenya.js";
import { mediaUrl } from "../utils/media.js";
import { phoneField } from "./auth.routes.js";

// The jobs board's API. Reading open posts is public; posting, applying and hiring need
// an account. Company posts are managed by the company's team, like its bookings.

export const postsRouter = Router();

const uuid = z.uuid();
const idParam = (v: unknown) => {
  if (!uuid.safeParse(v).success) throw notFound("Post not found");
  return String(v);
};

type CardRow = {
  id: string; ref: string; title: string; description: string; service_name: string; category_id: string; category: string; trade: string; area: string;
  scheduled_for: Date; workers: number; earn_kes: number; total_kes: number; base_kes: number; status: string; created_at: Date; poster_id: string;
  employer_id: string | null; employer_name: string | null; poster_name: string; pricing: string; unit_label: string; shift_hours: number | null;
  hours: number | null; quantity: number | null; overtime_hours: number | null; lat: number; lng: number; applicants: number; hired: number; my_status?: string | null;
};

const CARD = `
  select p.id, p.ref, p.title, p.description, p.service_name, p.category_id, c.name as category, c.trade, p.area, p.scheduled_for, p.workers, p.earn_kes, p.total_kes,
         p.base_kes, p.status, p.created_at, p.poster_id, p.employer_id, e.name as employer_name, u.full_name as poster_name, s.pricing, s.unit_label, s.shift_hours,
         p.hours, p.quantity, p.overtime_hours, p.lat, p.lng,
         (select count(*) from post_applications a where a.post_id = p.id and a.status in ('applied','hired'))::int as applicants,
         (select count(*) from post_applications a where a.post_id = p.id and a.status = 'hired')::int as hired`;
const FROM = `
    from job_posts p join services s on s.id = p.service_id join categories c on c.id = p.category_id
    join users u on u.id = p.poster_id left join employers e on e.id = p.employer_id`;
const IS_OPEN = `p.status = 'open' and p.scheduled_for > now() + interval '30 minutes'`;

/** What anyone may see of a post: the area, never the address or a phone number. */
function card(r: CardRow, viewerId?: string, from?: { lat: number; lng: number } | null) {
  const open = r.status === "open" && new Date(r.scheduled_for).getTime() > Date.now() + 30 * 60_000;
  return {
    id: r.id,
    ref: r.ref,
    title: r.title,
    description: r.description,
    service: r.service_name,
    categoryId: r.category_id,
    category: r.category,
    trade: r.trade,
    area: r.area,
    start: r.scheduled_for,
    work: workAmount(r),
    workers: r.workers,
    hired: r.hired,
    applicants: r.applicants,
    spotsLeft: Math.max(0, r.workers - r.hired),
    earn: r.earn_kes,
    status: open ? "open" : r.status === "open" ? "closed" : r.status,
    postedBy: r.employer_name ?? shortName(r.poster_name),
    company: Boolean(r.employer_id),
    postedAt: r.created_at,
    km: from ? Math.round(haversineKm(from, r) * 10) / 10 : null,
    mine: viewerId ? r.poster_id === viewerId : false,
    myStatus: r.my_status ?? null,
  };
}

/** Where a signed-in worker is, for "near me": their last location, or home. */
async function workerPoint(userId?: string) {
  if (!userId) return null;
  const w = await one<{ lat: number | null; lng: number | null; category_id: string | null; status: string }>(
    db(),
    `select coalesce(w.last_lat, u.home_lat) as lat, coalesce(w.last_lng, u.home_lng) as lng, w.category_id, w.status
       from worker_profiles w join users u on u.id = w.user_id where w.user_id = $1`,
    [userId],
  );
  return w;
}

// ——— Public ———

postsRouter.get("/", optionalAuth, async (req, res) => {
  const b = z
    .object({ trade: z.string().trim().max(40).optional(), q: z.string().trim().max(80).optional(), sort: z.enum(["soon", "new", "near", "pay"]).default("soon") })
    .parse(req.query);
  const viewer = req.user?.id;
  const params: unknown[] = [];
  const where = [IS_OPEN];
  if (b.trade) {
    params.push(b.trade);
    where.push(`p.category_id = $${params.length}`);
  }
  if (b.q) {
    params.push(`%${b.q.replace(/[%_]/g, "")}%`);
    where.push(`(p.title ilike $${params.length} or p.description ilike $${params.length} or p.area ilike $${params.length} or p.service_name ilike $${params.length})`);
  }
  let mine = "";
  if (viewer) {
    params.push(viewer);
    mine = `, (select a.status from post_applications a where a.post_id = p.id and a.worker_id = $${params.length}) as my_status`;
  }
  const rows = await many<CardRow>(db(), `${CARD}${mine} ${FROM} where ${where.join(" and ")} order by p.scheduled_for limit 200`, params);
  const w = await workerPoint(viewer);
  const from = w?.lat != null && w.lng != null ? { lat: w.lat, lng: w.lng } : null;
  let posts = rows.map((r) => card(r, viewer, from));
  if (b.sort === "new") posts.sort((x, y) => +new Date(y.postedAt) - +new Date(x.postedAt));
  if (b.sort === "pay") posts.sort((x, y) => y.earn - x.earn);
  if (b.sort === "near" && from) posts.sort((x, y) => (x.km ?? 1e9) - (y.km ?? 1e9));
  posts = posts.slice(0, 60);
  const trades = await many<{ id: string; name: string; n: number }>(
    db(),
    `select c.id, c.name, count(p.id)::int as n from categories c left join job_posts p on p.category_id = c.id and ${IS_OPEN} where c.active group by c.id, c.name, c.sort order by c.sort`,
  );
  res.json({
    posts,
    trades,
    viewer: viewer ? { worker: w ? { status: w.status, categoryId: w.category_id, located: Boolean(from) } : null } : null,
  });
});

// ——— Signed in: your posts and your applications ———

postsRouter.get("/mine", requireAuth, async (req, res) => {
  const company = req.query.company === "1";
  const m = company ? await membership(req.user!.id) : null;
  if (company && !m) throw notFound("You're not on a company account");
  const rows = await many<CardRow & { pending: number }>(
    db(),
    `${CARD}, (select count(*) from jobs j where j.post_id = p.id and j.status = 'PENDING_PAYMENT')::int as pending,
            (select count(*) from post_applications a where a.post_id = p.id and a.status = 'applied')::int as waiting
       ${FROM} where ${company ? "p.employer_id = $1" : "p.poster_id = $1 and p.employer_id is null"} and (p.status <> 'removed' or p.closed_at > now() - interval '30 days')
      order by (p.status = 'open') desc, p.scheduled_for desc limit 100`,
    [company ? m!.employerId : req.user!.id],
  );
  res.json({ posts: rows.map((r) => ({ ...card(r, req.user!.id), waiting: (r as unknown as { waiting: number }).waiting, pending: r.pending })) });
});

postsRouter.get("/applications", requireAuth, async (req, res) => {
  const rows = await many<CardRow & { app_status: string; app_note: string; applied_at: Date; job_id: string | null }>(
    db(),
    `${CARD}, a.status as app_status, a.note as app_note, a.created_at as applied_at, a.job_id ${FROM}
       join post_applications a on a.post_id = p.id and a.worker_id = $1
      order by a.created_at desc limit 100`,
    [req.user!.id],
  );
  res.json({
    applications: rows.map((r) => ({ ...card(r, req.user!.id), myStatus: r.app_status, note: r.app_note, appliedAt: r.applied_at, jobId: r.job_id })),
  });
});

// ——— Posting ———

const NewPost = z
  .object({
    forCompany: z.boolean().optional(),
    siteId: z.uuid().nullable().optional(),
    serviceId: z.uuid(),
    title: z.string().trim().min(6, "Give the post a short title").max(80),
    description: z.string().trim().min(20, "Describe the work in a few sentences").max(1500),
    workers: z.coerce.number().int().min(1, "At least 1 worker").max(MAX_CREW, `Up to ${MAX_CREW} workers`),
    address: z.string().trim().max(240).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    addressNotes: z.string().trim().max(300).optional(),
    hours: z.coerce.number().positive().max(24).optional(),
    quantity: z.coerce.number().positive().max(100_000).optional(),
    overtimeHours: z.coerce.number().min(0).max(16).optional(),
    scheduledFor: z.iso.datetime({ offset: true }),
    poNumber: z.string().trim().max(60).optional().nullable(),
  })
  .refine((b) => b.siteId || (b.address && b.address.length >= 3 && b.lat != null && b.lng != null), { message: "Choose where the work is", path: ["address"] });

postsRouter.post("/", requireAuth, async (req, res) => {
  const b = NewPost.parse(req.body);
  const post = await createPost(req.user!.id, { ...b, address: b.address ?? "", lat: b.lat ?? 0, lng: b.lng ?? 0, poNumber: b.poNumber || null });
  background(announcePost(post), "post-announce");
  res.status(201).json({ id: post.id, ref: post.ref });
});

// ——— One post ———

postsRouter.get("/:id", optionalAuth, async (req, res) => {
  const id = idParam(req.params.id);
  const viewer = req.user?.id;
  const params: unknown[] = [id];
  let mine = "";
  if (viewer) {
    params.push(viewer);
    mine = `, (select a.status from post_applications a where a.post_id = p.id and a.worker_id = $2) as my_status, (select a.note from post_applications a where a.post_id = p.id and a.worker_id = $2) as my_note`;
  }
  const r = await one<CardRow & { my_note?: string | null }>(db(), `${CARD}${mine} ${FROM} where p.id = $1 and p.status <> 'removed'`, params);
  if (!r) throw notFound("Post not found");
  const w = await workerPoint(viewer);
  const from = w?.lat != null && w.lng != null ? { lat: w.lat, lng: w.lng } : null;
  const c = card(r, viewer, from);
  if (viewer && !c.mine) background(db().query(`update job_posts set views = views + 1 where id = $1`, [id]), "post-view");
  // Why this person can or can't apply, so the page can say what to do next.
  let block: string | null = null;
  if (c.status !== "open") block = "closed";
  else if (!viewer) block = "sign_in";
  else if (c.mine) block = "own_post";
  else if (!w) block = "not_worker";
  else if (w.status !== "approved") block = "not_approved";
  else if (w.category_id !== r.category_id) block = "wrong_trade";
  let manage: string | null = null;
  if (viewer) {
    if (r.employer_id) {
      const m = await membership(viewer);
      if (m?.employerId === r.employer_id) manage = `/employer/posts/${r.id}`;
    } else if (c.mine) manage = `/posts/${r.id}`;
  }
  res.json({ post: { ...c, myNote: r.my_note ?? null }, block, manage });
});

postsRouter.post("/:id/apply", requireAuth, async (req, res) => {
  const { note } = z.object({ note: z.string().trim().max(400).default("") }).parse(req.body ?? {});
  const r = await applyTo(req.user!.id, idParam(req.params.id), note);
  res.status(r.updated ? 200 : 201).json({ ok: true });
});

postsRouter.post("/:id/withdraw", requireAuth, async (req, res) => {
  await withdrawApplication(req.user!.id, idParam(req.params.id));
  res.json({ ok: true });
});

// ——— Managing a post ———

postsRouter.get("/:id/manage", requireAuth, async (req, res) => {
  const a = await postAccess(req.user!.id, idParam(req.params.id));
  const p: PostRow = a.post;
  const r = await one<CardRow>(db(), `${CARD} ${FROM} where p.id = $1`, [p.id]);
  const site = p.site_id ? await one<{ name: string }>(db(), `select name from employer_sites where id = $1`, [p.site_id]) : null;
  const applicants = await many<{
    id: string; worker_id: string; status: string; note: string; created_at: Date; full_name: string; selfie_media_id: string | null; rating_sum: number; rating_count: number;
    jobs_completed: number; years_experience: number; id_check_status: string; lat: number | null; lng: number | null; job_id: string | null; pending: boolean;
  }>(
    db(),
    `select a.id, a.worker_id, a.status, a.note, a.created_at, u.full_name, w.selfie_media_id, w.rating_sum, w.rating_count, w.jobs_completed, w.years_experience,
            w.id_check_status, coalesce(w.last_lat, u.home_lat) as lat, coalesce(w.last_lng, u.home_lng) as lng, a.job_id,
            exists (select 1 from jobs j where j.post_id = a.post_id and j.hire_worker_id = a.worker_id and j.status = 'PENDING_PAYMENT') as pending
       from post_applications a join users u on u.id = a.worker_id join worker_profiles w on w.user_id = a.worker_id
      where a.post_id = $1 and a.status <> 'withdrawn'
      order by (a.status = 'hired') desc, (a.status = 'applied') desc, w.jobs_completed desc, a.created_at`,
    [p.id],
  );
  const hires = await many<{ id: string; ref: string; status: string; total_kes: number; paid_kes: number; worker: string | null; scheduled_for: Date | null }>(
    db(),
    `select j.id, j.ref, j.status, j.total_kes, j.paid_kes, w.full_name as worker, j.scheduled_for
       from jobs j left join users w on w.id = j.worker_id where j.post_id = $1 and not (j.status = 'EXPIRED' and j.paid_kes = 0) order by j.created_at`,
    [p.id],
  );
  const jobBase = p.employer_id ? "/employer/jobs/" : "/jobs/";
  res.json({
    post: {
      ...card(r!, req.user!.id),
      address: p.address,
      addressNotes: p.address_notes,
      site: site?.name ?? null,
      poNumber: p.po_number,
      total: p.total_kes,
      base: p.base_kes,
      views: p.views,
      closedReason: p.closed_reason,
      pending: hires.filter((h) => h.status === "PENDING_PAYMENT").length,
    },
    canManage: a.canManage,
    applicants: applicants.map((x) => ({
      id: x.id,
      workerId: x.worker_id,
      name: shortName(x.full_name),
      photo: mediaUrl(x.selfie_media_id),
      rating: x.rating_count ? Math.round((x.rating_sum / x.rating_count) * 10) / 10 : null,
      ratings: x.rating_count,
      jobsDone: x.jobs_completed,
      years: x.years_experience,
      idVerified: x.id_check_status === "verified",
      km: x.lat != null && x.lng != null ? Math.round(haversineKm({ lat: x.lat, lng: x.lng }, p) * 10) / 10 : null,
      note: x.note,
      status: x.pending && x.status === "applied" ? "paying" : x.status,
      appliedAt: x.created_at,
      jobLink: x.job_id ? `${jobBase}${x.job_id}` : null,
    })),
    hires: hires.map((h) => ({ id: h.id, ref: h.ref, status: h.status, total: h.total_kes, paid: h.paid_kes, worker: h.worker ? shortName(h.worker) : null, link: `${jobBase}${h.id}` })),
  });
});

postsRouter.post("/:id/hire", requireAuth, async (req, res) => {
  const b = z.object({ applicationIds: z.array(z.uuid()).min(1, "Choose who to hire").max(MAX_CREW), phone: phoneField }).parse(req.body);
  const r = await hire(req.user!.id, idParam(req.params.id), b.applicationIds, b.phone);
  res.status(202).json(r);
});

postsRouter.post("/:id/applications/:appId/decline", requireAuth, async (req, res) => {
  if (!uuid.safeParse(req.params.appId).success) throw notFound("Application not found");
  await declineApplication(req.user!.id, idParam(req.params.id), String(req.params.appId));
  res.json({ ok: true });
});

postsRouter.post("/:id/close", requireAuth, async (req, res) => {
  await closePost(req.user!.id, idParam(req.params.id));
  res.json({ ok: true });
});

