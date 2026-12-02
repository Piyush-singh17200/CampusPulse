import type { Metadata } from "next";
import Link from "next/link";

import { DashboardPageHeader } from "@/components/dashboard/primitives";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import {
  StudentCalendarView,
  type CalendarEventItem,
} from "@/features/dashboards/components/student-calendar-view";
import { formatDateRange, formatTime } from "@/lib/format";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getStudentCalendar } from "@/server/dashboards/queries";

export const metadata: Metadata = {
  title: "Calendar",
  robots: { index: false, follow: false },
};

function buildCalendarItems(
  calendar: Awaited<ReturnType<typeof getStudentCalendar>>,
): CalendarEventItem[] {
  const flatRegistrations = calendar.groups.flatMap((group) =>
    group.items.map((reg) => ({ dateKey: group.date, reg })),
  );
  const nowMs = Date.now();
  return flatRegistrations.map(({ dateKey, reg }) => {
    const startMs = reg.event.startsAt.getTime();
    const endMs = reg.event.endsAt.getTime();
    const conflicts = flatRegistrations
      .filter(
        ({ reg: other }) =>
          other.id !== reg.id &&
          other.event.startsAt.getTime() < endMs &&
          other.event.endsAt.getTime() > startMs,
      )
      .map(({ reg: other }) => other.event.title);

    return {
      registrationId: reg.id,
      status: reg.status,
      eventId: reg.event.id,
      title: reg.event.title,
      startsAtIso: reg.event.startsAt.toISOString(),
      endsAtIso: reg.event.endsAt.toISOString(),
      dateKey,
      startTimeLabel: formatTime(reg.event.startsAt, calendar.timezone),
      dateRangeLabel: formatDateRange(reg.event.startsAt, reg.event.endsAt, calendar.timezone),
      clubName: reg.event.club.name,
      venueLabel: reg.event.isOnline ? "Online" : reg.event.venueName,
      isOnline: reg.event.isOnline,
      isUpcoming: endMs >= nowMs,
      hasConflict: conflicts.length > 0,
      conflictWithTitles: conflicts,
    };
  });
}

export default async function StudentCalendarPage() {
  const user = await requireDashboardRole("STUDENT");
  const calendar = await getStudentCalendar(user);
  const items = buildCalendarItems(calendar);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="Calendar"
        title="Your campus schedule."
        description="Switch between Month, Agenda, and Upcoming views, spot schedule conflicts, and export events to your calendar app."
        actions={
          <>
            <a href="/api/calendar/registered" className={buttonStyles({ variant: "outline" })}>
              Download registered events (.ics)
            </a>
            <Link href="/student/registrations" className={buttonStyles({ variant: "outline" })}>
              Registration history
            </Link>
          </>
        }
      />

      {items.length ? (
        <StudentCalendarView items={items} timezone={calendar.timezone} />
      ) : (
        <EmptyState
          title="Your calendar is clear"
          description="Register for an event and it will appear here on the date it starts."
          action={
            <Link href="/student/discover" className={buttonStyles({ size: "sm" })}>
              Discover events
            </Link>
          }
        />
      )}
    </div>
  );
}
