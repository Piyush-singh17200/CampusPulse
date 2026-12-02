import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import {
  adminOverrideRegistrationAction,
  toggleStudentPrivilegeAction,
} from "@/features/dashboards/actions";
import { ActionForm } from "@/features/dashboards/components/action-form";
import { AttendanceCorrectionForm } from "@/features/dashboards/components/attendance-correction-form";
import { formatDateTime } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import {
  getAdminStudentControlDetail,
  getAdminStudentControlsList,
} from "@/services/student-controls";

export const metadata: Metadata = {
  title: "Student controls",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function CollegeStudentControlsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const user = await requireDashboardRole("COLLEGE_ADMIN");
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q : "";
  const selectedId = typeof params.studentId === "string" ? params.studentId : "";

  const students = await getAdminStudentControlsList(user, search);
  const targetId = selectedId || students[0]?.id || "";
  const detail = targetId ? await getAdminStudentControlDetail(user, targetId) : null;

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="College administration · Student controls"
        title="Inspect & manage student access."
        description="Review any student's registrations, attendance, club memberships, and feedback, override event enrollments, or suspend/restore registration privileges."
      />

      <SectionCard title="Find a student" description="Filter by name, email, or roll number.">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="min-w-64 flex-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-muted">
              Search student
            </span>
            <input
              name="q"
              defaultValue={search}
              placeholder="Name, email, or roll number"
              className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-xs text-ink focus:border-forest focus:outline-none"
            />
          </label>
          <button type="submit" className={buttonStyles({ variant: "outline", size: "md" })}>
            Search
          </button>
        </form>
      </SectionCard>

      {students.length ? (
        <div className="grid gap-6 xl:grid-cols-[0.85fr_1.15fr]">
          <SectionCard
            title={`Students (${students.length})`}
            description="Select a student to inspect and manage their dashboard state."
            bodyClassName="p-0 sm:p-0"
          >
            <ul className="divide-y divide-line">
              {students.map((student) => {
                const active = detail?.student.id === student.id;
                return (
                  <li key={student.id} className={active ? "bg-forest-soft/35" : undefined}>
                    <Link
                      href={`/college/student-controls?studentId=${student.id}${search ? `&q=${encodeURIComponent(search)}` : ""}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-canvas/70"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-bold text-ink">{student.name}</p>
                        <p className="truncate text-[11px] text-muted">
                          {student.email} · {student.studentProfile?.rollNumber ?? "No roll #"}
                        </p>
                      </div>
                      {student.studentProfile?.registrationSuspended ? (
                        <Badge variant="signal">Reg Suspended</Badge>
                      ) : (
                        <Badge variant="outline">
                          {student.studentProfile?._count.registrations ?? 0} reg
                        </Badge>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </SectionCard>

          {detail ? (
            <div className="space-y-6">
              <SectionCard
                title={detail.student.name}
                description={`${detail.student.email} · ${detail.student.studentProfile?.department ?? "Department not set"}`}
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <MetricCard
                    label="Registrations"
                    value={detail.student.studentProfile?.registrations.length ?? 0}
                  />
                  <MetricCard label="Clubs" value={detail.student.clubMemberships.length} />
                  <MetricCard
                    label="Feedback"
                    value={detail.student.studentProfile?.feedback.length ?? 0}
                  />
                </div>

                <div className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
                  <div className="rounded-lg border border-line bg-canvas/60 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-ink">
                      Registration Privileges
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      {detail.student.studentProfile?.registrationSuspended
                        ? `Suspended: ${detail.student.studentProfile.registrationSuspendedReason ?? "No reason specified"}`
                        : "Student can register for upcoming college events."}
                    </p>
                    <div className="mt-3">
                      <ActionForm
                        action={toggleStudentPrivilegeAction}
                        submitLabel={
                          detail.student.studentProfile?.registrationSuspended
                            ? "Restore privileges"
                            : "Suspend registrations"
                        }
                        variant={
                          detail.student.studentProfile?.registrationSuspended
                            ? "primary"
                            : "signal"
                        }
                      >
                        <input type="hidden" name="studentUserId" value={detail.student.id} />
                        <input
                          type="hidden"
                          name="suspend"
                          value={
                            detail.student.studentProfile?.registrationSuspended ? "false" : "true"
                          }
                        />
                        {!detail.student.studentProfile?.registrationSuspended ? (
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
                    <p className="mt-1 text-xs text-muted">
                      Directly enroll or cancel this student in a published college event.
                    </p>
                    <div className="mt-3">
                      <ActionForm
                        action={adminOverrideRegistrationAction}
                        submitLabel="Apply override"
                      >
                        <input type="hidden" name="studentUserId" value={detail.student.id} />
                        <select
                          name="eventId"
                          required
                          defaultValue=""
                          className="h-9 w-full rounded-md border border-line-strong bg-paper px-2.5 text-xs text-ink"
                        >
                          <option value="" disabled>
                            Select event...
                          </option>
                          {detail.availableEvents.map((ev) => (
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

              <SectionCard
                title="Event registrations & attendance"
                description="Inspect status and correct attendance directly."
                bodyClassName="p-0 sm:p-0"
              >
                {detail.student.studentProfile?.registrations.length ? (
                  <ul className="divide-y divide-line">
                    {detail.student.studentProfile.registrations.map((reg) => (
                      <li
                        key={reg.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                      >
                        <div>
                          <p className="text-[13px] font-bold text-ink">{reg.event.title}</p>
                          <p className="text-[11px] text-muted">
                            {reg.event.club.name} · {formatDateTime(reg.event.startsAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={reg.status} />
                          <details className="inline-block text-left">
                            <summary className="cursor-pointer list-none rounded border border-line px-2 py-1 text-[11px] font-semibold text-ink">
                              Correct
                            </summary>
                            <div className="mt-2">
                              <AttendanceCorrectionForm
                                registrationId={reg.id}
                                currentStatus={reg.status}
                                studentName={detail.student.name}
                              />
                            </div>
                          </details>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="p-5 text-sm text-muted">No registrations yet.</p>
                )}
              </SectionCard>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState title="No matching students" description="Try a different search query." />
      )}
    </div>
  );
}
