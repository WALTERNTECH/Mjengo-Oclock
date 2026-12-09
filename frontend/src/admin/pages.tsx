import { CircleCheck, Download, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { Badge, Button, Input, Notice, Segmented, Select, Sheet, Skeleton, Stars, StatusBadge, Textarea } from "../components/ui";
import { useToast } from "../context/toast";
import { ago, dateTime, kes, prettyPhone, STATUS_LABEL } from "../lib/format";
import type { JobStatus } from "../types";
import type { AdminMe } from "./Admin";
import { adminApi, download, useAdmin } from "./api";
import { Card, ConfirmSheet, Delta, Head, Loading, Spark, Tabs, useRun } from "../console/kit";

type Row = Record<string, any>;


// ——— Overview ———

type Metric = { value: number | null; target: number; n: number; unit: string; lowerIsBetter?: boolean; median?: number | null };
const METRICS: [string, string, (m: Metric) => string, string][] = [
  ["matchRate", "Match rate", (m) => `${m.value}%`, "Bookings accepted by a worker · target 85% or higher"],
  ["timeToAccept", "Time to accept (median)", (m) => (m.value! >= 60 ? `${Math.floor(m.value! / 60)} min ${m.value! % 60} s` : `${m.value} s`), "Booking to acceptance · target under 3 minutes"],
  ["completionRate", "Completion rate", (m) => `${m.value}%`, "Accepted jobs finished and paid · target 90% or higher"],
  ["noShowRate", "Worker no-show rate", (m) => `${m.value}%`, "Accepted jobs where the worker didn't arrive · target under 3%"],
  ["disputeRate", "Dispute rate", (m) => `${m.value}%`, "Completed jobs with a dispute · target under 5%"],
  ["averageRating", "Average rating", (m) => `${m.value!.toFixed(2)} ★`, "Clients' ratings of workers · target 4.3 or higher"],
  ["repeatRate", "Repeat booking rate", (m) => `${m.value}%`, "Clients booking again within 60 days · target 30% or higher"],
  ["pageLoad", "Page load (75th percentile)", (m) => `${(m.value! / 1000).toFixed(1)} s`, "Phones on 3G/4G · target under 3 seconds"],
];

function onTarget(m: Metric) {
  if (m.value == null) return null;
  return m.lowerIsBetter ? m.value < m.target : m.value >= m.target;
}

type Dash = {
  money: Row;
  counts: Row;
  series: { day: string; bookings: number; revenue: number }[];
  trades: { id: string; name: string; approved: number; available: number; busy: number; waiting: number }[];
  topWorkers: { id: string; full_name: string; trade: string; jobs: number; earned: number; rating: number | null }[];
  activity: { kind: string; actor_type: string; created_at: string; job_id: string; ref: string; service_name: string }[];
  alerts: { id: string; kind: string; title: string; created_at: string; job_id: string | null; ref: string | null }[];
  metrics: Record<string, Metric>;
  drivers: Row;
};

const ACTIVITY: Record<string, string> = {
  "payment.held": "Booking paid and held",
  "status.searching": "Looking for a worker",
  "status.scheduled": "Scheduled",
  "status.unassigned": "No worker accepted in time",
  "status.accepted": "Worker accepted",
  "status.en_route": "Worker on the way",
  "status.on_site": "Worker arrived",
  "status.in_progress": "Work started",
  "status.completed": "Work finished",
  "status.disputed": "Dispute raised",
  "status.closed": "Closed and paid out",
  "status.cancelled": "Cancelled",
  "status.expired": "Not paid in time",
  "extra.requested": "Extra work requested",
  "report.raised": "Problem reported",
  "escrow.settled": "Escrow settled",
};

export function Overview({ me }: { me: AdminMe }) {
  const [days, setDays] = useState("30");
  const { data, reload, loading } = useAdmin<Dash>(`/overview?days=${days}`);
  useEffect(() => {
    const t = setInterval(() => void reload(), 30_000);
    return () => clearInterval(t);
  }, [reload]);
  if (!data) return <Loading />;
  const c = data.counts;
  const m = data.money;
  const hour = Number(new Date().toLocaleString("en-KE", { hour: "numeric", hour12: false, timeZone: "Africa/Nairobi" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const sandbox = data.drivers.payments === "simulated" || data.drivers.sms === "log";

  // Queues that need a person, most serious first; only the ones with something in them.
  const attention = [
    { show: c.q_emergencies > 0, n: c.q_emergencies, label: c.q_emergencies === 1 ? "Emergency report" : "Emergency reports", to: "/admin/reports", tone: "bad" },
    { show: c.q_unassigned > 0, n: c.q_unassigned, label: c.q_unassigned === 1 ? "Booking with no worker" : "Bookings with no worker", to: "/admin/unassigned", tone: "bad" },
    { show: c.q_late > 0, n: c.q_late, label: c.q_late === 1 ? "Worker running late" : "Workers running late", to: "/admin/jobs?status=late", tone: "bad" },
    { show: c.q_disputes > 0, n: c.q_disputes, label: c.q_disputes === 1 ? "Open dispute" : "Open disputes", to: "/admin/disputes", tone: "wait" },
    { show: c.q_reports - c.q_emergencies > 0, n: c.q_reports - c.q_emergencies, label: "Problem reports", to: "/admin/reports", tone: "wait" },
    { show: c.q_applications > 0, n: c.q_applications, label: c.q_applications === 1 ? "Worker to approve" : "Workers to approve", to: "/admin/approvals", tone: "wait" },
    { show: c.q_payouts > 0, n: c.q_payouts, label: `Payouts to send · ${kes(m.payouts_waiting_kes)}`, to: "/admin/payouts", tone: "wait" },
    { show: c.q_probation > 0, n: c.q_probation, label: "Probation jobs to review", to: "/admin/jobs?status=probation", tone: "wait" },
    { show: c.q_flagged > 0, n: c.q_flagged, label: c.q_flagged === 1 ? "Flagged worker" : "Flagged workers", to: "/admin/workers?status=flagged", tone: "wait" },
    { show: c.q_suspended > 0, n: c.q_suspended, label: "Suspended, pending review", to: "/admin/workers?status=suspended", tone: "info" },
  ].filter((t) => t.show);

  const last14 = data.series.slice(-14);
  const onlinePct = c.workers ? Math.round((c.workers_online / c.workers) * 100) : 0;
  const topMax = Math.max(1, ...data.topWorkers.map((w) => w.jobs));

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h1>
            {greeting}, {me.name.split(" ")[0]}
          </h1>
          <p>
            <span className="live-dot" />
            {new Date().toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Nairobi" })} · updated {new Date().toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" })}
          </p>
        </div>
        <Button size="sm" icon={<RefreshCw />} loading={loading} onClick={() => void reload()} aria-label="Refresh">
          <span className="t">Refresh</span>
        </Button>
      </div>

      {sandbox && (
        <Notice tone="warn">
          Test mode: {data.drivers.payments === "simulated" ? "M-Pesa is simulated, so no money moves. " : ""}
          {data.drivers.sms === "log" ? `SMS isn't connected; messages are only logged${data.drivers.otpOnScreen ? " and sign-in codes show on screen" : ""}. ` : ""}
          Payouts: {data.drivers.payouts ?? "sent by hand"}. Maps: {data.drivers.maps}.
        </Notice>
      )}

      <div className="section-label">Needs attention</div>
      {attention.length ? (
        <div className="attn">
          {attention.map((t) => (
            <Link key={t.label} to={t.to} className={t.tone}>
              <b>{t.n}</b>
              <span className="l">{t.label}</span>
            </Link>
          ))}
        </div>
      ) : (
        <div className="all-clear">
          <span className="ic">
            <CircleCheck />
          </span>
          <span>
            <b>All clear.</b> No emergencies, unassigned bookings, late workers, disputes, approvals or payouts waiting.
          </span>
        </div>
      )}

      <div className="section-label">Today</div>
      <div className="kpis">
        <div className="kpi hero">
          <span className="k">Bookings confirmed</span>
          <span className="v">{c.bookings_today}</span>
          <span className="d">
            <Delta now={c.bookings_today} prev={c.bookings_yesterday} label={`vs ${c.bookings_yesterday} yesterday`} />
          </span>
          <Spark values={last14.map((s) => s.bookings)} />
        </div>
        <div className="kpi">
          <span className="k">Platform revenue</span>
          <span className="v">{kes(m.revenue_today)}</span>
          <span className="d">
            <Delta now={m.revenue_today} prev={m.revenue_yesterday} label="vs yesterday" />
          </span>
        </div>
        <Link to="/admin/jobs?status=active" className="kpi">
          <span className="k">Jobs in progress</span>
          <span className="v">{c.active_jobs}</span>
          <span className="d">
            {c.searching} looking for a worker · {c.awaiting_approval} awaiting approval · {c.completed_today} done today
          </span>
        </Link>
        <Link to="/admin/workers?status=approved" className="kpi">
          <span className="k">Workers available</span>
          <span className="v">
            {c.workers_online}
            <span className="of"> / {c.workers}</span>
          </span>
          <div className="meter" aria-label={`${onlinePct}% available`}>
            <i style={{ width: `${onlinePct}%` }} />
          </div>
          <span className="d">approved workers on duty now</span>
        </Link>
      </div>

      <div className="section-label">Money</div>
      <div className="kpis four">
        <div className="kpi">
          <span className="k">Held in escrow</span>
          <span className="v">{kes(m.in_escrow)}</span>
          <span className="d">{m.frozen ? `${kes(m.frozen)} frozen by disputes` : "none frozen by disputes"}</span>
        </div>
        <Link to="/admin/payouts" className="kpi">
          <span className="k">Payouts to send</span>
          <span className="v">{kes(m.payouts_waiting_kes)}</span>
          <span className="d">
            {c.q_payouts} waiting · {kes(m.paid_out_today)} paid today
          </span>
        </Link>
        <div className="kpi">
          <span className="k">Platform revenue, 30 days</span>
          <span className="v">{kes(m.revenue_30)}</span>
          <span className="d">from {kes(m.gmv_30)} of work paid out</span>
        </div>
        <div className="kpi">
          <span className="k">Clients</span>
          <span className="v">{c.clients}</span>
          <span className="d">{c.workers} approved workers</span>
        </div>
      </div>

      <div className="dash-grid">
        <BookingsChart series={data.series} />
        <Card title="Unseen alerts" sub={c.alerts ? `${c.alerts} waiting` : "Nothing new"} action={<Link to="/admin/alerts" className="link small">All alerts</Link>}>
          {data.alerts.length ? (
            <div className="feed">
              {data.alerts.map((a) => (
                <Link key={a.id} to={a.job_id ? `/admin/jobs/${a.job_id}` : "/admin/alerts"} className="feed-row">
                  <span className={`sev-dot ${a.kind === "emergency" || a.kind === "unassigned" ? "bad" : "wait"}`} />
                  <span className="grow">{a.title}</span>
                  <time>{ago(a.created_at)}</time>
                </Link>
              ))}
            </div>
          ) : (
            <p className="small muted">No unseen alerts.</p>
          )}
        </Card>
      </div>

      <div className="dash-grid">
        <Card title="Workers by trade" sub={`${c.workers_online} of ${c.workers} available`} action={<Link to="/admin/workers" className="link small">Workers</Link>}>
          <div className="table-wrap plain">
            <table className="data">
              <thead>
                <tr>
                  <th>Trade</th>
                  <th className="num">Approved</th>
                  <th className="num">Available</th>
                  <th className="num">On a job</th>
                  <th className="num">Jobs waiting</th>
                </tr>
              </thead>
              <tbody>
                {data.trades.map((t) => (
                  <tr key={t.id}>
                    <td>{t.name}</td>
                    <td className="num">{t.approved}</td>
                    <td className="num">{t.available}</td>
                    <td className="num">{t.busy}</td>
                    <td className={`num ${t.waiting && !t.available ? "red strong" : ""}`}>{t.waiting}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Top workers" sub="Last 30 days">
          {data.topWorkers.length ? (
            <div className="bars-list">
              {data.topWorkers.map((w) => (
                <Link key={w.id} to={`/admin/workers/${w.id}`} className="bar-row">
                  <span className="grow">
                    <b>{w.full_name}</b>
                    <small>
                      {w.trade} · {w.rating != null ? `${w.rating} ★` : "no ratings yet"} · {kes(w.earned)} earned
                    </small>
                  </span>
                  <span className="num strong">{w.jobs}</span>
                  <span className="hbar" aria-hidden="true">
                    <i style={{ width: `${(w.jobs / topMax) * 100}%` }} />
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="small muted">No completed jobs in the last 30 days.</p>
          )}
        </Card>
      </div>

      <div className="section-label">
        <span>Success metrics</span>
        <Tabs value={days} onChange={setDays} label="Period" options={[["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]} />
      </div>
      <div className="tiles">
        {METRICS.map(([k, label, fmt, help]) => {
          const mm = data.metrics[k];
          const ok = onTarget(mm);
          return (
            <div key={k} className="tile" title={help}>
              <span className="label">{label}</span>
              <span className="value">{mm.value == null ? "—" : fmt(mm)}</span>
              <span className="meta">
                {ok == null ? (
                  "Not enough data yet"
                ) : ok ? (
                  <span className="status-good row g-4">
                    <CircleCheck /> On target
                  </span>
                ) : (
                  <span className="status-warn row g-4">
                    <TriangleAlert /> Off target
                  </span>
                )}
                <span>· n = {mm.n}</span>
              </span>
              <span className="tiny muted">{help}</span>
            </div>
          );
        })}
      </div>

      <Card title="Recent activity" sub="Across all jobs">
        {data.activity.length ? (
          <div className="feed">
            {data.activity.map((e, i) => (
              <Link key={i} to={`/admin/jobs/${e.job_id}`} className="feed-row">
                <span className="feed-ref">{e.ref}</span>
                <span className="grow">
                  {ACTIVITY[e.kind] ?? e.kind}
                  <small> · {e.service_name}</small>
                </span>
                <time>{ago(e.created_at)}</time>
              </Link>
            ))}
          </div>
        ) : (
          <p className="small muted">No activity yet.</p>
        )}
      </Card>
    </div>
  );
}

/** Confirmed bookings per day: one series, so the title names it and no legend is needed. */
function BookingsChart({ series }: { series: { day: string; bookings: number; revenue: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...series.map((s) => s.bookings));
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-KE", { day: "numeric", month: "short" });
  return (
    <section className="chart stack g-12">
      <div className="row between">
        <div className="stack">
          <span className="strong">Confirmed bookings per day</span>
          <span className="tiny muted">Last 30 days, Nairobi time</span>
        </div>
        <button className="link small" onClick={() => setTable((t) => !t)}>
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? (
        <div className="table-wrap" style={{ maxHeight: 260 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Day</th>
                <th className="num">Bookings</th>
                <th className="num">Platform revenue</th>
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.day}>
                  <td>{label(s.day)}</td>
                  <td className="num">{s.bookings}</td>
                  <td className="num">{kes(s.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ paddingLeft: 28 }}>
          <div className="bars" role="img" aria-label={`Bookings per day, highest ${max}`} onMouseLeave={() => setHover(null)}>
            {ticks.slice(1).map((t) => (
              <div key={t} className="grid" style={{ bottom: `${(t / top) * 100}%` }}>
                <span>{t}</span>
              </div>
            ))}
            {series.map((s, i) => (
              <div key={s.day} className="bar-slot" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${label(s.day)}: ${s.bookings} bookings`}>
                <div className="bar" style={{ height: `${(s.bookings / top) * 100}%` }} />
              </div>
            ))}
            {hover != null && (
              <div className="chart-tip" style={{ left: `${((hover + 0.5) / series.length) * 100}%`, bottom: `${(series[hover].bookings / top) * 100}%` }}>
                {label(series[hover].day)} · <b>{series[hover].bookings}</b> booking{series[hover].bookings === 1 ? "" : "s"} · {kes(series[hover].revenue)}
              </div>
            )}
          </div>
          <div className="chart-axis">
            <span>{label(series[0].day)}</span>
            <span>{label(series[Math.floor(series.length / 2)].day)}</span>
            <span>{label(series[series.length - 1].day)}</span>
          </div>
        </div>
      )}
    </section>
  );
}

export function Alerts() {
  const [all, setAll] = useState(false);
  const { data, reload } = useAdmin<{ alerts: Row[] }>(`/alerts${all ? "?all=1" : ""}`);
  const { busy, run } = useRun();
  return (
    <div className="stack g-16">
      <Head title="Alerts">
        <Tabs value={all ? "all" : "open"} onChange={(v) => setAll(v === "all")} options={[["open", "Unseen"], ["all", "All"]]} />
        <Button size="sm" loading={busy === "seen"} onClick={() => void run("seen", () => adminApi.post("/alerts/seen", {}).then(reload))}>
          Mark all seen
        </Button>
      </Head>
      {!data ? (
        <Loading />
      ) : !data.alerts.length ? (
        <Notice tone="ok">Nothing needs attention.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <tbody>
              {data.alerts.map((a) => (
                <tr key={a.id}>
                  <td style={{ width: 150 }} className="small muted">
                    {dateTime(a.created_at)}
                  </td>
                  <td>
                    <div className="strong">{a.title}</div>
                    {a.body && <div className="small muted">{a.body}</div>}
                  </td>
                  <td className="nowrap">
                    {a.job_id && (
                      <Link className="link small" to={`/admin/jobs/${a.job_id}`}>
                        {a.ref ?? "Job"}
                      </Link>
                    )}{" "}
                    {a.user_id && (
                      <Link className="link small" to={`/admin/workers/${a.user_id}`}>
                        Person
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ——— Workers ———

const WORKER_TABS: [string, string][] = [["approved", "Approved"], ["submitted", "To review"], ["more_info", "More info asked"], ["flagged", "Flagged"], ["suspended", "Suspended"], ["rejected", "Rejected"], ["", "All"]];

/** All workers with status tabs, or (locked to "submitted") the approvals queue. */
export function Workers({ lock }: { lock?: string }) {
  const [params, setParams] = useSearchParams();
  const status = lock ?? params.get("status") ?? "approved";
  const [q, setQ] = useState("");
  const nav = useNavigate();
  const { data } = useAdmin<{ workers: Row[] }>(`/workers?status=${status}&q=${encodeURIComponent(q)}`);
  return (
    <div className="stack g-16">
      <Head title={lock ? "Worker approvals" : "Workers"} sub={lock ? "Applications waiting for an ID and certificate check, oldest first." : undefined}>
        <div className="head-search">
          <Input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Head>
      {!lock && <Tabs value={status} onChange={(v) => setParams({ status: v })} options={WORKER_TABS} />}
      {!data ? (
        <Loading />
      ) : !data.workers.length ? (
        <Notice>No workers here.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th>Trade</th>
                <th>Status</th>
                <th>ID check</th>
                <th className="num">Jobs</th>
                <th className="num">Rating</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {data.workers.map((w) => (
                <tr key={w.id} className="click" onClick={() => nav(`/admin/workers/${w.id}`)}>
                  <td>
                    <div className="strong">{w.full_name || "—"}</div>
                    <div className="tiny muted">{prettyPhone(w.phone)}</div>
                  </td>
                  <td>{w.category}</td>
                  <td>
                    <Badge tone={w.status === "approved" ? "green" : w.status === "submitted" ? "amber" : w.status === "suspended" || w.status === "rejected" ? "red" : ""}>{w.status.replace("_", " ")}</Badge>
                    {w.flagged && (
                      <div className="tiny red mt-4" title={w.flag_reason}>
                        Flagged
                      </div>
                    )}
                    {w.status === "approved" && <div className="tiny muted mt-4">{w.available ? "Available" : "Off duty"}</div>}
                  </td>
                  <td className="small">{w.id_check_status.replace("_", " ")}</td>
                  <td className="num">{w.jobs_completed}</td>
                  <td className="num">{w.rating ?? "—"}</td>
                  <td className="small muted">{w.submitted_at ? dateTime(w.submitted_at) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function WorkerDetail({ me }: { me: AdminMe }) {
  const { id = "" } = useParams();
  const { data, reload } = useAdmin<{ worker: Row; ratings: Row[]; jobs: Row[] }>(`/workers/${id}`);
  const { busy, run } = useRun();
  const [reason, setReason] = useState("");
  const [idOk, setIdOk] = useState(false);
  if (!data) return <Loading />;
  const w = data.worker;
  const canDecide = ["submitted", "more_info", "rejected"].includes(w.status) && (me.role === "owner" || me.role === "admin" || me.role === "ops");
  const decide = (decision: string) =>
    void run(decision, () => adminApi.post(`/workers/${id}/decision`, { decision, reason, idVerified: idOk }).then(reload), decision === "approved" ? "Approved. They've been texted." : "Sent to the worker by SMS");
  const standing = (action: string) => void run(action, () => adminApi.post(`/workers/${id}/standing`, { action, reason }).then(reload), "Updated");
  return (
    <div className="stack g-20">
      <Head title={w.name || "Worker"}>
        <Link to="/admin/workers" className="link small">
          ← All workers
        </Link>
      </Head>
      <div className="split">
        <div className="stack g-20">
          <div className="docs">
            {[
              ["National ID", w.documents.idFront],
              ["Selfie", w.documents.selfie],
              [w.requiresCertificate ? "Certificate (required)" : "Certificate (optional)", w.documents.certificate],
            ].map(([label, url]) => (
              <div className="doc" key={label}>
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer">
                    <img src={url} alt={label} />
                  </a>
                ) : (
                  <div className="none">Not uploaded</div>
                )}
                <div className="cap">{label}</div>
              </div>
            ))}
          </div>
          <div className="card kv-grid">
            <span>Phone</span>
            <span>{prettyPhone(w.phone)}</span>
            <span>Trade</span>
            <span>
              {w.category} · {w.yearsExperience} years
            </span>
            <span>National ID</span>
            <span className="mono">{w.nationalId ?? "—"}</span>
            <span>ID check</span>
            <span>
              {w.idCheck.status.replace("_", " ")} ({w.idCheck.provider ?? "—"})
            </span>
            <span>About</span>
            <span>{w.bio || "—"}</span>
            <span>Base</span>
            <span>{w.home?.label ?? "—"}</span>
            <span>Payout</span>
            <span>{w.payout.method === "mpesa" ? `M-Pesa ${prettyPhone(w.payout.phone ?? w.phone)}` : `${w.payout.bankName}, ${w.payout.bankBranch ?? ""} · ${w.payout.accountName} · ${w.payout.accountNumber}`}</span>
            <span>Emergency contact</span>
            <span>{w.emergency ? `${w.emergency.name} · ${prettyPhone(w.emergency.phone)}` : "—"}</span>
            <span>Joined</span>
            <span>{dateTime(w.joinedAt)}</span>
            <span>Standing</span>
            <span>
              {w.stats.jobs} jobs · rating {w.stats.rating ?? "—"} ({w.stats.ratings}) · {w.stats.cancellations} cancellations · {w.stats.noShows} no-shows
              {w.flagged && <div className="red small">Flagged: {w.flagReason}</div>}
            </span>
          </div>
          {data.ratings.length > 0 && (
            <div className="stack g-8">
              <div className="section-title">Recent ratings</div>
              <div className="table-wrap">
                <table className="data">
                  <tbody>
                    {data.ratings.map((r, i) => (
                      <tr key={i}>
                        <td style={{ width: 110 }}>
                          <Stars value={r.stars} />
                        </td>
                        <td>{r.review || <span className="muted">No comment</span>}</td>
                        <td className="small muted nowrap">
                          {r.ref}
                          {r.probation ? " · probation" : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {data.jobs.length > 0 && (
            <div className="stack g-8">
              <div className="section-title">Jobs</div>
              <div className="table-wrap">
                <table className="data">
                  <tbody>
                    {data.jobs.map((j) => (
                      <tr key={j.id}>
                        <td>
                          <Link className="link" to={`/admin/jobs/${j.id}`}>
                            {j.ref}
                          </Link>
                        </td>
                        <td>{j.service_name}</td>
                        <td>
                          <StatusBadge status={j.status} />
                        </td>
                        <td className="small">{j.probation ? (j.probation_reviewed_at ? "Probation reviewed" : "Probation") : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <div className="card stack g-14 side-panel">
          <div className="row between">
            <span className="strong">Decision</span>
            <Badge tone={w.status === "approved" ? "green" : w.status === "submitted" ? "amber" : ""}>{w.status.replace("_", " ")}</Badge>
          </div>
          {w.reviewReason && <p className="small muted">Last note: {w.reviewReason}</p>}
          <Textarea label="Reason sent to the worker by SMS" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required for More info and Reject" maxLength={500} />
          {canDecide && (
            <>
              <label className="check">
                <input type="checkbox" checked={idOk} onChange={(e) => setIdOk(e.target.checked)} />
                <span className="small">The ID photo is genuine, matches the number, and the selfie matches the ID photo</span>
              </label>
              <Button variant="primary" block disabled={!idOk && w.idCheck.status !== "verified"} loading={busy === "approved"} onClick={() => decide("approved")}>
                Approve
              </Button>
              <Button block loading={busy === "more_info"} onClick={() => decide("more_info")}>
                More info needed
              </Button>
              <Button variant="danger" block loading={busy === "rejected"} onClick={() => decide("rejected")}>
                Reject
              </Button>
            </>
          )}
          {w.status === "approved" && (
            <Button variant="danger" block loading={busy === "suspend"} onClick={() => standing("suspend")}>
              Suspend
            </Button>
          )}
          {w.status === "suspended" && (
            <Button variant="primary" block loading={busy === "reinstate"} onClick={() => standing("reinstate")}>
              Reinstate
            </Button>
          )}
          {w.flagged && (
            <Button block loading={busy === "clear_flag"} onClick={() => standing("clear_flag")}>
              Clear flag
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ——— Jobs ———

const JOB_TABS: [string, string][] = [
  ["UNASSIGNED", "Unassigned"],
  ["SEARCHING", "Searching"],
  ["SCHEDULED", "Scheduled"],
  ["active", "Active"],
  ["late", "Worker late"],
  ["COMPLETED", "Awaiting approval"],
  ["DISPUTED", "Disputed"],
  ["probation", "Probation review"],
  ["CLOSED", "Closed"],
  ["CANCELLED", "Cancelled"],
  ["", "All"],
];

/** All jobs with status tabs, or (locked to "UNASSIGNED") the bookings no worker took. */
export function Jobs({ lock }: { lock?: string }) {
  const [params, setParams] = useSearchParams();
  const status = lock ?? params.get("status") ?? "";
  const [q, setQ] = useState("");
  const nav = useNavigate();
  const { data, reload } = useAdmin<{ jobs: Row[] }>(`/jobs?status=${status}&q=${encodeURIComponent(q)}`);
  useEffect(() => {
    const t = setInterval(() => void reload(), 15_000);
    return () => clearInterval(t);
  }, [reload]);
  return (
    <div className="stack g-16">
      <Head title={lock ? "Unassigned bookings" : "Jobs"} sub={lock ? "Paid bookings no worker accepted within the dispatch window. Assign someone or restart dispatch." : undefined}>
        <div className="head-search">
          <Input placeholder="Search ref, name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Head>
      {!lock && <Tabs value={status} onChange={(v) => setParams(v ? { status: v } : {})} options={JOB_TABS} />}
      {!data ? (
        <Loading />
      ) : !data.jobs.length ? (
        <Notice>No jobs here.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Job</th>
                <th>Client</th>
                <th>Worker</th>
                <th>Status</th>
                <th className="num">Paid</th>
                <th>Booked</th>
              </tr>
            </thead>
            <tbody>
              {data.jobs.map((j) => (
                <tr key={j.id} className="click" onClick={() => nav(`/admin/jobs/${j.id}`)}>
                  <td>
                    <div className="strong">{j.ref}</div>
                    <div className="tiny muted">{j.service_name}</div>
                  </td>
                  <td>
                    <div>{j.client_name}</div>
                    <div className="tiny muted">{prettyPhone(j.client_phone)}</div>
                  </td>
                  <td>{j.worker_name ?? <span className="muted">—</span>}</td>
                  <td>
                    <StatusBadge status={j.status} />
                    {j.worker_no_show_at && ["ACCEPTED", "EN_ROUTE"].includes(j.status) && <div className="tiny red mt-4">Worker late</div>}
                    {j.probation && !j.probation_reviewed_at && j.status === "CLOSED" && <div className="tiny amber mt-4">Probation</div>}
                  </td>
                  <td className="num">{kes(j.paid_kes)}</td>
                  <td className="small muted">
                    {dateTime(j.created_at)}
                    {j.scheduled_for && <div>for {dateTime(j.scheduled_for)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function JobDetail({ me }: { me: AdminMe }) {
  const { id = "" } = useParams();
  const { data, reload } = useAdmin<Row>(`/jobs/${id}`);
  const { busy, run } = useRun();
  const [cancelFee, setCancelFee] = useState("0");
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState<"RELEASE" | "REFUND" | "SPLIT">("RELEASE");
  const [gross, setGross] = useState("");
  const [dnote, setDnote] = useState("");
  if (!data) return <Loading />;
  const j = data.job as Row & { status: JobStatus };
  const ops = me.role !== "finance";
  const open = ["SCHEDULED", "SEARCHING", "UNASSIGNED"].includes(j.status);
  const cancellable = ["PENDING_PAYMENT", "SCHEDULED", "SEARCHING", "UNASSIGNED", "ACCEPTED", "EN_ROUTE", "ON_SITE", "IN_PROGRESS"].includes(j.status);
  const work = j.base_kes + j.extras_kes;
  return (
    <div className="stack g-20">
      <Head title={`${j.ref} · ${j.service_name}`}>
        <StatusBadge status={j.status} />
        <Link to="/admin/jobs" className="link small">
          ← All jobs
        </Link>
      </Head>
      <div className="split">
        <div className="stack g-20">
          <div className="card kv-grid">
            <span>Client</span>
            <span>
              {j.client_name} · {prettyPhone(j.client_phone)}
            </span>
            {j.employer_name ? (
              <>
                <span>Company</span>
                <span>
                  <Link className="link" to={`/admin/companies?q=${encodeURIComponent(j.employer_name)}`}>
                    {j.employer_name}
                  </Link>
                  {j.crew_ref ? ` · crew ${j.crew_ref} of ${j.crew_size}` : ""}
                  {j.site_name ? ` · ${j.site_name}` : ""}
                  {j.po_number ? ` · PO ${j.po_number}` : ""}
                </span>
              </>
            ) : null}
            <span>Worker</span>
            <span>
              {j.worker_id ? (
                <Link className="link" to={`/admin/workers/${j.worker_id}`}>
                  {j.worker_name} · {prettyPhone(j.worker_phone)}
                </Link>
              ) : (
                "—"
              )}
            </span>
            <span>Address</span>
            <span>
              {j.address}
              {j.address_notes ? ` · ${j.address_notes}` : ""}
            </span>
            <span>When</span>
            <span>{j.scheduled_for ? dateTime(j.scheduled_for) : "As soon as possible"}</span>
            <span>Description</span>
            <span>{j.description}</span>
            <span>Price</span>
            <span>
              {kes(j.base_kes)} + {j.client_fee_pct}% fee {kes(j.client_fee_kes)} = {kes(j.total_kes)}
              {j.extras_kes > 0 && ` · extras ${kes(j.extras_kes)}`}
              {j.tip_kes > 0 && ` · tip ${kes(j.tip_kes)}`}
            </span>
            <span>Escrow</span>
            <span>
              {j.escrow} · paid {kes(j.paid_kes)}
              {j.worker_net_kes != null && ` · worker ${kes(j.worker_net_kes)} · refund ${kes(j.refund_kes)} · platform ${kes(j.platform_kes)}`}
            </span>
            <span>Dispatch</span>
            <span>
              round {j.dispatch_round}
              {j.probation ? ` · probation job${j.probation_reviewed_at ? " (reviewed)" : ""}` : ""}
              {j.worker_no_show_at ? ` · worker late since ${dateTime(j.worker_no_show_at)}` : ""}
            </span>
          </div>

          {data.photos.length > 0 && (
            <div className="docs">
              {data.photos.map((p: Row, i: number) => (
                <div className="doc" key={i}>
                  <a href={p.url} target="_blank" rel="noreferrer">
                    <img src={p.url} alt={p.kind} style={{ height: 180 }} />
                  </a>
                  <div className="cap">
                    {p.kind} · {dateTime(p.at)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {data.dispute && (
            <div className="card stack g-8">
              <div className="strong">Dispute: {data.dispute.reason}</div>
              <p className="small">{data.dispute.details}</p>
              {data.dispute.decision && (
                <p className="small muted">
                  Decided {data.dispute.decision} · {data.dispute.note}
                </p>
              )}
            </div>
          )}

          {data.extras.length > 0 && (
            <Table
              title="Extra requests"
              head={["When", "Kind", "Amount", "Reason", "Status"]}
              rows={data.extras.map((x: Row) => [dateTime(x.created_at), x.kind, kes(x.amount_kes), x.reason, x.status])}
            />
          )}
          <Table title="Timeline" head={["When", "Who", "What", "Detail"]} rows={data.timeline.map((e: Row) => [dateTime(e.at), e.actor, e.kind, <span className="mono">{JSON.stringify(e.detail)}</span>])} />
          {data.offers.length > 0 && <Table title="Offers" head={["Worker", "Round", "km", "Offered", "Status"]} rows={data.offers.map((o: Row) => [o.full_name, o.round, o.distance_km, dateTime(o.offered_at), o.status])} />}
          {data.payments.length > 0 && <Table title="Payments in" head={["When", "What", "Amount", "Status", "Receipt"]} rows={data.payments.map((p: Row) => [dateTime(p.createdAt), p.purpose, kes(p.amount), p.status, p.receipt ?? "—"])} />}
          {data.payouts.length > 0 && (
            <Table title="Money out" head={["Kind", "To", "Amount", "Status", "Reference"]} rows={data.payouts.map((p: Row) => [p.kind, p.full_name, kes(p.amount_kes), p.status + (p.last_error ? ` · ${p.last_error}` : ""), p.reference ?? "—"])} />
          )}
          {data.reports.length > 0 && <Table title="Reports" head={["When", "By", "Kind", "Message"]} rows={data.reports.map((r: Row) => [dateTime(r.created_at), r.full_name, `${r.kind} · ${r.category}`, r.message])} />}
          {data.ratings.length > 0 && <Table title="Ratings" head={["By", "Stars", "Review"]} rows={data.ratings.map((r: Row) => [r.rater_role, r.stars, r.review])} />}
        </div>

        <div className="stack g-14 side-panel">
          {ops && open && (
            <div className="card stack g-10">
              <div className="strong">Dispatch by hand</div>
              <p className="small muted">Nearest approved {j.category_id.replace("_", " ")} workers. Assigning texts the worker and skips the offer window.</p>
              {data.nearby.length === 0 && <Notice tone="warn">No approved workers in this trade have a location yet.</Notice>}
              {data.nearby.map((w: Row) => (
                <div key={w.id} className="row g-8 small">
                  <span className="grow">
                    <b>{w.full_name}</b> · {w.km.toFixed(1)} km{w.rating ? ` · ${w.rating}★` : ""}
                    <div className="tiny muted">
                      {w.available ? "Available" : "Off duty"}
                      {w.busy ? " · on a job" : ""} · {prettyPhone(w.phone)}
                    </div>
                  </span>
                  <Button size="sm" loading={busy === `assign-${w.id}`} onClick={() => void run(`assign-${w.id}`, () => adminApi.post(`/jobs/${id}/assign`, { workerId: w.id }).then(reload), "Assigned")}>
                    Assign
                  </Button>
                </div>
              ))}
              {["UNASSIGNED", "SEARCHING"].includes(j.status) && (
                <Button block icon={<RefreshCw />} loading={busy === "redispatch"} onClick={() => void run("redispatch", () => adminApi.post(`/jobs/${id}/redispatch`).then(reload), "Offering again from the nearest")}>
                  Restart automatic dispatch
                </Button>
              )}
            </div>
          )}

          {ops && j.status === "DISPUTED" && (
            <div className="card stack g-10">
              <div className="strong">Resolve the dispute</div>
              <Segmented
                value={decision}
                onChange={setDecision}
                options={[
                  { value: "RELEASE", label: "Release" },
                  { value: "SPLIT", label: "Split" },
                  { value: "REFUND", label: "Refund" },
                ]}
              />
              {decision === "SPLIT" && <Input label={`Worker's part of the ${kes(work)} work value`} inputMode="numeric" value={gross} onChange={(e) => setGross(e.target.value.replace(/\D/g, ""))} hint="The worker receives this less their fee; the client gets the rest back." />}
              <Textarea label="Decision note (sent to both by SMS)" value={dnote} onChange={(e) => setDnote(e.target.value)} maxLength={300} />
              <Button
                variant="primary"
                block
                loading={busy === "resolve"}
                onClick={() =>
                  void run("resolve", () => adminApi.post(`/disputes/${id}/resolve`, { decision, workerGross: decision === "SPLIT" ? Number(gross) : undefined, note: dnote }).then(reload), "Decision applied and sent")
                }
              >
                Apply decision
              </Button>
            </div>
          )}

          {ops && j.probation && !j.probation_reviewed_at && j.status === "CLOSED" && (
            <div className="card stack g-10">
              <div className="strong">Probation review</div>
              <p className="small muted">One of the worker's first jobs. Check the rating and timeline.</p>
              <Button block loading={busy === "probation"} onClick={() => void run("probation", () => adminApi.post(`/jobs/${id}/probation-reviewed`, {}).then(reload), "Marked reviewed")}>
                Mark reviewed
              </Button>
            </div>
          )}

          {ops && cancellable && (
            <div className="card stack g-10">
              <div className="strong">Cancel the job</div>
              {j.worker_id && <Input label="Fee paid to the worker from the hold (KES)" inputMode="numeric" value={cancelFee} onChange={(e) => setCancelFee(e.target.value.replace(/\D/g, ""))} />}
              <Input label="Reason (sent to the client)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
              <Button variant="danger" block loading={busy === "cancel"} onClick={() => void run("cancel", () => adminApi.post(`/jobs/${id}/cancel`, { workerFee: Number(cancelFee || 0), note }).then(reload), "Cancelled and refunded")}>
                Cancel and refund
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Table({ title, head, rows }: { title: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="stack g-8">
      <div className="section-title">{title}</div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, k) => (
                  <td key={k} className={k === 0 ? "small nowrap" : "small"}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Disputes() {
  const [status, setStatus] = useState("OPEN");
  const nav = useNavigate();
  const { data } = useAdmin<{ disputes: Row[] }>(`/disputes?status=${status}`);
  return (
    <div className="stack g-16">
      <Head title="Disputes">
        <Tabs value={status} onChange={setStatus} options={[["OPEN", "Open"], ["RESOLVED", "Resolved"]]} />
      </Head>
      <p className="small muted">Target: a decision within 3 business days. Escrow stays frozen until then.</p>
      {!data ? (
        <Loading />
      ) : !data.disputes.length ? (
        <Notice tone="ok">No {status === "OPEN" ? "open " : ""}disputes.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Job</th>
                <th>Reason</th>
                <th>Client · Worker</th>
                <th className="num">Held</th>
                <th>Raised</th>
                {status === "RESOLVED" && <th>Decision</th>}
              </tr>
            </thead>
            <tbody>
              {data.disputes.map((d) => {
                const ageDays = (Date.now() - new Date(d.created_at).getTime()) / 86_400_000;
                return (
                  <tr key={d.id} className="click" onClick={() => nav(`/admin/jobs/${d.job_id}`)}>
                    <td>
                      <div className="strong">{d.ref}</div>
                      <div className="tiny muted">{d.service_name}</div>
                    </td>
                    <td>
                      <div>{d.reason}</div>
                      <div className="tiny muted">{String(d.details).slice(0, 120)}</div>
                    </td>
                    <td className="small">
                      {d.client_name} · {d.worker_name}
                    </td>
                    <td className="num">{kes(d.paid_kes)}</td>
                    <td className="small">
                      {dateTime(d.created_at)}
                      {status === "OPEN" && ageDays > 3 && <div className="red tiny strong">Over 3 days</div>}
                    </td>
                    {status === "RESOLVED" && (
                      <td className="small">
                        {d.decision} · {d.note}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Reports() {
  const [status, setStatus] = useState("OPEN");
  const { data, reload } = useAdmin<{ reports: Row[] }>(`/reports?status=${status}`);
  const { busy, run } = useRun();
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <div className="stack g-16">
      <Head title="Safety reports">
        <Tabs value={status} onChange={setStatus} options={[["OPEN", "Open"], ["CLOSED", "Closed"], ["ALL", "All"]]} />
      </Head>
      {!data ? (
        <Loading />
      ) : !data.reports.length ? (
        <Notice tone="ok">No reports.</Notice>
      ) : (
        <div className="stack g-10">
          {data.reports.map((r) => (
            <div key={r.id} className="card stack g-8" style={r.kind === "emergency" && r.status !== "CLOSED" ? { borderColor: "var(--red)", boxShadow: "inset 0 0 0 1px var(--red)" } : undefined}>
              <div className="row between g-8 wrap">
                <span className="row g-8">
                  <Badge tone={r.kind === "emergency" ? "red" : "amber"}>{r.kind === "emergency" ? "Emergency" : "Problem"}</Badge>
                  <span className="strong">{r.category}</span>
                  {r.ref && (
                    <Link className="link small" to={`/admin/jobs/${r.job_id}`}>
                      {r.ref}
                    </Link>
                  )}
                </span>
                <span className="small muted">
                  {dateTime(r.created_at)} · {r.status.toLowerCase()}
                </span>
              </div>
              <div className="small">
                <b>{r.full_name}</b> ({r.reporter_role}) · <a href={`tel:${r.phone}`}>{prettyPhone(r.phone)}</a>
                {r.emergency_phone && (
                  <>
                    {" "}
                    · emergency contact {r.emergency_name} <a href={`tel:${r.emergency_phone}`}>{prettyPhone(r.emergency_phone)}</a>
                    {r.contact_alerted ? " (texted)" : ""}
                  </>
                )}
              </div>
              {r.message && <p>{r.message}</p>}
              {r.lat != null && (
                <a className="link small" href={`https://maps.google.com/?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">
                  Open location
                </a>
              )}
              {r.admin_note && <p className="small muted">Note: {r.admin_note}</p>}
              {r.status !== "CLOSED" && (
                <div className="row g-8 wrap">
                  <div className="grow" style={{ minWidth: 200 }}>
                    <Input placeholder="Note" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                  </div>
                  {r.status === "OPEN" && (
                    <Button size="sm" loading={busy === `ack-${r.id}`} onClick={() => void run(`ack-${r.id}`, () => adminApi.post(`/reports/${r.id}`, { status: "ACKNOWLEDGED", note: notes[r.id] ?? "" }).then(reload))}>
                      Acknowledge
                    </Button>
                  )}
                  <Button size="sm" variant="ink" loading={busy === `close-${r.id}`} onClick={() => void run(`close-${r.id}`, () => adminApi.post(`/reports/${r.id}`, { status: "CLOSED", note: notes[r.id] ?? "" }).then(reload))}>
                    Close
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ——— Money ———

export function Payments() {
  const [status, setStatus] = useState("");
  const { data, reload } = useAdmin<{ payments: Row[] }>(`/payments?status=${status}`);
  const { busy, run } = useRun();
  return (
    <div className="stack g-16">
      <Head title="Payments in">
        <Button size="sm" icon={<RefreshCw />} loading={busy === "rec"} onClick={() => void run("rec", () => adminApi.post("/payments/reconcile").then(reload), "Checked pending prompts with M-Pesa")}>
          Check pending
        </Button>
        <Button size="sm" icon={<Download />} onClick={() => void download(`/payments?format=csv&status=${status}`, "mjengo-payments.csv")}>
          CSV
        </Button>
      </Head>
      <Tabs value={status} onChange={setStatus} options={[["", "All"], ["SUCCESS", "Paid"], ["PENDING", "Pending"], ["FAILED", "Failed"]]} />
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>Job</th>
                <th>What</th>
                <th>Client</th>
                <th className="num">Amount</th>
                <th>Status</th>
                <th>Receipt</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="small nowrap">{dateTime(p.created_at)}</td>
                  <td>
                    {p.job_id ? (
                      <Link className="link" to={`/admin/jobs/${p.job_id}`}>
                        {p.ref}
                      </Link>
                    ) : (
                      p.ref
                    )}
                  </td>
                  <td className="small">{p.purpose === "JOB_HOLD" ? (p.meta?.crewPayment ? "Crew hold (share)" : "Booking hold") : p.purpose === "CREW_HOLD" ? "Crew prompt" : p.purpose === "JOB_EXTRA" ? "Extra" : "Tip"}</td>
                  <td className="small">
                    {p.full_name}
                    <div className="tiny muted">{prettyPhone(p.phone)}</div>
                  </td>
                  <td className="num">{kes(p.amount_kes)}</td>
                  <td>
                    <Badge tone={p.status === "SUCCESS" ? "green" : p.status === "PENDING" ? "amber" : ""}>{p.status.toLowerCase()}</Badge>
                    {p.status === "FAILED" && <div className="tiny muted">{p.result_desc}</div>}
                    {p.meta?.refund_needed && <div className="tiny red">Needs refund</div>}
                  </td>
                  <td className="mono">{p.mpesa_receipt ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Payouts() {
  const [status, setStatus] = useState("OPEN");
  const { data, reload } = useAdmin<{ payouts: Row[]; driver: string | null }>(`/payouts?status=${status}`);
  const { busy, run } = useRun();
  const [refs, setRefs] = useState<Record<string, string>>({});
  return (
    <div className="stack g-16">
      <Head title="Money out">
        <Tabs value={status} onChange={setStatus} options={[["OPEN", "To send"], ["PAID", "Paid"], ["", "All"]]} />
      </Head>
      <p className="small muted">
        Worker payouts, tips and client refunds. {data?.driver ? `M-Pesa B2C: ${data.driver}.` : "M-Pesa B2C isn't set up, so pay by hand and record the reference."} Bank payouts are always sent by hand.
      </p>
      {!data ? (
        <Loading />
      ) : !data.payouts.length ? (
        <Notice tone="ok">Nothing waiting.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Job</th>
                <th>Kind</th>
                <th>To</th>
                <th className="num">Amount</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {data.payouts.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link className="link" to={`/admin/jobs/${p.job_id}`}>
                      {p.ref}
                    </Link>
                  </td>
                  <td className="small">{p.kind === "WORKER" ? "Worker share" : p.kind === "TIP" ? "Tip" : "Refund"}</td>
                  <td className="small">
                    {p.full_name}
                    <div className="tiny muted">{p.method === "bank" ? `${p.bank?.name ?? ""} · ${p.bank?.accountName ?? ""} · ${p.bank?.accountNumber ?? ""}` : prettyPhone(p.phone)}</div>
                  </td>
                  <td className="num">{kes(p.amount_kes)}</td>
                  <td className="small">
                    <Badge tone={p.status === "PAID" ? "green" : p.status === "FAILED" ? "red" : "amber"}>{p.status.toLowerCase()}</Badge>
                    {p.last_error && <div className="tiny muted">{p.last_error}</div>}
                    {p.reference && <div className="mono">{p.reference}</div>}
                  </td>
                  <td>
                    {["QUEUED", "FAILED"].includes(p.status) && (
                      <div className="row g-6">
                        {p.method === "mpesa" && data.driver && (
                          <Button size="sm" loading={busy === `send-${p.id}`} onClick={() => void run(`send-${p.id}`, () => adminApi.post(`/payouts/${p.id}/send`).then(reload), "Sent to M-Pesa")}>
                            Send
                          </Button>
                        )}
                        <input className="input" style={{ minHeight: 34, height: 34, width: 130, fontSize: 13 }} placeholder="Reference" value={refs[p.id] ?? ""} onChange={(e) => setRefs({ ...refs, [p.id]: e.target.value })} />
                        <Button size="sm" variant="ink" loading={busy === `paid-${p.id}`} onClick={() => void run(`paid-${p.id}`, () => adminApi.post(`/payouts/${p.id}/mark-paid`, { reference: refs[p.id] ?? "" }).then(reload), "Recorded and the person was texted")}>
                          Mark paid
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ——— Rates ———

type Pricing = "flat" | "hourly" | "shift" | "per_unit";
type Svc = {
  id: string;
  name: string;
  description: string;
  pricing: Pricing;
  rate: number;
  unit: string;
  unitPhrase: string;
  minQty: number;
  shiftHours: number;
  overtimeRate: number | null;
  zone: "nairobi" | "outside";
  active: boolean;
  sort: number;
};
type Cat = { id: string; name: string; trade: string; blurb: string; section: string; requiresCertificate: boolean; active: boolean; services: Svc[] };

const PRICING: [Pricing, string][] = [
  ["flat", "Per task or visit"],
  ["hourly", "Per hour"],
  ["shift", "Per shift"],
  ["per_unit", "Per unit (e.g. foot)"],
];

export function Rates() {
  const { data, setData } = useAdmin<{ categories: Cat[] }>("/catalog");
  const { busy, run } = useRun();
  if (!data) return <Loading />;
  const saveSvc = (catId: string, s: Partial<Svc> & { id?: string }) =>
    run(
      `svc-${s.id ?? catId}`,
      async () => {
        const body = {
          categoryId: catId,
          name: s.name,
          description: s.description ?? "",
          pricing: s.pricing,
          rate: Number(s.rate),
          unit: s.unit ?? "",
          minQty: Number(s.minQty ?? 1),
          shiftHours: Number(s.shiftHours ?? 8),
          overtimeRate: s.overtimeRate ? Number(s.overtimeRate) : null,
          zone: s.zone ?? "nairobi",
          active: s.active ?? true,
          sort: s.sort ?? 50,
        };
        const r = s.id ? await adminApi.put(`/services/${s.id}`, body) : await adminApi.post("/services", body);
        setData(r.data);
      },
      "Saved. New bookings use the new rate.",
    );
  return (
    <div className="stack g-20">
      <Head title="Trades and rates" />
      <Notice>
        Rates follow the construction and site labour rate schedule. They're copied onto each job when it's booked, so changes apply to new bookings only. Shifts are 8 hours; hours beyond a shift bill at its overtime rate where one is set. Site visits
        can have a Nairobi and an out-of-station rate. Contractor overhead and engineering review fees aren't part of the schedule.
      </Notice>
      {data.categories.map((c) => (
        <CategoryCard
          key={c.id}
          cat={c}
          busy={busy}
          onSaveCat={(b) => run(`cat-${c.id}`, async () => setData((await adminApi.put(`/categories/${c.id}`, b)).data), "Saved")}
          onSaveSvc={(s) => saveSvc(c.id, s)}
        />
      ))}
    </div>
  );
}

function CategoryCard({ cat, busy, onSaveCat, onSaveSvc }: { cat: Cat; busy: string; onSaveCat: (b: Omit<Cat, "id" | "services">) => Promise<boolean>; onSaveSvc: (s: Partial<Svc>) => Promise<boolean> }) {
  const [c, setC] = useState({ name: cat.name, trade: cat.trade, blurb: cat.blurb, section: cat.section, requiresCertificate: cat.requiresCertificate, active: cat.active });
  const [adding, setAdding] = useState(false);
  const live = cat.services.filter((s) => s.active);
  const off = cat.services.filter((s) => !s.active);
  return (
    <div className="card stack g-14">
      <div className="row g-10 wrap">
        <div style={{ width: 200 }}>
          <Input label="Trade" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />
        </div>
        <div style={{ width: 160 }}>
          <Input label="Worker title (in SMS)" value={c.trade} onChange={(e) => setC({ ...c, trade: e.target.value })} />
        </div>
        <div style={{ width: 240 }}>
          <Input label="Section on the home page" value={c.section} onChange={(e) => setC({ ...c, section: e.target.value })} />
        </div>
        <div className="grow" style={{ minWidth: 220 }}>
          <Input label="Short description" value={c.blurb} onChange={(e) => setC({ ...c, blurb: e.target.value })} />
        </div>
      </div>
      <div className="row g-16 wrap">
        <label className="check">
          <input type="checkbox" checked={c.requiresCertificate} onChange={(e) => setC({ ...c, requiresCertificate: e.target.checked })} /> Certificate required to apply
        </label>
        <label className="check">
          <input type="checkbox" checked={c.active} onChange={(e) => setC({ ...c, active: e.target.checked })} /> Bookable
        </label>
        <Button size="sm" loading={busy === `cat-${cat.id}`} onClick={() => void onSaveCat(c)}>
          Save trade
        </Button>
      </div>
      <div className="stack g-8">
        {live.map((s) => (
          <ServiceRow key={s.id} svc={s} busy={busy === `svc-${s.id}`} onSave={onSaveSvc} />
        ))}
        {adding ? (
          <ServiceRow
            svc={{ name: "", description: "", pricing: "flat", rate: 1000, unit: "task", minQty: 1, shiftHours: 8, overtimeRate: null, zone: "nairobi", active: true, sort: live.length + 1 }}
            busy={busy === `svc-${cat.id}`}
            onSave={async (s) => (await onSaveSvc(s)) && (setAdding(false), true)}
          />
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)} style={{ alignSelf: "flex-start" }}>
            + Add a service
          </Button>
        )}
        {off.length > 0 && (
          <details>
            <summary className="small muted" style={{ cursor: "pointer" }}>
              Switched off ({off.length}): kept for past jobs
            </summary>
            <div className="stack g-8 mt-8">
              {off.map((s) => (
                <ServiceRow key={s.id} svc={s} busy={busy === `svc-${s.id}`} onSave={onSaveSvc} />
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function ServiceRow({ svc, busy, onSave }: { svc: Partial<Svc>; busy: boolean; onSave: (s: Partial<Svc>) => Promise<boolean> }) {
  const [s, setS] = useState(svc);
  const num = (v: string) => Number(v.replace(/[^\d.]/g, ""));
  return (
    <div className="row g-8 wrap" style={{ alignItems: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
      <div className="grow" style={{ minWidth: 220 }}>
        <Input label="Service" value={s.name ?? ""} onChange={(e) => setS({ ...s, name: e.target.value })} />
      </div>
      <div style={{ width: 160 }}>
        <Select label="Billed" value={s.pricing} onChange={(e) => setS({ ...s, pricing: e.target.value as Pricing })}>
          {PRICING.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <div style={{ width: 110 }}>
        <Input label="Rate (KES)" inputMode="numeric" value={String(s.rate ?? "")} onChange={(e) => setS({ ...s, rate: num(e.target.value) })} />
      </div>
      {(s.pricing === "flat" || s.pricing === "per_unit") && (
        <div style={{ width: 100 }}>
          <Input label="Per" placeholder={s.pricing === "flat" ? "task" : "ft"} value={s.unit ?? ""} onChange={(e) => setS({ ...s, unit: e.target.value.trim().slice(0, 20) })} />
        </div>
      )}
      {(s.pricing === "hourly" || s.pricing === "per_unit") && (
        <div style={{ width: 100 }}>
          <Input label={s.pricing === "hourly" ? "Min hours" : "Min units"} inputMode="decimal" value={String(s.minQty ?? 1)} onChange={(e) => setS({ ...s, minQty: num(e.target.value) || 1 })} />
        </div>
      )}
      {s.pricing === "shift" && (
        <>
          <div style={{ width: 100 }}>
            <Input label="Shift hours" inputMode="decimal" value={String(s.shiftHours ?? 8)} onChange={(e) => setS({ ...s, shiftHours: num(e.target.value) || 8 })} />
          </div>
          <div style={{ width: 130 }}>
            <Input label="Overtime per hour" inputMode="numeric" placeholder="None" value={s.overtimeRate ? String(s.overtimeRate) : ""} onChange={(e) => setS({ ...s, overtimeRate: num(e.target.value) || null })} />
          </div>
        </>
      )}
      <div style={{ width: 150 }}>
        <Select label="Where" value={s.zone ?? "nairobi"} onChange={(e) => setS({ ...s, zone: e.target.value as "nairobi" | "outside" })}>
          <option value="nairobi">Nairobi area</option>
          <option value="outside">Outside Nairobi</option>
        </Select>
      </div>
      <div className="grow" style={{ minWidth: 240 }}>
        <Input label="Description" value={s.description ?? ""} onChange={(e) => setS({ ...s, description: e.target.value })} />
      </div>
      <label className="check" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={s.active ?? true} onChange={(e) => setS({ ...s, active: e.target.checked })} /> On
      </label>
      <Button size="sm" variant="ink" loading={busy} onClick={() => void onSave(s)} style={{ marginBottom: 6 }}>
        Save
      </Button>
    </div>
  );
}

// ——— Settings ———

const GROUPS: { title: string; fields: [string, string, string?][] }[] = [
  { title: "Fees", fields: [["client_fee_pct", "Client fee (%)", "Added to the job price"], ["worker_fee_pct", "Worker fee (%)", "Deducted before payout"]] },
  {
    title: "Cancellation and call-out fees (paid to the worker)",
    fields: [
      ["late_cancel_fee_kes", "After acceptance, past the free window (KES)"],
      ["free_cancel_minutes", "Free cancellation window after booking (min)"],
      ["enroute_cancel_fee_kes", "After the worker is on the way (KES)"],
      ["callout_fee_kes", "Client no-show call-out fee (KES)"],
    ],
  },
  {
    title: "Dispatch and timing",
    fields: [
      ["offer_window_seconds", "Time to accept an offer (s)"],
      ["dispatch_timeout_minutes", "Give up and alert the team after (min)"],
      ["schedule_lead_minutes", "Start dispatching scheduled jobs before (min)"],
      ["no_show_grace_minutes", "Worker late after ETA by (min)"],
      ["client_wait_minutes", "Worker waits for client (min)"],
      ["location_stale_seconds", "Location unavailable after (s)"],
      ["service_radius_km", "Service area from Nairobi CBD (km)"],
    ],
  },
  {
    title: "Escrow and quality",
    fields: [
      ["auto_release_hours", "Auto-release escrow after (h)"],
      ["dispute_window_hours", "Disputes allowed within (h)"],
      ["probation_jobs", "Probation: first N jobs reviewed"],
      ["suspend_below_rating", "Suspend when average falls below"],
      ["suspend_after_ratings", "…over the last N ratings"],
      ["cancel_flag_threshold", "Flag after N worker cancellations in 30 days"],
    ],
  },
];

export function SettingsPage({ me }: { me: AdminMe }) {
  const { data, setData } = useAdmin<{ settings: Row; defaults: Row; sms: { connected: boolean; balance: string | null } }>("/settings");
  const { busy, run } = useRun();
  const [v, setV] = useState<Row>({});
  useEffect(() => {
    if (data) setV(data.settings);
  }, [data]);
  if (!data) return <Loading />;
  const editable = me.role === "owner" || me.role === "admin";
  const save = () =>
    void run(
      "save",
      async () => {
        const body: Row = {};
        for (const g of GROUPS) for (const [k] of g.fields) body[k] = Number(v[k]);
        body.support_phone = v.support_phone ?? "";
        body.support_email = v.support_email ?? "";
        body.alert_phones = v.alert_phones ?? "";
        const r = await adminApi.put("/settings", body);
        setData({ ...data, settings: r.data.settings });
      },
      "Saved",
    );
  return (
    <div className="stack g-20">
      <Head title="Fees and policies">{editable && <Button variant="primary" loading={busy === "save"} onClick={save}>Save changes</Button>}</Head>
      <p className="small muted">Starting values come from the PRD (sections 4 and 6). Changes apply immediately to new bookings and timers. Booked jobs keep the fee percentages they were booked with.</p>
      {GROUPS.map((g) => (
        <div key={g.title} className="card stack g-12">
          <div className="strong">{g.title}</div>
          <div className="tiles">
            {g.fields.map(([k, label, hint]) => (
              <Input key={k} label={label} hint={hint ?? `Default ${data.defaults[k]}`} inputMode="decimal" disabled={!editable} value={String(v[k] ?? "")} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, "") })} />
            ))}
          </div>
        </div>
      ))}
      <div className="card stack g-12">
        <div className="strong">Contacts</div>
        <div className="tiles">
          <Input label="Support phone (shown in the app)" disabled={!editable} value={v.support_phone ?? ""} onChange={(e) => setV({ ...v, support_phone: e.target.value })} />
          <Input label="Support email" disabled={!editable} value={v.support_email ?? ""} onChange={(e) => setV({ ...v, support_email: e.target.value })} />
          <Input label="Alert numbers (comma-separated)" hint="Texted for emergencies and jobs nobody accepted" disabled={!editable} value={v.alert_phones ?? ""} onChange={(e) => setV({ ...v, alert_phones: e.target.value })} />
        </div>
      </div>
      <div className="card stack g-8">
        <div className="strong">SMS</div>
        <p className="small">{data.sms.connected ? `Celcom Africa connected${data.sms.balance ? ` · balance ${data.sms.balance}` : ""}.` : "Not connected. Set CELCOM_API_KEY, CELCOM_PARTNER_ID and CELCOM_SHORTCODE on the server."}</p>
      </div>
    </div>
  );
}

// ——— People, SMS, team, audit ———

export function Companies() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const { data, reload } = useAdmin<{ employers: Row[] }>(`/employers?q=${encodeURIComponent(q)}`);
  const { busy, run } = useRun();
  const [target, setTarget] = useState<Row | null>(null);
  return (
    <div className="stack g-16">
      <Head title="Companies" sub="Employer accounts: construction firms booking crews from their own dashboard.">
        <div className="head-search">
          <Input placeholder="Search name, KRA PIN or owner phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Head>
      {!data ? (
        <Loading />
      ) : !data.employers.length ? (
        <Notice>No company accounts{q ? " match" : " yet"}.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Company</th>
                <th>Owner</th>
                <th className="num">Team</th>
                <th className="num">Sites</th>
                <th className="num">Crews</th>
                <th className="num">Open jobs</th>
                <th className="num">Spent</th>
                <th>Last booking</th>
                <th>Account</th>
              </tr>
            </thead>
            <tbody>
              {data.employers.map((e) => (
                <tr key={e.id}>
                  <td>
                    <div className="strong">{e.name}</div>
                    <div className="tiny muted">
                      {e.kra_pin ?? "No KRA PIN"}
                      {e.billing_email ? ` · ${e.billing_email}` : ""} · since {dateTime(e.created_at)}
                    </div>
                  </td>
                  <td className="small">
                    {e.owner_name}
                    <div className="tiny muted">{prettyPhone(e.owner_phone)}</div>
                  </td>
                  <td className="num">{e.members}</td>
                  <td className="num">{e.sites}</td>
                  <td className="num">{e.crews}</td>
                  <td className="num">{e.open}</td>
                  <td className="num">{kes(e.spent)}</td>
                  <td className="small muted">{e.last_booking ? dateTime(e.last_booking) : "—"}</td>
                  <td>
                    <Button size="sm" variant={e.status === "active" ? "danger" : "outline"} loading={busy === e.id} onClick={() => setTarget(e)}>
                      {e.status === "active" ? "Pause" : "Restore"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmSheet
        open={Boolean(target)}
        title={target?.status === "active" ? `Pause ${target?.name}?` : `Restore ${target?.name}?`}
        body={target?.status === "active" ? "The team can still sign in and see everything, and work already booked carries on, but nobody can book or pay for new crews." : "The team can book again straight away."}
        reasonLabel="Reason (kept in the audit log)"
        confirmLabel={target?.status === "active" ? "Pause" : "Restore"}
        danger={target?.status === "active"}
        busy={Boolean(target && busy === target.id)}
        onCancel={() => setTarget(null)}
        onConfirm={(reason) =>
          void run(target!.id, () => adminApi.post(`/employers/${target!.id}/status`, { status: target!.status === "active" ? "suspended" : "active", reason }).then(reload), "Updated").then((done) => done && setTarget(null))
        }
      />
    </div>
  );
}

/** Job board moderation: posts are public, so anything that isn't real work comes down. */
export function Posts() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState<"" | "open" | "filled" | "closed" | "removed">("");
  const { data, reload } = useAdmin<{ posts: Row[] }>(`/posts?q=${encodeURIComponent(q)}&status=${status}`);
  const { busy, run } = useRun();
  const [target, setTarget] = useState<Row | null>(null);
  return (
    <div className="stack g-16">
      <Head title="Job posts" sub="Work posted on the public job board. Take down anything that isn't a real job, asks workers for money, or shares contact details to go around the app.">
        <div className="head-search">
          <Input placeholder="Search title, ref, company or poster phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Head>
      <Tabs value={status} onChange={setStatus} options={[["", "All"], ["open", "Open"], ["filled", "Filled"], ["closed", "Closed"], ["removed", "Taken down"]]} />
      {!data ? (
        <Loading />
      ) : !data.posts.length ? (
        <Notice>No posts{q || status ? " match" : " yet"}.</Notice>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Post</th>
                <th>Posted by</th>
                <th>Starts</th>
                <th className="num">Workers</th>
                <th className="num">Applied</th>
                <th className="num">Views</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.posts.map((p) => (
                <tr key={p.id}>
                  <td style={{ maxWidth: 360 }}>
                    <a href={`/board/${p.id}`} target="_blank" rel="noreferrer" className="strong link">
                      {p.title}
                    </a>
                    <div className="tiny muted">
                      {p.ref} · {p.service_name} · {p.area}
                    </div>
                    <div className="tiny muted" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {p.description}
                    </div>
                  </td>
                  <td className="small">
                    {p.employer_name ?? p.poster_name}
                    <div className="tiny muted">
                      {p.employer_name ? `${p.poster_name} · ` : ""}
                      {prettyPhone(p.poster_phone)}
                    </div>
                  </td>
                  <td className="small">{dateTime(p.scheduled_for)}</td>
                  <td className="num">
                    {p.hired}/{p.workers}
                  </td>
                  <td className="num">{p.applicants}</td>
                  <td className="num">{p.views}</td>
                  <td>
                    <Badge tone={p.status === "open" ? "green" : p.status === "removed" ? "red" : ""}>{p.status === "removed" ? "Taken down" : p.status}</Badge>
                    {p.closed_reason && <div className="tiny muted">{p.closed_reason}</div>}
                  </td>
                  <td>
                    {p.status !== "removed" && (
                      <Button size="sm" variant="danger" loading={busy === p.id} onClick={() => setTarget(p)}>
                        Take down
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmSheet
        open={Boolean(target)}
        title={`Take down "${target?.title}"?`}
        body="It comes off the board at once and applicants are told it's closed. The poster sees your reason. Bookings already paid for carry on."
        reasonLabel="Reason (shown to the poster and kept in the audit log)"
        confirmLabel="Take down"
        danger
        busy={Boolean(target && busy === target.id)}
        onCancel={() => setTarget(null)}
        onConfirm={(reason) => void run(target!.id, () => adminApi.post(`/posts/${target!.id}/remove`, { reason }).then(reload), "Taken down").then((done) => done && setTarget(null))}
      />
    </div>
  );
}

export function UsersPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const { data, reload } = useAdmin<{ users: Row[] }>(`/users?q=${encodeURIComponent(q)}`);
  const { busy, run } = useRun();
  const [target, setTarget] = useState<Row | null>(null);
  return (
    <div className="stack g-16">
      <Head title="Clients and accounts">
        <div className="head-search">
          <Input placeholder="Search name, phone or email" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Head>
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th>Role</th>
                <th className="num">Bookings</th>
                <th>Joined</th>
                <th>Account</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td>
                    {u.worker_status ? (
                      <Link className="link" to={`/admin/workers/${u.id}`}>
                        {u.full_name || "—"}
                      </Link>
                    ) : (
                      u.full_name || "—"
                    )}
                    {u.email && <div className="tiny muted">{u.email}</div>}
                  </td>
                  <td className="small">{prettyPhone(u.phone)}</td>
                  <td className="small">{u.worker_status ? `Worker (${u.worker_status})` : "Client"}</td>
                  <td className="num">{u.bookings}</td>
                  <td className="small muted">{dateTime(u.created_at)}</td>
                  <td>
                    <Button size="sm" variant={u.status === "active" ? "danger" : "outline"} loading={busy === u.id} onClick={() => setTarget(u)}>
                      {u.status === "active" ? "Suspend" : "Reactivate"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmSheet
        open={Boolean(target)}
        title={target?.status === "active" ? `Suspend ${target?.full_name || "this account"}?` : `Reactivate ${target?.full_name || "this account"}?`}
        body={target?.status === "active" ? "They're signed out at once and can't book or work until reactivated." : "They can sign in again straight away."}
        reasonLabel="Reason (kept in the audit log)"
        confirmLabel={target?.status === "active" ? "Suspend" : "Reactivate"}
        danger={target?.status === "active"}
        busy={Boolean(target && busy === target.id)}
        onCancel={() => setTarget(null)}
        onConfirm={(reason) =>
          void run(target!.id, () => adminApi.post(`/users/${target!.id}/status`, { status: target!.status === "active" ? "suspended" : "active", reason }).then(reload), "Updated").then((done) => done && setTarget(null))
        }
      />
    </div>
  );
}

export function Sms() {
  const { data } = useAdmin<{ messages: Row[]; connected: boolean }>("/sms");
  return (
    <div className="stack g-16">
      <Head title="SMS log" />
      {data && !data.connected && <Notice tone="warn">SMS isn't connected: these messages were written to the server log, not sent.</Notice>}
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>To</th>
                <th>Kind</th>
                <th>Message</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.messages.map((m) => (
                <tr key={m.id}>
                  <td className="small nowrap">{dateTime(m.created_at)}</td>
                  <td className="small nowrap">{prettyPhone(m.to_phone)}</td>
                  <td className="small">{m.purpose}</td>
                  <td className="small">{m.body}</td>
                  <td className="small">
                    <Badge tone={m.status === "SENT" ? "green" : m.status === "FAILED" ? "red" : ""}>{m.status.toLowerCase()}</Badge>
                    {m.attempts > 1 && <div className="tiny muted">{m.attempts} tries</div>}
                    {m.last_error && <div className="tiny red">{m.last_error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Team({ me }: { me: AdminMe }) {
  const { data, reload } = useAdmin<{ admins: Row[] }>(me.role === "owner" ? "/team" : null);
  const { busy, run } = useRun();
  const [f, setF] = useState({ name: "", email: "", role: "ops", password: "" });
  const [removing, setRemoving] = useState<Row | null>(null);
  if (me.role !== "owner") return <Notice>Only the owner manages the team.</Notice>;
  if (!data) return <Loading />;
  return (
    <div className="stack g-20">
      <Head title="Team and roles" />
      <ConfirmSheet
        open={Boolean(removing)}
        title={`Remove ${removing?.name ?? ""}?`}
        body="They lose access to the console at once. Their past actions stay in the audit log."
        confirmLabel="Remove"
        danger
        busy={Boolean(removing && busy === `x-${removing.id}`)}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void run(`x-${removing!.id}`, () => adminApi.put(`/team/${removing!.id}`, { remove: true }).then(reload), "Removed").then((done) => done && setRemoving(null))}
      />
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Authenticator</th>
              <th>Last sign-in</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.admins.map((a) => (
              <tr key={a.id}>
                <td>
                  {a.name}
                  <div className="tiny muted">{a.email}</div>
                </td>
                <td>
                  {a.role === "owner" || a.id === me.id ? (
                    a.role
                  ) : (
                    <select className="select" style={{ minHeight: 34, width: 120 }} value={a.role} onChange={(e) => void run(`r-${a.id}`, () => adminApi.put(`/team/${a.id}`, { role: e.target.value }).then(reload), "Role changed")}>
                      <option value="admin">admin</option>
                      <option value="ops">ops</option>
                      <option value="finance">finance</option>
                    </select>
                  )}
                </td>
                <td className="small">{a.totp_enabled ? "Set up" : "Not yet"}</td>
                <td className="small muted">{a.last_login_at ? dateTime(a.last_login_at) : "—"}</td>
                <td>
                  {a.role !== "owner" && a.id !== me.id && (
                    <div className="row g-6">
                      <Button size="sm" loading={busy === `t-${a.id}`} onClick={() => void run(`t-${a.id}`, () => adminApi.put(`/team/${a.id}`, { resetAuthenticator: true }).then(reload), "They'll set up the authenticator again")}>
                        Reset authenticator
                      </Button>
                      <Button size="sm" variant="danger" loading={busy === `x-${a.id}`} onClick={() => setRemoving(a)}>
                        Remove
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card stack g-12" style={{ maxWidth: 520 }}>
        <div className="strong">Add a team member</div>
        <p className="small muted">ops: workers, jobs, disputes and reports. finance: payments and payouts. admin: everything except the team.</p>
        <Input label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Select label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="ops">ops</option>
          <option value="finance">finance</option>
          <option value="admin">admin</option>
        </Select>
        <Input label="Temporary password" type="password" hint="At least 12 characters. They set up their authenticator on first sign-in." value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <Button variant="primary" loading={busy === "add"} onClick={() => void run("add", () => adminApi.post("/team", f).then(() => (setF({ name: "", email: "", role: "ops", password: "" }), reload())), "Added")}>
          Add
        </Button>
      </div>
    </div>
  );
}

export function Audit() {
  const { data } = useAdmin<{ entries: Row[] }>("/audit");
  return (
    <div className="stack g-16">
      <Head title="Audit log" />
      <p className="small muted">Every admin action. Status changes and payments on each job are in that job's timeline.</p>
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>Target</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td className="small nowrap">{dateTime(e.created_at)}</td>
                  <td className="small">{e.admin_name ?? "—"}</td>
                  <td className="small">{e.action}</td>
                  <td className="small">
                    {e.target_type === "job" ? (
                      <Link className="link" to={`/admin/jobs/${e.target_id}`}>
                        job
                      </Link>
                    ) : e.target_type === "worker" ? (
                      <Link className="link" to={`/admin/workers/${e.target_id}`}>
                        worker
                      </Link>
                    ) : (
                      e.target_type ?? ""
                    )}
                  </td>
                  <td className="mono">{Object.keys(e.detail ?? {}).length ? JSON.stringify(e.detail) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export const statusLabel = (s: JobStatus) => STATUS_LABEL[s];
