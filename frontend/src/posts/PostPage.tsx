import { BadgeCheck, Building2, CalendarClock, Clock, MapPin, Users, Wallet } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, invalidate, useApi } from "../api/client";
import { Badge, Button, Empty, LinkButton, Notice, PageHead, Sheet, Skeleton, Textarea } from "../components/ui";
import { ago, kes, when } from "../lib/format";
import { APP_LABEL, APP_TONE, isMissing, type Block, type PostDetail } from "./api";
import "../styles/posts.css";

// One post on the board, as a worker or visitor sees it: the area, the start, the work and
// the pay. The address and the poster's number come only with a hire.

const BLOCK: Record<Exclude<Block, null>, string> = {
  closed: "This post isn't taking applications any more.",
  sign_in: "Sign in to apply.",
  own_post: "This is your post.",
  not_worker: "Only vetted Mjengo O'clock workers can apply. It takes a few minutes to apply, and we check your ID before you get work.",
  not_approved: "Your worker application is still being reviewed. You can apply once you're approved.",
  wrong_trade: "This post is for another trade than yours.",
};

export default function PostPage() {
  const { id } = useParams();
  const { data, error, reload } = useApi<PostDetail>(`/posts/${id}`, { staleMs: 10_000 });
  const [applying, setApplying] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (error && !data)
    return (
      <Empty icon={<Users />} title={isMissing(error) ? "Post not found" : "Couldn't load this post"}>
        {isMissing(error) ? (
          <Link to="/board" className="link">
            Back to the board
          </Link>
        ) : (
          <Button onClick={() => void reload()}>Try again</Button>
        )}
      </Empty>
    );
  if (!data) return <Skeleton h={320} />;
  const { post: p, block, manage } = data;

  const send = async (path: string, body?: unknown, msg?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/posts/${p.id}/${path}`, body ?? {});
      await reload();
      void invalidate("/posts");
      setApplying(false);
      if (msg) setDone(msg);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack g-20 post-wrap">
      <PageHead title={p.title} back="/board" />
      <div className="post-grid">
        <div className="stack g-16">
          <section className="card stack g-14">
            <div className="row wrap g-8">
              <Badge>{p.category}</Badge>
              {p.company && <Badge icon={<Building2 size={12} />}>Company</Badge>}
              {p.status !== "open" && <Badge tone="ink">{p.status === "filled" ? "Filled" : "Closed"}</Badge>}
            </div>
            <dl className="facts">
              <div>
                <dt>Where</dt>
                <dd className="row g-4">
                  <MapPin size={15} /> {p.area}
                  {p.km != null ? <span className="muted small"> · {p.km} km from you</span> : null}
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
                <dt>Workers</dt>
                <dd className="row g-4">
                  <Users size={15} /> {p.workers} needed · {p.spotsLeft} {p.spotsLeft === 1 ? "place" : "places"} left
                </dd>
              </div>
            </dl>
            <div className="stack g-6">
              <div className="strong">What needs doing</div>
              <p className="post-desc" style={{ margin: 0 }}>
                {p.description}
              </p>
            </div>
            <p className="tiny muted" style={{ margin: 0 }}>
              Posted by {p.postedBy} {ago(p.postedAt)} · {p.applicants} {p.applicants === 1 ? "applicant" : "applicants"} · {p.ref}
            </p>
          </section>
          <Notice icon={<BadgeCheck size={18} />}>
            The exact address and the poster's contacts come with the booking once you're hired. Never pay anyone to get a job, and report any post that asks you to.
          </Notice>
        </div>

        <aside className="post-side stack g-12">
          <div className="card stack g-12">
            <div className="post-pay">
              <small>Each worker earns</small>
              <b style={{ fontSize: 24 }}>{kes(p.earn)}</b>
              <small>after Mjengo O'clock's fee, paid to M-Pesa when the poster approves the work</small>
            </div>
            <div className="row g-8 small">
              <Wallet size={16} className="green" />
              <span>The poster pays into escrow when they hire, before you start.</span>
            </div>
            {done && <Notice tone="ok">{done}</Notice>}
            {err && <Notice tone="error">{err}</Notice>}

            {p.myStatus === "hired" ? (
              <>
                <Notice tone="ok">You're hired for this job.</Notice>
                <LinkButton to="/work" variant="primary" block>
                  Open my jobs
                </LinkButton>
              </>
            ) : p.myStatus === "applied" ? (
              <>
                <div className="row between">
                  <span className="strong">Your application</span>
                  <Badge tone={APP_TONE.applied}>{APP_LABEL.applied}</Badge>
                </div>
                {data.post.myNote && <p className="small muted" style={{ margin: 0 }}>“{data.post.myNote}”</p>}
                <Button
                  block
                  onClick={() => {
                    setNote(data.post.myNote ?? "");
                    setApplying(true);
                  }}
                >
                  Edit my note
                </Button>
                <Button block variant="ghost" loading={busy} onClick={() => void send("withdraw", undefined, "Application withdrawn.")}>
                  Withdraw
                </Button>
              </>
            ) : p.myStatus && p.myStatus !== "withdrawn" ? (
              <div className="row between">
                <span className="small">Your application</span>
                <Badge tone={APP_TONE[p.myStatus]}>{APP_LABEL[p.myStatus]}</Badge>
              </div>
            ) : block ? (
              <>
                <p className="small muted" style={{ margin: 0 }}>
                  {block === "wrong_trade" ? `This post is for ${p.category.toLowerCase()} work, not your trade.` : BLOCK[block]}
                </p>
                {block === "sign_in" && (
                  <LinkButton to={`/login?next=${encodeURIComponent(`/board/${p.id}`)}`} variant="primary" block>
                    Sign in to apply
                  </LinkButton>
                )}
                {block === "not_worker" && (
                  <LinkButton to="/work" variant="primary" block>
                    Apply to work with us
                  </LinkButton>
                )}
              </>
            ) : (
              <Button
                variant="primary"
                size="lg"
                block
                onClick={() => {
                  setNote("");
                  setApplying(true);
                }}
              >
                {p.myStatus === "withdrawn" ? "Apply again" : "Apply"}
              </Button>
            )}
            {manage && (
              <LinkButton to={manage} block>
                Manage this post
              </LinkButton>
            )}
          </div>
        </aside>
      </div>

      <Sheet open={applying} onClose={() => setApplying(false)} title={p.myStatus === "applied" ? "Edit your note" : `Apply: ${p.title}`}>
        <div className="stack g-14">
          <p className="small muted" style={{ margin: 0 }}>
            {p.service}, {p.work}, starting {when(p.start)} in {p.area}. You earn {kes(p.earn)}.
          </p>
          <Textarea
            label="A note for the poster (optional)"
            placeholder="e.g. I've done work like this for four years and I'm free that day."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={400}
            rows={4}
            hint="The poster also sees your name, photo, rating, jobs done and how far away you are. Phone numbers are removed: you talk through the booking once hired."
          />
          {err && <Notice tone="error">{err}</Notice>}
          <Button variant="primary" size="lg" block loading={busy} onClick={() => void send("apply", { note }, p.myStatus === "applied" ? "Note updated." : "Applied. We'll tell you when the poster decides.")}>
            {p.myStatus === "applied" ? "Save note" : "Send application"}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
