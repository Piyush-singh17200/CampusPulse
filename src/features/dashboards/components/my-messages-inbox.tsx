"use client";

import { CheckCheck, LoaderCircle, MailOpen, Reply } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  markAllPortalMessagesReadAction,
  markPortalMessageReadAction,
  replyPortalMessageAction,
} from "@/features/dashboards/actions";
import { ActionMessage } from "@/features/dashboards/components/action-form";
import { initialDashboardActionState } from "@/features/dashboards/types";
import { cn } from "@/lib/cn";
import { formatDateTime, titleCase } from "@/lib/format";
import { notifyPortalSync } from "@/lib/portal-sync";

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

type TabFilter = "ALL" | "UNREAD" | "QUERIES" | "NOTICES";

function InlineReplyForm({ parentId }: { parentId: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (prev: typeof initialDashboardActionState, formData: FormData) => {
      const result = await replyPortalMessageAction(prev, formData);
      if (result.status === "success") {
        setOpen(false);
        notifyPortalSync();
      }
      return result;
    },
    initialDashboardActionState,
  );

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Reply className="size-3.5" />
        Reply
      </Button>
    );
  }

  return (
    <form
      action={formAction}
      className="mt-3 space-y-2 rounded-lg border border-line bg-canvas p-3"
    >
      <input type="hidden" name="parentId" value={parentId} />
      <textarea
        name="body"
        required
        minLength={2}
        maxLength={2000}
        rows={2}
        placeholder="Write your reply..."
        className="w-full rounded-md border border-line-strong bg-paper px-3 py-2 text-xs text-ink focus:border-forest focus:outline-none"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ActionMessage state={state} />
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? <LoaderCircle className="size-3.5 animate-spin" /> : "Send reply"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function MarkReadButton({ messageId }: { messageId: string }) {
  const [state, formAction, pending] = useActionState(
    markPortalMessageReadAction,
    initialDashboardActionState,
  );

  useEffect(() => {
    if (state.status === "success") notifyPortalSync();
  }, [state.status]);

  return (
    <form action={formAction}>
      <input type="hidden" name="messageId" value={messageId} />
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>
        <MailOpen className="size-3.5" />
        Mark read
      </Button>
    </form>
  );
}

export function MyMessagesInbox({
  messages,
  notifications,
}: {
  messages: InboxMessageItem[];
  notifications: InboxNotificationItem[];
}) {
  const [tab, setTab] = useState<TabFilter>("ALL");
  const [markAllState, markAllAction, markAllPending] = useActionState(
    markAllPortalMessagesReadAction,
    initialDashboardActionState,
  );

  useEffect(() => {
    if (markAllState.status === "success") notifyPortalSync();
  }, [markAllState.status]);

  const unreadMessagesCount = useMemo(
    () => messages.filter((m) => !m.readAtIso).length,
    [messages],
  );

  const filtered = useMemo(() => {
    if (tab === "UNREAD") return messages.filter((m) => !m.readAtIso);
    if (tab === "QUERIES")
      return messages.filter((m) => m.category === "QUERY" || m.category === "REPLY");
    if (tab === "NOTICES") return messages.filter((m) => m.category === "NOTICE");
    return messages;
  }, [messages, tab]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Message filters">
          {(
            [
              ["ALL", `All (${messages.length})`],
              ["UNREAD", `Unread (${unreadMessagesCount})`],
              ["QUERIES", "Queries & Replies"],
              ["NOTICES", "Notices"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                tab === value
                  ? "bg-forest text-paper"
                  : "border border-line bg-paper text-ink-soft hover:bg-canvas",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {unreadMessagesCount > 0 ? (
          <form action={markAllAction}>
            <Button type="submit" variant="outline" size="sm" disabled={markAllPending}>
              <CheckCheck className="size-3.5" />
              Mark all read
            </Button>
          </form>
        ) : null}
      </div>

      {filtered.length ? (
        <ul className="divide-y divide-line rounded-xl border border-line bg-paper shadow-card">
          {filtered.map((item) => (
            <li key={item.id} className={cn("px-5 py-4", !item.readAtIso && "bg-forest-soft/20")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        item.category === "QUERY"
                          ? "signal"
                          : item.category === "REPLY"
                            ? "forest"
                            : "outline"
                      }
                    >
                      {titleCase(item.category)}
                    </Badge>
                    {!item.readAtIso ? <Badge variant="forest">Unread</Badge> : null}
                    <h3 className="text-[14px] font-bold text-ink">{item.subject}</h3>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    From <span className="font-semibold text-ink-soft">{item.senderName}</span> (
                    {titleCase(item.senderRole)}) · {item.createdAtLabel}
                  </p>
                  <p className="mt-2 whitespace-pre-line text-[13px] leading-6 text-ink-soft">
                    {item.body}
                  </p>
                  <InlineReplyForm parentId={item.id} />
                </div>
                {!item.readAtIso ? <MarkReadButton messageId={item.id} /> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-xl border border-line bg-paper p-6 text-sm text-muted">
          No messages in this view yet.
        </div>
      )}

      {notifications.length ? (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
            Recent System &amp; Moderation Alerts
          </h3>
          <ul className="divide-y divide-line rounded-xl border border-line bg-paper shadow-card">
            {notifications.slice(0, 10).map((note) => (
              <li
                key={note.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink">{note.title}</p>
                  <p className="mt-0.5 text-xs text-muted">{note.body}</p>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-muted">
                  <span>{note.createdAtLabel}</span>
                  {note.actionUrl ? (
                    <Link href={note.actionUrl} className="font-semibold text-forest underline">
                      Open
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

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
