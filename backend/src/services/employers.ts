import type { NextFunction, Request, Response } from "express";
import { db, many, one } from "../config/db.js";
import { env } from "../config/env.js";
import { badRequest, conflict, forbidden, notFound } from "../utils/http.js";
import { kes } from "../utils/kenya.js";
import { shortRef } from "../utils/security.js";
import { approve, cancelByClient, cancelQuote, insertJob, prepareJob, rate, type JobRow, type NewJob } from "./jobflow.js";
import { notify } from "./notify.js";
import { startPayment } from "./payments.js";
import { getSettings } from "./settings.js";
import { queueSms } from "./sms.js";

// Employer accounts (PRD Phase 2: a portal for construction companies to book several
// workers at once and manage them). A company has a team — owners, managers and viewers,
// added by phone number and signing in with the same app account — saved sites, and crews.
//
// A crew is N workers of one trade booked together. Each worker is an ordinary job (its own
// dispatch, escrow, approval and refund), so everything a single booking does keeps working;
// the crew adds one M-Pesa prompt for the lot and actions that apply to all of it.

export type EmployerRole = "owner" | "manager" | "viewer";
export type Membership = {
  memberId: string;
  role: EmployerRole;
  employerId: string;
  name: string;
  status: "active" | "suspended";
  kraPin: string | null;
  billingEmail: string | null;
  createdAt: Date;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      employer?: Membership;
    }
  }
}

/** M-Pesa takes up to KES 250,000 in one payment. */
export const MPESA_MAX_KES = 250_000;
export const MAX_CREW = 30;

export async function membership(userId: string): Promise<Membership | null> {
  return one<Membership>(
    db(),
    `select m.id as "memberId", m.role, e.id as "employerId", e.name, e.status, e.kra_pin as "kraPin", e.billing_email as "billingEmail", e.created_at as "createdAt"
       from employer_members m join employers e on e.id = m.employer_id where m.user_id = $1`,
    [userId],
  );
}

/** Routes for people on a company's team. */
export async function requireMember(req: Request, _res: Response, next: NextFunction) {
  const m = await membership(req.user!.id);
  if (!m) throw forbidden("Set up or join a company account first", "no_employer");
  req.employer = m;
  next();
}

const RULES = {
  /** Book, pay, approve, cancel, answer extra requests, manage sites. */
  book: ["owner", "manager"],
  /** Add and remove people, change roles, edit company details. */
  admin: ["owner"],
} satisfies Record<string, EmployerRole[]>;

export function must(m: Membership, what: keyof typeof RULES) {
  if (!(RULES[what] as EmployerRole[]).includes(m.role))
    throw forbidden(what === "book" ? "Viewers can see everything but can't book or approve work. Ask an owner to make you a manager." : "Only a company owner can do this", "employer_role");
  if (what === "book" && m.status !== "active") throw forbidden("This company account is paused. Contact support.", "employer_suspended");
}

/** A job of this company, or not found. */
export async function companyJob(m: Membership, id: string): Promise<JobRow> {
  const j = await one<JobRow>(db(), `select * from jobs where id = $1`, [id]);
  if (!j || j.employer_id !== m.employerId) throw notFound("Job not found");
  return j;
}

export type CrewRow = {
  id: string;
  ref: string;
  employer_id: string;
  site_id: string | null;
  service_id: string | null;
  service_name: string;
  size: number;
  booked_by: string;
  total_kes: number;
  po_number: string | null;
  created_at: Date;
};

export async function companyCrew(m: Membership, id: string): Promise<CrewRow> {
  const c = await one<CrewRow>(db(), `select * from crews where id = $1`, [id]);
  if (!c || c.employer_id !== m.employerId) throw notFound("Crew not found");
  return c;
}

// ——— The company and its team ———

export async function createEmployer(user: { id: string; phone: string; full_name: string }, b: { name: string; kraPin: string | null; billingEmail: string | null }) {
  if (!user.full_name) throw badRequest("Add your name to your profile first", [{ path: "fullName", message: "Required" }]);
  if (await membership(user.id)) throw conflict("You're already on a company account. Leave it first to start another.", "has_employer");
  return db().tx(async (q) => {
    const e = await one<{ id: string }>(q, `insert into employers (name, kra_pin, billing_email, created_by) values ($1, $2, $3, $4) returning id`, [b.name, b.kraPin, b.billingEmail, user.id]);
    await q.query(`insert into employer_members (employer_id, phone, user_id, role, joined_at) values ($1, $2, $3, 'owner', now())`, [e!.id, user.phone, user.id]);
    return e!.id;
  });
}

export async function invite(m: Membership, inviter: { id: string; full_name: string }, phone: string, role: EmployerRole) {
  must(m, "admin");
  const have = await one(db(), `select 1 from employer_members where employer_id = $1 and phone = $2`, [m.employerId, phone]);
  if (have) throw conflict("This number is already on your team");
  const n = await one<{ n: number }>(db(), `select count(*)::int as n from employer_members where employer_id = $1`, [m.employerId]);
  if (n!.n >= 50) throw conflict("A company can have up to 50 people. Remove someone first.");
  const row = await one<{ id: string }>(db(), `insert into employer_members (employer_id, phone, role, invited_by) values ($1, $2, $3, $4) returning id`, [m.employerId, phone, role, inviter.id]);
  const who = inviter.full_name || "Your colleague";
  const existing = await one<{ id: string }>(db(), `select id from users where phone = $1`, [phone]);
  const body = `${who} added you to ${m.name} on Mjengo O'clock as ${role === "owner" ? "an owner" : `a ${role}`}. Sign in with this number to accept: ${env.publicUrl}/employer`;
  if (existing) await notify(existing.id, { kind: "employer", title: `Join ${m.name}`, body: `${who} added you as ${role === "owner" ? "an owner" : `a ${role}`}`, link: "/employer", sms: `Mjengo O'clock: ${body}` }).catch(() => {});
  else await queueSms({ to: phone, body: `Mjengo O'clock: ${body}`, purpose: "employer_invite" }).catch(() => {});
  return row!.id;
}

export async function pendingInvites(phone: string) {
  return many<{ id: string; employer_id: string; employer: string; role: EmployerRole; invited_by: string | null; created_at: Date }>(
    db(),
    `select m.id, m.employer_id, e.name as employer, m.role, i.full_name as invited_by, m.created_at
       from employer_members m join employers e on e.id = m.employer_id left join users i on i.id = m.invited_by
      where m.phone = $1 and m.user_id is null order by m.created_at desc`,
    [phone],
  );
}

export async function acceptInvite(user: { id: string; phone: string }, inviteId: string) {
  return db().tx(async (q) => {
    const inv = await one<{ id: string; phone: string; user_id: string | null }>(q, `select id, phone, user_id from employer_members where id = $1 for update`, [inviteId]);
    if (!inv || inv.phone !== user.phone || inv.user_id) throw notFound("Invitation not found");
    if (await one(q, `select 1 from employer_members where user_id = $1`, [user.id])) throw conflict("You're already on a company account. Leave it first to join another.", "has_employer");
    await q.query(`update employer_members set user_id = $2, joined_at = now() where id = $1`, [inv.id, user.id]);
  });
}

export async function declineInvite(user: { phone: string }, inviteId: string) {
  const r = await one(db(), `delete from employer_members where id = $1 and phone = $2 and user_id is null returning id`, [inviteId, user.phone]);
  if (!r) throw notFound("Invitation not found");
}

/** Owners can't all leave: someone has to be able to manage the account. */
async function ownersLeft(employerId: string, without: string) {
  const r = await one<{ n: number }>(db(), `select count(*)::int as n from employer_members where employer_id = $1 and role = 'owner' and user_id is not null and id <> $2`, [employerId, without]);
  return r!.n;
}

export async function setRole(m: Membership, memberId: string, role: EmployerRole) {
  must(m, "admin");
  const t = await one<{ id: string; role: EmployerRole; user_id: string | null }>(db(), `select id, role, user_id from employer_members where id = $1 and employer_id = $2`, [memberId, m.employerId]);
  if (!t) throw notFound("Person not found");
  if (t.role === "owner" && role !== "owner" && t.user_id && !(await ownersLeft(m.employerId, t.id))) throw conflict("Make someone else an owner first");
  await db().query(`update employer_members set role = $2 where id = $1`, [t.id, role]);
}

export async function removeMember(m: Membership, memberId: string) {
  const self = memberId === m.memberId;
  if (!self) must(m, "admin");
  const t = await one<{ id: string; role: EmployerRole; user_id: string | null }>(db(), `select id, role, user_id from employer_members where id = $1 and employer_id = $2`, [memberId, m.employerId]);
  if (!t) throw notFound("Person not found");
  if (t.role === "owner" && t.user_id && !(await ownersLeft(m.employerId, t.id))) throw conflict(self ? "You're the only owner. Make someone else an owner before you leave." : "Make someone else an owner first");
  await db().query(`delete from employer_members where id = $1`, [t.id]);
}

// ——— Crews ———

export type NewCrew = NewJob & { size: number; siteId: string | null; poNumber: string | null };

export async function createCrew(userId: string, m: Membership, input: NewCrew): Promise<string> {
  must(m, "book");
  let b = input;
  let siteId: string | null = null;
  if (b.siteId) {
    const site = await one<{ id: string; address: string; lat: number; lng: number; notes: string; archived_at: Date | null }>(db(), `select * from employer_sites where id = $1 and employer_id = $2`, [b.siteId, m.employerId]);
    if (!site || site.archived_at) throw badRequest("Choose one of your sites", [{ path: "siteId", message: "Not found" }]);
    siteId = site.id;
    b = { ...b, address: site.address, lat: site.lat, lng: site.lng, addressNotes: b.addressNotes?.trim() || site.notes };
  }
  if (b.clientKey) {
    const dup = await one<{ id: string }>(db(), `select id from crews where employer_id = $1 and client_key = $2`, [m.employerId, b.clientKey]);
    if (dup) return dup.id;
  }
  const p = await prepareJob(b);
  const total = p.qt.total * b.size;
  if (total > MPESA_MAX_KES) throw badRequest(`That comes to ${kes(total)}, and M-Pesa takes up to ${kes(MPESA_MAX_KES)} in one payment. Book it as two smaller crews.`, [{ path: "size", message: "Over the M-Pesa limit" }]);
  try {
    return await db().tx(async (q) => {
      const crew = await one<{ id: string }>(
        q,
        `insert into crews (ref, employer_id, site_id, service_id, service_name, size, booked_by, total_kes, po_number, client_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [shortRef("CR-"), m.employerId, siteId, p.svc.id, p.svc.name, b.size, userId, total, b.poNumber, b.clientKey ?? null],
      );
      for (let i = 0; i < b.size; i++) await insertJob(q, userId, b, p, { employerId: m.employerId, siteId, crewId: crew!.id, poNumber: b.poNumber }, null);
      return crew!.id;
    });
  } catch (e) {
    // The same booking sent twice at once: the second finds the first.
    if ((e as { code?: string }).code === "23505" && b.clientKey) {
      const dup = await one<{ id: string }>(db(), `select id from crews where employer_id = $1 and client_key = $2`, [m.employerId, b.clientKey]);
      if (dup) return dup.id;
    }
    throw e;
  }
}

/** One M-Pesa prompt for every worker in the crew still waiting for payment. */
export async function payCrew(userId: string, m: Membership, crewId: string, phone: string) {
  must(m, "book");
  const c = await companyCrew(m, crewId);
  const jobs = await many<{ id: string; total_kes: number }>(db(), `select id, total_kes from jobs where crew_id = $1 and status = 'PENDING_PAYMENT' order by created_at, ref`, [c.id]);
  if (!jobs.length) throw conflict("Nothing in this crew is waiting for payment", "not_payable");
  const amount = jobs.reduce((s, j) => s + j.total_kes, 0);
  return startPayment({
    userId,
    purpose: "CREW_HOLD",
    jobId: null,
    crewId: c.id,
    phone,
    amount,
    accountRef: c.ref.replace("-", ""),
    description: "Mjengo crew",
    meta: { jobs: jobs.map((j) => ({ id: j.id, amount: j.total_kes })) },
  });
}

/** Cancels every worker in the crew that can go without a fee; the rest are left for one-by-one decisions. */
export async function cancelCrew(m: Membership, crewId: string, reason: string) {
  must(m, "book");
  const c = await companyCrew(m, crewId);
  const s = await getSettings();
  const jobs = await many<JobRow>(db(), `select * from jobs where crew_id = $1 and status in ('PENDING_PAYMENT','SCHEDULED','SEARCHING','UNASSIGNED','ACCEPTED','EN_ROUTE','ON_SITE')`, [c.id]);
  let cancelled = 0;
  let refund = 0;
  let kept = 0;
  for (const j of jobs) {
    const qt = cancelQuote(j, s);
    if (!qt.allowed || qt.fee > 0) {
      kept++;
      continue;
    }
    try {
      await cancelByClient(j.client_id, j.id, reason || "Crew cancelled by the company");
      cancelled++;
      refund += qt.refund;
    } catch {
      kept++;
    }
  }
  return { cancelled, refund, kept };
}

/** Approves every finished job in the crew, releasing each worker's pay. */
export async function approveCrew(m: Membership, crewId: string, stars?: number, review = "") {
  must(m, "book");
  const c = await companyCrew(m, crewId);
  const jobs = await many<JobRow>(db(), `select * from jobs where crew_id = $1 and status = 'COMPLETED'`, [c.id]);
  let approved = 0;
  for (const j of jobs) {
    try {
      await approve(j.client_id, j.id);
      approved++;
      if (stars) await rate(j.client_id, j.id, stars, review).catch(() => {});
    } catch {
      /* moved on meanwhile (disputed, auto-released): leave it */
    }
  }
  return { approved };
}
