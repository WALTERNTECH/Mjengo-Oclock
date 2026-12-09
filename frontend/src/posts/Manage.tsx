import { BadgeCheck, CalendarClock, Clock, ExternalLink, Eye, MapPin, Megaphone, Star, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, invalidate, useApi } from "../api/client";
import { PaymentSheet } from "../components/PaymentSheet";
import { Badge, Button, Empty, LinkButton, Notice, Skeleton } from "../components/ui";
import { ago, kes, when } from "../lib/format";
import type { Started } from "../types";
import { APP_LABEL, APP_TONE, isMissing, POST_LABEL, POST_TONE, type Applicant, type Manage, type MyPost } from "./api";
import { PostTile } from "./Board";
import { Top } from "./PostForm";
import "../styles/posts.css";

// The poster's side of the board: their posts, and for each one the applicants to choose
// from. Hiring opens one M-Pesa prompt for everyone chosen; the money is held in escrow and
// each hire becomes a booking with the worker already assigned.

export function MyPosts({ company = false }: { company?: boolean }) {
  const base = company ? "/employer/posts" : "/posts";
  const { data, loading } = useApi<{ posts: MyPost[] }>(`/posts/mine${company ? "?company=1" : ""}`, { staleMs: 10_000 });
  const open = data?.posts.filter((p) => p.status === "open") ?? [];
  const past = data?.posts.filter((p) => p.status !== "open") ?? [];
  const tile = (p: MyPost) => (
    <PostTile
      key={p.id}
      p={p}
      to={`${base}/${p.id}`}
      badge={
        p.status === "open" ? (
          p.waiting ? <Badge tone="amber">{p.waiting} to review</Badge> : <Badge tone="green">Open</Badge>
        ) : (
          <Badge tone={POST_TONE[p.status]}>{POST_LABEL[p.status]}</Badge>
        )
      }
    />
  );
  return (
    <div className="stack g-20">
      <Top company={company} title="Job posts" back={company ? undefined : "/jobs"} sub="Work you've posted on the job board, and the workers who applied.">
        <LinkButton to={`${base}/new`} variant="primary" size="sm" icon={<Megaphone size={16} />}>
          Post a job
        </LinkButton>
      </Top>
      {loading && <Skeleton h={160} />}
      {data && !data.posts.length && (
        <Empty icon={<Megaphone />} title="No posts yet">
          <p className="small">Post the work, and vetted workers of that trade apply. You pick who to hire.</p>
          <LinkButton to={`${base}/new`} variant="primary">
            Post a job
          </LinkButton>
        </Empty>
      )}
      {open.length > 0 && (
        <section className="stack g-10">
          <div className="section-title">Open</div>
          <div className="board-list">{open.map(tile)}</div>
        </section>
      )}
      {past.length > 0 && (
        <section className="stack g-10">
          <div className="section-title">Past</div>
          <div className="board-list">{past.map(tile)}</div>
        </section>
      )}
    </div>
  );
}

export function ManagePost({ company = false }: { company?: boolean }) {
  const { id } = useParams();
  const base = company ? "/employer/posts" : "/posts";
  const { data, error, reload } = useApi<Manage>(`/posts/${id}/manage`, { staleMs: 5_000 });
  const [picked, setPicked] = useState<string[]>([]);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const room = data ? Math.max(0, data.post.spotsLeft - data.post.pending) : 0;
  const chosen = useMemo(() => data?.applicants.filter((a) => picked.includes(a.id)) ?? [], [data, picked]);

  if (error && !data)
    return (
      <Empty icon={<Megaphone />} title={isMissing(error) ? "Post not found" : "Couldn't load this post"}>
        {isMissing(error) ? (
          <Link to={base} className="link">
            Back to your posts
          </Link>
        ) : (
          <Button onClick={() => void reload()}>Try again</Button>
        )}
      </Empty>
    );
  if (!data) return <Skeleton h={320} />;
  const { post: p, canManage } = data;
  const open = p.status === "open";
  const waiting = data.applicants.filter((a) => a.status === "applied");

  const toggle = (a: Applicant) =>
    setPicked((cur) => (cur.includes(a.id) ? cur.filter((x) => x !== a.id) : cur.length >= room ? cur : [...cur, a.id]));

  const act = async (key: string, path: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(key);
    setErr(null);
    try {
      await api.post(`/posts/${p.id}/${path}`, {});
      setPicked((cur) => cur.filter((x) => x !== key));
      await reload();
      void invalidate("/posts");
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack g-20 post-wrap">
      <Top company={company} title={p.title} back={base} sub={`${p.ref} · posted ${ago(p.postedAt)}`}>
        <LinkButton to={`/board/${p.id}`} size="sm" icon={<ExternalLink size={15} />}>
          See it on the board
        </LinkButton>
      </Top>

      <div className="post-grid">
        <div className="stack g-16">
          <section className="card stack g-12">
            <div className="row wrap g-8">
              <Badge tone={POST_TONE[open ? "open" : p.status]}>{POST_LABEL[open ? "open" : p.status]}</Badge>
              <Badge>{p.category}</Badge>
              <span className="small muted row g-4">
                <Eye size={14} /> {p.views} {p.views === 1 ? "view" : "views"}
              </span>
            </div>
            {p.status === "removed" && p.closedReason && <Notice tone="warn">Taken down by Mjengo O'clock: {p.closedReason}</Notice>}
            <dl className="facts">
              <div>
                <dt>Where</dt>
                <dd className="row g-4">
                  <MapPin size={15} />
                  <span className="stack">
                    <span>{p.site ?? p.address}</span>
                    {p.site && !/^pinned location/i.test(p.address) && <span className="small muted">{p.address}</span>}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Starts</dt>
                <dd className="row g-4">
                  <CalendarClock size={15} /> {when(p.start)}
                </dd>
              </div>
              <div>
                <dt>The work</dt>
                <dd className="row g-4">
                  <Clock size={15} /> {p.service} · {p.work}
                </dd>
              </div>
              <div>
                <dt>Hired</dt>
                <dd className="row g-4">
                  <Users size={15} /> {p.hired} of {p.workers}
                  {p.pending ? <span className="muted small"> · {p.pending} awaiting payment</span> : null}
                </dd>
              </div>
            </dl>
            <p className="small muted" style={{ margin: 0 }}>
              Each hire costs {kes(p.total)} (the worker earns {kes(p.earn)}). {p.poNumber ? `PO ${p.poNumber}.` : ""}
            </p>
          </section>

          <section className="stack g-10">
            <div className="row between">
              <div className="section-title">Applicants{data.applicants.length ? ` (${data.applicants.length})` : ""}</div>
              {open && canManage && waiting.length > 0 && room > 0 && <span className="small muted">Choose up to {room}</span>}
            </div>
            {err && <Notice tone="error">{err}</Notice>}
            {!data.applicants.length && (
              <div className="card small muted">
                {open
                  ? "No applications yet. Vetted workers of this trade nearby were told about the post; applications usually come in within a few hours."
                  : "Nobody applied to this post."}
              </div>
            )}
            {data.applicants.map((a) => {
              const selectable = open && canManage && a.status === "applied" && room > 0;
              const on = picked.includes(a.id);
              return (
                <div key={a.id} className={`card applicant ${on ? "picked" : ""}`}>
                  {selectable ? (
                    <input type="checkbox" className="pick" checked={on} onChange={() => toggle(a)} aria-label={`Choose ${a.name}`} disabled={!on && picked.length >= room} />
                  ) : (
                    <span style={{ width: 20 }} />
                  )}
                  <div className="row g-12" style={{ alignItems: "flex-start" }}>
                    {a.photo ? (
                      <img src={a.photo} alt="" width={48} height={48} style={{ borderRadius: 99, objectFit: "cover", flex: "none" }} />
                    ) : (
                      <span className="cat-icon" style={{ width: 48, height: 48, borderRadius: 99 }}>
                        {a.name[0]}
                      </span>
                    )}
                    <div className="stack g-6 grow">
                      <div className="row wrap g-8">
                        <span className="strong">{a.name}</span>
                        {a.idVerified && (
                          <span className="small green row g-4">
                            <BadgeCheck size={14} /> ID checked
                          </span>
                        )}
                      </div>
                      <div className="post-meta">
                        <span>
                          <Star />
                          {a.rating != null ? `${a.rating} (${a.ratings})` : "New"}
                        </span>
                        <span>
                          {a.jobsDone} {a.jobsDone === 1 ? "job" : "jobs"} done
                        </span>
                        <span>
                          {a.years} {a.years === 1 ? "year" : "years"} in the trade
                        </span>
                        {a.km != null && (
                          <span>
                            <MapPin />
                            {a.km} km away
                          </span>
                        )}
                      </div>
                      {a.note && <div className="applicant-note">{a.note}</div>}
                      <span className="tiny muted">Applied {ago(a.appliedAt)}</span>
                    </div>
                  </div>
                  <div className="stack g-8" style={{ alignItems: "flex-end" }}>
                    <Badge tone={APP_TONE[a.status]}>{APP_LABEL[a.status]}</Badge>
                    {a.jobLink && (
                      <Link to={a.jobLink} className="small link">
                        Booking
                      </Link>
                    )}
                    {open && canManage && a.status === "applied" && (
                      <Button size="sm" variant="ghost" loading={busy === a.id} onClick={() => void act(a.id, `applications/${a.id}/decline`, `Turn down ${a.name}? They'll be told they weren't chosen.`)}>
                        Not this time
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          {picked.length > 0 && (
            <div className="hire-bar">
              <div className="stack">
                <span className="strong">
                  {picked.length} chosen · {kes(p.total * picked.length)}
                </span>
                <span className="small">Held in escrow until you approve the work</span>
              </div>
              <Button variant="primary" onClick={() => setPaying(true)}>
                Hire and pay
              </Button>
            </div>
          )}
        </div>

        <aside className="post-side stack g-12">
          {data.hires.length > 0 && (
            <div className="card stack g-10">
              <div className="strong">Bookings from this post</div>
              {data.hires.map((h) => (
                <Link key={h.id} to={h.link} className="row between small" style={{ color: "inherit" }}>
                  <span>
                    {h.ref} · {h.worker ?? "Finding a worker"}
                  </span>
                  <span className="muted">{h.status === "PENDING_PAYMENT" ? "Unpaid" : h.status.replace(/_/g, " ").toLowerCase()}</span>
                </Link>
              ))}
            </div>
          )}
          <div className="card stack g-10">
            <div className="strong">How hiring works</div>
            <p className="small muted" style={{ margin: 0 }}>
              Tick the workers you want and pay once with M-Pesa. Each one gets a booking with your address and the start time, and you follow them in My jobs. They're paid only when you approve the work.
            </p>
            {open && canManage && (
              <Button block variant="ghost" loading={busy === "close"} onClick={() => void act("close", "close", "Close this post? It comes off the board and waiting applicants are told it's closed.")}>
                Close the post
              </Button>
            )}
            {!canManage && <Notice>You can see this post but your role can't hire.</Notice>}
          </div>
        </aside>
      </div>

      {paying && (
        <PaymentSheet
          open
          onClose={() => {
            setPaying(false);
            void reload();
          }}
          title={`Hire ${chosen.length === 1 ? chosen[0].name : `${chosen.length} workers`}`}
          amount={p.total * picked.length}
          summary={
            <p className="small muted">
              {chosen.map((a) => a.name).join(", ")} for {p.title.toLowerCase()}, {when(p.start)}. Held in escrow until you approve the work.
            </p>
          }
          start={(phone) => api.post<{ payment: Started }>(`/posts/${p.id}/hire`, { applicationIds: picked, phone }).then((r) => r.data.payment)}
          onPaid={() => {
            setPicked([]);
            void reload();
            void invalidate("/posts", "/jobs");
          }}
          doneLabel="Back to the post"
        />
      )}
    </div>
  );
}
