import {
  Building2,
  CalendarDays,
  ClipboardCheck,
  ScrollText,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import {
  BarList,
  DashboardPageHeader,
  MetricCard,
  SectionCard,
} from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { PortalMessageComposer } from "@/features/dashboards/components/portal-message-composer";
import { eventAudienceLabel } from "@/lib/event-audience";
import { formatDateTime, titleCase } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getPlatformDashboard } from "@/server/dashboards/queries";
import { getPlatformLiveTelemetry } from "@/services/platform-oversight";
import { getPortalMessageComposerOptions } from "@/services/portal-messages";

export const metadata: Metadata = {
  title: "Platform overview",
  robots: { index: false, follow: false },
};

export default async function PlatformOverviewPage() {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const [data, composerOptions, telemetry] = await Promise.all([
    getPlatformDashboard(user),
    getPortalMessageComposerOptions(user),
    getPlatformLiveTelemetry(user),
  ]);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Platform administration"
        title="The whole network, at a glance."
        description="Full super-admin oversight across all colleges, live logins, ongoing events, club approvals, and user access controls."
        actions={
          <>
            <Link href="/platform/events" className={buttonStyles()}>
              Control all events
            </Link>
            <Link href="/platform/clubs" className={buttonStyles({ variant: "outline" })}>
              Override clubs
            </Link>
            <Link href="/platform/colleges" className={buttonStyles({ variant: "outline" })}>
              Manage colleges
            </Link>
          </>
        }
      />

      <section className="grid gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card sm:grid-cols-3">
        {[
          {
            label: "Tenant coverage",
            value: `${data.collegeCounts.active}/${data.collegeCounts.total}`,
            detail: "active colleges",
            href: "/platform/colleges",
            icon: Building2,
          },
          {
            label: "Content pipeline",
            value: String(data.clubCounts.pending + data.eventCounts.pending),
            detail: "items awaiting college review",
            href: "/platform/colleges",
            icon: ClipboardCheck,
          },
          {
            label: "Governance trail",
            value: String(data.recentAudit.length),
            detail: "recent actions recorded",
            href: "/platform/audit-logs",
            icon: ScrollText,
          },
        ].map((item) => {
          const Icon = item.icon;

          return (
            <Link
              key={item.label}
              href={item.href}
              className="group bg-paper p-4 transition-colors hover:bg-canvas/55 sm:p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted">
                  {item.label}
                </p>
                <Icon
                  aria-hidden="true"
                  className="size-4 text-forest transition-colors group-hover:text-signal-dark"
                />
              </div>
              <p className="mt-2 text-2xl font-bold leading-none tracking-[-0.04em] text-ink">
                {item.value}
              </p>
              <p className="mt-1.5 text-[11px] text-muted">{item.detail}</p>
            </Link>
          );
        })}
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Colleges"
          value={data.collegeCounts.total}
          detail={`${data.collegeCounts.active} active`}
          tone="forest"
          icon={<Building2 className="size-3.5" />}
        />
        <MetricCard
          label="Users"
          value={data.userCounts.total}
          detail={`${data.userCounts.active} active`}
          icon={<UsersRound className="size-3.5" />}
        />
        <MetricCard
          label="Clubs"
          value={data.clubCounts.total}
          detail={`${data.clubCounts.pending} pending`}
          tone="signal"
          icon={<ShieldCheck className="size-3.5" />}
        />
        <MetricCard
          label="Registrations"
          value={data.registrationCount}
          detail="Platform-wide activity"
          tone="ink"
          icon={<CalendarDays className="size-3.5" />}
        />
      </div>

      <SectionCard
        title="Live logins & ongoing campus events"
        description="Real-time active sessions by role and every ongoing event with student vs. teacher/admin attendance."
        action={
          <Link
            href="/platform/events"
            className={buttonStyles({ variant: "outline", size: "sm" })}
          >
            All events & overrides
          </Link>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-line bg-canvas/60 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              Admins logged in
            </p>
            <p className="mt-1.5 text-2xl font-bold text-ink">{telemetry.activeLogins.admins}</p>
            <p className="mt-1 text-[11px] text-muted">
              {telemetry.activeLogins.byRole.SUPER_ADMIN} Super ·{" "}
              {telemetry.activeLogins.byRole.COLLEGE_ADMIN} College ·{" "}
              {telemetry.activeLogins.byRole.CLUB_ADMIN} Club
            </p>
          </div>
          <div className="rounded-lg border border-line bg-canvas/60 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              Students logged in
            </p>
            <p className="mt-1.5 text-2xl font-bold text-forest">
              {telemetry.activeLogins.students}
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Active sessions ({telemetry.activeLogins.total} total online)
            </p>
          </div>
          <div className="rounded-lg border border-line bg-canvas/60 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              Ongoing events now
            </p>
            <p className="mt-1.5 text-2xl font-bold text-signal-dark">
              {telemetry.ongoingEvents.length}
            </p>
            <p className="mt-1 text-[11px] text-muted">Currently live across colleges</p>
          </div>
          <div className="rounded-lg border border-line bg-canvas/60 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              Pending approvals
            </p>
            <p className="mt-1.5 text-2xl font-bold text-ink">
              {data.eventCounts.pending} events · {data.clubCounts.pending} clubs
            </p>
            <p className="mt-1 text-[11px] text-muted">
              <Link
                href="/platform/events?status=PENDING_APPROVAL"
                className="text-forest hover:underline"
              >
                Review events
              </Link>{" "}
              ·{" "}
              <Link href="/platform/clubs" className="text-forest hover:underline">
                Review clubs
              </Link>
            </p>
          </div>
        </div>

        <div className="mt-5">
          <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">
            Ongoing events breakdown
          </p>
          {telemetry.ongoingEvents.length ? (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-paper-dim/50 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                  <tr>
                    <th className="px-4 py-2.5">Event</th>
                    <th className="px-4 py-2.5">College & Club</th>
                    <th className="px-4 py-2.5">Audience</th>
                    <th className="px-4 py-2.5">Total Attending</th>
                    <th className="px-4 py-2.5">Checked In</th>
                    <th className="px-4 py-2.5">Students</th>
                    <th className="px-4 py-2.5">Teachers / Admins</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {telemetry.ongoingEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="px-4 py-2.5 font-semibold text-ink">{ev.title}</td>
                      <td className="px-4 py-2.5 text-ink-soft">
                        {ev.collegeName} · {ev.clubName}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant="outline">{eventAudienceLabel(ev.audience)}</Badge>
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-ink">
                        {ev.totalRegistered}
                        {ev.capacity ? ` / ${ev.capacity}` : ""}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-forest">{ev.checkedIn}</td>
                      <td className="px-4 py-2.5 text-ink">{ev.studentsAttending}</td>
                      <td className="px-4 py-2.5 text-ink">{ev.staffTeachersAdminsAttending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-lg border border-line bg-canvas/40 px-4 py-3 text-xs text-muted">
              No events are live at this exact moment. View upcoming and pending events in{" "}
              <Link href="/platform/events" className="font-semibold text-forest hover:underline">
                Platform Events
              </Link>
              .
            </p>
          )}
        </div>
      </SectionCard>

      <div className="grid gap-6 xl:grid-cols-[1.45fr_0.55fr]">
        <div className="space-y-6">
          <SectionCard
            title="Colleges"
            description="The newest colleges on the platform."
            action={
              <Link
                href="/platform/colleges"
                className={buttonStyles({ variant: "ghost", size: "sm" })}
              >
                View all
              </Link>
            }
            bodyClassName="p-0 sm:p-0"
          >
            <ul className="divide-y divide-line">
              {data.recentColleges.map((college) => (
                <li
                  key={college.id}
                  className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/platform/colleges/${college.id}`}
                      className="text-[13px] font-bold text-ink hover:text-forest"
                    >
                      {college.name}
                    </Link>
                    <p className="mt-1 text-[11px] text-muted">
                      {college._count.users} users · {college._count.clubs} clubs ·{" "}
                      {college._count.events} events
                    </p>
                  </div>
                  <StatusBadge status={college.status} />
                </li>
              ))}
            </ul>
          </SectionCard>

          <SectionCard
            title="Recent platform audit activity"
            description="Actions across every college."
            bodyClassName="p-0 sm:p-0"
          >
            {data.recentAudit.length ? (
              <ul className="divide-y divide-line">
                {data.recentAudit.map((log) => (
                  <li key={log.id} className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[12px] font-semibold text-ink">{titleCase(log.action)}</p>
                      {log.college ? (
                        <span className="text-[11px] text-muted">{log.college.name}</span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      {log.actor.name} · {formatDateTime(log.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-6 text-xs text-muted">No platform audit activity yet.</p>
            )}
          </SectionCard>
        </div>

        <aside className="space-y-6">
          <SectionCard title="College status" description="Tenant lifecycle distribution.">
            <BarList
              title="Colleges by status"
              items={Object.entries(data.collegeCounts)
                .filter(([key]) => key !== "total")
                .map(([key, value]) => ({ label: titleCase(key), value }))}
              emptyLabel="No colleges yet."
            />
          </SectionCard>
          <SectionCard title="User status" description="Account lifecycle across the platform.">
            <BarList
              title="Users by status"
              items={Object.entries(data.userCounts)
                .filter(([key]) => key !== "total")
                .map(([key, value]) => ({ label: titleCase(key), value }))}
              emptyLabel="No users yet."
            />
          </SectionCard>
          <SectionCard title="Event status" description="All event records.">
            <BarList
              title="Events by status"
              items={Object.entries(data.eventCounts)
                .filter(([key]) => key !== "total")
                .map(([key, value]) => ({ label: titleCase(key), value }))}
              emptyLabel="No events yet."
            />
          </SectionCard>
        </aside>
      </div>

      <SectionCard
        title="Send Notice / Message"
        description="Broadcast platform announcements or message a specific student, club, or college admin."
        action={
          <Link
            href="/platform/messages"
            className={buttonStyles({ variant: "ghost", size: "sm" })}
          >
            My Messages
          </Link>
        }
      >
        <PortalMessageComposer role="SUPER_ADMIN" options={composerOptions} />
      </SectionCard>
    </div>
  );
}
