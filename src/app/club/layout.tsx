import type { Metadata } from "next";
import type { ReactNode } from "react";

import { DashboardShell, type DashboardNavItem } from "@/components/dashboard/dashboard-shell";
import { requireDashboardRole } from "@/server/auth/page-guard";

export const metadata: Metadata = {
  title: "Club dashboard",
  robots: { index: false, follow: false },
};

const navItems: DashboardNavItem[] = [
  { href: "/club", label: "Overview", icon: "overview", exact: true, group: "Operations" },
  { href: "/club/events", label: "Events", icon: "events", group: "Operations" },
  { href: "/club/events/create", label: "Create event", icon: "create", group: "Operations" },
  { href: "/club/registrations", label: "Registrations", icon: "ticket", group: "Operations" },
  { href: "/club/attendance", label: "Attendance", icon: "attendance", group: "Operations" },
  { href: "/club/members", label: "Members", icon: "users", group: "Operations" },
  { href: "/club/feedback", label: "Feedback", icon: "feedback", group: "Insights & admin" },
  { href: "/club/analytics", label: "Analytics", icon: "analytics", group: "Insights & admin" },
  { href: "/club/settings", label: "Club settings", icon: "settings", group: "Insights & admin" },
];

export default async function ClubLayout({ children }: { children: ReactNode }) {
  const user = await requireDashboardRole("CLUB_ADMIN");
  const items: DashboardNavItem[] =
    user.role === "SUPER_ADMIN"
      ? [
          ...navItems,
          { href: "/platform", label: "Platform admin", icon: "platform", group: "Governance" },
        ]
      : navItems;

  return (
    <DashboardShell
      roleLabel={user.role === "SUPER_ADMIN" ? "Platform administrator" : "Club administrator"}
      userName={user.name}
      userEmail={user.email}
      collegeName={user.college?.shortName ?? user.college?.name ?? "All colleges"}
      navItems={items}
      tone="signal"
    >
      {children}
    </DashboardShell>
  );
}
