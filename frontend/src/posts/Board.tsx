import { CalendarClock, Clock, Megaphone, MapPin, Search, Users } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import { Badge, Empty, LinkButton, PageHead, Select, Skeleton } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { ago, kes, when } from "../lib/format";
import { APP_LABEL, APP_TONE, type BoardList, type MyApplication, type PostCard } from "./api";
import "../styles/posts.css";

// The jobs board: work posted by clients and companies. Anyone can read it; approved
// workers of the trade apply, and the poster hires through the app.

export default function Board() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const trade = params.get("trade") ?? "";
  const sort = params.get("sort") ?? "soon";
  const [q, setQ] = useState(params.get("q") ?? "");
  const key = useMemo(() => {
    const s = new URLSearchParams();
    if (trade) s.set("trade", trade);
    if (sort !== "soon") s.set("sort", sort);
    if (params.get("q")) s.set("q", params.get("q")!);
    const qs = s.toString();
    return `/posts${qs ? `?${qs}` : ""}`;
  }, [trade, sort, params]);
  const { data, loading } = useApi<BoardList>(key, { staleMs: 15_000 });
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const worker = data?.viewer?.worker;
  const isWorker = worker?.status === "approved";
  const total = data?.trades.reduce((s, t) => s + t.n, 0) ?? 0;

  return (
    <div className="stack g-20">
      <PageHead
        title="Job board"
        right={
          <LinkButton to={me?.employer ? "/employer/posts/new" : "/posts/new"} size="sm" variant="primary" icon={<Megaphone size={16} />}>
            Post a job
          </LinkButton>
        }
      />
      <p className="small muted" style={{ marginTop: -12 }}>
        Work posted by people and companies around Nairobi, at Mjengo O'clock rates. Workers apply, the poster chooses, and the pay is held in escrow before anyone starts.
        {me?.workerStatus && (
          <>
            {" "}
            <Link to="/board/mine" className="link">
              My applications
            </Link>
          </>
        )}
        {me && (
          <>
            {" · "}
            <Link to={me.employer ? "/employer/posts" : "/posts"} className="link">
              My posts
            </Link>
          </>
        )}
      </p>

      <form
        className="board-tools"
        onSubmit={(e) => {
          e.preventDefault();
          set("q", q.trim());
        }}
      >
        <div className="input-group">
          <span className="prefix">
            <Search size={18} />
          </span>
          <input className="input" placeholder="Search: painting, Kilimani, gypsum…" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => set("q", q.trim())} aria-label="Search posts" />
        </div>
        <Select aria-label="Sort" value={sort} onChange={(e) => set("sort", e.target.value === "soon" ? "" : e.target.value)}>
          <option value="soon">Starting soonest</option>
          <option value="new">Newest</option>
          <option value="pay">Best pay</option>
          {worker?.located && <option value="near">Nearest to me</option>}
        </Select>
      </form>

      {data && (
        <div className="trade-pick swipe" role="group" aria-label="Trade">
          <button type="button" aria-pressed={!trade} onClick={() => set("trade", "")}>
            All <span className="n">{total}</span>
          </button>
          {data.trades.map((t) => (
            <button key={t.id} type="button" aria-pressed={trade === t.id} onClick={() => set("trade", trade === t.id ? "" : t.id)}>
              {t.name} <span className="n">{t.n}</span>
            </button>
          ))}
        </div>
      )}

      {loading && (
        <div className="board-list">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} h={170} />
          ))}
        </div>
      )}
      {data && !data.posts.length && (
        <Empty icon={<Megaphone />} title={trade || params.get("q") ? "No posts match" : "No open posts yet"}>
          <p className="small">Post the work you need done and vetted workers of that trade will apply.</p>
          <LinkButton to={me?.employer ? "/employer/posts/new" : "/posts/new"} variant="primary">
            Post a job
          </LinkButton>
        </Empty>
      )}
      {data && data.posts.length > 0 && (
        <div className="board-list">
          {data.posts.map((p) => (
            <PostTile key={p.id} p={p} worker={isWorker} />
          ))}
        </div>
      )}
    </div>
  );
}

export function PostTile({ p, worker, to, badge }: { p: PostCard; worker?: boolean; to?: string; badge?: ReactNode }) {
  const status = p.myStatus;
  return (
    <Link to={to ?? `/board/${p.id}`} className="card card-link post-card">
      <div className="row between g-8" style={{ alignItems: "flex-start" }}>
        <h3>{p.title}</h3>
        {badge ?? (status ? <Badge tone={APP_TONE[status]}>{APP_LABEL[status]}</Badge> : p.mine ? <Badge tone="ink">Your post</Badge> : null)}
      </div>
      <div className="post-meta">
        <span>{p.category}</span>
        <span>
          <MapPin />
          {p.area}
          {p.km != null ? ` · ${p.km} km` : ""}
        </span>
        <span>
          <CalendarClock />
          {when(p.start)}
        </span>
        <span>
          <Clock />
          {p.work}
        </span>
      </div>
      <p className="small muted" style={{ margin: 0, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        {p.description}
      </p>
      <div className="post-foot">
        <span className="post-pay">
          <b>{kes(p.earn)}</b>
          <small>{worker ? "you earn, per worker" : "each worker earns"}</small>
        </span>
        <span className="stack" style={{ alignItems: "flex-end", gap: 2 }}>
          <span className="small row g-4">
            <Users size={14} /> {p.spotsLeft} of {p.workers} {p.workers === 1 ? "place" : "places"} left
          </span>
          <span className="tiny muted">
            {p.postedBy} · {ago(p.postedAt)}
          </span>
        </span>
      </div>
    </Link>
  );
}

export function MyApplications() {
  const { data, loading } = useApi<{ applications: MyApplication[] }>("/posts/applications", { staleMs: 10_000 });
  const open = data?.applications.filter((a) => a.myStatus === "applied" || a.myStatus === "hired") ?? [];
  const past = data?.applications.filter((a) => !(a.myStatus === "applied" || a.myStatus === "hired")) ?? [];
  return (
    <div className="stack g-20">
      <PageHead title="My applications" back="/board" />
      {loading && <Skeleton h={160} />}
      {data && !data.applications.length && (
        <Empty icon={<Megaphone />} title="No applications yet">
          <p className="small">Find work posted for your trade and apply in a tap.</p>
          <LinkButton to="/board" variant="primary">
            Open the board
          </LinkButton>
        </Empty>
      )}
      {open.length > 0 && (
        <section className="stack g-10">
          <div className="section-title">Open</div>
          <div className="board-list">
            {open.map((a) => (
              <PostTile key={a.id} p={a} worker to={a.jobId && a.myStatus === "hired" ? `/work/jobs/${a.jobId}` : `/board/${a.id}`} />
            ))}
          </div>
        </section>
      )}
      {past.length > 0 && (
        <section className="stack g-10">
          <div className="section-title">Past</div>
          <div className="board-list">
            {past.map((a) => (
              <PostTile key={a.id} p={a} worker />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
