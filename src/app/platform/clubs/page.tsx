import type { Metadata } from "next";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { EmptyState } from "@/components/ui/states";
import {
  sendPlatformNotificationAction,
  superAdminAssignClubAdminAction,
  superAdminOverrideClubStatusAction,
} from "@/features/dashboards/actions";
import { ActionForm } from "@/features/dashboards/components/action-form";
import { PlatformMessageForm } from "@/features/dashboards/components/platform-message-form";
import { formatDateTime } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getPlatformClubsOverview } from "@/services/platform-oversight";

export const metadata: Metadata = {
  title: "Platform clubs",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PlatformClubsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q : "";
  const collegeId = typeof params.collegeId === "string" ? params.collegeId : "";

  const data = await getPlatformClubsOverview(user, { search, collegeId });

  const broadcastOptions = [
    {
      value: "CLUB_ALL",
      label: "All active club managers (platform-wide)",
      targetType: "CLUB_ALL",
    },
    ...data.clubs.map((c) => ({
      value: `CLUB_ONE:${c.id}`,
      label: `${c.name} (${c.college.shortName ?? c.college.name})`,
      targetType: "CLUB_ONE",
      targetClubId: c.id,
    })),
  ];

  const runningClubsCount = data.clubs.filter((c) => c.status === "ACTIVE").length;
  const closedClubsCount = data.clubs.filter(
    (c) => c.status === "SUSPENDED" || c.status === "REJECTED",
  ).length;
  const pendingClubsCount = data.clubs.filter((c) => c.status === "PENDING").length;

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Platform oversight · Clubs"
        title="Club performance, hosted events & overrides."
        description="See running vs. closed clubs, member counts, events hosted by each club, and override approvals or assign club admins."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <MetricCard label="Total clubs" value={data.clubs.length} detail="Matching clubs" />
        <MetricCard
          label="Running clubs"
          value={runningClubsCount}
          detail="Currently active"
          tone="forest"
        />
        <MetricCard
          label="Closed clubs"
          value={closedClubsCount}
          detail="Suspended or rejected"
          tone="signal"
        />
        <MetricCard label="Pending review" value={pendingClubsCount} detail="Awaiting approval" />
        <MetricCard
          label="Total members"
          value={data.clubs.reduce((sum, c) => sum + c.membersCount, 0)}
          detail="Active members"
        />
        <MetricCard
          label="Total events"
          value={data.clubs.reduce((sum, c) => sum + c.eventsCount, 0)}
          detail="Hosted by clubs"
          tone="forest"
        />
      </div>

      <SectionCard
        title="Message club administrators"
        description="Send an in-app notification to a specific club's officers/president or all active clubs."
      >
        <PlatformMessageForm
          action={sendPlatformNotificationAction}
          targetOptions={broadcastOptions}
          titlePlaceholder="e.g. Event compliance or attendance guideline"
        />
      </SectionCard>

      <SectionCard title="Filter clubs" description="Search by club name or filter by college.">
        <form method="get" action="/platform/clubs" className="grid gap-3 sm:grid-cols-3">
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search club name…"
            className="h-10 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink outline-none focus:border-forest"
          />
          <select
            name="collegeId"
            defaultValue={collegeId}
            className="h-10 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink outline-none focus:border-forest"
          >
            <option value="">All colleges</option>
            {data.colleges.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="h-10 cursor-pointer rounded-md bg-ink px-4 text-sm font-semibold text-paper transition-colors hover:bg-ink-soft"
          >
            Apply filter
          </button>
        </form>
      </SectionCard>

      <SectionCard
        title="Club records & super-admin overrides"
        description="Bypass or update any college-level club approval/rejection, and assign or remove club administrators at any time."
        bodyClassName="p-0 sm:p-0"
      >
        {data.clubs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-paper-dim/50 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                <tr>
                  <th className="px-4 py-3">Club</th>
                  <th className="px-4 py-3">College</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Stats</th>
                  <th className="px-4 py-3">Override approval / status</th>
                  <th className="px-4 py-3">Assign / manage club admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.clubs.map((club) => (
                  <tr key={club.id} className="align-top">
                    <td className="px-4 py-3 font-semibold text-ink">{club.name}</td>
                    <td className="px-4 py-3 text-ink-soft">
                      {club.college.shortName ?? club.college.name}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={club.status} />
                    </td>
                    <td className="px-4 py-3 text-ink-soft">
                      <p>
                        {club.membersCount} members · {club.eventsCount} events
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Turnout: {club.attendedCount}/{club.registeredCount} · Rating:{" "}
                        {club.averageRating !== null
                          ? `${club.averageRating.toFixed(1)} (${club.feedbackCount})`
                          : "—"}
                      </p>
                      {club.hostedEvents.length ? (
                        <ul className="mt-2 space-y-1 border-t border-line/70 pt-1.5 text-[11px]">
                          {club.hostedEvents.map((ev) => (
                            <li key={ev.id} className="text-ink-soft">
                              <span className="font-semibold text-ink">{ev.title}</span> (
                              {ev.status.toLowerCase()}, {formatDateTime(ev.startsAt)},{" "}
                              {ev.registrationsCount} reg)
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-[11px] text-muted">No events hosted yet.</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <ActionForm
                        action={superAdminOverrideClubStatusAction}
                        submitLabel="Apply"
                        variant="outline"
                        size="sm"
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        <input type="hidden" name="clubId" value={club.id} />
                        <select
                          name="status"
                          defaultValue={club.status}
                          className="h-8 rounded-md border border-line-strong bg-paper px-2 text-xs font-semibold text-ink outline-none focus:border-forest"
                        >
                          <option value="ACTIVE">Approve / Active</option>
                          <option value="PENDING">Pending</option>
                          <option value="REJECTED">Reject</option>
                          <option value="SUSPENDED">Suspend</option>
                        </select>
                        <input
                          type="text"
                          name="reason"
                          placeholder="Optional reason…"
                          className="h-8 w-32 rounded-md border border-line-strong bg-paper px-2 text-xs text-ink outline-none focus:border-forest"
                        />
                      </ActionForm>
                    </td>
                    <td className="px-4 py-3">
                      <ActionForm
                        action={superAdminAssignClubAdminAction}
                        submitLabel="Assign"
                        variant="outline"
                        size="sm"
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        <input type="hidden" name="clubId" value={club.id} />
                        <input
                          type="email"
                          name="email"
                          required
                          placeholder="User email…"
                          className="h-8 w-40 rounded-md border border-line-strong bg-paper px-2 text-xs text-ink outline-none focus:border-forest"
                        />
                        <select
                          name="role"
                          defaultValue="PRESIDENT"
                          className="h-8 rounded-md border border-line-strong bg-paper px-2 text-xs font-semibold text-ink outline-none focus:border-forest"
                        >
                          <option value="PRESIDENT">President</option>
                          <option value="OFFICER">Officer</option>
                          <option value="MEMBER">Member</option>
                          <option value="REMOVE">Remove</option>
                        </select>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5">
            <EmptyState
              title="No clubs matched"
              description="Try clearing the search query or selecting another college."
            />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
