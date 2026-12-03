import { formatDateTime } from "@/lib/format";

export type InboxMessageItem = {
  id: string;
  category: "NOTICE" | "QUERY" | "REPLY";
  subject: string;
  body: string;
  readAtIso: string | null;
  createdAtLabel: string;
  senderName: string;
  senderEmail: string;
  senderRole: string;
};

export type InboxNotificationItem = {
  id: string;
  title: string;
  body: string;
  type: string;
  actionUrl: string | null;
  readAtIso: string | null;
  createdAtLabel: string;
};

export function serializeInboxMessages(
  received: Array<{
    id: string;
    category: "NOTICE" | "QUERY" | "REPLY";
    subject: string;
    body: string;
    readAt: Date | null;
    createdAt: Date;
    sender: { name: string; email: string; role: string };
  }>,
): InboxMessageItem[] {
  return received.map((m) => ({
    id: m.id,
    category: m.category,
    subject: m.subject,
    body: m.body,
    readAtIso: m.readAt?.toISOString() ?? null,
    createdAtLabel: formatDateTime(m.createdAt),
    senderName: m.sender.name,
    senderEmail: m.sender.email,
    senderRole: m.sender.role,
  }));
}
