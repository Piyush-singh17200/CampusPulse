import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DashboardPageHeader, SectionCard } from "@/components/dashboard/primitives";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import {
  removePosterAction,
  updateEventAction,
  uploadPosterAction,
} from "@/features/dashboards/actions";
import { EventForm } from "@/features/dashboards/components/event-form";
import { PosterManager } from "@/features/dashboards/components/poster-manager";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getClubEventFormOptions, getCollegeEvent } from "@/server/dashboards/queries";

export const metadata: Metadata = {
  title: "Edit college event",
  robots: { index: false, follow: false },
};

export default async function CollegeEditEventPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const user = await requireDashboardRole("COLLEGE_ADMIN");
  const { eventId } = await params;
  const data = await getCollegeEvent(user, eventId);

  if (!data) {
    notFound();
  }

  const { event } = data;
  const options = await getClubEventFormOptions(user);
  const editable = event.status !== "CANCELLED" && event.status !== "COMPLETED";
  const poster = event.posters[0] ?? null;

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow={`Edit event · ${event.club.name}`}
        title={event.title}
        description="Update event details, schedule, venue, capacity, or poster with full college audit logging."
        actions={
          <Link
            href={`/college/events/${event.id}`}
            className={buttonStyles({ variant: "outline" })}
          >
            Back to event
          </Link>
        }
      />

      {editable ? (
        <>
          <SectionCard title="Event poster" description="JPEG, PNG, or WebP up to 4.2 MB.">
            <PosterManager
              eventId={event.id}
              eventTitle={event.title}
              currentPoster={poster}
              uploadAction={uploadPosterAction}
              removeAction={removePosterAction}
            />
          </SectionCard>

          <SectionCard title="Event details" description={`Managed under ${event.club.name}.`}>
            <EventForm
              mode="edit"
              clubId={event.club.id}
              event={event}
              categories={options.categories}
              interests={options.interests}
              action={updateEventAction}
            />
          </SectionCard>
        </>
      ) : (
        <EmptyState
          title="Event cannot be edited"
          description="Cancelled or completed events are locked for historical integrity."
          action={
            <Link href={`/college/events/${event.id}`} className={buttonStyles({ size: "sm" })}>
              Back to event
            </Link>
          }
        />
      )}
    </div>
  );
}
