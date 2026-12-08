import { AlertTriangle, CircleCheck, Clock, Download, HardHat, MapPin, Pencil, Plus, Printer, RefreshCw, Star, UserPlus, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { AddressPicker, type PickedAddress } from "../components/AddressPicker";
import { PaymentSheet } from "../components/PaymentSheet";
import { Avatar, Badge, Button, Input, Notice, PhoneInput, Select, Sheet, StarInput, Stars, StatusBadge, Textarea, validPhone } from "../components/ui";
import { Card, ConfirmSheet, Delta, Head, Loading, Tabs, useRun } from "../console/kit";
import { useAuth } from "../context/AuthContext";
import { ago, dateTime, kes, prettyPhone, when } from "../lib/format";
import type { CancelQuote, ClientJob, Started } from "../types";
import { canBook, downloadCsv, emp, isOwner, useEmp, useMembership, type CrewCounts, type CrewFull, type CrewItem, type JobItem, type Overview, type Role, type Site } from "./api";
import { useCounts } from "./Shell";

// The employer dashboard's pages. Everyone on the team sees everything; owners and
// managers act (book, pay, approve, cancel, answer extra requests); owners run the team.

const monthName = (m: string, short = false) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-KE", { month: short ? "short" : "long", year: short ? undefined : "numeric", timeZone: "UTC" });
const until = (d: string | Date) => {
  const ms = new Date(d).getTime() - Date.now();
  if (ms <= 0) return "now";
  const m = Math.round(ms / 60_000);
  return m < 60 ? `in ${m} min` : m < 48 * 60 ? `in ${Math.round(m / 60)} h` : `on ${dateTime(d)}`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ——— Dashboard ———

const ATTN_TONE: Record<string, "bad" | "wait" | "info"> = { unpaid: "bad", extra: "bad", unassigned: "bad", approve: "wait", disputed: "info" };

export function OverviewPage() {
  const m = useMembership();
  const { me } = useAuth();
  const { data, reload, loading } = useEmp<Overview>("/overview", 30_000);
  if (!data) return <Loading />;
  const c = data.counts;
  const hour = Number(new Date().toLocaleString("en-KE", { hour: "numeric", hour12: false, timeZone: "Africa/Nairobi" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const sitesMax = Math.max(1, ...data.sites.map((s) => s.month));
  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h1>
            {greeting}
            {me?.fullName ? `, ${me.fullName.split(" ")[0]}` : ""}
          </h1>
          <p>
            <span className="live-dot" />
            {m.employer.name} · {new Date().toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Nairobi" })}
          </p>
        </div>
        <Button size="sm" icon={<RefreshCw />} loading={loading} onClick={() => void reload()} aria-label="Refresh">
          <span className="t">Refresh</span>
        </Button>
      </div>

      {m.employer.status !== "active" && <Notice tone="warn">This company account is paused, so new bookings are off. Work already booked carries on. Contact support to restore it.</Notice>}

      <div className="section-label">Needs you</div>
      {data.attention.length ? (
        <div className="dcard">
          <div className="feed">
            {data.attention.map((a, i) => (
              <Link key={i} to={a.to} className="feed-row">
                <span className={`sev-dot ${ATTN_TONE[a.kind]}`} />
                <span className="grow">
                  {a.title}
                  <small>
                    {" "}
                    · {a.sub}
                    {a.due ? (a.kind === "approve" ? ` · pays out by itself ${until(a.due)}` : ` · lapses ${until(a.due)}`) : ""}
                  </small>
                </span>
                {a.at ? <time>{ago(a.at)}</time> : null}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <div className="all-clear">
          <span className="ic">
            <CircleCheck />
          </span>
          <span>
            <b>Nothing waiting on you.</b> No payments, approvals or extra requests outstanding.
          </span>
        </div>
      )}

      <div className="section-label">Right now</div>
      <div className="kpis four">
        <Link to="/employer/jobs?tab=working" className="kpi hero">
          <span className="k">Working on site</span>
          <span className="v">{c.working}</span>
          <span className="d">
            {c.coming} on the way · {c.searching} being matched
          </span>
        </Link>
        <Link to="/employer/jobs?tab=attention" className="kpi">
          <span className="k">Waiting for approval</span>
          <span className="v">{c.to_approve}</span>
          <span className="d">approve, or they pay out by themselves after {data.autoReleaseHours} h</span>
        </Link>
        <Link to="/employer/spending" className="kpi">
          <span className="k">Spent in {monthName(data.series.at(-1)!.month, true)}</span>
          <span className="v">{kes(data.money.month)}</span>
          <span className="d">
            <Delta now={data.money.month} prev={data.money.lastMonth} label={`vs ${kes(data.money.lastMonth)} last month`} />
          </span>
        </Link>
        <div className="kpi">
          <span className="k">Held in escrow</span>
          <span className="v">{kes(data.money.held)}</span>
          <span className="d">released to workers as you approve</span>
        </div>
      </div>

      <div className="dash-grid">
        <MonthBars title="Spending by month" sub="Paid in, less refunds · Nairobi time" series={data.series} />
        <Card title="Sites this month" sub={plural(data.sites.length, "active site")} action={<Link to="/employer/sites" className="link small">All sites</Link>}>
          {data.sites.length ? (
            <div className="bars-list">
              {data.sites.map((s) => (
                <Link key={s.id} to={`/employer/jobs?site=${s.id}`} className="bar-row">
                  <span className="grow">
                    <b>{s.name}</b>
                    <small>{s.open ? `${plural(s.open, "open booking")}` : "nothing open"}</small>
                  </span>
                  <span className="num strong">{kes(s.month)}</span>
                  <span className="hbar" aria-hidden="true">
                    <i style={{ width: `${(s.month / sitesMax) * 100}%` }} />
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="small muted">
              No sites yet. <Link to="/employer/sites" className="link">Add your first site</Link> to book straight to it.
            </p>
          )}
        </Card>
      </div>

      <div className="dash-grid">
        <Card title="On site and on the way" sub={plural(data.active.length, "worker")} action={<Link to="/employer/jobs?tab=working" className="link small">All</Link>}>
          {data.active.length ? <JobFeed jobs={data.active} /> : <p className="small muted">Nobody is working for you right now.</p>}
        </Card>
        <Card title="Coming up" sub="Scheduled bookings" action={<Link to="/employer/jobs?tab=upcoming" className="link small">All</Link>}>
          {data.upcoming.length ? <JobFeed jobs={data.upcoming} scheduled /> : <p className="small muted">Nothing scheduled.</p>}
        </Card>
      </div>
    </div>
  );
}

function JobFeed({ jobs, scheduled }: { jobs: JobItem[]; scheduled?: boolean }) {
  return (
    <div className="feed">
      {jobs.map((j) => (
        <Link key={j.id} to={`/employer/jobs/${j.id}`} className="feed-row">
          <span className="feed-ref">{j.ref}</span>
          <span className="grow">
            {j.worker ?? (j.status === "SCHEDULED" ? "Worker matched nearer the time" : "Finding a worker")}
            <small>
              {" "}
              · {j.service}
              {j.site ? ` · ${j.site.name}` : ""}
            </small>
          </span>
          {scheduled && j.scheduledFor ? <time>{when(j.scheduledFor)}</time> : <StatusBadge status={j.status} />}
        </Link>
      ))}
    </div>
  );
}

/** Net spend per month: one series, so the title names it and no legend is needed. */
function MonthBars({ title, sub, series }: { title: string; sub: string; series: { month: string; net: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...series.map((s) => s.net));
  return (
    <section className="chart stack g-12">
      <div className="row between">
        <div className="stack">
          <span className="strong">{title}</span>
          <span className="tiny muted">{sub}</span>
        </div>
        <button className="link small" onClick={() => setTable((t) => !t)}>
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? (
        <div className="table-wrap plain">
          <table className="data">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Spent</th>
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.month}>
                  <td>{monthName(s.month)}</td>
                  <td className="num">{kes(s.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div>
          <div className="bars months" role="img" aria-label={`${title}, highest ${kes(max)}`} onMouseLeave={() => setHover(null)}>
            {series.map((s, i) => (
              <div key={s.month} className="bar-slot" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${monthName(s.month)}: ${kes(s.net)}`}>
                <div className={`bar${i === series.length - 1 ? " now" : ""}`} style={{ height: `${Math.max(s.net ? 2 : 0, (s.net / max) * 100)}%` }} />
              </div>
            ))}
            {hover != null && (
              <div className="chart-tip" style={{ left: `${((hover + 0.5) / series.length) * 100}%`, bottom: `${(series[hover].net / max) * 100}%` }}>
                {monthName(series[hover].month)} · <b>{kes(series[hover].net)}</b>
              </div>
            )}
          </div>
          <div className="chart-axis months">
            {series.map((s) => (
              <span key={s.month}>{monthName(s.month, true)}</span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

// ——— Bookings ———

const JOB_TABS: [string, string][] = [
  ["open", "Open"],
  ["attention", "Needs you"],
  ["working", "Working now"],
  ["upcoming", "Upcoming"],
  ["done", "Done"],
  ["cancelled", "Cancelled"],
  ["", "All"],
];

function JobsTable({ jobs, crew = true }: { jobs: JobItem[]; crew?: boolean }) {
  const nav = useNavigate();
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>Booking</th>
            <th>Site</th>
            <th>Worker</th>
            <th>Status</th>
            <th className="num">Spent</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((j) => (
            <tr key={j.id} className="click" onClick={() => nav(`/employer/jobs/${j.id}`)}>
              <td>
                <div className="strong">{j.ref}</div>
                <div className="tiny muted">
                  {j.service}
                  {crew && j.crew ? ` · crew ${j.crew.ref}` : ""}
                </div>
              </td>
              <td>{j.site?.name ?? <span className="muted small">{j.address.split(",")[0]}</span>}</td>
              <td>{j.worker ?? <span className="muted">—</span>}</td>
              <td>
                <StatusBadge status={j.status} label={j.outcome === "cancelled" ? "Cancelled" : undefined} />
                {j.extrasWaiting > 0 && <div className="tiny red mt-4">Extra request waiting</div>}
              </td>
              <td className="num">{kes(j.net)}</td>
              <td className="small muted">
                {j.scheduledFor ? when(j.scheduledFor) : dateTime(j.createdAt)}
                {j.poNumber ? <div>PO {j.poNumber}</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Jobs() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "open";
  const site = params.get("site") ?? "";
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const sites = useEmp<{ sites: Site[] }>("/sites");
  const { data } = useEmp<{ jobs: JobItem[] }>(`/jobs?tab=${tab}&site=${site}&q=${encodeURIComponent(term)}`, 20_000);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v || k === "tab") n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  return (
    <div className="stack g-16">
      <Head title="All bookings" sub="Every worker booked for the company, one row each.">
        <div className="head-search">
          <Input placeholder="Search ref, worker, trade or PO" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search bookings" />
        </div>
        {sites.data && sites.data.sites.length > 0 && (
          <Select aria-label="Site" value={site} onChange={(e) => set("site", e.target.value)}>
            <option value="">All sites</option>
            {sites.data.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.archived ? " (archived)" : ""}
              </option>
            ))}
          </Select>
        )}
      </Head>
      <Tabs value={tab} onChange={(v) => set("tab", v)} options={JOB_TABS} />
      {!data ? <Loading /> : !data.jobs.length ? <Notice>No bookings here.</Notice> : <JobsTable jobs={data.jobs} />}
    </div>
  );
}

// ——— Crews ———

const SEGMENTS: [keyof CrewCounts, string][] = [
  ["unpaid", "to pay"],
  ["scheduled", "scheduled"],
  ["looking", "being matched"],
  ["working", "working"],
  ["finished", "to approve"],
  ["closed", "done"],
  ["cancelled", "cancelled"],
];

/** Where each worker in a crew is: a segmented bar and the words for it. */
function CrewProgress({ counts, size }: { counts: CrewCounts; size: number }) {
  const parts = SEGMENTS.filter(([k]) => counts[k] > 0);
  return (
    <div className="crew-progress">
      <div className="crew-bar" aria-hidden="true">
        {parts.map(([k]) => (
          <i key={k} className={k} style={{ flexGrow: counts[k] }} />
        ))}
      </div>
      <span className="tiny muted">{parts.map(([k, l]) => `${counts[k]} ${l}`).join(" · ") || `${size} booked`}</span>
    </div>
  );
}

export function Crews() {
  const nav = useNavigate();
  const m = useMembership();
  const { data } = useEmp<{ crews: CrewItem[] }>("/crews", 20_000);
  return (
    <div className="stack g-16">
      <Head title="Crews" sub="Workers of one trade booked together and paid with one M-Pesa prompt.">
        {canBook(m) && (
          <Link to="/employer/book" className="btn btn-primary btn-sm">
            <Plus size={16} /> Book a crew
          </Link>
        )}
      </Head>
      {!data ? (
        <Loading />
      ) : !data.crews.length ? (
        <Notice>No crews yet. Book one and every worker shows up here.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Crew</th>
                <th>Site</th>
                <th>Progress</th>
                <th className="num">Spent</th>
                <th>When</th>
                <th>Booked by</th>
              </tr>
            </thead>
            <tbody>
              {data.crews.map((c) => (
                <tr key={c.id} className="click" onClick={() => nav(`/employer/crews/${c.id}`)}>
                  <td>
                    <div className="strong">{c.ref}</div>
                    <div className="tiny muted">
                      {c.size} × {c.service}
                    </div>
                  </td>
                  <td>{c.site ?? <span className="muted">—</span>}</td>
                  <td>
                    <CrewProgress counts={c.counts} size={c.size} />
                  </td>
                  <td className="num">{c.counts.unpaid ? <span className="red">{kes(c.total)} due</span> : kes(c.net)}</td>
                  <td className="small muted">{c.scheduledFor ? when(c.scheduledFor) : dateTime(c.createdAt)}</td>
                  <td className="small">{c.bookedBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function CrewDetail() {
  const { id = "" } = useParams();
  const m = useMembership();
  const counts = useCounts();
  const { data, reload } = useEmp<{ crew: CrewFull }>(`/crews/${id}`, 15_000);
  const { busy, run } = useRun();
  const [pay, setPay] = useState(false);
  const [confirm, setConfirm] = useState<"cancel" | "approve" | null>(null);
  const [stars, setStars] = useState(0);
  if (!data) return <Loading />;
  const c = data.crew;
  const book = canBook(m);
  const cancellable = c.counts.unpaid + c.counts.scheduled + c.counts.looking;
  const after = async () => {
    await reload();
    await counts.reload();
  };
  return (
    <div className="stack g-20">
      <Head title={`${c.ref} · ${c.size} × ${c.service}`} sub={c.site ?? c.address}>
        <Link to="/employer/crews" className="link small">
          ← All crews
        </Link>
      </Head>

      {c.due > 0 && (
        <Notice tone="warn" icon={<Wallet />}>
          {kes(c.due)} to pay for {plural(c.counts.unpaid, "worker")}. Unpaid bookings lapse 30 minutes after booking.{" "}
          {book && (
            <button className="link strong" onClick={() => setPay(true)}>
              Pay with M-Pesa
            </button>
          )}
        </Notice>
      )}

      <div className="split">
        <div className="stack g-20">
          <div className="card stack g-12">
            <CrewProgress counts={c.counts} size={c.size} />
            <div className="kv-grid">
              <span>Where</span>
              <span>
                {c.site ? <b>{c.site} · </b> : null}
                {c.address}
              </span>
              <span>When</span>
              <span>{c.scheduledFor ? when(c.scheduledFor) : "As soon as possible"}</span>
              <span>Booked</span>
              <span>
                {dateTime(c.createdAt)} by {c.bookedBy}
              </span>
              {c.poNumber ? (
                <>
                  <span>PO number</span>
                  <span>{c.poNumber}</span>
                </>
              ) : null}
              <span>Booked total</span>
              <span>
                {kes(c.total)} · spent so far {kes(c.net)}
              </span>
              {c.lastPayment ? (
                <>
                  <span>M-Pesa</span>
                  <span>
                    {c.lastPayment.status === "SUCCESS" ? `Paid ${kes(c.lastPayment.amount)}` : c.lastPayment.status === "PENDING" ? "Waiting for the PIN" : "Last prompt not completed"}
                    {c.lastPayment.receipt ? ` · receipt ${c.lastPayment.receipt}` : ""}
                  </span>
                </>
              ) : null}
            </div>
          </div>
          <JobsTable jobs={c.jobs} crew={false} />
        </div>

        {book && (
          <div className="stack g-14 side-panel">
            {c.due > 0 && (
              <div className="card stack g-10">
                <div className="strong">Pay for the crew</div>
                <p className="small muted">One M-Pesa prompt for {plural(c.counts.unpaid, "worker")}. The money is held until you approve each worker's work.</p>
                <Button variant="primary" block onClick={() => setPay(true)}>
                  Pay {kes(c.due)}
                </Button>
              </div>
            )}
            {c.counts.finished > 0 && (
              <div className="card stack g-10">
                <div className="strong">Approve finished work</div>
                <p className="small muted">{plural(c.counts.finished, "worker has", "workers have")} marked the job complete. Approving releases their pay. To query one worker, open their booking instead.</p>
                <Button variant="primary" block onClick={() => setConfirm("approve")}>
                  Approve {c.counts.finished === 1 ? "1 worker" : `all ${c.counts.finished}`}
                </Button>
              </div>
            )}
            {cancellable > 0 && (
              <div className="card stack g-10">
                <div className="strong">Cancel</div>
                <p className="small muted">Cancels every worker not yet accepted, free and with a full refund. Workers already on the job are cancelled one by one, where fees may apply.</p>
                <Button variant="danger" block onClick={() => setConfirm("cancel")}>
                  Cancel {plural(cancellable, "worker")}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <PaymentSheet
        open={pay}
        onClose={() => {
          setPay(false);
          void after();
        }}
        title={`Pay for ${c.ref}`}
        amount={c.due}
        summary={
          <p className="small muted">
            {plural(c.counts.unpaid, "worker")} × {c.service}, held in escrow until you approve the work.
          </p>
        }
        start={(phone) => emp.post<Started>(`/crews/${c.id}/pay`, { phone })}
        onPaid={() => void after()}
        doneLabel="Back to the crew"
      />
      <ConfirmSheet
        open={confirm === "cancel"}
        title={`Cancel ${c.ref}?`}
        body={`${plural(cancellable, "worker")} not yet accepted will be cancelled at no charge${c.counts.scheduled + c.counts.looking ? ", and what you paid for them is refunded to the M-Pesa number that paid" : ""}.`}
        reasonLabel="Reason (shared with the team)"
        confirmLabel="Cancel them"
        danger
        busy={busy === "cancel"}
        onCancel={() => setConfirm(null)}
        onConfirm={(reason) =>
          void run("cancel", async () => {
            const r = await emp.post<{ cancelled: number; kept: number }>(`/crews/${c.id}/cancel`, { reason });
            setConfirm(null);
            await after();
            return r;
          }, "Cancelled")
        }
      />
      <ConfirmSheet
        open={confirm === "approve"}
        title={`Approve ${plural(c.counts.finished, "worker")}?`}
        body={
          <div className="stack g-10">
            <span>Their pay is released now. Rate the crew (optional):</span>
            <StarInput value={stars} onChange={setStars} />
          </div>
        }
        confirmLabel="Approve and pay"
        busy={busy === "approve"}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          void run("approve", async () => {
            await emp.post(`/crews/${c.id}/approve`, stars ? { stars } : {});
            setConfirm(null);
            await after();
          }, "Approved")
        }
      />
    </div>
  );
}

// ——— One booking ———

const EVENT: Record<string, string> = {
  "job.created": "Booked",
  "payment.held": "Paid and held in escrow",
  "status.searching": "Looking for a worker",
  "status.scheduled": "Scheduled",
  "status.accepted": "Worker accepted",
  "status.en_route": "On the way",
  "status.on_site": "Arrived on site",
  "status.in_progress": "Work started",
  "status.completed": "Marked complete",
  "status.closed": "Closed",
  "status.cancelled": "Cancelled",
  "status.unassigned": "No worker found yet",
  "status.expired": "Not paid in time",
  "status.disputed": "Problem raised",
  "worker.cancelled": "Worker cancelled; finding another",
  "worker.late": "Worker running late",
  "extra.requested": "Extra work requested",
  "extra.paid": "Extra approved and paid",
  "extra.declined": "Extra declined",
  "tip.paid": "Tip paid",
  "escrow.settled": "Payment released",
  "rating.added": "Rated",
  "report.raised": "Problem reported",
};
const REASONS = ["Work not finished", "Poor quality", "Damage caused", "Charged for something not done", "Worker behaviour", "Other"];
type EmpJob = ClientJob & { org: { site: { id: string; name: string } | null; crew: { id: string; ref: string; size: number } | null; bookedBy: string; poNumber: string | null } };

export function JobDetail() {
  const { id = "" } = useParams();
  const m = useMembership();
  const counts = useCounts();
  const { data, reload } = useEmp<{ job: EmpJob }>(`/jobs/${id}`, 15_000);
  const { busy, run } = useRun();
  const [stars, setStars] = useState(0);
  const [review, setReview] = useState("");
  const [extra, setExtra] = useState<string | null>(null);
  const [quote, setQuote] = useState<CancelQuote | null>(null);
  const [problem, setProblem] = useState(false);
  const [reason, setReason] = useState(REASONS[0]);
  const [details, setDetails] = useState("");
  if (!data) return <Loading />;
  const j = data.job;
  const book = canBook(m);
  const after = async () => {
    await reload();
    await counts.reload();
  };
  const x = j.extras.find((e) => e.id === extra);
  const disputeOpen = j.status === "COMPLETED" && j.disputeUntil && new Date(j.disputeUntil).getTime() > Date.now();
  return (
    <div className="stack g-20">
      <Head title={`${j.ref} · ${j.service.name}`} sub={j.org.crew ? `Part of crew ${j.org.crew.ref} (${j.org.crew.size} workers)` : undefined}>
        <StatusBadge status={j.status} />
        {j.org.crew ? (
          <Link to={`/employer/crews/${j.org.crew.id}`} className="link small">
            ← Crew {j.org.crew.ref}
          </Link>
        ) : (
          <Link to="/employer/jobs" className="link small">
            ← All bookings
          </Link>
        )}
      </Head>

      {j.workerLate && <Notice tone="warn">The worker is running late. You can cancel this booking free, or keep waiting.</Notice>}

      <div className="split">
        <div className="stack g-20">
          {j.worker && (
            <div className="card row g-12">
              <Avatar src={j.worker.photo} name={j.worker.name} />
              <span className="grow stack">
                <b>
                  {j.worker.name} {j.worker.verified && <Badge tone="green">Verified</Badge>}
                </b>
                <span className="small muted">
                  {j.worker.trade} · {j.worker.rating != null ? `${j.worker.rating} ★ (${j.worker.ratings})` : "new"} · {plural(j.worker.jobs, "job")} done
                </span>
              </span>
              {j.worker.phone && (
                <a className="btn btn-sm" href={`tel:${j.worker.phone}`}>
                  Call {prettyPhone(j.worker.phone)}
                </a>
              )}
            </div>
          )}

          <div className="card kv-grid">
            <span>Site</span>
            <span>
              {j.org.site ? <b>{j.org.site.name} · </b> : null}
              {j.address}
              {j.addressNotes ? ` · ${j.addressNotes}` : ""}
            </span>
            <span>When</span>
            <span>{j.scheduledFor ? when(j.scheduledFor) : "As soon as possible"}</span>
            <span>Work</span>
            <span>{j.description}</span>
            <span>Booked</span>
            <span>
              {dateTime(j.createdAt)} by {j.org.bookedBy}
              {j.org.poNumber ? ` · PO ${j.org.poNumber}` : ""}
            </span>
            <span>Price</span>
            <span>
              {j.priceLines.map((l) => `${l.label}${l.detail ? ` (${l.detail})` : ""} ${kes(l.amount)}`).join(" + ")} + {j.price.clientFeePct}% booking fee {kes(j.price.clientFee)} = <b>{kes(j.price.total)}</b>
              {j.price.extras > 0 && ` · extras ${kes(j.price.extras)}`}
              {j.price.tip > 0 && ` · tip ${kes(j.price.tip)}`}
            </span>
            <span>Payment</span>
            <span>
              {kes(j.price.paid)} paid
              {j.payments
                .filter((p) => p.status === "SUCCESS" && p.receipt)
                .map((p) => ` · ${p.receipt}`)
                .join("")}
              {j.refund ? ` · ${kes(j.refund.amount)} refund ${j.refund.status === "PAID" ? "sent" : "on its way"}` : ""}
              {j.invoiceUrl ? (
                <>
                  {" · "}
                  <a href={j.invoiceUrl} className="link" target="_blank" rel="noreferrer">
                    Invoice
                  </a>
                </>
              ) : null}
            </span>
          </div>

          {j.extras.length > 0 && (
            <Card title="Extra requests" sub="Asked for on site, with a photo">
              <div className="feed">
                {j.extras.map((e) => (
                  <div key={e.id} className="feed-row">
                    <span className={`sev-dot ${e.status === "PENDING" ? "bad" : ""}`} />
                    <span className="grow">
                      {e.reason}
                      <small>
                        {" "}
                        · {kes(e.total)} incl. fee · {e.status.toLowerCase().replace("_", " ")}
                        {e.photo ? (
                          <>
                            {" · "}
                            <a href={e.photo} target="_blank" rel="noreferrer" className="link">
                              photo
                            </a>
                          </>
                        ) : null}
                      </small>
                    </span>
                    {e.status === "PENDING" && book && (
                      <span className="row g-6">
                        <Button size="sm" variant="ghost" loading={busy === `decline-${e.id}`} onClick={() => void run(`decline-${e.id}`, () => emp.post(`/jobs/${j.id}/extras/${e.id}`, { approve: false }).then(after), "Declined")}>
                          Decline
                        </Button>
                        <Button size="sm" variant="primary" onClick={() => setExtra(e.id)}>
                          Approve
                        </Button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {j.photos.length > 0 && (
            <div className="docs">
              {j.photos.map((p, i) => (
                <div className="doc" key={i}>
                  <a href={p.url} target="_blank" rel="noreferrer">
                    <img src={p.url} alt={p.kind} style={{ height: 160 }} />
                  </a>
                  <div className="cap">{p.kind === "completion" ? "Finished work" : p.kind === "request" ? "Before" : p.kind}</div>
                </div>
              ))}
            </div>
          )}

          {j.dispute && (
            <div className="card stack g-6">
              <div className="strong">Problem raised: {j.dispute.reason}</div>
              <p className="small">{j.dispute.details}</p>
              <p className="small muted">{j.dispute.decision ? `Decided: ${j.dispute.decision}${j.dispute.note ? ` · ${j.dispute.note}` : ""}` : "Payment is frozen while the team reviews it. We aim to decide within 3 business days."}</p>
            </div>
          )}

          <Card title="Timeline">
            <div className="feed">
              {j.timeline.map((e, i) => (
                <div key={i} className="feed-row">
                  <span className="grow">{EVENT[e.kind] ?? e.kind}</span>
                  <time>{dateTime(e.at)}</time>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {book && (
          <div className="stack g-14 side-panel">
            {j.status === "COMPLETED" && (
              <div className="card stack g-10">
                <div className="strong">Approve the work</div>
                <p className="small muted">Releases {j.worker?.shortName ?? "the worker"}'s pay.{j.autoReleaseAt ? ` Pays out by itself ${until(j.autoReleaseAt)}.` : ""}</p>
                <StarInput value={stars} onChange={setStars} />
                <Textarea label="Review (optional)" value={review} onChange={(e) => setReview(e.target.value)} maxLength={1000} rows={2} />
                <Button
                  variant="primary"
                  block
                  loading={busy === "approve"}
                  onClick={() => void run("approve", () => emp.post(`/jobs/${j.id}/approve`, { ...(stars ? { stars } : {}), review }).then(after), "Approved")}
                >
                  Approve and pay
                </Button>
                {disputeOpen && (
                  <button className="link small" onClick={() => setProblem(true)}>
                    Something wrong? Report a problem
                  </button>
                )}
              </div>
            )}
            {j.status === "CLOSED" && j.outcome !== "cancelled" && j.worker && !j.myRating && (
              <div className="card stack g-10">
                <div className="strong">Rate {j.worker.shortName}</div>
                <StarInput value={stars} onChange={setStars} />
                <Button block disabled={!stars} loading={busy === "rate"} onClick={() => void run("rate", () => emp.post(`/jobs/${j.id}/rate`, { stars, review }).then(after), "Thanks")}>
                  Save rating
                </Button>
              </div>
            )}
            {j.myRating && (
              <div className="card stack g-6">
                <div className="strong">Your rating</div>
                <Stars value={j.myRating.stars} />
                {j.myRating.review ? <p className="small muted">{j.myRating.review}</p> : null}
              </div>
            )}
            {j.cancel.allowed && (
              <div className="card stack g-10">
                <div className="strong">Cancel this booking</div>
                <p className="small muted">{j.cancel.fee > 0 ? `A ${kes(j.cancel.fee)} fee goes to the worker; the rest is refunded.` : "Free right now, with a full refund."}</p>
                <Button
                  variant="danger"
                  block
                  loading={busy === "quote"}
                  onClick={() => void run("quote", async () => setQuote((await emp.get<{ quote: CancelQuote }>(`/jobs/${j.id}/cancel-quote`)).quote))}
                >
                  Cancel booking
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {x && (
        <PaymentSheet
          open={Boolean(extra)}
          onClose={() => {
            setExtra(null);
            void after();
          }}
          title="Approve extra work"
          amount={x.total}
          summary={
            <p className="small muted">
              {x.reason} · {kes(x.amount)} + {kes(x.fee)} booking fee
            </p>
          }
          start={(phone) => emp.post<{ payment: Started }>(`/jobs/${j.id}/extras/${x.id}`, { approve: true, phone }).then((r) => r.payment)}
          onPaid={() => void after()}
          doneLabel="Back to the booking"
        />
      )}
      <ConfirmSheet
        open={Boolean(quote)}
        title={`Cancel ${j.ref}?`}
        body={
          quote && (
            <div className="stack g-6">
              <span>{quote.rule}</span>
              <span>
                <b>Fee {kes(quote.fee)}</b> · refund {kes(quote.refund)} to the number that paid
              </span>
            </div>
          )
        }
        reasonLabel="Reason"
        confirmLabel={quote?.fee ? `Cancel and pay ${kes(quote.fee)}` : "Cancel booking"}
        danger
        busy={busy === "cancel"}
        onCancel={() => setQuote(null)}
        onConfirm={(r) =>
          void run("cancel", async () => {
            await emp.post(`/jobs/${j.id}/cancel`, { reason: r, expectedFee: quote!.fee });
            setQuote(null);
            await after();
          }, "Cancelled")
        }
      />
      <Sheet open={problem} onClose={() => setProblem(false)} title="Report a problem">
        <div className="stack g-14">
          <p className="small muted">Payment to the worker is frozen while our team reviews it. We aim to decide within 3 business days.</p>
          <Select label="What went wrong" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
          <Textarea label="Details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} rows={4} />
          <Button
            variant="danger"
            block
            disabled={details.trim().length < 10}
            loading={busy === "dispute"}
            onClick={() =>
              void run("dispute", async () => {
                await emp.post(`/jobs/${j.id}/dispute`, { reason, details });
                setProblem(false);
                await after();
              }, "Sent to the team")
            }
          >
            Send to the team
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

// ——— Sites ———

type SiteForm = { id?: string; name: string; address: PickedAddress | null; notes: string };

export function Sites() {
  const m = useMembership();
  const nav = useNavigate();
  const { data, reload } = useEmp<{ sites: Site[] }>("/sites");
  const { busy, run } = useRun();
  const [form, setForm] = useState<SiteForm | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const book = canBook(m);
  const save = () =>
    void run(
      "save",
      async () => {
        setErr(null);
        if (!form!.address) throw new Error("Choose the site address");
        const body = { name: form!.name, address: form!.address.label, lat: form!.address.lat, lng: form!.address.lng, notes: form!.notes };
        try {
          if (form!.id) await emp.patch(`/sites/${form!.id}`, body);
          else await emp.post("/sites", body);
        } catch (e) {
          setErr(errorMessage(e));
          throw e;
        }
        setForm(null);
        await reload();
      },
      "Site saved",
    );
  const list = (data?.sites ?? []).filter((s) => showArchived || !s.archived);
  const archived = (data?.sites ?? []).filter((s) => s.archived).length;
  return (
    <div className="stack g-16">
      <Head title="Sites" sub="Where your crews work. Save a site once and book straight to it.">
        {archived > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "Hide archived" : `Show archived (${archived})`}
          </Button>
        )}
        {book && (
          <Button size="sm" variant="primary" icon={<Plus />} onClick={() => setForm({ name: "", address: null, notes: "" })}>
            Add a site
          </Button>
        )}
      </Head>
      {!data ? (
        <Loading />
      ) : !list.length ? (
        <Notice icon={<MapPin />}>No sites yet. Add the places your crews work: a building site, a yard, an estate.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Site</th>
                <th className="num">Open</th>
                <th className="num">Bookings</th>
                <th className="num">Spent</th>
                <th>Last booking</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="strong">
                      {s.name} {s.archived && <Badge>Archived</Badge>}
                    </div>
                    <div className="tiny muted">
                      {s.address}
                      {s.notes ? ` · ${s.notes}` : ""}
                    </div>
                  </td>
                  <td className="num">{s.open}</td>
                  <td className="num">{s.jobs}</td>
                  <td className="num">{kes(s.net)}</td>
                  <td className="small muted">{s.lastAt ? ago(s.lastAt) : "—"}</td>
                  <td>
                    <span className="row g-6 end">
                      <Button size="sm" variant="ghost" onClick={() => nav(`/employer/jobs?tab=&site=${s.id}`)}>
                        Bookings
                      </Button>
                      {book && !s.archived && (
                        <>
                          <Button size="sm" variant="ghost" icon={<Pencil />} aria-label={`Edit ${s.name}`} onClick={() => setForm({ id: s.id, name: s.name, address: { label: s.address, lat: s.lat, lng: s.lng }, notes: s.notes })} />
                          <Link to={`/employer/book?site=${s.id}`} className="btn btn-sm">
                            Book here
                          </Link>
                        </>
                      )}
                      {book && (
                        <Button size="sm" variant="ghost" loading={busy === `arch-${s.id}`} onClick={() => void run(`arch-${s.id}`, () => emp.patch(`/sites/${s.id}`, { archived: !s.archived }).then(reload), s.archived ? "Restored" : "Archived")}>
                          {s.archived ? "Restore" : "Archive"}
                        </Button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Sheet open={Boolean(form)} onClose={() => setForm(null)} title={form?.id ? "Edit site" : "Add a site"} wide>
        {form && (
          <div className="stack g-14">
            <Input label="Site name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Kilimani Heights, Block B" autoFocus />
            <div className="stack g-6">
              <span className="label">Address</span>
              <AddressPicker value={form.address} onChange={(a) => setForm({ ...form, address: a })} scope="kenya" />
            </div>
            <Input label="Access notes (optional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Gate B, ask for the foreman" hint="Given to every worker booked here." />
            {err && <Notice tone="error">{err}</Notice>}
            <Button variant="primary" block loading={busy === "save"} disabled={form.name.trim().length < 2 || !form.address} onClick={save}>
              Save site
            </Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}

// ——— Workers ———

type WorkerRow = { id: string; name: string; trade: string | null; jobs: number; done: number; lastAt: string | null; stars: number | null; billed: number; sites: number };

export function Workers() {
  const { data } = useEmp<{ workers: WorkerRow[] }>("/workers");
  const [q, setQ] = useState("");
  const list = useMemo(() => (data?.workers ?? []).filter((w) => `${w.name} ${w.trade ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())), [data, q]);
  return (
    <div className="stack g-16">
      <Head title="Workers" sub="Everyone who has worked for the company, with the ratings your team gave.">
        <div className="head-search">
          <Input placeholder="Search name or trade" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search workers" />
        </div>
      </Head>
      {!data ? (
        <Loading />
      ) : !list.length ? (
        <Notice icon={<HardHat />}>{q ? "Nobody matches." : "Workers appear here once they accept one of your bookings."}</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Worker</th>
                <th className="num">Jobs</th>
                <th>Your rating</th>
                <th className="num">Sites</th>
                <th className="num">Labour billed</th>
                <th>Last worked</th>
              </tr>
            </thead>
            <tbody>
              {list.map((w) => (
                <tr key={w.id}>
                  <td>
                    <div className="strong">{w.name}</div>
                    <div className="tiny muted">{w.trade ?? "—"}</div>
                  </td>
                  <td className="num">
                    {w.done}
                    {w.jobs !== w.done ? <span className="muted"> / {w.jobs}</span> : null}
                  </td>
                  <td>{w.stars != null ? <span className="row g-4">{w.stars} <Star size={14} className="amber" /></span> : <span className="muted small">Not rated</span>}</td>
                  <td className="num">{w.sites}</td>
                  <td className="num">{kes(w.billed)}</td>
                  <td className="small muted">{w.lastAt ? ago(w.lastAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ——— Spending ———

type SpendRow = { id: string; ref: string; crew: string | null; at: string; site: string | null; trade: string; service: string; worker: string | null; status: string; outcome: string | null; labour: number; fee: number; extras: number; tip: number; refund: number; net: number; poNumber: string | null; bookedBy: string; receipt: string | null };
type Spend = {
  month: string;
  totals: { jobs: number; labour: number; fees: number; extras: number; tips: number; refunds: number; net: number };
  bySite: { name: string; jobs: number; net: number }[];
  byTrade: { name: string; jobs: number; net: number }[];
  series: { month: string; net: number }[];
  rows: SpendRow[];
};

function Breakdown({ title, rows }: { title: string; rows: { name: string; jobs: number; net: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.net));
  return (
    <Card title={title}>
      {rows.length ? (
        <div className="bars-list">
          {rows.map((r) => (
            <div key={r.name} className="bar-row">
              <span className="grow">
                <b>{r.name}</b>
                <small>{plural(r.jobs, "booking")}</small>
              </span>
              <span className="num strong">{kes(r.net)}</span>
              <span className="hbar" aria-hidden="true">
                <i style={{ width: `${(Math.max(0, r.net) / max) * 100}%` }} />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="small muted">Nothing this month.</p>
      )}
    </Card>
  );
}

export function Spending() {
  const m = useMembership();
  const [params, setParams] = useSearchParams();
  const month = params.get("month") ?? "";
  const { data } = useEmp<Spend>(`/spending${month ? `?month=${month}` : ""}`);
  const { busy, run } = useRun();
  if (!data) return <Loading />;
  const t = data.totals;
  const months = [...data.series].reverse().map((s) => s.month);
  return (
    <div className="stack g-16 statement">
      <Head title="Spending and statements" sub={`${m.employer.name}${m.employer.kraPin ? ` · KRA PIN ${m.employer.kraPin}` : ""} · ${monthName(data.month)}`}>
        <Select aria-label="Month" value={data.month} onChange={(e) => setParams({ month: e.target.value }, { replace: true })}>
          {months.map((mo) => (
            <option key={mo} value={mo}>
              {monthName(mo)}
            </option>
          ))}
        </Select>
        <Button size="sm" icon={<Download />} loading={busy === "csv"} onClick={() => void run("csv", () => downloadCsv(`/spending?month=${data.month}&format=csv`, `mjengo-${data.month}.csv`))}>
          CSV
        </Button>
        <Button size="sm" icon={<Printer />} onClick={() => window.print()}>
          Print
        </Button>
      </Head>

      <div className="kpis four">
        <div className="kpi hero">
          <span className="k">Spent in {monthName(data.month, true)}</span>
          <span className="v">{kes(t.net)}</span>
          <span className="d">{plural(t.jobs, "paid booking")} · after refunds</span>
        </div>
        <div className="kpi">
          <span className="k">Labour</span>
          <span className="v">{kes(t.labour)}</span>
          <span className="d">what the work itself cost</span>
        </div>
        <div className="kpi">
          <span className="k">Booking fees</span>
          <span className="v">{kes(t.fees)}</span>
          <span className="d">the 9% service fee on each booking</span>
        </div>
        <div className="kpi">
          <span className="k">Extras and tips</span>
          <span className="v">{kes(t.extras + t.tips)}</span>
          <span className="d">{t.refunds ? `${kes(t.refunds)} refunded` : "no refunds"}</span>
        </div>
      </div>

      <div className="dash-grid">
        <MonthBars title="Last 12 months" sub="Paid in, less refunds" series={data.series} />
        <Breakdown title="By site" rows={data.bySite} />
      </div>
      <div className="dash-grid">
        <Breakdown title="By trade" rows={data.byTrade} />
        <Card title="About these figures">
          <p className="small muted">
            Bookings are counted in the month they were made (Nairobi time). Spent is everything paid in by M-Pesa for the booking, its extras and tips, less refunds. Each worker's job has its own invoice; the CSV lists every one with its M-Pesa receipt for your accounts.
          </p>
        </Card>
      </div>

      {data.rows.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Booking</th>
                <th>Site</th>
                <th>Worker</th>
                <th className="num">Labour</th>
                <th className="num">Fee</th>
                <th className="num">Extras</th>
                <th className="num">Refunded</th>
                <th className="num">Spent</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link to={`/employer/jobs/${r.id}`} className="strong link">
                      {r.ref}
                    </Link>
                    <div className="tiny muted">
                      {dateTime(r.at)} · {r.service}
                      {r.poNumber ? ` · PO ${r.poNumber}` : ""}
                    </div>
                  </td>
                  <td>{r.site ?? <span className="muted">—</span>}</td>
                  <td>{r.worker ?? <span className="muted">—</span>}</td>
                  <td className="num">{kes(r.labour)}</td>
                  <td className="num">{kes(r.fee)}</td>
                  <td className="num">{kes(r.extras + r.tip)}</td>
                  <td className="num">{r.refund ? kes(r.refund) : "—"}</td>
                  <td className="num strong">{kes(r.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Notice>No paid bookings in {monthName(data.month)}.</Notice>
      )}
    </div>
  );
}

// ——— Team ———

type Member = { id: string; phone: string; role: Role; name: string | null; joined: boolean; joinedAt: string | null; invitedAt: string; invitedBy: string | null; crewsBooked: number; you: boolean };
const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, including the team and company details",
  manager: "Books, pays, approves and cancels; manages sites",
  viewer: "Sees bookings, workers and spending; can't change anything",
};

export function Team() {
  const m = useMembership();
  const nav = useNavigate();
  const { data, reload } = useEmp<{ team: Member[] }>("/team");
  const { busy, run } = useRun();
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>("manager");
  const [err, setErr] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const owner = isOwner(m);
  // The company always keeps one joined owner: that person can hand over first, then leave.
  const lastOwner = (data?.team.filter((p) => p.role === "owner" && p.joined).length ?? 0) <= 1;
  return (
    <div className="stack g-16">
      <Head title="Team and roles" sub="People sign in to the app with their own phone number; add them here and they join when they next sign in.">
        {owner && (
          <Button size="sm" variant="primary" icon={<UserPlus />} onClick={() => (setAdding(true), setPhone(""), setErr(null))}>
            Add a person
          </Button>
        )}
      </Head>
      <div className="role-key">
        {(Object.keys(ROLE_HELP) as Role[]).map((r) => (
          <div key={r}>
            <b>{r[0].toUpperCase() + r.slice(1)}</b>
            <span>{ROLE_HELP[r]}</span>
          </div>
        ))}
      </div>
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Status</th>
                <th className="num">Crews booked</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.team.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div className="strong">
                      {p.name ?? "Not signed in yet"} {p.you && <Badge>You</Badge>}
                    </div>
                    <div className="tiny muted">{prettyPhone(p.phone)}</div>
                  </td>
                  <td>
                    {owner && !p.you ? (
                      <Select aria-label={`Role for ${p.name ?? p.phone}`} value={p.role} onChange={(e) => void run(`role-${p.id}`, () => emp.patch(`/team/${p.id}`, { role: e.target.value }).then(reload), "Role changed")}>
                        <option value="owner">Owner</option>
                        <option value="manager">Manager</option>
                        <option value="viewer">Viewer</option>
                      </Select>
                    ) : (
                      <span className="small">{p.role[0].toUpperCase() + p.role.slice(1)}</span>
                    )}
                  </td>
                  <td className="small">{p.joined ? <span className="green">Joined {p.joinedAt ? ago(p.joinedAt) : ""}</span> : <span className="amber">Added {ago(p.invitedAt)}{p.invitedBy ? ` by ${p.invitedBy}` : ""}</span>}</td>
                  <td className="num">{p.crewsBooked}</td>
                  <td>
                    {(owner || p.you) && !(p.you && p.role === "owner" && lastOwner) && (
                      <Button size="sm" variant="ghost" onClick={() => setRemoving(p)}>
                        {p.you ? "Leave" : p.joined ? "Remove" : "Withdraw"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a person">
        <div className="stack g-14">
          <PhoneInput label="Their phone number" value={phone} onChange={setPhone} autoFocus hint="We text them a link. They sign in with this number to join." />
          <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} hint={ROLE_HELP[role]}>
            <option value="manager">Manager</option>
            <option value="viewer">Viewer</option>
            <option value="owner">Owner</option>
          </Select>
          {err && <Notice tone="error">{err}</Notice>}
          <Button
            variant="primary"
            block
            disabled={!validPhone(phone)}
            loading={busy === "add"}
            onClick={() =>
              void run(
                "add",
                async () => {
                  setErr(null);
                  try {
                    await emp.post("/team", { phone, role });
                  } catch (e) {
                    setErr(errorMessage(e));
                    throw e;
                  }
                  setAdding(false);
                  await reload();
                },
                "Added. We've texted them.",
              )
            }
          >
            Add and send the link
          </Button>
        </div>
      </Sheet>
      <ConfirmSheet
        open={Boolean(removing)}
        title={removing?.you ? `Leave ${m.employer.name}?` : `Remove ${removing?.name ?? prettyPhone(removing?.phone)}?`}
        body={removing?.you ? "You'll lose access to the dashboard. Bookings you made stay with the company." : "They lose access to the dashboard straight away. Bookings they made stay with the company."}
        confirmLabel={removing?.you ? "Leave" : "Remove"}
        danger
        busy={busy === "remove"}
        onCancel={() => setRemoving(null)}
        onConfirm={() =>
          void run("remove", async () => {
            const self = removing!.you;
            await emp.del(`/team/${removing!.id}`);
            setRemoving(null);
            if (self) {
              await m.reload();
              nav("/employer");
            } else await reload();
          })
        }
      />
    </div>
  );
}

// ——— Company details ———

export function CompanyPage() {
  const m = useMembership();
  const owner = isOwner(m);
  const { busy, run } = useRun();
  const [f, setF] = useState({ name: m.employer.name, kraPin: m.employer.kraPin ?? "", billingEmail: m.employer.billingEmail ?? "" });
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack g-16 narrow">
      <Head title="Company details" sub={`On Mjengo O'clock since ${dateTime(m.employer.createdAt)}`} />
      {m.employer.status !== "active" && <Notice tone="warn">This account is paused. Contact support to restore it.</Notice>}
      <div className="card stack g-14">
        <Input label="Company name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!owner} />
        <Input label="KRA PIN" value={f.kraPin} onChange={(e) => setF({ ...f, kraPin: e.target.value })} disabled={!owner} placeholder="P051234567X" hint="Printed on your statements." />
        <Input label="Accounts email" type="email" value={f.billingEmail} onChange={(e) => setF({ ...f, billingEmail: e.target.value })} disabled={!owner} />
        {err && <Notice tone="error">{err}</Notice>}
        {owner ? (
          <Button
            variant="ink"
            loading={busy === "save"}
            onClick={() =>
              void run(
                "save",
                async () => {
                  setErr(null);
                  try {
                    await emp.patch("/", f);
                  } catch (e) {
                    setErr(errorMessage(e));
                    throw e;
                  }
                  await m.reload();
                },
                "Saved",
              )
            }
          >
            Save
          </Button>
        ) : (
          <p className="small muted">Only an owner can change these.</p>
        )}
      </div>
      <Card title="How payment works">
        <ul className="emp-points">
          <li>
            <Wallet /> Each crew is paid upfront with one M-Pesa prompt, up to KES 250,000 a payment.
          </li>
          <li>
            <Clock /> The money is held in escrow and released to each worker when you approve their work, or by itself 24 hours after they finish.
          </li>
          <li>
            <AlertTriangle /> A problem reported within 24 hours freezes that worker's payment until our team decides.
          </li>
          <li>
            <CircleCheck /> Cancelling before a worker accepts is free; refunds go back to the M-Pesa number that paid.
          </li>
        </ul>
      </Card>
    </div>
  );
}

