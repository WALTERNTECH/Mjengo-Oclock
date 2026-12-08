import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../api/client";

// The employer dashboard talks to /api/employer with the person's normal app sign-in.

export type Role = "owner" | "manager" | "viewer";
export type Company = { id: string; name: string; status: "active" | "suspended"; kraPin: string | null; billingEmail: string | null; createdAt: string };
export type Membership = { employer: Company; me: { memberId: string; role: Role } };

export const MembershipCtx = createContext<Membership & { reload: () => Promise<void> }>(null as never);
export const useMembership = () => useContext(MembershipCtx);
/** Owners and managers book, pay and approve; viewers (accounts, site clerks) only look. */
export const canBook = (m: Membership) => m.me.role !== "viewer" && m.employer.status === "active";
export const isOwner = (m: Membership) => m.me.role === "owner";

/** Loads one employer API path for a page; reload after a change. */
export function useEmp<T>(path: string | null, every = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const r = await api.get<T>(`/employer${path}`);
      setData(r.data);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void load();
    if (!every) return;
    const t = setInterval(() => document.visibilityState === "visible" && void load(), every);
    return () => clearInterval(t);
  }, [load, every]);
  return { data, error, loading, reload: load };
}

export const emp = {
  get: <T>(path: string) => api.get<T>(`/employer${path}`).then((r) => r.data),
  post: <T>(path: string, body?: unknown) => api.post<T>(`/employer${path}`, body ?? {}).then((r) => r.data),
  patch: <T>(path: string, body: unknown) => api.patch<T>(`/employer${path}`, body).then((r) => r.data),
  del: <T>(path: string) => api.delete<T>(`/employer${path}`).then((r) => r.data),
};

/** Saves a CSV the API builds, with the sign-in header the link alone wouldn't carry. */
export async function downloadCsv(path: string, filename: string) {
  const r = await api.get(`/employer${path}`, { responseType: "blob" });
  const u = URL.createObjectURL(r.data as Blob);
  const a = Object.assign(document.createElement("a"), { href: u, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

// ——— Shapes ———

export type JobItem = {
  id: string;
  ref: string;
  status: import("../types").JobStatus;
  outcome: string | null;
  service: string;
  category: string;
  total: number;
  paid: number;
  net: number;
  scheduledFor: string | null;
  createdAt: string;
  completedAt: string | null;
  crew: { id: string; ref: string } | null;
  site: { id: string; name: string } | null;
  address: string;
  worker: string | null;
  bookedBy: string;
  poNumber: string | null;
  extrasWaiting: number;
};

export type CrewCounts = { unpaid: number; scheduled: number; looking: number; working: number; finished: number; closed: number; cancelled: number };
export type CrewItem = {
  id: string;
  ref: string;
  service: string;
  size: number;
  total: number;
  poNumber: string | null;
  createdAt: string;
  site: string | null;
  bookedBy: string;
  scheduledFor: string | null;
  net: number;
  counts: CrewCounts;
};
export type CrewFull = CrewItem & { address: string; due: number; lastPayment: { id: string; status: string; amount: number; receipt: string | null; at: string } | null; jobs: JobItem[] };

export type Site = { id: string; name: string; address: string; lat: number; lng: number; notes: string; archived: boolean; createdAt: string; open: number; jobs: number; net: number; lastAt: string | null };

export type Attention = { kind: "unpaid" | "extra" | "approve" | "unassigned" | "disputed"; title: string; sub: string; to: string; at: string | null; due?: string };
export type Overview = Membership & {
  counts: Record<"working" | "coming" | "searching" | "unassigned" | "to_approve" | "unpaid" | "upcoming" | "disputed" | "held" | "extras" | "team", number>;
  money: { month: number; lastMonth: number; held: number };
  series: { month: string; net: number; jobs: number }[];
  attention: Attention[];
  active: JobItem[];
  upcoming: JobItem[];
  sites: { id: string; name: string; open: number; month: number }[];
  autoReleaseHours: number;
};
