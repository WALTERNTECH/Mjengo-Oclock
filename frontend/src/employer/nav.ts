import { Building2, ClipboardList, Coins, Gauge, HardHat, MapPin, Megaphone, PlusCircle, Receipt, Users, UsersRound, type LucideIcon } from "lucide-react";

// The employer dashboard's menu: Dashboard first, then groups that open like dropdowns,
// the same frame as the operations console.

export type NavItem = { to: string; label: string; icon: LucideIcon; badge?: string; book?: boolean };
export type NavGroup = { id: string; label: string; icon: LucideIcon; items: NavItem[] };

export const DASHBOARD: NavItem = { to: "/employer", label: "Dashboard", icon: Gauge };

export const GROUPS: NavGroup[] = [
  {
    id: "bookings",
    label: "Bookings",
    icon: ClipboardList,
    items: [
      { to: "/employer/book", label: "Book a crew", icon: PlusCircle, book: true },
      { to: "/employer/crews", label: "Crews", icon: UsersRound, badge: "crews" },
      { to: "/employer/jobs", label: "All bookings", icon: ClipboardList, badge: "jobs" },
      { to: "/employer/posts", label: "Job posts", icon: Megaphone },
    ],
  },
  {
    id: "sites",
    label: "Sites and workers",
    icon: MapPin,
    items: [
      { to: "/employer/sites", label: "Sites", icon: MapPin },
      { to: "/employer/workers", label: "Workers", icon: HardHat },
    ],
  },
  {
    id: "money",
    label: "Money",
    icon: Coins,
    items: [{ to: "/employer/spending", label: "Spending and statements", icon: Receipt }],
  },
  {
    id: "company",
    label: "Company",
    icon: Building2,
    items: [
      { to: "/employer/team", label: "Team and roles", icon: Users },
      { to: "/employer/company", label: "Company details", icon: Building2 },
    ],
  },
];

const matches = (to: string, path: string) => (to === "/employer" ? path === "/employer" || path === "/employer/" : path === to || path.startsWith(`${to}/`));

/** The menu entry a path belongs to (detail pages belong to their list). */
export function findCurrent(path: string): { item: NavItem; group: NavGroup | null } | null {
  if (matches(DASHBOARD.to, path)) return { item: DASHBOARD, group: null };
  for (const g of GROUPS) for (const i of g.items) if (matches(i.to, path)) return { item: i, group: g };
  return null;
}
