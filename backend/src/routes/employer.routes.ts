import { Router } from "express";
import { z } from "zod";
import { db, many, one } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";
import {
  acceptInvite, approveCrew, cancelCrew, companyCrew, companyJob, createCrew, createEmployer, declineInvite, invite, MAX_CREW, membership, MPESA_MAX_KES, must,
  payCrew, pendingInvites, removeMember, requireMember, setRole, type Membership,
} from "../services/employers.js";
import { approve, cancelByClient, cancelQuote, dispute, rate, respondExtra, type JobRow } from "../services/jobflow.js";
import { getSettings } from "../services/settings.js";
import { jobForClient } from "../services/views.js";
import { inKenya } from "../utils/geo.js";
import { badRequest, conflict, notFound } from "../utils/http.js";
import { phoneField } from "./auth.routes.js";

// The employer dashboard's API. Everyone on the team can see the company's bookings, sites,
// workers and spending; owners and managers book and approve; owners manage the team.

export const employerRouter = Router();
employerRouter.use(requireAuth);

const uuid = z.uuid();
const idParam = (v: unknown, what = "Not found") => {
  if (!uuid.safeParse(v).success) throw notFound(what);
  return String(v);
};
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const ROLE = z.enum(["owner", "manager", "viewer"]);

/** Kenya has no daylight saving: months are counted in EAT, UTC+3. */
const EAT = "interval '3 hours'";
const monthKey = (d = new Date()) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 7);
const lastMonths = (n: number) => {
  const out: string[] = [];
  const now = new Date(Date.now() + 3 * 3_600_000);
  for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
};
/** What the company actually spent on a job: everything paid in, less refunds. */
const NET = "(j.paid_kes + j.tip_kes - coalesce(j.refund_kes, 0))";
/** Bookings that never got paid and lapsed are noise. */
const REAL = "not (j.status = 'EXPIRED' and j.paid_kes = 0)";

function company(m: Membership) {
  return { id: m.employerId, name: m.name, status: m.status, kraPin: m.kraPin, billingEmail: m.billingEmail, createdAt: m.createdAt };
}

// ——— Before you're on a team ———

employerRouter.get("/me", async (req, res) => {
  const m = await membership(req.user!.id);
  const invites = await pendingInvites(req.user!.phone);
  res.json({
    employer: m ? company(m) : null,
    me: m ? { memberId: m.memberId, role: m.role } : null,
    invites: invites.map((i) => ({ id: i.id, employer: i.employer, role: i.role, invitedBy: i.invited_by, at: i.created_at })),
    limits: { mpesaMax: MPESA_MAX_KES, maxCrew: MAX_CREW },
  });
});

const Company = z.object({
  name: z.string().trim().min(2, "Enter the company name").max(120),
  kraPin: z
    .string()
    .trim()
    .toUpperCase()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => !v || /^[AP]\d{9}[A-Z]$/.test(v), "A KRA PIN looks like P051234567X"),
  billingEmail: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => !v || z.email().safeParse(v).success, "Enter a valid email"),
});

employerRouter.post("/", async (req, res) => {
  const b = Company.parse(req.body);
  await createEmployer(req.user!, b);
  const m = (await membership(req.user!.id))!;
  res.status(201).json({ employer: company(m), me: { memberId: m.memberId, role: m.role } });
});

employerRouter.post("/invites/:id/accept", async (req, res) => {
  await acceptInvite(req.user!, idParam(req.params.id, "Invitation not found"));
  const m = (await membership(req.user!.id))!;
  res.json({ employer: company(m), me: { memberId: m.memberId, role: m.role } });
});

employerRouter.post("/invites/:id/decline", async (req, res) => {
  await declineInvite(req.user!, idParam(req.params.id, "Invitation not found"));
  res.json({ ok: true });
});

// ——— On a team ———

employerRouter.use(requireMember);

employerRouter.patch("/", async (req, res) => {
  const m = req.employer!;
  must(m, "admin");
  const b = Company.parse(req.body);
  await db().query(`update employers set name = $2, kra_pin = $3, billing_email = $4, updated_at = now() where id = $1`, [m.employerId, b.name, b.kraPin, b.billingEmail]);
  res.json({ employer: company((await membership(req.user!.id))!) });
});

employerRouter.post("/leave", async (req, res) => {
  const m = req.employer!;
  await removeMember(m, m.memberId);
  res.json({ ok: true });
});

type ListRow = {
  id: string; ref: string; status: string; outcome: string | null; service_name: string; category_id: string; total_kes: number; paid_kes: number; net_kes: number;
  scheduled_for: Date | null; created_at: Date; completed_at: Date | null; crew_id: string | null; crew_ref: string | null; site_id: string | null; site_name: string | null;
  address: string; worker_name: string | null; booked_by: string; po_number: string | null; extras_waiting: number;
};
const LIST_SELECT = `
  select j.id, j.ref, j.status, j.outcome, j.service_name, j.category_id, j.total_kes, j.paid_kes, ${NET}::int as net_kes, j.scheduled_for, j.created_at, j.completed_at,
         j.crew_id, c.ref as crew_ref, j.site_id, s.name as site_name, j.address, w.full_name as worker_name, b.full_name as booked_by, j.po_number,
         (select count(*)::int from extra_requests x where x.job_id = j.id and x.status = 'PENDING') as extras_waiting
    from jobs j left join crews c on c.id = j.crew_id left join employer_sites s on s.id = j.site_id
         left join users w on w.id = j.worker_id join users b on b.id = j.client_id`;
const listItem = (r: ListRow) => ({
  id: r.id, ref: r.ref, status: r.status, outcome: r.outcome, service: r.service_name, category: r.category_id, total: r.total_kes, paid: r.paid_kes, net: r.net_kes,
  scheduledFor: r.scheduled_for, createdAt: r.created_at, completedAt: r.completed_at, crew: r.crew_id ? { id: r.crew_id, ref: r.crew_ref } : null,
  site: r.site_id ? { id: r.site_id, name: r.site_name } : null, address: r.address, worker: r.worker_name, bookedBy: r.booked_by, poNumber: r.po_number, extrasWaiting: r.extras_waiting,
});

employerRouter.get("/overview", async (req, res) => {
  const m = req.employer!;
  const s = await getSettings();
  const c = await one<Record<string, number>>(
    db(),
    `select count(*) filter (where status in ('ON_SITE','IN_PROGRESS'))::int as working,
            count(*) filter (where status in ('ACCEPTED','EN_ROUTE'))::int as coming,
            count(*) filter (where status = 'SEARCHING')::int as searching,
            count(*) filter (where status = 'UNASSIGNED')::int as unassigned,
            count(*) filter (where status = 'COMPLETED')::int as to_approve,
            count(*) filter (where status = 'PENDING_PAYMENT' and post_id is null)::int as unpaid,
            count(*) filter (where status = 'SCHEDULED')::int as upcoming,
            count(*) filter (where status = 'DISPUTED')::int as disputed,
            coalesce(sum(paid_kes) filter (where escrow = 'HELD'), 0)::int as held
       from jobs where employer_id = $1`,
    [m.employerId],
  );
  const x = await one<{ n: number }>(db(), `select count(*)::int as n from extra_requests x join jobs j on j.id = x.job_id where j.employer_id = $1 and x.status = 'PENDING'`, [m.employerId]);
  const months = lastMonths(6);
  const spend = await many<{ month: string; net: number; jobs: number }>(
    db(),
    `select to_char(j.created_at + ${EAT}, 'YYYY-MM') as month, sum(${NET})::int as net, count(*) filter (where j.paid_kes > 0)::int as jobs
       from jobs j where j.employer_id = $1 and j.created_at + ${EAT} >= $2::date group by 1`,
    [m.employerId, `${months[0]}-01`],
  );
  const series = months.map((mo) => {
    const r = spend.find((v) => v.month === mo);
    return { month: mo, net: r?.net ?? 0, jobs: r?.jobs ?? 0 };
  });

  // What needs someone from the company, most pressing first.
  const attention: { kind: string; title: string; sub: string; to: string; at: Date | null; due?: Date }[] = [];
  const unpaid = await many<{ id: string; ref: string; service_name: string; n: number; amount: number; created_at: Date }>(
    db(),
    `select c.id, c.ref, c.service_name, count(*)::int as n, sum(j.total_kes)::int as amount, min(j.created_at) as created_at
       from crews c join jobs j on j.crew_id = c.id where c.employer_id = $1 and j.status = 'PENDING_PAYMENT' group by c.id order by min(j.created_at)`,
    [m.employerId],
  );
  for (const u of unpaid) attention.push({ kind: "unpaid", title: `Pay for ${u.ref}: ${u.n} × ${u.service_name}`, sub: `KES ${u.amount.toLocaleString("en-KE")} to pay`, to: `/employer/crews/${u.id}`, at: u.created_at, due: new Date(new Date(u.created_at).getTime() + 30 * 60_000) });
  const extras = await many<{ job_id: string; ref: string; worker: string | null; amount_kes: number; client_fee_kes: number; created_at: Date }>(
    db(),
    `select j.id as job_id, j.ref, w.full_name as worker, x.amount_kes, x.client_fee_kes, x.created_at
       from extra_requests x join jobs j on j.id = x.job_id left join users w on w.id = j.worker_id where j.employer_id = $1 and x.status = 'PENDING' order by x.created_at`,
    [m.employerId],
  );
  for (const e of extras) attention.push({ kind: "extra", title: `${e.worker ?? "The worker"} asks for more on ${e.ref}`, sub: `KES ${(e.amount_kes + e.client_fee_kes).toLocaleString("en-KE")} to approve or decline`, to: `/employer/jobs/${e.job_id}`, at: e.created_at });
  const flagged = await many<ListRow>(db(), `${LIST_SELECT} where j.employer_id = $1 and j.status in ('COMPLETED','UNASSIGNED','DISPUTED') order by j.completed_at nulls last, j.created_at limit 30`, [m.employerId]);
  for (const j of flagged) {
    if (j.status === "COMPLETED") {
      const by = new Date(new Date(j.completed_at!).getTime() + s.auto_release_hours * 3_600_000);
      attention.push({ kind: "approve", title: `Approve ${j.worker_name ? `${j.worker_name}'s` : "the"} work on ${j.ref}`, sub: `${j.service_name}${j.site_name ? ` · ${j.site_name}` : ""}`, to: `/employer/jobs/${j.id}`, at: j.completed_at, due: by });
    } else if (j.status === "UNASSIGNED") attention.push({ kind: "unassigned", title: `No worker found yet for ${j.ref}`, sub: `${j.service_name} · reschedule or cancel free`, to: `/employer/jobs/${j.id}`, at: j.created_at });
    else attention.push({ kind: "disputed", title: `Problem under review on ${j.ref}`, sub: `${j.service_name} · the team will decide`, to: `/employer/jobs/${j.id}`, at: j.completed_at ?? j.created_at });
  }

  const active = await many<ListRow>(
    db(),
    `${LIST_SELECT} where j.employer_id = $1 and j.status in ('SEARCHING','ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS') order by array_position(array['IN_PROGRESS','ON_SITE','EN_ROUTE','ACCEPTED','SEARCHING'], j.status::text), j.created_at limit 12`,
    [m.employerId],
  );
  const upcoming = await many<ListRow>(db(), `${LIST_SELECT} where j.employer_id = $1 and j.status = 'SCHEDULED' order by j.scheduled_for limit 8`, [m.employerId]);
  const sites = await many<{ id: string; name: string; open: number; month: number }>(
    db(),
    `select s.id, s.name,
            count(j.id) filter (where j.status in ('SCHEDULED','SEARCHING','UNASSIGNED','ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS','COMPLETED','DISPUTED'))::int as open,
            coalesce(sum(${NET}) filter (where to_char(j.created_at + ${EAT}, 'YYYY-MM') = $2), 0)::int as month
       from employer_sites s left join jobs j on j.site_id = s.id where s.employer_id = $1 and s.archived_at is null group by s.id order by month desc, s.name limit 8`,
    [m.employerId, monthKey()],
  );
  const team = await one<{ n: number }>(db(), `select count(*)::int as n from employer_members where employer_id = $1 and user_id is not null`, [m.employerId]);
  res.json({
    employer: company(m),
    me: { memberId: m.memberId, role: m.role },
    counts: { ...c, extras: x!.n, team: team!.n },
    money: { month: series.at(-1)!.net, lastMonth: series.at(-2)!.net, held: c!.held },
    series,
    attention: attention.slice(0, 12),
    active: active.map(listItem),
    upcoming: upcoming.map(listItem),
    sites,
    autoReleaseHours: s.auto_release_hours,
  });
});

// ——— Bookings ———

const TABS: Record<string, string> = {
  open: "j.status in ('PENDING_PAYMENT','SCHEDULED','SEARCHING','UNASSIGNED','ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS','COMPLETED','DISPUTED')",
  attention: "(j.status in ('PENDING_PAYMENT','UNASSIGNED','COMPLETED','DISPUTED') or exists (select 1 from extra_requests x where x.job_id = j.id and x.status = 'PENDING'))",
  working: "j.status in ('SEARCHING','ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS')",
  upcoming: "j.status = 'SCHEDULED'",
  done: "j.status = 'CLOSED' and j.outcome is distinct from 'cancelled'",
  cancelled: "(j.status in ('CANCELLED','EXPIRED') or j.outcome = 'cancelled')",
  "": "true",
};

employerRouter.get("/jobs", async (req, res) => {
  const m = req.employer!;
  const tab = String(req.query.tab ?? "");
  if (!(tab in TABS)) throw badRequest("Unknown filter");
  const site = req.query.site ? idParam(req.query.site) : null;
  const crew = req.query.crew ? idParam(req.query.crew) : null;
  const q = String(req.query.q ?? "").trim().slice(0, 60);
  const rows = await many<ListRow>(
    db(),
    `${LIST_SELECT}
      where j.employer_id = $1 and ${REAL} and ${TABS[tab]}
        and ($2::uuid is null or j.site_id = $2) and ($3::uuid is null or j.crew_id = $3)
        and ($4 = '' or j.ref ilike '%' || $4 || '%' or c.ref ilike '%' || $4 || '%' or j.service_name ilike '%' || $4 || '%' or w.full_name ilike '%' || $4 || '%' or j.po_number ilike '%' || $4 || '%')
      order by j.created_at desc, j.ref limit 300`,
    [m.employerId, site, crew, q],
  );
  res.json({ jobs: rows.map(listItem) });
});

async function jobView(m: Membership, id: string) {
  const s = await getSettings();
  const j = await companyJob(m, id);
  const org = await one<{ site_name: string | null; crew_ref: string | null; crew_size: number | null; booked_by: string }>(
    db(),
    `select s.name as site_name, c.ref as crew_ref, c.size as crew_size, b.full_name as booked_by
       from jobs j left join employer_sites s on s.id = j.site_id left join crews c on c.id = j.crew_id join users b on b.id = j.client_id where j.id = $1`,
    [j.id],
  );
  return {
    ...(await jobForClient(db(), j, s)),
    org: {
      site: j.site_id ? { id: j.site_id, name: org!.site_name } : null,
      crew: j.crew_id ? { id: j.crew_id, ref: org!.crew_ref, size: org!.crew_size } : null,
      bookedBy: org!.booked_by,
      poNumber: j.po_number,
    },
  };
}

employerRouter.get("/jobs/:id", async (req, res) => {
  res.json({ job: await jobView(req.employer!, idParam(req.params.id, "Job not found")) });
});

/** Acts on a company job as the person who booked it: the job flow checks ownership that way. */
async function act(m: Membership, id: string): Promise<JobRow> {
  must(m, "book");
  return companyJob(m, idParam(id, "Job not found"));
}

employerRouter.post("/jobs/:id/approve", async (req, res) => {
  const j = await act(req.employer!, String(req.params.id));
  const b = z.object({ stars: z.number().int().min(1).max(5).optional(), review: z.string().trim().max(1000).default("") }).parse(req.body ?? {});
  await approve(j.client_id, j.id);
  if (b.stars) await rate(j.client_id, j.id, b.stars, b.review).catch(() => {});
  res.json({ job: await jobView(req.employer!, j.id) });
});

employerRouter.post("/jobs/:id/rate", async (req, res) => {
  const j = await act(req.employer!, String(req.params.id));
  const b = z.object({ stars: z.number().int().min(1).max(5), review: z.string().trim().max(1000).default("") }).parse(req.body);
  await rate(j.client_id, j.id, b.stars, b.review);
  res.json({ job: await jobView(req.employer!, j.id) });
});

employerRouter.post("/jobs/:id/extras/:extraId", async (req, res) => {
  const j = await act(req.employer!, String(req.params.id));
  const extraId = idParam(req.params.extraId, "Request not found");
  const b = z.discriminatedUnion("approve", [z.object({ approve: z.literal(true), phone: phoneField }), z.object({ approve: z.literal(false) })]).parse(req.body);
  const x = await one(db(), `select 1 from extra_requests where id = $1 and job_id = $2`, [extraId, j.id]);
  if (!x) throw notFound("Request not found");
  const out = await respondExtra(j.client_id, extraId, b.approve, b.approve ? b.phone : undefined);
  res.status(out.status === "AWAITING_PAYMENT" ? 202 : 200).json({ ...out, job: await jobView(req.employer!, j.id) });
});

employerRouter.get("/jobs/:id/cancel-quote", async (req, res) => {
  const j = await companyJob(req.employer!, idParam(req.params.id, "Job not found"));
  res.json({ quote: cancelQuote(j, await getSettings()) });
});

employerRouter.post("/jobs/:id/cancel", async (req, res) => {
  const j = await act(req.employer!, String(req.params.id));
  const b = z.object({ reason: z.string().trim().max(300).default(""), expectedFee: z.number().int().min(0).optional() }).parse(req.body ?? {});
  if (b.expectedFee != null) {
    const q = cancelQuote(j, await getSettings());
    if (q.fee !== b.expectedFee) throw conflict(`The cancellation fee is now KES ${q.fee.toLocaleString("en-KE")}. Check it and confirm again.`, "fee_changed");
  }
  await cancelByClient(j.client_id, j.id, b.reason);
  res.json({ job: await jobView(req.employer!, j.id) });
});

employerRouter.post("/jobs/:id/dispute", async (req, res) => {
  const j = await act(req.employer!, String(req.params.id));
  const b = z.object({ reason: z.string().trim().min(3, "Choose a reason").max(120), details: z.string().trim().min(10, "Tell us what went wrong").max(2000) }).parse(req.body);
  await dispute(j.client_id, j.id, b, []);
  res.json({ job: await jobView(req.employer!, j.id) });
});

// ——— Crews ———

const NewCrew = z
  .object({
    serviceId: z.uuid(),
    size: z.coerce.number().int().min(1, "At least 1 worker").max(MAX_CREW, `Up to ${MAX_CREW} workers in one crew`),
    siteId: z.uuid().nullable().optional(),
    address: z.string().trim().max(240).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    addressNotes: z.string().trim().max(300).optional(),
    hours: z.coerce.number().positive().max(24).optional(),
    quantity: z.coerce.number().positive().max(100_000).optional(),
    overtimeHours: z.coerce.number().min(0).max(16).optional(),
    description: z.string().trim().min(10, "Describe the work in a sentence or two").max(2000),
    scheduledFor: z.iso.datetime({ offset: true }).nullable().optional(),
    poNumber: optText(60),
    clientKey: z.string().trim().min(8).max(64).optional(),
  })
  .refine((b) => b.siteId || (b.address && b.address.length >= 3 && b.lat != null && b.lng != null), { message: "Choose a site or an address", path: ["siteId"] });

employerRouter.post("/crews", async (req, res) => {
  const m = req.employer!;
  must(m, "book");
  const b = NewCrew.parse(req.body);
  const u = await one<{ terms_accepted_at: Date | null }>(db(), `select terms_accepted_at from users where id = $1`, [req.user!.id]);
  if (!u?.terms_accepted_at) throw conflict("Accept the terms, cancellation and dispute policy first", "terms_required");
  const id = await createCrew(req.user!.id, m, { ...b, siteId: b.siteId ?? null, address: b.address ?? "", lat: b.lat ?? 0, lng: b.lng ?? 0, poNumber: b.poNumber });
  res.status(201).json({ crew: await crewView(m, id) });
});

type CrewListRow = {
  id: string; ref: string; service_name: string; size: number; total_kes: number; po_number: string | null; created_at: Date; site_name: string | null; booked_by: string;
  scheduled_for: Date | null; unpaid: number; scheduled: number; looking: number; working: number; finished: number; closed: number; cancelled: number; net: number;
};
const CREW_SELECT = `
  select c.id, c.ref, c.service_name, c.size, c.total_kes, c.po_number, c.created_at, s.name as site_name, b.full_name as booked_by, min(j.scheduled_for) as scheduled_for,
         count(*) filter (where j.status = 'PENDING_PAYMENT')::int as unpaid,
         count(*) filter (where j.status = 'SCHEDULED')::int as scheduled,
         count(*) filter (where j.status in ('SEARCHING','UNASSIGNED'))::int as looking,
         count(*) filter (where j.status in ('ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS'))::int as working,
         count(*) filter (where j.status in ('COMPLETED','DISPUTED'))::int as finished,
         count(*) filter (where j.status = 'CLOSED' and j.outcome is distinct from 'cancelled')::int as closed,
         count(*) filter (where j.status in ('CANCELLED','EXPIRED') or j.outcome = 'cancelled')::int as cancelled,
         coalesce(sum(${NET}), 0)::int as net
    from crews c join jobs j on j.crew_id = c.id left join employer_sites s on s.id = c.site_id join users b on b.id = c.booked_by`;
const crewItem = (r: CrewListRow) => ({
  id: r.id, ref: r.ref, service: r.service_name, size: r.size, total: r.total_kes, poNumber: r.po_number, createdAt: r.created_at, site: r.site_name, bookedBy: r.booked_by,
  scheduledFor: r.scheduled_for, net: r.net, counts: { unpaid: r.unpaid, scheduled: r.scheduled, looking: r.looking, working: r.working, finished: r.finished, closed: r.closed, cancelled: r.cancelled },
});

async function crewView(m: Membership, id: string) {
  const c = await companyCrew(m, id);
  const row = await one<CrewListRow>(db(), `${CREW_SELECT} where c.id = $1 group by c.id, s.name, b.full_name`, [c.id]);
  const jobs = await many<ListRow>(db(), `${LIST_SELECT} where j.crew_id = $1 order by j.created_at, j.ref`, [c.id]);
  const pay = await one<{ id: string; status: string; amount_kes: number; mpesa_receipt: string | null; created_at: Date }>(
    db(),
    `select id, status, amount_kes, mpesa_receipt, created_at from payments where crew_id = $1 and purpose = 'CREW_HOLD' order by created_at desc limit 1`,
    [c.id],
  );
  const due = jobs.filter((j) => j.status === "PENDING_PAYMENT").reduce((s, j) => s + j.total_kes, 0);
  const first = jobs[0];
  return {
    ...crewItem(row!),
    address: first?.address ?? "",
    due,
    lastPayment: pay && { id: pay.id, status: pay.status, amount: pay.amount_kes, receipt: pay.mpesa_receipt, at: pay.created_at },
    jobs: jobs.map(listItem),
  };
}

employerRouter.get("/crews", async (req, res) => {
  const m = req.employer!;
  const rows = await many<CrewListRow>(db(), `${CREW_SELECT} where c.employer_id = $1 group by c.id, s.name, b.full_name having count(*) filter (where not (j.status = 'EXPIRED' and j.paid_kes = 0)) > 0 or max(j.created_at) > now() - interval '1 hour' order by c.created_at desc limit 200`, [m.employerId]);
  res.json({ crews: rows.map(crewItem) });
});

employerRouter.get("/crews/:id", async (req, res) => {
  res.json({ crew: await crewView(req.employer!, idParam(req.params.id, "Crew not found")) });
});

employerRouter.post("/crews/:id/pay", async (req, res) => {
  const { phone } = z.object({ phone: phoneField }).parse(req.body);
  res.status(202).json(await payCrew(req.user!.id, req.employer!, idParam(req.params.id, "Crew not found"), phone));
});

employerRouter.post("/crews/:id/cancel", async (req, res) => {
  const b = z.object({ reason: z.string().trim().max(300).default("") }).parse(req.body ?? {});
  const id = idParam(req.params.id, "Crew not found");
  const out = await cancelCrew(req.employer!, id, b.reason);
  res.json({ ...out, crew: await crewView(req.employer!, id) });
});

employerRouter.post("/crews/:id/approve", async (req, res) => {
  const b = z.object({ stars: z.number().int().min(1).max(5).optional(), review: z.string().trim().max(1000).default("") }).parse(req.body ?? {});
  const id = idParam(req.params.id, "Crew not found");
  const out = await approveCrew(req.employer!, id, b.stars, b.review);
  res.json({ ...out, crew: await crewView(req.employer!, id) });
});

// ——— Sites ———

const Site = z.object({
  name: z.string().trim().min(2, "Name the site").max(80),
  address: z.string().trim().min(3, "Choose the site address").max(240),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  notes: z.string().trim().max(300).default(""),
});

employerRouter.get("/sites", async (req, res) => {
  const m = req.employer!;
  const rows = await many<{ id: string; name: string; address: string; lat: number; lng: number; notes: string; archived_at: Date | null; created_at: Date; open: number; jobs: number; net: number; last_at: Date | null }>(
    db(),
    `select s.id, s.name, s.address, s.lat, s.lng, s.notes, s.archived_at, s.created_at,
            count(j.id) filter (where j.status in ('SCHEDULED','SEARCHING','UNASSIGNED','ACCEPTED','EN_ROUTE','ON_SITE','IN_PROGRESS','COMPLETED','DISPUTED'))::int as open,
            count(j.id) filter (where j.paid_kes > 0)::int as jobs, coalesce(sum(${NET}), 0)::int as net, max(j.created_at) as last_at
       from employer_sites s left join jobs j on j.site_id = s.id where s.employer_id = $1 group by s.id order by (s.archived_at is not null), s.name`,
    [m.employerId],
  );
  res.json({
    sites: rows.map((r) => ({ id: r.id, name: r.name, address: r.address, lat: r.lat, lng: r.lng, notes: r.notes, archived: Boolean(r.archived_at), createdAt: r.created_at, open: r.open, jobs: r.jobs, net: r.net, lastAt: r.last_at })),
  });
});

employerRouter.post("/sites", async (req, res) => {
  const m = req.employer!;
  must(m, "book");
  const b = Site.parse(req.body);
  if (!inKenya(b)) throw badRequest("Choose a site in Kenya", [{ path: "address", message: "Outside Kenya" }]);
  const n = await one<{ n: number }>(db(), `select count(*)::int as n from employer_sites where employer_id = $1 and archived_at is null`, [m.employerId]);
  if (n!.n >= 100) throw conflict("Up to 100 active sites. Archive finished ones first.");
  const r = await one<{ id: string }>(db(), `insert into employer_sites (employer_id, name, address, lat, lng, notes) values ($1, $2, $3, $4, $5, $6) returning id`, [m.employerId, b.name, b.address, b.lat, b.lng, b.notes]);
  res.status(201).json({ id: r!.id });
});

employerRouter.patch("/sites/:id", async (req, res) => {
  const m = req.employer!;
  must(m, "book");
  const id = idParam(req.params.id, "Site not found");
  const b = Site.partial().extend({ archived: z.boolean().optional() }).parse(req.body);
  const cur = await one<{ id: string; name: string; address: string; lat: number; lng: number; notes: string; archived_at: Date | null }>(db(), `select * from employer_sites where id = $1 and employer_id = $2`, [id, m.employerId]);
  if (!cur) throw notFound("Site not found");
  const next = { name: b.name ?? cur.name, address: b.address ?? cur.address, lat: b.lat ?? cur.lat, lng: b.lng ?? cur.lng, notes: b.notes ?? cur.notes };
  if (!inKenya(next)) throw badRequest("Choose a site in Kenya", [{ path: "address", message: "Outside Kenya" }]);
  await db().query(
    `update employer_sites set name = $2, address = $3, lat = $4, lng = $5, notes = $6,
            archived_at = case when $7::boolean is null then archived_at when $7 then coalesce(archived_at, now()) else null end where id = $1`,
    [id, next.name, next.address, next.lat, next.lng, next.notes, b.archived ?? null],
  );
  res.json({ ok: true });
});

// ——— Workers who have worked for the company ———

employerRouter.get("/workers", async (req, res) => {
  const m = req.employer!;
  const rows = await many<{ id: string; full_name: string; trade: string | null; jobs: number; done: number; last_at: Date | null; stars: number | null; billed: number; sites: number }>(
    db(),
    `select w.id, w.full_name, c.trade, count(*)::int as jobs,
            count(*) filter (where j.status = 'CLOSED' and j.outcome = 'done')::int as done,
            max(coalesce(j.completed_at, j.started_at, j.accepted_at)) as last_at,
            avg(r.stars)::float as stars, coalesce(sum(j.base_kes + j.extras_kes) filter (where j.outcome is distinct from 'cancelled'), 0)::int as billed,
            count(distinct j.site_id)::int as sites
       from jobs j join users w on w.id = j.worker_id left join worker_profiles wp on wp.user_id = w.id left join categories c on c.id = wp.category_id
            left join ratings r on r.job_id = j.id and r.rater_role = 'client'
      where j.employer_id = $1 and j.accepted_at is not null
      group by w.id, w.full_name, c.trade order by last_at desc nulls last limit 300`,
    [m.employerId],
  );
  res.json({ workers: rows.map((r) => ({ id: r.id, name: r.full_name, trade: r.trade, jobs: r.jobs, done: r.done, lastAt: r.last_at, stars: r.stars != null ? Math.round(r.stars * 10) / 10 : null, billed: r.billed, sites: r.sites })) });
});

// ——— Spending ———

/** Text a spreadsheet would treat as a formula is quoted so it stays text. */
const csvCell = (v: unknown) => {
  let s = v instanceof Date ? v.toISOString() : String(v ?? "");
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

employerRouter.get("/spending", async (req, res) => {
  const m = req.employer!;
  const month = String(req.query.month ?? monthKey());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest("Pick a month like 2026-12");
  const rows = await many<{
    id: string; ref: string; crew_ref: string | null; created_at: Date; site_name: string | null; category: string; service_name: string; worker: string | null; status: string; outcome: string | null;
    base_kes: number; client_fee_kes: number; total_kes: number; paid_kes: number; tip_kes: number; refund_kes: number | null; net: number; po_number: string | null; booked_by: string; receipt: string | null;
  }>(
    db(),
    `select j.id, j.ref, c.ref as crew_ref, j.created_at, s.name as site_name, cat.name as category, j.service_name, w.full_name as worker, j.status, j.outcome,
            j.base_kes, j.client_fee_kes, j.total_kes, j.paid_kes, j.tip_kes, j.refund_kes, ${NET}::int as net, j.po_number, b.full_name as booked_by,
            (select p.mpesa_receipt from payments p where p.job_id = j.id and p.purpose = 'JOB_HOLD' and p.status = 'SUCCESS' order by p.created_at limit 1) as receipt
       from jobs j left join crews c on c.id = j.crew_id left join employer_sites s on s.id = j.site_id join categories cat on cat.id = j.category_id
            left join users w on w.id = j.worker_id join users b on b.id = j.client_id
      where j.employer_id = $1 and j.paid_kes > 0 and to_char(j.created_at + ${EAT}, 'YYYY-MM') = $2
      order by j.created_at, j.ref`,
    [m.employerId, month],
  );
  const extrasOf = (r: { paid_kes: number; total_kes: number }) => Math.max(0, r.paid_kes - r.total_kes);
  if (req.query.format === "csv") {
    const head = ["date", "job", "crew", "site", "trade", "service", "worker", "status", "labour_kes", "booking_fee_kes", "extras_kes", "tip_kes", "refunded_kes", "net_kes", "po_number", "booked_by", "mpesa_receipt"];
    const lines = rows.map((r) =>
      [
        new Date(r.created_at.getTime() + 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " "), r.ref, r.crew_ref, r.site_name, r.category, r.service_name, r.worker,
        r.outcome === "cancelled" ? "cancelled" : r.status.toLowerCase(), r.base_kes, r.client_fee_kes, extrasOf(r), r.tip_kes, r.refund_kes ?? 0, r.net, r.po_number, r.booked_by, r.receipt,
      ].map(csvCell).join(","),
    );
    const name = m.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "company";
    res.type("text/csv").set("Content-Disposition", `attachment; filename="mjengo-${name}-${month}.csv"`).send([head.join(","), ...lines].join("\n"));
    return;
  }
  const sum = <K extends string>(list: Record<K, number>[], k: K) => list.reduce((s, r) => s + (r[k] ?? 0), 0);
  const group = (key: (r: (typeof rows)[number]) => string) => {
    const by = new Map<string, { name: string; jobs: number; net: number }>();
    for (const r of rows) {
      const k = key(r);
      const g = by.get(k) ?? { name: k, jobs: 0, net: 0 };
      g.jobs++;
      g.net += r.net;
      by.set(k, g);
    }
    return [...by.values()].sort((a, b) => b.net - a.net);
  };
  const months = lastMonths(12);
  const series = await many<{ month: string; net: number }>(
    db(),
    `select to_char(j.created_at + ${EAT}, 'YYYY-MM') as month, sum(${NET})::int as net from jobs j where j.employer_id = $1 and j.paid_kes > 0 and j.created_at + ${EAT} >= $2::date group by 1`,
    [m.employerId, `${months[0]}-01`],
  );
  res.json({
    month,
    totals: {
      jobs: rows.length,
      labour: rows.reduce((s, r) => s + (r.outcome === "cancelled" ? 0 : r.base_kes), 0),
      fees: rows.reduce((s, r) => s + (r.outcome === "cancelled" ? 0 : r.client_fee_kes), 0),
      extras: rows.reduce((s, r) => s + extrasOf(r), 0),
      tips: sum(rows, "tip_kes"),
      refunds: rows.reduce((s, r) => s + (r.refund_kes ?? 0), 0),
      net: sum(rows, "net"),
    },
    bySite: group((r) => r.site_name ?? "No saved site"),
    byTrade: group((r) => r.category),
    series: months.map((mo) => ({ month: mo, net: series.find((s) => s.month === mo)?.net ?? 0 })),
    rows: rows.map((r) => ({
      id: r.id, ref: r.ref, crew: r.crew_ref, at: r.created_at, site: r.site_name, trade: r.category, service: r.service_name, worker: r.worker, status: r.status, outcome: r.outcome,
      labour: r.base_kes, fee: r.client_fee_kes, extras: extrasOf(r), tip: r.tip_kes, refund: r.refund_kes ?? 0, net: r.net, poNumber: r.po_number, bookedBy: r.booked_by, receipt: r.receipt,
    })),
  });
});

// ——— Team ———

employerRouter.get("/team", async (req, res) => {
  const m = req.employer!;
  const rows = await many<{ id: string; phone: string; role: string; user_id: string | null; joined_at: Date | null; created_at: Date; full_name: string | null; invited_by: string | null; booked: number }>(
    db(),
    `select m.id, m.phone, m.role, m.user_id, m.joined_at, m.created_at, u.full_name, i.full_name as invited_by,
            (select count(*)::int from crews c where c.employer_id = m.employer_id and c.booked_by = m.user_id) as booked
       from employer_members m left join users u on u.id = m.user_id left join users i on i.id = m.invited_by
      where m.employer_id = $1 order by array_position(array['owner','manager','viewer'], m.role), m.joined_at nulls last, m.created_at`,
    [m.employerId],
  );
  res.json({
    team: rows.map((r) => ({ id: r.id, phone: r.phone, role: r.role, name: r.full_name, joined: Boolean(r.user_id), joinedAt: r.joined_at, invitedAt: r.created_at, invitedBy: r.invited_by, crewsBooked: r.booked, you: r.id === m.memberId })),
  });
});

employerRouter.post("/team", async (req, res) => {
  const b = z.object({ phone: phoneField, role: ROLE }).parse(req.body);
  const id = await invite(req.employer!, req.user!, b.phone, b.role);
  res.status(201).json({ id });
});

employerRouter.patch("/team/:id", async (req, res) => {
  const b = z.object({ role: ROLE }).parse(req.body);
  await setRole(req.employer!, idParam(req.params.id, "Person not found"), b.role);
  res.json({ ok: true });
});

employerRouter.delete("/team/:id", async (req, res) => {
  await removeMember(req.employer!, idParam(req.params.id, "Person not found"));
  res.json({ ok: true });
});
