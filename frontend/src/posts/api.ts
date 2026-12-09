import type { AxiosError } from "axios";

// The jobs board's shapes, as the API sends them.

export type PostStatus = "open" | "filled" | "closed" | "removed";
export type AppStatus = "applied" | "paying" | "hired" | "declined" | "withdrawn" | "closed" | "lapsed";

export type PostCard = {
  id: string;
  ref: string;
  title: string;
  description: string;
  service: string;
  categoryId: string;
  category: string;
  trade: string;
  area: string;
  start: string;
  work: string;
  workers: number;
  hired: number;
  applicants: number;
  spotsLeft: number;
  /** What each worker takes home, after the platform's fee. */
  earn: number;
  status: PostStatus;
  postedBy: string;
  company: boolean;
  postedAt: string;
  km: number | null;
  mine: boolean;
  myStatus: AppStatus | null;
};

export type BoardList = {
  posts: PostCard[];
  trades: { id: string; name: string; n: number }[];
  viewer: { worker: { status: string; categoryId: string | null; located: boolean } | null } | null;
};

export type Block = null | "closed" | "sign_in" | "own_post" | "not_worker" | "not_approved" | "wrong_trade";
export type PostDetail = { post: PostCard & { myNote: string | null }; block: Block; manage: string | null };

export type MyPost = PostCard & { waiting: number; pending: number };
export type MyApplication = PostCard & { note: string; appliedAt: string; jobId: string | null };

export type Applicant = {
  id: string;
  workerId: string;
  name: string;
  photo: string | null;
  rating: number | null;
  ratings: number;
  jobsDone: number;
  years: number;
  idVerified: boolean;
  km: number | null;
  note: string;
  status: AppStatus;
  appliedAt: string;
  jobLink: string | null;
};

export type Manage = {
  post: PostCard & { address: string; addressNotes: string; site: string | null; poNumber: string | null; total: number; base: number; views: number; closedReason: string | null; pending: number };
  canManage: boolean;
  applicants: Applicant[];
  hires: { id: string; ref: string; status: string; total: number; paid: number; worker: string | null; link: string }[];
};

export const APP_LABEL: Record<AppStatus, string> = {
  applied: "Applied",
  paying: "Payment open",
  hired: "Hired",
  declined: "Not chosen",
  withdrawn: "Withdrawn",
  closed: "Closed",
  lapsed: "Couldn't take it",
};
export const APP_TONE: Record<AppStatus, "" | "green" | "amber" | "red" | "ink"> = {
  applied: "amber",
  paying: "amber",
  hired: "green",
  declined: "",
  withdrawn: "",
  closed: "",
  lapsed: "red",
};
export const POST_LABEL: Record<PostStatus, string> = { open: "Open", filled: "Filled", closed: "Closed", removed: "Taken down" };
export const POST_TONE: Record<PostStatus, "" | "green" | "amber" | "red" | "ink"> = { open: "green", filled: "ink", closed: "", removed: "red" };

/** A missing post (404) reads differently from a failed load, which is worth retrying. */
export const isMissing = (e: unknown) => (e as AxiosError)?.response?.status === 404;
