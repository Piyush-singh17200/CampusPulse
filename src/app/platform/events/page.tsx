import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader, MetricCard, SectionCard } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/states";
import { extendEventDeadlineAction, transitionEventAction } from "@/features/dashboards/actions";
import { ActionForm } from "@/features/dashboards/components/action-form";
import { eventAudienceLabel } from "@/lib/event-audience";
import { formatDateTime, toDateTimeInputValue } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getPlatformEventsOverview } from "@/services/platform-oversight";

export const metadata: Metadata = {
  title: "Platform events",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PlatformEventsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q : "";
  const collegeId = typeof params.collegeId === "string" ? params.collegeId : "";
  const status = typeof params.status === "string" ? params.status : "";

  const data = await getPlatformEventsOverview(user, { search, collegeId, status });
  const ongoingCount = data.events.filter((e) => e.isOngoing).length;
  const pendingCount = data.events.filter((e) => e.status === "PENDING_APPROVAL").length;
  const totalStudents = data.events.reduce((s, e) => s + e.studentsCount, 0);
  const totalCheckedIn = data.events.reduce((s, e) => s + e.attendedCount, 0);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Platform oversight · Events"
        title="All campus events, live turnout & super-admin controls."
        description="Monitor every event across all colleges, inspect student vs. teacher/admin attendance, extend deadlines, or override approvals at any time."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard label="Events shown" value={data.events.length} detail="Latest 100 matching" />
        <MetricCard
          label="Ongoing now"
          value={ongoingCount}
          detail="Live right now"
          tone="forest"
        />
        <MetricCard
          label="Pending approval"
          value={pendingCount}
          detail="Awaiting review"
          tone="signal"
        />
        <MetricCard
          label="Students registered"
          value={totalStudents}
          detail="Across shown events"
        />
        <MetricCard
          label="Verified check-ins"
          value={totalCheckedIn}
          detail="Attended via QR/desk"
          tone="forest"
        />
      </div>

      <SectionCard
        title="Filter events"
        description="Filter by event status, college, or search title, club, and venue."
      >
        <form method="get" action="/platform/events" className="grid gap-3 sm:grid-cols-4">
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search title, club, venue…"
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
          <select
            name="status"
            defaultValue={status}
            className="h-10 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink outline-none focus:border-forest"
          >
            <option value="">All statuses</option>
            <option value="ONGOING">Ongoing now</option>
            <option value="PENDING_APPROVAL">Pending approval</option>
            <option value="PUBLISHED">Published</option>
            <option value="DRAFT">Draft</option>
            <option value="REJECTED">Rejected</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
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
        title="Event control room"
        description="Super Admin can approve, reject, cancel, reopen, or extend registration deadlines for any event regardless of college decisions."
      >
        {data.events.length ? (
          <div className="space-y-4">
            {data.events.map((event) => (
              <div
                key={event.id}
                className="rounded-xl border border-line bg-canvas/35 p-4 transition-colors hover:bg-canvas/55"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={event.status} />
                      {event.isOngoing ? <Badge variant="forest">LIVE NOW</Badge> : null}
                      <Badge variant="outline">{eventAudienceLabel(event.audience)}</Badge>
                      <Badge variant="sage">{event.college.shortName ?? event.college.name}</Badge>
                    </div>
                    <h3 className="mt-2 text-base font-bold text-ink">{event.title}</h3>
                    <p className="mt-1 text-xs text-muted">
                      Club: <span className="font-semibold text-ink-soft">{event.club.name}</span> ·{" "}
                      {event.venue} · {formatDateTime(event.startsAt)} –{" "}
                      {formatDateTime(event.endsAt)}
                    </p>
                    {event.registrationDeadline ? (
                      <p className="mt-1 text-xs text-muted">
                        Registration deadline:{" "}
                        <span className="font-semibold text-ink-soft">
                          {formatDateTime(event.registrationDeadline)}
                        </span>
                      </p>
                    ) : null}
                    {event.cleanSummary ? (
                      <p className="mt-2 line-clamp-2 text-xs leading-5 text-muted">
                        {event.cleanSummary}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-3 rounded-lg border border-line bg-paper px-4 py-3 text-xs">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                        Attending
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-ink">
                        {event.totalConfirmedOrAttended}
                        {event.capacity ? ` / ${event.capacity}` : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                        Checked in
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-forest">{event.attendedCount}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                        Students
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-ink">{event.studentsCount}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                        Staff / Admins
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-ink">{event.adminsStaffCount}</p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  {event.status !== "PUBLISHED" ? (
                    <ActionForm
                      action={transitionEventAction}
                      submitLabel="Approve & Publish"
                      variant="signal"
                      size="sm"
                    >
                      <input type="hidden" name="eventId" value={event.id} />
                      <input type="hidden" name="to" value="PUBLISHED" />
                    </ActionForm>
                  ) : null}

                  {event.status !== "DRAFT" ? (
                    <ActionForm
                      action={transitionEventAction}
                      submitLabel="Set Draft"
                      variant="outline"
                      size="sm"
                    >
                      <input type="hidden" name="eventId" value={event.id} />
                      <input type="hidden" name="to" value="DRAFT" />
                    </ActionForm>
                  ) : null}

                  {event.status !== "REJECTED" ? (
                    <ActionForm
                      action={transitionEventAction}
                      submitLabel="Reject"
                      variant="outline"
                      size="sm"
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="eventId" value={event.id} />
                      <input type="hidden" name="to" value="REJECTED" />
                      <input
                        type="text"
                        name="reason"
                        placeholder="Rejection reason…"
                        required
                        minLength={3}
                        className="h-8 rounded-md border border-line-strong bg-paper px-2.5 text-xs text-ink outline-none focus:border-forest"
                      />
                    </ActionForm>
                  ) : null}

                  {event.status !== "CANCELLED" ? (
                    <ActionForm
                      action={transitionEventAction}
                      submitLabel="Cancel Event"
                      variant="outline"
                      size="sm"
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="eventId" value={event.id} />
                      <input type="hidden" name="to" value="CANCELLED" />
                      <input
                        type="text"
                        name="reason"
                        placeholder="Cancellation reason…"
                        required
                        minLength={3}
                        className="h-8 rounded-md border border-line-strong bg-paper px-2.5 text-xs text-ink outline-none focus:border-forest"
                      />
                    </ActionForm>
                  ) : null}

                  {event.status !== "CANCELLED" && event.status !== "COMPLETED" ? (
                    <ActionForm
                      action={extendEventDeadlineAction}
                      submitLabel="Extend Deadline"
                      variant="outline"
                      size="sm"
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="eventId" value={event.id} />
                      <input
                        type="datetime-local"
                        name="registrationDeadline"
                        required
                        defaultValue={toDateTimeInputValue(
                          event.registrationDeadline ?? event.endsAt,
                        )}
                        className="h-8 rounded-md border border-line-strong bg-paper px-2 text-xs text-ink outline-none focus:border-forest"
                      />
                    </ActionForm>
                  ) : null}

                  <Link
                    href={`/college/events/${event.id}/attendance`}
                    className="ml-auto text-xs font-semibold text-forest underline-offset-2 hover:underline"
                  >
                    Inspect attendance →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title="No events matched"
            description="Try clearing filters or selecting another college."
          />
        )}
      </SectionCard>
    </div>
  );
}
