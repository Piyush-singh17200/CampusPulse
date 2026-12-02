import type { Metadata } from "next";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { EmptyState } from "@/components/ui/states";
import { sendPlatformNotificationAction } from "@/features/dashboards/actions";
import { PlatformMessageForm } from "@/features/dashboards/components/platform-message-form";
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

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Platform oversight · Clubs"
        title="Club performance & manager notices."
        description="Inspect club ratings, attendance turnout, and send direct notices to club administrators."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Clubs shown" value={data.clubs.length} detail="Latest 100 matching" />
        <MetricCard
          label="Total events"
          value={data.clubs.reduce((sum, c) => sum + c.eventsCount, 0)}
          detail="Non-deleted events"
          tone="forest"
        />
        <MetricCard
          label="Verified check-ins"
          value={data.clubs.reduce((sum, c) => sum + c.attendedCount, 0)}
          detail="Across club events"
          tone="signal"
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

      <SectionCard title="Club records" bodyClassName="p-0 sm:p-0">
        {data.clubs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-paper-dim/50 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                <tr>
                  <th className="px-4 py-3">Club</th>
                  <th className="px-4 py-3">College</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Members</th>
                  <th className="px-4 py-3">Events</th>
                  <th className="px-4 py-3">Rating</th>
                  <th className="px-4 py-3">Turnout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.clubs.map((club) => (
                  <tr key={club.id}>
                    <td className="px-4 py-3 font-semibold text-ink">{club.name}</td>
                    <td className="px-4 py-3 text-ink-soft">
                      {club.college.shortName ?? club.college.name}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={club.status} />
                    </td>
                    <td className="px-4 py-3 text-ink-soft">{club.membersCount}</td>
                    <td className="px-4 py-3 text-ink-soft">{club.eventsCount}</td>
                    <td className="px-4 py-3 font-semibold text-ink">
                      {club.averageRating !== null
                        ? `${club.averageRating.toFixed(1)} (${club.feedbackCount})`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-ink-soft">
                      {club.attendedCount} / {club.registeredCount}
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
