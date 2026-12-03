import "server-only";

import { cache } from "react";
import { z } from "zod";

import type { PortalMessageCategory } from "@/generated/prisma/enums";
import type { AuthenticatedActor } from "@/server/auth/types";
import { writeAuditLog } from "@/server/db/audit";
import { prisma } from "@/server/db/client";
import { runInTransaction } from "@/server/db/transactions";
import {
  ActorNotAuthorizedError,
  DomainError,
  InvalidInputError,
  TenantIsolationError,
} from "@/server/errors";
import { assertActorActive } from "@/services/authorization";
import { parseServiceInput, uuidSchema } from "@/services/validation";

const sendMessageSchema = z.object({
  scope: z.enum([
    "USER_ONE",
    "COLLEGE_ADMINS",
    "PLATFORM_SUPPORT",
    "CLUB_LEADS",
    "CLUB_MEMBERS",
    "EVENT_PARTICIPANTS",
    "COLLEGE_STUDENTS",
    "COLLEGE_CLUBS",
    "ALL_STUDENTS",
    "ALL_CLUBS",
    "ALL_ADMINS",
  ]),
  targetId: uuidSchema.optional(),
  category: z.enum(["NOTICE", "QUERY"]).default("NOTICE"),
  subject: z.string().trim().min(3, "Subject must be at least 3 characters.").max(160),
  body: z.string().trim().min(3, "Message must be at least 3 characters.").max(2000),
});

const replyMessageSchema = z.object({
  parentId: uuidSchema,
  body: z.string().trim().min(2, "Reply must be at least 2 characters.").max(2000),
});

function portalMessagesUrlForRole(role: string): string {
  if (role === "SUPER_ADMIN") return "/platform/messages";
  if (role === "COLLEGE_ADMIN") return "/college/messages";
  if (role === "CLUB_ADMIN") return "/club/messages";
  return "/student/messages";
}

export async function sendPortalMessage(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(sendMessageSchema, input);

  return runInTransaction(prisma, async (tx) => {
    let recipients: Array<{ id: string; role: string; collegeId: string | null }> = [];
    let scopedCollegeId: string | null = actor.collegeId;

    if (actor.role === "STUDENT") {
      if (!actor.collegeId) {
        throw new ActorNotAuthorizedError("A college profile is required to send messages.");
      }

      if (data.scope === "CLUB_LEADS") {
        if (!data.targetId) {
          throw new InvalidInputError("Select a club to message.");
        }
        const club = await tx.club.findFirst({
          where: { id: data.targetId, collegeId: actor.collegeId, deletedAt: null },
          select: { id: true },
        });
        if (!club) {
          throw new TenantIsolationError();
        }
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            status: "ACTIVE",
            deletedAt: null,
            clubMemberships: {
              some: { clubId: club.id, status: "ACTIVE", role: { in: ["PRESIDENT", "OFFICER"] } },
            },
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "COLLEGE_ADMINS") {
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            role: "COLLEGE_ADMIN",
            status: "ACTIVE",
            deletedAt: null,
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "PLATFORM_SUPPORT") {
        scopedCollegeId = null;
        recipients = await tx.user.findMany({
          where: { role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
        });
      } else {
        throw new ActorNotAuthorizedError(
          "Students can message clubs, college admins, or support.",
        );
      }
    } else if (actor.role === "CLUB_ADMIN") {
      if (!actor.collegeId) {
        throw new ActorNotAuthorizedError("A college context is required.");
      }

      if (data.scope === "EVENT_PARTICIPANTS") {
        if (!data.targetId) {
          throw new InvalidInputError("Select an event.");
        }
        const event = await tx.event.findFirst({
          where: { id: data.targetId, collegeId: actor.collegeId, deletedAt: null },
          select: { id: true, clubId: true },
        });
        if (!event) {
          throw new TenantIsolationError();
        }
        const membership = actor.clubMemberships.find(
          (m) => m.clubId === event.clubId && m.status === "ACTIVE",
        );
        if (!membership) {
          throw new ActorNotAuthorizedError(
            "You can only message participants of your own club events.",
          );
        }
        const regs = await tx.eventRegistration.findMany({
          where: {
            eventId: event.id,
            collegeId: actor.collegeId,
            status: { in: ["CONFIRMED", "WAITLISTED", "ATTENDED"] },
          },
          select: {
            studentProfile: {
              select: { user: { select: { id: true, role: true, collegeId: true } } },
            },
          },
        });
        recipients = regs.map((r) => r.studentProfile.user);
      } else if (data.scope === "CLUB_MEMBERS") {
        if (!data.targetId) {
          throw new InvalidInputError("Select a club.");
        }
        const membership = actor.clubMemberships.find(
          (m) => m.clubId === data.targetId && m.status === "ACTIVE",
        );
        if (!membership) {
          throw new ActorNotAuthorizedError("You can only message members of your own club.");
        }
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            status: "ACTIVE",
            deletedAt: null,
            clubMemberships: { some: { clubId: data.targetId, status: "ACTIVE" } },
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "COLLEGE_ADMINS") {
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            role: "COLLEGE_ADMIN",
            status: "ACTIVE",
            deletedAt: null,
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "PLATFORM_SUPPORT") {
        scopedCollegeId = null;
        recipients = await tx.user.findMany({
          where: { role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
        });
      } else {
        throw new ActorNotAuthorizedError("Invalid message target for club admin.");
      }
    } else if (actor.role === "COLLEGE_ADMIN") {
      if (!actor.collegeId) {
        throw new ActorNotAuthorizedError("A college context is required.");
      }

      if (data.scope === "USER_ONE") {
        if (!data.targetId) throw new InvalidInputError("Select a recipient.");
        recipients = await tx.user.findMany({
          where: {
            id: data.targetId,
            collegeId: actor.collegeId,
            status: "ACTIVE",
            deletedAt: null,
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "COLLEGE_STUDENTS") {
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            role: "STUDENT",
            status: "ACTIVE",
            deletedAt: null,
          },
          select: { id: true, role: true, collegeId: true },
          take: 500,
        });
      } else if (data.scope === "CLUB_LEADS") {
        if (!data.targetId) throw new InvalidInputError("Select a club.");
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            status: "ACTIVE",
            deletedAt: null,
            clubMemberships: {
              some: {
                clubId: data.targetId,
                status: "ACTIVE",
                role: { in: ["PRESIDENT", "OFFICER"] },
              },
            },
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "COLLEGE_CLUBS") {
        recipients = await tx.user.findMany({
          where: {
            collegeId: actor.collegeId,
            role: "CLUB_ADMIN",
            status: "ACTIVE",
            deletedAt: null,
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "PLATFORM_SUPPORT") {
        scopedCollegeId = null;
        recipients = await tx.user.findMany({
          where: { role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
        });
      } else {
        throw new ActorNotAuthorizedError("Invalid message target for college admin.");
      }
    } else if (actor.role === "SUPER_ADMIN") {
      scopedCollegeId = null;
      if (data.scope === "USER_ONE") {
        if (!data.targetId) throw new InvalidInputError("Select a recipient.");
        recipients = await tx.user.findMany({
          where: { id: data.targetId, status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "COLLEGE_STUDENTS") {
        if (!data.targetId) throw new InvalidInputError("Select a college.");
        recipients = await tx.user.findMany({
          where: { collegeId: data.targetId, role: "STUDENT", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
          take: 500,
        });
      } else if (data.scope === "ALL_STUDENTS") {
        recipients = await tx.user.findMany({
          where: { role: "STUDENT", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
          take: 500,
        });
      } else if (data.scope === "CLUB_LEADS") {
        if (!data.targetId) throw new InvalidInputError("Select a club.");
        recipients = await tx.user.findMany({
          where: {
            status: "ACTIVE",
            deletedAt: null,
            clubMemberships: {
              some: {
                clubId: data.targetId,
                status: "ACTIVE",
                role: { in: ["PRESIDENT", "OFFICER"] },
              },
            },
          },
          select: { id: true, role: true, collegeId: true },
        });
      } else if (data.scope === "ALL_CLUBS") {
        recipients = await tx.user.findMany({
          where: { role: "CLUB_ADMIN", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
          take: 500,
        });
      } else if (data.scope === "ALL_ADMINS") {
        recipients = await tx.user.findMany({
          where: { role: "COLLEGE_ADMIN", status: "ACTIVE", deletedAt: null },
          select: { id: true, role: true, collegeId: true },
          take: 500,
        });
      } else {
        throw new InvalidInputError("Unsupported target scope.");
      }
    }

    const deduped = Array.from(
      new Map(recipients.filter((r) => r.id !== actor.id).map((r) => [r.id, r])).values(),
    );

    if (!deduped.length) {
      throw new InvalidInputError("No active recipients found for the selected target.");
    }

    const category: PortalMessageCategory =
      actor.role === "STUDENT" && data.category === "NOTICE" ? "QUERY" : data.category;

    await tx.portalMessage.createMany({
      data: deduped.map((recipient) => ({
        collegeId: scopedCollegeId ?? recipient.collegeId,
        senderId: actor.id,
        recipientId: recipient.id,
        category,
        subject: data.subject,
        body: data.body,
        actionUrl: portalMessagesUrlForRole(recipient.role),
      })),
    });

    await writeAuditLog(tx, {
      collegeId: actor.collegeId,
      actorUserId: actor.id,
      action: "PORTAL_MESSAGE_SENT",
      entityType: "PortalMessage",
      entityId: actor.id,
      metadata: {
        scope: data.scope,
        category,
        subject: data.subject,
        recipientCount: deduped.length,
      },
    });

    return { sentCount: deduped.length };
  });
}

export async function replyToPortalMessage(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(replyMessageSchema, input);

  return runInTransaction(prisma, async (tx) => {
    const parent = await tx.portalMessage.findUnique({
      where: { id: data.parentId },
      select: {
        id: true,
        collegeId: true,
        senderId: true,
        recipientId: true,
        subject: true,
        sender: { select: { id: true, role: true, collegeId: true } },
      },
    });

    if (!parent) {
      throw new DomainError("NOT_FOUND", "Message not found.", 404);
    }

    if (parent.recipientId !== actor.id && parent.senderId !== actor.id) {
      throw new ActorNotAuthorizedError("You can only reply to messages in your own inbox.");
    }

    const replyTargetId = parent.senderId === actor.id ? parent.recipientId : parent.senderId;
    const replyTarget = await tx.user.findUnique({
      where: { id: replyTargetId },
      select: { id: true, role: true, collegeId: true },
    });

    if (!replyTarget) {
      throw new DomainError("NOT_FOUND", "Recipient account no longer exists.", 404);
    }

    const subject = parent.subject.startsWith("Re: ")
      ? parent.subject.slice(0, 160)
      : `Re: ${parent.subject}`.slice(0, 160);

    const created = await tx.portalMessage.create({
      data: {
        collegeId: parent.collegeId ?? replyTarget.collegeId,
        senderId: actor.id,
        recipientId: replyTarget.id,
        parentId: parent.id,
        category: "REPLY",
        subject,
        body: data.body,
        actionUrl: portalMessagesUrlForRole(replyTarget.role),
      },
    });

    if (parent.recipientId === actor.id) {
      await tx.portalMessage.updateMany({
        where: { id: parent.id, readAt: null },
        data: { readAt: new Date() },
      });
    }

    await writeAuditLog(tx, {
      collegeId: actor.collegeId,
      actorUserId: actor.id,
      action: "PORTAL_MESSAGE_SENT",
      entityType: "PortalMessage",
      entityId: created.id,
      metadata: { category: "REPLY", parentId: parent.id },
    });

    return created;
  });
}

export async function markPortalMessageRead(actor: AuthenticatedActor, messageId: string) {
  assertActorActive(actor);
  if (!uuidSchema.safeParse(messageId).success) {
    throw new InvalidInputError("Invalid message identifier.");
  }

  await prisma.portalMessage.updateMany({
    where: { id: messageId, recipientId: actor.id, readAt: null },
    data: { readAt: new Date() },
  });
}

export async function markAllPortalMessagesRead(actor: AuthenticatedActor) {
  assertActorActive(actor);
  await prisma.portalMessage.updateMany({
    where: { recipientId: actor.id, readAt: null },
    data: { readAt: new Date() },
  });
}

export const getUnreadPortalMessagesCount = cache(async (userId: string): Promise<number> => {
  if (!uuidSchema.safeParse(userId).success) {
    return 0;
  }
  return prisma.portalMessage.count({
    where: { recipientId: userId, readAt: null },
  });
});

export async function getPortalMessageComposerOptions(actor: AuthenticatedActor) {
  assertActorActive(actor);

  if (actor.role === "STUDENT" && actor.collegeId) {
    const clubs = await prisma.club.findMany({
      where: { collegeId: actor.collegeId, status: "ACTIVE", deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
      take: 100,
    });
    return { clubs, events: [], users: [], colleges: [] };
  }

  if (actor.role === "CLUB_ADMIN" && actor.collegeId) {
    const managedIds = actor.clubMemberships
      .filter((m) => m.status === "ACTIVE" && (m.role === "PRESIDENT" || m.role === "OFFICER"))
      .map((m) => m.clubId);
    const [clubs, events] = await Promise.all([
      prisma.club.findMany({
        where: { id: { in: managedIds }, collegeId: actor.collegeId, deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      prisma.event.findMany({
        where: {
          clubId: { in: managedIds },
          collegeId: actor.collegeId,
          deletedAt: null,
          status: { in: ["PUBLISHED", "COMPLETED"] },
        },
        orderBy: { startsAt: "desc" },
        select: { id: true, title: true },
        take: 40,
      }),
    ]);
    return { clubs, events, users: [], colleges: [] };
  }

  if (actor.role === "COLLEGE_ADMIN" && actor.collegeId) {
    const [clubs, users] = await Promise.all([
      prisma.club.findMany({
        where: { collegeId: actor.collegeId, deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
        take: 100,
      }),
      prisma.user.findMany({
        where: {
          collegeId: actor.collegeId,
          status: "ACTIVE",
          deletedAt: null,
          id: { not: actor.id },
        },
        orderBy: { name: "asc" },
        select: { id: true, name: true, email: true, role: true },
        take: 150,
      }),
    ]);
    return { clubs, events: [], users, colleges: [] };
  }

  if (actor.role === "SUPER_ADMIN") {
    const [colleges, clubs, users] = await Promise.all([
      prisma.college.findMany({
        where: { deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      prisma.club.findMany({
        where: { deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
        take: 150,
      }),
      prisma.user.findMany({
        where: { status: "ACTIVE", deletedAt: null, id: { not: actor.id } },
        orderBy: { name: "asc" },
        select: { id: true, name: true, email: true, role: true },
        take: 200,
      }),
    ]);
    return { clubs, events: [], users, colleges };
  }

  return { clubs: [], events: [], users: [], colleges: [] };
}

export async function getMyMessagesInbox(actor: AuthenticatedActor) {
  assertActorActive(actor);

  const [received, sent, notifications, unreadCount, options] = await Promise.all([
    prisma.portalMessage.findMany({
      where: { recipientId: actor.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        sender: { select: { id: true, name: true, email: true, role: true } },
      },
    }),
    prisma.portalMessage.findMany({
      where: { senderId: actor.id },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        recipient: { select: { id: true, name: true, email: true, role: true } },
      },
    }),
    prisma.notification.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        body: true,
        type: true,
        actionUrl: true,
        readAt: true,
        createdAt: true,
      },
    }),
    getUnreadPortalMessagesCount(actor.id),
    getPortalMessageComposerOptions(actor),
  ]);

  return { received, sent, notifications, unreadCount, options };
}
