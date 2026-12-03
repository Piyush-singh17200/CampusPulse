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

export default async function PlatformMessagesPage() {
  const user = await requireDashboardRole("SUPER_ADMIN");
  const inbox = await getMyMessagesInbox(user);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="My Messages"
        title="Platform inbox & announcements."
        description="Read incoming queries from students, clubs, and college admins, reply inline, and broadcast platform notices."
      />

      <SectionCard
        title="Send Notice or Message"
        description="Deliver notices or direct messages across colleges, clubs, admins, or students."
      >
        <PortalMessageComposer role="SUPER_ADMIN" options={inbox.options} />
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
