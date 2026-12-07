import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { AttendanceCorrectionForm } from "@/features/dashboards/components/attendance-correction-form";
import { AttendanceQrPanel } from "@/features/dashboards/components/attendance-qr-panel";
import { formatDateTime } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getCollegeAttendanceWorkspace } from "@/server/dashboards/queries";
import { attendanceWindow, hasEventStarted, isAttendanceWindowOpen } from "@/services/attendance";

export const metadata: Metadata = {
  title: "Mark attendance",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function textParam(
  params: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  const value = params[key];
  return typeof value === "string" ? value : undefined;
}

function attendanceHref(input: {
  eventId: string;
  search: string;
  status: string;
  page: number;
}): string {
  const params = new URLSearchParams({ eventId: input.eventId });
  if (input.search) params.set("q", input.search);
  if (input.status !== "ALL") params.set("status", input.status);
  if (input.page > 1) params.set("page", String(input.page));
  return `/college/attendance?${params.toString()}`;
}

export default async function CollegeMarkAttendancePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const user = await requireDashboardRole("COLLEGE_ADMIN");
  const params = await searchParams;
  const eventId = textParam(params, "eventId");
  const search = textParam(params, "q")?.trim() ?? "";
  const statusFilter = textParam(params, "status") ?? "ALL";
  const allowedStatuses = new Set(["ALL", "CONFIRMED", "ATTENDED", "NO_SHOW"]);
  const selectedStatus = allowedStatuses.has(statusFilter) ? statusFilter : "ALL";
  const pageParam = Number.parseInt(textParam(params, "page") ?? "1", 10);
  const requestedPage = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const { events, detail } = await getCollegeAttendanceWorkspace(user, eventId, {
    search,
    status: selectedStatus,
    page: requestedPage,
  });

  if (!events.length || !detail) {
    return (
      <div className="space-y-6">
        <DashboardPageHeader
          eyebrow="Mark Attendance"
          title="College-wide attendance desk."
          description="Select a published or completed college event to scan QR passes, enter codes manually, or update attendance statuses."
        />
        <EmptyState
          title="No published events yet"
          description="Approve and publish an event first to start marking attendance."
          action={
            <Link href="/college/approvals" className={buttonStyles({ size: "sm" })}>
              Open approvals
            </Link>
          }
        />
      </div>
    );
  }

  const { event, registrations, counts, total, page, totalPages } = detail;
  const registered = counts.confirmed + counts.attended + counts.noShow;
  const present = counts.attended;
  const pending = counts.confirmed;
  const noShow = counts.noShow;
  const eligible = present + pending + noShow;
  const attendancePercentage = eligible > 0 ? Math.round((present / eligible) * 1000) / 10 : null;
  const window = attendanceWindow(event.startsAt, event.endsAt);
  const windowOpen = isAttendanceWindowOpen(event.startsAt, event.endsAt);
  const correctionsOpen = hasEventStarted(event.startsAt);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow={`Mark Attendance · ${event.club.name}`}
        title={event.title}
        description="Scan student QR passes with your camera, enter attendance codes manually, or toggle attendee check-in status."
        actions={
          <Link
            href={`/college/events/${event.id}`}
            className={buttonStyles({ variant: "outline" })}
          >
            Open event
          </Link>
        }
      />

      <SectionCard
        title="Select college event"
        description="Switch quickly between published or completed events across your college."
      >
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="min-w-64 flex-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-muted">
              Event
            </span>
            <select
              name="eventId"
              defaultValue={event.id}
              className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-[13px] font-semibold text-ink focus:border-forest focus:outline-none"
            >
              {events.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} · {item.club.name} ({formatDateTime(item.startsAt)})
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonStyles({ variant: "outline", size: "md" })}>
            Load roster
          </button>
        </form>
      </SectionCard>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Confirmed roster" value={registered} detail="Eligible attendees" />
        <MetricCard label="Checked in" value={present} detail="Verified present" tone="forest" />
        <MetricCard label="Pending" value={pending} detail="Not checked in yet" />
        <MetricCard
          label="Attendance rate"
          value={attendancePercentage === null ? "—" : `${attendancePercentage}%`}
          detail={`${noShow} marked no-show`}
          tone="signal"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <SectionCard
          title="Generate event check-in QR"
          description={`Display this QR code for students to scan with their camera (${formatDateTime(window.opensAt)} to ${formatDateTime(window.closesAt)}).`}
        >
          <AttendanceQrPanel
            mode="college-event"
            eventId={event.id}
            timezone="Asia/Kolkata"
            disabledReason={
              windowOpen
                ? null
                : `Check-in window is closed. QR generation opens at ${formatDateTime(window.opensAt)} and closes at ${formatDateTime(window.closesAt)}.`
            }
          />
        </SectionCard>

        <SectionCard
          title="Attendee roster"
          description="Search students or filter by status to check in or correct attendance."
          bodyClassName="p-0 sm:p-0"
        >
          <form method="get" className="flex flex-wrap items-end gap-3 border-b border-line p-5">
            <input type="hidden" name="eventId" value={event.id} />
            <label className="min-w-44 flex-1">
              <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-muted">
                Search student
              </span>
              <input
                name="q"
                defaultValue={search}
                placeholder="Name, email, or roll number"
                className="mt-1 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-[12px] text-ink focus:border-forest focus:outline-none"
              />
            </label>
            <label>
              <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-muted">
                Status
              </span>
              <select
                name="status"
                defaultValue={selectedStatus}
                className="mt-1 h-10 rounded-md border border-line-strong bg-paper px-3 text-[12px] font-semibold text-ink focus:border-forest focus:outline-none"
              >
                <option value="ALL">All statuses</option>
                <option value="CONFIRMED">Pending</option>
                <option value="ATTENDED">Attended</option>
                <option value="NO_SHOW">No show</option>
              </select>
            </label>
            <button type="submit" className={buttonStyles({ variant: "outline", size: "md" })}>
              Filter
            </button>
          </form>

          {registrations.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-[0.13em] text-muted">
                    <th className="px-4 py-3 font-bold">Student</th>
                    <th className="px-4 py-3 font-bold">Status</th>
                    <th className="px-4 py-3 font-bold">Check-in</th>
                    <th className="px-4 py-3 text-right font-bold">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {registrations.map((registration) => (
                    <tr key={registration.id} className="border-b border-line/70 last:border-0">
                      <td className="px-4 py-3">
                        <p className="text-[13px] font-bold text-ink">
                          {registration.studentProfile.user.name}
                        </p>
                        <p className="text-[11px] text-muted">
                          {registration.studentProfile.rollNumber ?? "No roll number"} ·{" "}
                          {registration.studentProfile.department ?? "No department"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={registration.status} />
                      </td>
                      <td className="px-4 py-3 text-[12px] text-ink-soft">
                        {registration.checkedInAt
                          ? formatDateTime(registration.checkedInAt)
                          : "Not checked in"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {correctionsOpen ? (
                          <details className="inline-block text-left">
                            <summary className="cursor-pointer list-none rounded-md border border-line px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:border-forest/40">
                              Update status
                            </summary>
                            <div className="mt-2">
                              <AttendanceCorrectionForm
                                registrationId={registration.id}
                                currentStatus={registration.status}
                                studentName={registration.studentProfile.user.name}
                              />
                            </div>
                          </details>
                        ) : (
                          <span className="text-[11px] text-muted">Opens at start</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-5">
              <EmptyState
                title="No matching attendees"
                description="Try clearing the search or status filter."
              />
            </div>
          )}

          {totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-muted">
              <span>
                Page {page} of {totalPages} ({total} total)
              </span>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Link
                    href={attendanceHref({
                      eventId: event.id,
                      search,
                      status: selectedStatus,
                      page: page - 1,
                    })}
                    className={buttonStyles({ variant: "outline", size: "sm" })}
                  >
                    Previous
                  </Link>
                ) : null}
                {page < totalPages ? (
                  <Link
                    href={attendanceHref({
                      eventId: event.id,
                      search,
                      status: selectedStatus,
                      page: page + 1,
                    })}
                    className={buttonStyles({ variant: "outline", size: "sm" })}
                  >
                    Next
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </SectionCard>
      </div>
    </div>
  );
}
