import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { errorMessage } from "../api/client";
import { Button, Sheet, Skeleton, Textarea } from "../components/ui";
import { useToast } from "../context/toast";

// Pieces both consoles share — the operations console and the employer dashboard — so they
// look and behave the same: page heads, filter tabs that fold into a dropdown on a phone,
// confirmation sheets, dashboard cards and trend chips.

export function Head({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="admin-head">
      <div className="admin-head-t">
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {children ? <div className="admin-head-a">{children}</div> : null}
    </div>
  );
}

/** Filter tabs. On a phone they fold into one dropdown instead of a wrapping row. */
export function Tabs<T extends string>({ value, onChange, options, label = "Show" }: { value: T; onChange: (v: T) => void; options: [T, string][]; label?: string }) {
  return (
    <>
      <div className="tabs" role="group" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
      <label className="tabs-select">
        <span>{label}</span>
        <select className="select" value={value} onChange={(e) => onChange(e.target.value as T)}>
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, "ok");
      return true;
    } catch (e) {
      toast(errorMessage(e), "error");
      return false;
    } finally {
      setBusy("");
    }
  };
  return { busy, run };
}

export const Loading = () => <Skeleton h={240} />;

/** A confirmation dialog for actions that change someone's access; on a phone it rises from the bottom. */
export function ConfirmSheet({
  open,
  title,
  body,
  reasonLabel,
  confirmLabel,
  danger,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body?: ReactNode;
  reasonLabel?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  const needs = Boolean(reasonLabel);
  return (
    <Sheet open={open} onClose={() => !busy && onCancel()} title={title}>
      <div className="stack g-16">
        {body ? <div className="small">{body}</div> : null}
        {needs && <Textarea label={reasonLabel} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus />}
        <div className="sheet-actions">
          <Button block onClick={onCancel} disabled={busy}>
            Keep as it is
          </Button>
          <Button block variant={danger ? "danger" : "primary"} loading={busy} disabled={needs && reason.trim().length < 5} onClick={() => onConfirm(reason.trim())}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
export function Delta({ now, prev, label }: { now: number; prev: number; label: string }) {
  if (!prev && !now) return <span>{label}</span>;
  const up = now >= prev;
  const pctv = prev ? Math.round(((now - prev) / prev) * 100) : null;
  return (
    <>
      <span className={`delta-chip ${now === prev ? "" : up ? "up" : "down"}`}>{now === prev ? "Same" : pctv == null ? "New" : `${up ? "+" : ""}${pctv}%`}</span>
      <span>{label}</span>
    </>
  );
}

/** A 14-day line of bookings: muted, with today's point in the accent colour. */
export function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - (v / max) * 26}`);
  const last = pts[pts.length - 1].split(",");
  return (
    <svg className="spark" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts.join(" ")} fill="none" stroke="var(--faint)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.2" fill="var(--accent)" />
    </svg>
  );
}

export function Card({ title, sub, action, children, className = "" }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`dcard ${className}`}>
      <div className="dcard-head">
        <div>
          <h2>{title}</h2>
          {sub ? <span className="sub">{sub}</span> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * On a phone a table becomes a list of cards: each cell shows its column name. Pages write
 * plain tables, so the labels are copied from each table's header here.
 */
export function useTableLabels(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const label = () => {
      for (const t of el.querySelectorAll<HTMLTableElement>("table.data")) {
        const heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
        for (const tr of t.querySelectorAll("tbody tr")) {
          [...tr.children].forEach((td, i) => {
            const want = heads[i] ?? "";
            if (td.getAttribute("data-label") !== want) td.setAttribute("data-label", want);
          });
        }
      }
    };
    label();
    const mo = new MutationObserver(label);
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  });
}
