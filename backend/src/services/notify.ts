import { db, one } from "../config/db.js";
import { emit } from "./events.js";
import { queueSms } from "./sms.js";

export type Notice = { kind: string; title: string; body?: string; link?: string; sms?: string };

/**
 * Stores an in-app notification, pushes it to open tabs, and texts the person when the
 * notice carries an SMS. Call it after a transaction commits, never inside one.
 */
export async function notify(userId: string, notice: Notice) {
  const n = await forCompany(userId, notice);
  const row = await one<{ id: string }>(
    db(),
    `insert into notifications (user_id, kind, title, body, link, sms_status) values ($1, $2, $3, $4, $5, $6)
     returning id, kind, title, body, link, sms_status, created_at, read_at`,
    [userId, n.kind, n.title, n.body ?? "", n.link ?? null, n.sms ? "queued" : null],
  );
  emit(userId, "notification", row);
  if (n.sms) {
    const u = await one<{ phone: string }>(db(), `select phone from users where id = $1`, [userId]);
    if (u) await queueSms({ to: u.phone, body: n.sms, purpose: n.kind, userId, notificationId: row!.id });
  }
}

const JOB_LINK = /^\/jobs\/([0-9a-f-]{36})$/;

/**
 * A company booking opens in the employer dashboard. With a crew of several workers the
 * person who booked would get a text per worker at every step, so those stay in-app: the
 * dashboard shows the whole crew, and the crew's payment sends one text of its own.
 */
async function forCompany(userId: string, n: Notice): Promise<Notice> {
  const m = n.link?.match(JOB_LINK);
  if (!m) return n;
  const j = await one<{ client_id: string; employer_id: string | null; size: number | null }>(db(), `select j.client_id, j.employer_id, c.size from jobs j left join crews c on c.id = j.crew_id where j.id = $1`, [m[1]]);
  if (!j?.employer_id || j.client_id !== userId) return n;
  return { ...n, link: `/employer/jobs/${m[1]}`, sms: (j.size ?? 1) > 1 ? undefined : n.sms };
}

export type After = { userId: string; n: Notice };
export async function notifyAll(list: After[]) {
  for (const a of list) await notify(a.userId, a.n).catch((e) => console.error("[notify]", e));
}
