import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
} as const;

/**
 * Lightweight, tenant-isolated synchronization heartbeat for authenticated
 * dashboards. Returns an opaque state version cursor and unread notification
 * count so clients only trigger `router.refresh()` when database state changes.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json(
      { error: "Authentication required" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  if (user.role === "SUPER_ADMIN") {
    const [latestAudit, collegeCount, unreadMessages] = await Promise.all([
      prisma.auditLog.findFirst({
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true },
      }),
      prisma.college.count({ where: { deletedAt: null } }),
      prisma.portalMessage.count({ where: { recipientId: user.id, readAt: null } }),
    ]);

    const version = `platform:${collegeCount}:${unreadMessages}:${latestAudit?.id ?? "none"}:${latestAudit?.createdAt.getTime() ?? 0}`;
    return Response.json(
      { version, unreadCount: unreadMessages },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  if (!user.collegeId) {
    return Response.json(
      { version: "onboarding:0", unreadCount: 0 },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  const [latestAudit, latestNotification, unreadCount, unreadMessages] = await Promise.all([
    prisma.auditLog.findFirst({
      where: { collegeId: user.collegeId },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true },
    }),
    prisma.notification.findFirst({
      where: { userId: user.id, collegeId: user.collegeId },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, readAt: true },
    }),
    prisma.notification.count({
      where: { userId: user.id, collegeId: user.collegeId, readAt: null },
    }),
    prisma.portalMessage.count({
      where: { recipientId: user.id, readAt: null },
    }),
  ]);

  const version = [
    user.collegeId,
    latestAudit?.id ?? "none",
    latestAudit?.createdAt.getTime() ?? 0,
    unreadCount,
    unreadMessages,
    latestNotification?.id ?? "none",
    latestNotification?.readAt?.getTime() ?? 0,
  ].join(":");

  return Response.json({ version, unreadCount }, { status: 200, headers: NO_STORE_HEADERS });
}
