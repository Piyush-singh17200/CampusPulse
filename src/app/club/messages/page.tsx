import type { Metadata } from "next";

import { DashboardPageHeader, SectionCard } from "@/components/dashboard/primitives";
import { MyMessagesInbox } from "@/features/dashboards/components/my-messages-inbox";
import { PortalMessageComposer } from "@/features/dashboards/components/portal-message-composer";
import { formatDateTime } from "@/lib/format";
import { serializeInboxMessages } from "@/lib/portal-messages";
import { requireDashboardRole } from "@/server/auth/page-guard";
import { getMyMessagesInbox } from "@/services/portal-messages";

export const metadata: Metadata = {
  title: "My Messages",
  robots: { index: false, follow: false },
};

export default async function ClubMessagesPage() {
  const user = await requireDashboardRole("CLUB_ADMIN");
  const inbox = await getMyMessagesInbox(user);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="My Messages"
        title="Club inbox & participant notices."
        description="Read student queries, reply inline, and send notices to event participants or club members."
      />

      <SectionCard
        title="Send Notice / Message / Query"
        description="Notify registered event participants, club members, or send a query to your College Admin."
      >
        <PortalMessageComposer role="CLUB_ADMIN" options={inbox.options} />
      </SectionCard>

      <MyMessagesInbox
        messages={serializeInboxMessages(inbox.received)}
        notifications={inbox.notifications.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          type: n.type,
          actionUrl: n.actionUrl,
          readAtIso: n.readAt?.toISOString() ?? null,
          createdAtLabel: formatDateTime(n.createdAt),
        }))}
      />
    </div>
  );
}
