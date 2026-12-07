import type { Metadata } from "next";
import { headers } from "next/headers";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { logoutAction } from "@/features/auth/actions";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { formatDateTime } from "@/lib/format";
import { auth } from "@/server/auth/auth";
import { prisma } from "@/server/db/client";

export const metadata: Metadata = {
  title: "Account unavailable",
  robots: { index: false, follow: false },
};

export default async function AccountDisabledPage() {
  let inboxNotices: Array<{
    id: string;
    subject: string;
    body: string;
    createdAt: Date;
    sender: { name: string };
  }> = [];

  try {
    const requestHeaders = await headers();
    const session = await auth.api.getSession({
      headers: requestHeaders,
      query: { disableCookieCache: true },
    });
    if (session?.user?.id) {
      inboxNotices = await prisma.portalMessage.findMany({
        where: { recipientId: session.user.id },
        orderBy: { createdAt: "desc" },
        take: 3,
        select: {
          id: true,
          subject: true,
          body: true,
          createdAt: true,
          sender: { select: { name: true } },
        },
      });
    }
  } catch {
    inboxNotices = [];
  }

  return (
    <AuthShell
      eyebrow="Account blocked or suspended"
      title="Your account is currently blocked."
      description="You cannot perform any actions on your portal while your account is suspended or disabled. Please talk to the Super Admin to unblock your account so you can perform future actions."
      asideTitle="Access restricted by administration."
      asideDescription="An automatic notice has been sent to your inbox. Contact the Platform Super Admin or your College Administrator to review and unblock your account."
    >
      <div className="space-y-4">
        <EmptyState
          title="Talk to the Super Admin to unblock your account"
          description="Once the Super Admin reactivates your account, you will be able to sign in and continue using your portal."
          action={
            <form action={logoutAction}>
              <Button type="submit" variant="outline" size="sm">
                Sign out
              </Button>
            </form>
          }
        />

        {inboxNotices.length ? (
          <div className="rounded-xl border border-line bg-paper p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-signal-dark">
              Inbox notices
            </p>
            <ul className="mt-3 space-y-3">
              {inboxNotices.map((notice) => (
                <li
                  key={notice.id}
                  className="rounded-lg border border-line bg-canvas/60 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-ink">{notice.subject}</span>
                    <span className="text-[10px] text-muted">
                      {formatDateTime(notice.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 leading-5 text-ink-soft">{notice.body}</p>
                  <p className="mt-1 text-[10px] text-muted">From: {notice.sender.name}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </AuthShell>
  );
}
