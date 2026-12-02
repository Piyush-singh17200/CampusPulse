import type { Metadata } from "next";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { EmptyState } from "@/components/ui/states";
import { sendPlatformNotificationAction } from "@/features/dashboards/actions";
import { PlatformMessageForm } from "@/features/dashboards/components/platform-message-form";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getPlatformCollegeAdminsOverview } from "@/services/platform-oversight";

export const metadata: Metadata = {
  title: "Platform college admins",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PlatformAdminsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q : "";
  const collegeId = typeof params.collegeId === "string" ? params.collegeId : "";

  const data = await getPlatformCollegeAdminsOverview(user, { search, collegeId });

  const broadcastOptions = [
    { value: "ADMIN_ALL", label: "All active college administrators", targetType: "ADMIN_ALL" },
    ...data.admins.map((a) => ({
      value: `ADMIN_ONE:${a.id}`,
      label: `${a.name} (${a.college?.shortName ?? a.college?.name ?? "Unassigned"})`,
      targetType: "ADMIN_ONE",
      targetUserId: a.id,
    })),
  ];

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Platform oversight · College admins"
        title="College administrator activity & notices."
        description="Inspect moderation queues, approval/rejection activity, and message College Administrators directly."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="College admins" value={data.admins.length} detail="Active & suspended" />
        <MetricCard
          label="Pending approvals"
          value={data.admins.reduce((sum, a) => sum + a.pendingApprovalsCount, 0)}
          detail="Across shown colleges"
          tone="signal"
        />
        <MetricCard
          label="Logged decisions"
          value={data.admins.reduce((sum, a) => sum + a.decisionsCount, 0)}
          detail="Event & club moderations"
          tone="forest"
        />
      </div>

      <SectionCard
        title="Message college administrators"
        description="Send an in-app notification to a specific College Administrator or all College Administrators."
      >
        <PlatformMessageForm
          action={sendPlatformNotificationAction}
          targetOptions={broadcastOptions}
          titlePlaceholder="e.g. Pending approval queue reminder"
        />
      </SectionCard>

      <SectionCard
        title="Filter college admins"
        description="Search by name or email, or filter by college."
      >
        <form method="get" action="/platform/admins" className="grid gap-3 sm:grid-cols-3">
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search name or email…"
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

      <SectionCard title="College administrator records" bodyClassName="p-0 sm:p-0">
        {data.admins.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-paper-dim/50 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                <tr>
                  <th className="px-4 py-3">Administrator</th>
                  <th className="px-4 py-3">College</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Pending Queue</th>
                  <th className="px-4 py-3">Decisions Logged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.admins.map((admin) => (
                  <tr key={admin.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{admin.name}</p>
                      <p className="text-muted">{admin.email}</p>
                    </td>
                    <td className="px-4 py-3 text-ink-soft">
                      {admin.college?.shortName ?? admin.college?.name ?? "Unassigned"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={admin.status} />
                    </td>
                    <td className="px-4 py-3 font-semibold text-signal-dark">
                      {admin.pendingApprovalsCount}
                    </td>
                    <td className="px-4 py-3 font-semibold text-forest">{admin.decisionsCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5">
            <EmptyState
              title="No college administrators matched"
              description="Try clearing the search query or selecting another college."
            />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
