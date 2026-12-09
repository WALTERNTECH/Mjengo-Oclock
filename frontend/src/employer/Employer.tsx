import "../styles/admin.css";
import "../styles/employer.css";
import { ArrowLeft, Building2, Check, MapPin, Receipt, Users, UsersRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api, errorMessage, fieldErrors } from "../api/client";
import { Mark } from "../components/Logo";
import { Button, Input, Notice, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/toast";
import { MembershipCtx, emp, type Membership, type Role } from "./api";
import { BookCrew } from "./BookCrew";
import PostForm from "../posts/PostForm";
import { ManagePost, MyPosts } from "../posts/Manage";
import { CompanyPage, CrewDetail, Crews, JobDetail, Jobs, OverviewPage, Sites, Spending, Team, Workers } from "./pages";
import { Shell } from "./Shell";

// The employer dashboard (PRD Phase 2: enterprise accounts for construction companies).
// Anyone signed in to the app can set up a company or accept an invitation to one; the
// dashboard then books crews, tracks every worker, keeps sites, and reports spending.

type Invite = { id: string; employer: string; role: Role; invitedBy: string | null; at: string };
type MeResponse = { employer: Membership["employer"] | null; me: Membership["me"] | null; invites: Invite[] };

export default function Employer() {
  const { me, ready } = useAuth();
  const loc = useLocation();
  const [state, setState] = useState<MeResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setState(await emp.get<MeResponse>("/me"));
      setFailed(null);
    } catch (e) {
      setFailed(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    if (me) void load();
  }, [me?.id, load]); // eslint-disable-line react-hooks/exhaustive-deps

  if (ready && !me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (failed)
    return (
      <div className="auth">
        <div className="auth-card">
          <Notice tone="error">{failed}</Notice>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      </div>
    );
  if (!state)
    return (
      <div className="auth">
        <Spinner />
      </div>
    );
  if (!state.employer || !state.me) return <Start invites={state.invites} onDone={load} />;
  return (
    <MembershipCtx.Provider value={{ employer: state.employer, me: state.me, reload: load }}>
      <Shell>
        <Routes>
          <Route index element={<OverviewPage />} />
          <Route path="book" element={<BookCrew />} />
          <Route path="posts" element={<MyPosts company />} />
          <Route path="posts/new" element={<PostForm company />} />
          <Route path="posts/:id" element={<ManagePost company />} />
          <Route path="crews" element={<Crews />} />
          <Route path="crews/:id" element={<CrewDetail />} />
          <Route path="jobs" element={<Jobs />} />
          <Route path="jobs/:id" element={<JobDetail />} />
          <Route path="sites" element={<Sites />} />
          <Route path="workers" element={<Workers />} />
          <Route path="spending" element={<Spending />} />
          <Route path="team" element={<Team />} />
          <Route path="company" element={<CompanyPage />} />
          <Route path="*" element={<Navigate to="/employer" replace />} />
        </Routes>
      </Shell>
    </MembershipCtx.Provider>
  );
}

const ROLE_WORDS: Record<Role, string> = { owner: "an owner", manager: "a manager", viewer: "a viewer" };

/** Set up a company account, or join one you've been added to. */
function Start({ invites, onDone }: { invites: Invite[]; onDone: () => Promise<void> }) {
  const { me, setMe } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ name: "", kraPin: "", billingEmail: "", fullName: me?.fullName ?? "" });
  const [agree, setAgree] = useState(Boolean(me?.termsAcceptedAt));
  const [busy, setBusy] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const needName = !me?.fullName;
  const needTerms = !me?.termsAcceptedAt;

  /** A name and the terms are needed before anyone books on the company's behalf. */
  const profile = async () => {
    if (!needName && !needTerms) return;
    const r = await api.patch("/me", { ...(needName ? { fullName: f.fullName.trim() } : {}), ...(needTerms ? { acceptTerms: true } : {}) });
    setMe(r.data.user);
  };
  const check = () => {
    if (needName && f.fullName.trim().length < 2) return setErrors({ fullName: "Enter your full name" }), false;
    if (needTerms && !agree) return setError("Accept the terms to continue"), false;
    return true;
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError(null);
    if (!check()) return;
    setBusy("create");
    try {
      await profile();
      await emp.post("/", { name: f.name, kraPin: f.kraPin, billingEmail: f.billingEmail });
      toast("Company account ready", "ok");
      await onDone();
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  };
  const answer = async (inv: Invite, yes: boolean) => {
    setError(null);
    if (yes && !check()) return;
    setBusy(inv.id);
    try {
      if (yes) await profile();
      await emp.post(`/invites/${inv.id}/${yes ? "accept" : "decline"}`);
      if (yes) toast(`You've joined ${inv.employer}`, "ok");
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="auth emp-start">
      <div className="auth-card wide">
        <div className="row g-10">
          <Mark size={40} />
          <span className="badge ink">For companies</span>
        </div>
        <div className="stack g-8">
          <h1>{invites.length ? "You've been added to a company" : "Hire crews for your company"}</h1>
          <p className="muted small">Book several vetted workers at once, keep your sites on file, track every worker and see what each site costs, in one dashboard for your team.</p>
        </div>

        {invites.map((inv) => (
          <div key={inv.id} className="emp-invite">
            <span className="ic">
              <Building2 />
            </span>
            <span className="grow">
              <b>{inv.employer}</b>
              <small>
                {inv.invitedBy ? `${inv.invitedBy} added you` : "You were added"} as {ROLE_WORDS[inv.role]}
              </small>
            </span>
            <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void answer(inv, false)}>
              Decline
            </Button>
            <Button size="sm" variant="primary" loading={busy === inv.id} disabled={Boolean(busy) && busy !== inv.id} onClick={() => void answer(inv, true)}>
              Join
            </Button>
          </div>
        ))}

        {(needName || needTerms) && (
          <div className="stack g-12">
            {needName && <Input label="Your full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} error={errors.fullName} autoComplete="name" />}
            {needTerms && (
              <label className="check">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>
                  I agree to the{" "}
                  <Link to="/legal/terms" className="link" target="_blank">
                    terms
                  </Link>
                  , the{" "}
                  <Link to="/legal/policies" className="link" target="_blank">
                    cancellation, refund and dispute policy
                  </Link>{" "}
                  and the{" "}
                  <Link to="/legal/privacy" className="link" target="_blank">
                    privacy notice
                  </Link>
                  .
                </span>
              </label>
            )}
          </div>
        )}

        <form className="stack g-14" onSubmit={create}>
          {invites.length ? <div className="section-label">Or set up your own company</div> : null}
          <Input label="Company name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} autoComplete="organization" placeholder="Kijenge Builders Ltd" />
          <div className="grid-2">
            <Input label="KRA PIN (optional)" value={f.kraPin} onChange={(e) => setF({ ...f, kraPin: e.target.value })} error={errors.kraPin} placeholder="P051234567X" hint="Shown on your statements." />
            <Input label="Accounts email (optional)" type="email" value={f.billingEmail} onChange={(e) => setF({ ...f, billingEmail: e.target.value })} error={errors.billingEmail} autoComplete="email" />
          </div>
          {error && <div className="notice error small">{error}</div>}
          <Button variant={invites.length ? "outline" : "primary"} size="lg" block loading={busy === "create"} disabled={Boolean(busy) && busy !== "create"} type="submit">
            Create company account
          </Button>
        </form>

        <ul className="emp-points">
          <li>
            <UsersRound /> Book up to 30 workers of one trade with a single M-Pesa payment
          </li>
          <li>
            <MapPin /> Save your sites once and book straight to them
          </li>
          <li>
            <Users /> Add managers who book and approve, and viewers who only look
          </li>
          <li>
            <Receipt /> Monthly spending by site and trade, with a CSV for your accounts
          </li>
          <li>
            <Check /> The same vetted workers, escrow and refunds as every booking
          </li>
        </ul>
        <Link to="/" className="link small row g-4">
          <ArrowLeft size={14} /> Back to the app
        </Link>
      </div>
    </div>
  );
}
