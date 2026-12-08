import { ChevronDown, LogOut, Menu, Plus, Smartphone, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Mark } from "../components/Logo";
import { useTableLabels } from "../console/kit";
import { useAuth, useConfig } from "../context/AuthContext";
import { initials, prettyPhone } from "../lib/format";
import { canBook, emp, useMembership, type Overview } from "./api";
import { DASHBOARD, findCurrent, GROUPS } from "./nav";

// The employer dashboard's frame, the same as the operations console's: a sidebar with
// Dashboard first and groups that open like dropdowns, a top bar with the page's place and
// "Book a crew". On a phone the sidebar slides in, tables turn into cards and dialogs rise
// from the bottom.

type Badge = { n?: number; tone: "bad" | "wait" | "info" };
type Counts = Overview["counts"];

const CountsCtx = createContext<{ counts: Counts | null; reload: () => Promise<void> }>({ counts: null, reload: async () => {} });
/** Menu badges, refreshed every 30 seconds and whenever a page changes something. */
export const useCounts = () => useContext(CountsCtx);

function badgesFrom(c: Counts | null): Record<string, Badge | undefined> {
  if (!c) return {};
  const needs = c.to_approve + c.extras + c.unassigned + c.disputed;
  return {
    crews: c.unpaid ? { n: c.unpaid, tone: "bad" } : undefined,
    jobs: needs ? { n: needs, tone: c.unassigned || c.extras ? "bad" : "wait" } : undefined,
  };
}

function BadgeView({ b }: { b?: Badge }) {
  if (!b) return null;
  return b.n ? <span className={`nav-count ${b.tone}`}>{b.n > 99 ? "99+" : b.n}</span> : <span className={`nav-dot ${b.tone}`} aria-label="Needs a look" />;
}

export function Shell({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const m = useMembership();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [drawer, setDrawer] = useState(false);
  const main = useRef<HTMLElement>(null);
  const current = findCurrent(loc.pathname);

  const reload = useCallback(async () => {
    try {
      setCounts((await emp.get<Overview>("/overview")).counts);
    } catch {
      /* keep the last counts */
    }
  }, []);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void reload(), 30_000);
    return () => clearInterval(t);
  }, [reload]);
  useEffect(() => {
    setDrawer(false);
    void reload();
  }, [loc.pathname, reload]);
  useEffect(() => {
    document.body.classList.toggle("locked", drawer);
    return () => document.body.classList.remove("locked");
  }, [drawer]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    document.title = `${m.employer.name} · Mjengo O'clock`;
    return () => {
      document.title = "Mjengo O'clock";
    };
  }, [m.employer.name]);
  useTableLabels(main);

  return (
    <CountsCtx.Provider value={{ counts, reload }}>
      <div className="console">
        <div className="console-bg" aria-hidden="true" />
        <Sidebar open={drawer} badges={badgesFrom(counts)} groupId={current?.group?.id} onClose={() => setDrawer(false)} />
        {drawer ? <div className="side-scrim" onClick={() => setDrawer(false)} aria-hidden="true" /> : null}
        <div className="console-main">
          <Topbar current={current} onMenu={() => setDrawer(true)} />
          <main className="content" ref={main} key={loc.pathname}>
            {children}
          </main>
        </div>
      </div>
    </CountsCtx.Provider>
  );
}

const OPEN_KEY = "mjengo.employer.nav-open";

function Sidebar({ open, badges, groupId, onClose }: { open: boolean; badges: Record<string, Badge | undefined>; groupId?: string; onClose: () => void }) {
  const m = useMembership();
  const { me } = useAuth();
  const book = canBook(m);
  const [openIds, setOpenIds] = useState<Set<string>>(() => {
    try {
      const v = localStorage.getItem(OPEN_KEY);
      if (v) return new Set(JSON.parse(v));
    } catch {
      /* first visit */
    }
    return new Set(["bookings", "sites"]);
  });
  useEffect(() => {
    if (groupId) setOpenIds((s) => (s.has(groupId) ? s : new Set(s).add(groupId)));
  }, [groupId]);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...openIds]));
    } catch {
      /* the choice lasts this visit */
    }
  }, [openIds]);
  const toggle = (id: string) =>
    setOpenIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <aside className={`side${open ? " open" : ""}`} aria-label="Company menu">
      <div className="side-top">
        <Link to="/employer" className="side-brand">
          <Mark size={32} />
          <span>
            <b>{m.employer.name}</b>
            <small>Employer dashboard</small>
          </span>
        </Link>
        <button className="icon-btn side-close" onClick={onClose} aria-label="Close menu">
          <X />
        </button>
      </div>
      {m.employer.status !== "active" ? (
        <div className="side-env">
          <span className="env-pill">
            <span className="d" />
            Account paused
          </span>
        </div>
      ) : null}
      <nav className="side-nav">
        <NavLink to={DASHBOARD.to} end className="side-link side-home">
          <DASHBOARD.icon />
          <span className="grow">Dashboard</span>
        </NavLink>
        {GROUPS.map((g) => {
          const items = g.items.filter((i) => !i.book || book);
          const isOpen = openIds.has(g.id);
          const inGroup = items.map((i) => (i.badge ? badges[i.badge] : undefined)).filter(Boolean) as Badge[];
          const sum = inGroup.reduce((s, b) => s + (b.n ?? 0), 0);
          const tone = inGroup.some((b) => b.tone === "bad") ? "bad" : inGroup.length ? "wait" : null;
          return (
            <div key={g.id} className={`side-group${isOpen ? " open" : ""}${groupId === g.id ? " here" : ""}`}>
              <button className="side-head" aria-expanded={isOpen} onClick={() => toggle(g.id)}>
                <g.icon />
                <span className="grow">{g.label}</span>
                {!isOpen && tone ? <BadgeView b={{ n: sum || undefined, tone }} /> : null}
                <ChevronDown className="chev" />
              </button>
              <div className="side-items" inert={!isOpen}>
                <div>
                  {items.map((i) => (
                    <NavLink key={i.to} to={i.to} className="side-link">
                      <i.icon />
                      <span className="grow">{i.label}</span>
                      <BadgeView b={i.badge ? badges[i.badge] : undefined} />
                    </NavLink>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </nav>
      <div className="side-foot">
        <div className="side-me">
          <span className="monogram">{initials(me?.fullName || "You")}</span>
          <span className="grow">
            <b>{me?.fullName || prettyPhone(me?.phone)}</b>
            <small>{m.me.role}</small>
          </span>
        </div>
        <Link className="icon-btn" to="/" aria-label="Back to the app" title="Back to the app">
          <Smartphone />
        </Link>
      </div>
    </aside>
  );
}

function Topbar({ current, onMenu }: { current: ReturnType<typeof findCurrent>; onMenu: () => void }) {
  const loc = useLocation();
  const m = useMembership();
  const { me, logout } = useAuth();
  const cfg = useConfig();
  const [menu, setMenu] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => setMenu(false), [loc.pathname]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  const sandbox = Boolean(cfg?.payments.simulated);
  return (
    <header className={`topbar${sandbox ? " sandbox" : ""}`}>
      <button className="icon-btn topbar-menu" onClick={onMenu} aria-label="Open menu">
        <Menu />
      </button>
      <div className="crumbs">
        {current?.group ? <span className="crumb-g">{current.group.label}</span> : null}
        <b>{current?.item.label ?? m.employer.name}</b>
      </div>
      <span className="grow" />
      {sandbox ? (
        <span className="env-pill" title="M-Pesa is simulated: no money moves.">
          <span className="d" />
          Test mode
        </span>
      ) : null}
      {canBook(m) && loc.pathname !== "/employer/book" ? (
        <Link to="/employer/book" className="btn btn-primary btn-sm topbar-book">
          <Plus size={16} />
          <span>Book a crew</span>
        </Link>
      ) : null}
      <div className="top-actions" ref={wrap}>
        <div className="pop-wrap">
          <button className="avatar-btn" onClick={() => setMenu(!menu)} aria-label="Account" aria-expanded={menu}>
            <span className="monogram">{initials(me?.fullName || "You")}</span>
          </button>
          {menu ? (
            <div className="pop" role="menu">
              <div className="pop-head">
                <b>{me?.fullName}</b>
                <span>{prettyPhone(me?.phone)}</span>
                <span className="role">
                  {m.me.role} · {m.employer.name}
                </span>
              </div>
              <Link to="/" className="pop-row" role="menuitem">
                <Smartphone size={16} /> Open the app
              </Link>
              <button className="pop-row" role="menuitem" onClick={() => void logout()}>
                <LogOut size={16} /> Sign out
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
