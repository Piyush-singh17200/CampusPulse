import "server-only";

import { z } from "zod";

import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/db/audit";
import { createNotifications } from "@/server/db/notifications";
import { runInTransaction } from "@/server/db/transactions";
import { sendAccountNoticeEmail } from "@/server/email/email-service";
import { ActorNotAuthorizedError, DomainError } from "@/server/errors";
import { writeAuthAuditEvent } from "@/server/auth/audit";
import { revokeAllSessionsForUser } from "@/server/auth/session-revocation";
import { assertActorActive, isSuperAdmin, type AuthenticatedActor } from "@/services/authorization";
import { parseServiceInput, uuidSchema } from "@/services/validation";

const changeUserStatusSchema = z.object({
  targetUserId: uuidSchema,
  status: z.enum(["ACTIVE", "SUSPENDED", "DISABLED"]),
});

/**
 * Account status changes are administrative only. College administrators may
 * manage users in their own college but can never modify platform
 * administrators. Suspending or disabling an account revokes every session.
 */
export async function changeUserStatus(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(changeUserStatusSchema, input);

  const outcome = await runInTransaction(prisma, async (tx) => {
    const target = await tx.user.findUnique({
      where: { id: data.targetUserId },
      select: {
        id: true,
        name: true,
        email: true,
        collegeId: true,
        role: true,
        status: true,
        deletedAt: true,
      },
    });

    if (!target || target.deletedAt) {
      throw new DomainError("NOT_FOUND", "The requested user does not exist.", 404);
    }

    if (actor.id === target.id) {
      throw new ActorNotAuthorizedError("You cannot change your own account status.");
    }

    if (!isSuperAdmin(actor)) {
      if (actor.role !== "COLLEGE_ADMIN" || actor.collegeId !== target.collegeId) {
        throw new ActorNotAuthorizedError(
          "A college administrator for the target user's college is required.",
        );
      }

      if (target.role === "SUPER_ADMIN") {
        throw new ActorNotAuthorizedError(
          "College administrators cannot modify platform administrator accounts.",
        );
      }
    }

    if (target.status === data.status) {
      return { updated: target, emailNotice: null };
    }

    const updated = await tx.user.update({
      where: { id: target.id },
      data: { status: data.status },
      select: { id: true, collegeId: true, role: true, status: true },
    });

    let revokedCount = 0;

    if (data.status !== "ACTIVE") {
      revokedCount = await revokeAllSessionsForUser(tx, target.id);
    }

    await writeAuditLog(tx, {
      collegeId: target.collegeId,
      actorUserId: actor.id,
      action: "USER_STATUS_CHANGED",
      entityType: "User",
      entityId: target.id,
      metadata: {
        from: target.status,
        to: data.status,
        revokedCount,
      },
    });

    if (revokedCount > 0) {
      await writeAuthAuditEvent(tx, {
        userId: target.id,
        collegeId: target.collegeId,
        event: "SESSION_REVOKED",
        metadata: {
          reason: "status_changed",
          fromStatus: target.status,
          toStatus: data.status,
          revokedCount,
        },
      });
    }

    const inboxSubject =
      data.status === "SUSPENDED"
        ? "Account Suspended — Action Required"
        : data.status === "DISABLED"
          ? "Account Terminated / Disabled"
          : "Account Unblocked & Reactivated";

    const inboxBody =
      data.status === "SUSPENDED"
        ? "Your CampusPulse account has been suspended/blocked. You cannot perform any actions on your portal. Please talk to the Super Admin to unblock your account so you can perform future actions."
        : data.status === "DISABLED"
          ? "Your CampusPulse account has been terminated/disabled. You cannot perform any actions on your portal. Please talk to the Super Admin to unblock your account."
          : "Your CampusPulse account has been unblocked and reactivated. You can now sign in and perform actions on your portal.";

    const inboxHref =
      target.role === "SUPER_ADMIN"
        ? "/platform/messages"
        : target.role === "COLLEGE_ADMIN"
          ? "/college/messages"
          : target.role === "CLUB_ADMIN"
            ? "/club/messages"
            : "/student/messages";

    await tx.portalMessage.create({
      data: {
        collegeId: target.collegeId,
        senderId: actor.id,
        recipientId: target.id,
        category: "NOTICE",
        subject: inboxSubject,
        body: inboxBody,
        actionUrl: inboxHref,
      },
    });

    if (target.collegeId) {
      await createNotifications(tx, [
        {
          collegeId: target.collegeId,
          userId: target.id,
          type: "SYSTEM",
          title: inboxSubject,
          body: inboxBody,
          actionUrl: inboxHref,
        },
      ]);
    }

    return {
      updated,
      emailNotice: {
        to: target.email,
        name: target.name,
        subject: inboxSubject,
        body: inboxBody,
      },
    };
  });

  if (outcome.emailNotice) {
    try {
      await sendAccountNoticeEmail(outcome.emailNotice);
    } catch {
      // Best-effort SMTP delivery; in-app inbox message and notification are already committed.
    }
  }

  return outcome.updated;
}
