import type { Metadata } from "next";
import type { ReactNode } from "react";

import { DashboardShell, type DashboardNavItem } from "@/components/dashboard/dashboard-shell";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getUnreadPortalMessagesCount } from "@/services/portal-messages";

export const metadata: Metadata = {
  title: "Student dashboard",
  robots: { index: false, follow: false },
};

const navItems: DashboardNavItem[] = [
  { href: "/student", label: "Overview", icon: "overview", exact: true, group: "Campus" },
  { href: "/student/discover", label: "Discover events", icon: "discover", group: "Campus" },
  { href: "/student/clubs", label: "Clubs", icon: "clubs", group: "Campus" },
  { href: "/student/registrations", label: "My events", icon: "ticket", group: "Campus" },
  { href: "/student/saved", label: "Saved", icon: "saved", group: "Campus" },
  { href: "/student/calendar", label: "Calendar", icon: "calendar", group: "Campus" },
  { href: "/student/feedback", label: "Feedback", icon: "feedback", group: "You" },
  { href: "/student/notifications", label: "Notifications", icon: "bell", group: "You" },
  { href: "/student/profile", label: "Profile", icon: "profile", group: "You" },
  { href: "/account", label: "Settings", icon: "settings", group: "You" },
];

export default async function StudentLayout({ children }: { children: ReactNode }) {
  const user = await requireDashboardRole("STUDENT");
  const unreadMessages = await getUnreadPortalMessagesCount(user.id);
  const items: DashboardNavItem[] = [
    ...navItems.slice(0, 7),
    {
      href: "/student/messages",
      label: "My Messages",
      icon: "messages",
      group: "You",
      badgeCount: unreadMessages,
    },
    ...navItems.slice(7),
  ];

  return (
    <DashboardShell
      roleLabel="Student"
      userName={user.name}
      userEmail={user.email}
      collegeName={user.college?.shortName ?? user.college?.name ?? "Your campus"}
      navItems={items}
      tone="forest"
    >
      {children}
    </DashboardShell>
  );
}
