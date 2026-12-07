import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import {
  adminOverrideRegistrationAction,
  changeUserStatusAction,
  sendPlatformNotificationAction,
  toggleStudentPrivilegeAction,
} from "@/features/dashboards/actions";
import { ActionForm, SelectActionForm } from "@/features/dashboards/components/action-form";
import { PlatformMessageForm } from "@/features/dashboards/components/platform-message-form";
import { formatDateTime } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getPlatformStudentsOverview } from "@/services/platform-oversight";
import { getAdminStudentControlDetail } from "@/services/student-controls";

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
  const selectedStudentId = typeof params.studentId === "string" ? params.studentId : "";

  const [data, studentDetail] = await Promise.all([
    getPlatformStudentsOverview(user, { search, collegeId }),
    selectedStudentId
      ? getAdminStudentControlDetail(user, selectedStudentId)
      : Promise.resolve(null),
  ]);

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
                  <th className="px-4 py-3 text-right">Controls</th>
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
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <SelectActionForm
                          action={changeUserStatusAction}
                          fields={{ targetUserId: student.id }}
                          selectName="status"
                          defaultValue={student.status}
                          options={[
                            { value: "ACTIVE", label: "Active" },
                            { value: "SUSPENDED", label: "Block (Suspend)" },
                            { value: "DISABLED", label: "Terminate (Disable)" },
                          ]}
                          label={`Account status for ${student.name}`}
                          submitLabel="Set"
                        />
                        <Link
                          href={`/platform/students?studentId=${student.id}${search ? `&q=${encodeURIComponent(search)}` : ""}${collegeId ? `&collegeId=${encodeURIComponent(collegeId)}` : ""}`}
                          className={buttonStyles({ variant: "outline", size: "sm" })}
                        >
                          Manage
                        </Link>
                      </div>
                    </td>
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

      {studentDetail ? (
        <SectionCard
          title={`Student Controls · ${studentDetail.student.name}`}
          description={`${studentDetail.student.email} · ${studentDetail.student.college?.name ?? "College"}`}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-line bg-canvas/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-ink">
                Registration Privileges
              </h3>
              <p className="mt-1 text-xs text-muted">
                {studentDetail.student.studentProfile?.registrationSuspended
                  ? `Suspended: ${studentDetail.student.studentProfile.registrationSuspendedReason ?? "No reason specified"}`
                  : "Student can register for upcoming college events."}
              </p>
              <div className="mt-3">
                <ActionForm
                  action={toggleStudentPrivilegeAction}
                  submitLabel={
                    studentDetail.student.studentProfile?.registrationSuspended
                      ? "Restore privileges"
                      : "Suspend registrations"
                  }
                  variant={
                    studentDetail.student.studentProfile?.registrationSuspended
                      ? "primary"
                      : "signal"
                  }
                >
                  <input type="hidden" name="studentUserId" value={studentDetail.student.id} />
                  <input
                    type="hidden"
                    name="suspend"
                    value={
                      studentDetail.student.studentProfile?.registrationSuspended ? "false" : "true"
                    }
                  />
                  {!studentDetail.student.studentProfile?.registrationSuspended ? (
                    <input
                      name="reason"
                      placeholder="Reason for suspension (optional)"
                      className="h-9 w-full rounded-md border border-line-strong bg-paper px-3 text-xs text-ink"
                    />
                  ) : null}
                </ActionForm>
              </div>
            </div>

            <div className="rounded-lg border border-line bg-canvas/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-ink">
                Manual Event Enrollment
              </h3>
              <div className="mt-3">
                <ActionForm action={adminOverrideRegistrationAction} submitLabel="Apply override">
                  <input type="hidden" name="studentUserId" value={studentDetail.student.id} />
                  <select
                    name="eventId"
                    required
                    defaultValue=""
                    className="h-9 w-full rounded-md border border-line-strong bg-paper px-2.5 text-xs text-ink"
                  >
                    <option value="" disabled>
                      Select event...
                    </option>
                    {studentDetail.availableEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title} ({formatDateTime(ev.startsAt)})
                      </option>
                    ))}
                  </select>
                  <select
                    name="overrideAction"
                    defaultValue="ENROLL"
                    className="h-9 w-full rounded-md border border-line-strong bg-paper px-2.5 text-xs text-ink"
                  >
                    <option value="ENROLL">Manually Enroll (Confirmed)</option>
                    <option value="CANCEL">Cancel / Revoke Registration</option>
                  </select>
                </ActionForm>
              </div>
            </div>
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}
