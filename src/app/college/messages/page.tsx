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

export default async function CollegeMessagesPage() {
  const user = await requireDashboardRole("COLLEGE_ADMIN");
  const inbox = await getMyMessagesInbox(user);

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        eyebrow="My Messages"
        title="College inbox & announcements."
        description="Respond to student or club queries and send college-wide notices or support queries."
      />

      <SectionCard
        title="Send Notice / Message / Query"
        description="Message students, clubs, individual users in your college, or Super Admin support."
      >
        <PortalMessageComposer role="COLLEGE_ADMIN" options={inbox.options} />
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
