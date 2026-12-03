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

export default async function StudentMessagesPage() {
  const user = await requireDashboardRole("STUDENT");
  const inbox = await getMyMessagesInbox(user);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="My Messages"
        title="Your messages & campus notices."
        description="View notices from clubs and college admins, reply inline, or send a new query."
      />

      <SectionCard
        title="Send Query or Message"
        description="Reach out directly to a club, your College Admin, or Platform Support."
      >
        <PortalMessageComposer role="STUDENT" options={inbox.options} />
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
