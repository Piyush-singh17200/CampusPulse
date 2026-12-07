import type { Metadata } from "next";
import type { ReactNode } from "react";

import { DashboardShell, type DashboardNavItem } from "@/components/dashboard/dashboard-shell";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getUnreadPortalMessagesCount } from "@/services/portal-messages";

export const metadata: Metadata = {
  title: "Platform administration",
  robots: { index: false, follow: false },
};

const navItems: DashboardNavItem[] = [
  { href: "/platform", label: "Overview", icon: "platform", exact: true, group: "Network" },
  { href: "/platform/colleges", label: "Colleges", icon: "college", group: "Network" },
  { href: "/platform/admins", label: "College admins", icon: "users", group: "Oversight" },
  { href: "/platform/clubs", label: "Clubs", icon: "clubs", group: "Oversight" },
  { href: "/platform/events", label: "Events", icon: "events", group: "Oversight" },
  { href: "/platform/students", label: "Students", icon: "profile", group: "Oversight" },
  { href: "/platform/users", label: "All users", icon: "users", group: "Network" },
  { href: "/platform/analytics", label: "Analytics", icon: "analytics", group: "Network" },
  { href: "/platform/audit-logs", label: "Audit history", icon: "audit", group: "Governance" },
  { href: "/platform/settings", label: "Settings", icon: "settings", group: "Governance" },
];

const DESIGNATED_DEMO_SUPER_ADMIN_EMAIL = "demo.super@campuspulse.example";

function isDesignatedDemoSuperAdmin(email: string): boolean {
  return email.trim().toLowerCase() === DESIGNATED_DEMO_SUPER_ADMIN_EMAIL;
}

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const unreadMessages = await getUnreadPortalMessagesCount(user.id);
  const isDemoSuperAdmin = isDesignatedDemoSuperAdmin(user.email);
  const items: DashboardNavItem[] = [
    ...navItems.slice(0, 6),
    {
      href: "/platform/messages",
      label: "My Messages",
      icon: "messages",
      group: "Oversight",
      badgeCount: unreadMessages,
    },
    ...navItems.slice(6),
  ];

  return (
    <DashboardShell
      roleLabel="Platform administrator"
      userName={user.name}
      userEmail={user.email}
      collegeName="All colleges"
      navItems={items}
      tone="ink"
    >
      {!user.emailVerified && isDemoSuperAdmin ? (
        <div
          role="status"
          className="mb-6 flex flex-col gap-2 rounded-xl border border-line bg-paper-dim/70 p-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            <strong className="text-ink">Demo Environment Notice:</strong> Signed in with the
            designated demonstration account (<span className="font-mono">{user.email}</span>).
            Email verification and outbound email delivery are disabled in this demonstration
            environment.
          </span>
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-muted">
            Demo Mode
          </span>
        </div>
      ) : !user.emailVerified ? (
        <div
          role="status"
          className="mb-6 flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2.5">
            <span
              className="inline-block size-2 rounded-full bg-amber-500 animate-pulse"
              aria-hidden="true"
            />
            <span>
              <strong>Super Admin Security Advisory:</strong> Account email (
              <span className="font-mono">{user.email}</span>) is unverified. While SMTP is
              unconfigured (
              <code className="rounded bg-amber-500/20 px-1 py-0.5 font-mono">
                EMAIL_ENABLED=false
              </code>
              ), platform access is preserved in safe local mode. Connecting an SMTP provider will
              enforce verified email for high-privilege operations.
            </span>
          </div>
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            Unverified Email
          </span>
        </div>
      ) : null}
      {children}
    </DashboardShell>
  );
}
