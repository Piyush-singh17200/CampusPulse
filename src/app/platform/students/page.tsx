import type { Metadata } from "next";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { EmptyState } from "@/components/ui/states";
import { sendPlatformNotificationAction } from "@/features/dashboards/actions";
import { PlatformMessageForm } from "@/features/dashboards/components/platform-message-form";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getPlatformStudentsOverview } from "@/services/platform-oversight";

export const metadata: Metadata = {
  title: "Platform students",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PlatformStudentsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q : "";
  const collegeId = typeof params.collegeId === "string" ? params.collegeId : "";

  const data = await getPlatformStudentsOverview(user, { search, collegeId });

  const broadcastOptions = [
    {
      value: "STUDENT_ALL",
      label: "All active students (platform-wide)",
      targetType: "STUDENT_ALL",
    },
    ...data.colleges.map((c) => ({
      value: `STUDENT_COLLEGE:${c.id}`,
      label: `All students in ${c.shortName ?? c.name}`,
      targetType: "STUDENT_COLLEGE",
      targetCollegeId: c.id,
    })),
    ...data.students.map((s) => ({
      value: `STUDENT_ONE:${s.id}`,
      label: `${s.name} (${s.email})`,
      targetType: "STUDENT_ONE",
      targetUserId: s.id,
    })),
  ];

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Platform oversight · Students"
        title="Student directory & direct notices."
        description="Inspect student participation across colleges and send direct notifications without leaving the platform portal."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard
          label="Students shown"
          value={data.students.length}
          detail="Latest 100 matching"
        />
        <MetricCard
          label="Total registrations"
          value={data.students.reduce((sum, s) => sum + s.registrationsCount, 0)}
          detail="Across shown students"
          tone="forest"
        />
        <MetricCard
          label="Attended check-ins"
          value={data.students.reduce((sum, s) => sum + s.attendedCount, 0)}
          detail="Verified attendance"
          tone="signal"
        />
      </div>

      <SectionCard
        title="Send student notification"
        description="Deliver an in-app notification to a specific student, a college's students, or all students."
      >
        <PlatformMessageForm
          action={sendPlatformNotificationAction}
          targetOptions={broadcastOptions}
          titlePlaceholder="e.g. CampusPulse maintenance or policy update"
        />
      </SectionCard>

      <SectionCard
        title="Filter students"
        description="Search by name or email, or filter by college."
      >
        <form method="get" action="/platform/students" className="grid gap-3 sm:grid-cols-3">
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

      <SectionCard title="Student records" bodyClassName="p-0 sm:p-0">
        {data.students.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-paper-dim/50 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                <tr>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">College</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Registrations</th>
                  <th className="px-4 py-3">Attended</th>
                  <th className="px-4 py-3">Clubs</th>
                  <th className="px-4 py-3">Feedback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.students.map((student) => (
                  <tr key={student.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{student.name}</p>
                      <p className="text-muted">{student.email}</p>
                    </td>
                    <td className="px-4 py-3 text-ink-soft">
                      {student.college?.shortName ?? student.college?.name ?? "Unassigned"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={student.status} />
                    </td>
                    <td className="px-4 py-3 font-semibold text-ink">
                      {student.registrationsCount}
                    </td>
                    <td className="px-4 py-3 font-semibold text-forest">{student.attendedCount}</td>
                    <td className="px-4 py-3 text-ink-soft">{student.clubsCount}</td>
                    <td className="px-4 py-3 text-ink-soft">{student.feedbackCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5">
            <EmptyState
              title="No students matched"
              description="Try clearing the search query or selecting another college."
            />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
