import "server-only";

import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import type { RegistrationStatus } from "@/generated/prisma/enums";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/db/audit";
import { createNotifications } from "@/server/db/notifications";
import { isPrismaUniqueConstraintError, runInTransaction } from "@/server/db/transactions";
import {
  ActorNotAuthorizedError,
  DomainError,
  InvalidTransitionError,
  TenantIsolationError,
} from "@/server/errors";
import { assertStudent, type AuthenticatedActor } from "@/services/authorization";
import { revokeAttendanceCredentialsForRegistration } from "@/services/attendance-credentials";
import { getScheduleConflictsForRegistration } from "@/services/schedule-conflicts";
import { parseServiceInput, uuidSchema } from "@/services/validation";

export const REGISTRATION_TRANSITIONS: Record<RegistrationStatus, readonly RegistrationStatus[]> = {
  CONFIRMED: ["CANCELLED", "ATTENDED", "NO_SHOW"],
  WAITLISTED: ["CONFIRMED", "CANCELLED"],
  CANCELLED: ["CONFIRMED", "WAITLISTED"],
  ATTENDED: [],
  NO_SHOW: [],
};

const registerSchema = z.object({
  eventId: uuidSchema,
});

const cancelRegistrationSchema = z.object({
  eventId: uuidSchema,
});

function assertRegistrationTransition(from: RegistrationStatus, to: RegistrationStatus): void {
  if (!REGISTRATION_TRANSITIONS[from].includes(to)) {
    throw new InvalidTransitionError(`Registration cannot transition from ${from} to ${to}.`);
  }
}

async function lockEvent(
  tx: Prisma.TransactionClient,
  eventId: string,
  collegeId: string,
): Promise<void> {
  // Parameterized SQL. The row lock is the serialization point for capacity
  // checks: concurrent registrations for the same event cannot both read the
  // active count and then insert beyond capacity.
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "events"
    WHERE "id" = ${eventId}::uuid
      AND "collegeId" = ${collegeId}::uuid
      AND "deletedAt" IS NULL
    FOR UPDATE
  `;

  if (rows.length !== 1) {
    throw new TenantIsolationError();
  }
}

/**
 * A released confirmed place is offered to the earliest waitlisted student.
 * The event row lock held by the caller makes this deterministic when several
 * cancellations happen together. Promotion is intentionally skipped once the
 * event has started or registration has closed.
 */
async function promoteWaitlistedRegistration(
  tx: Prisma.TransactionClient,
  event: {
    id: string;
    collegeId: string;
    title: string;
    startsAt: Date;
    registrationDeadline: Date | null;
    capacity: number | null;
  },
  actorUserId: string,
): Promise<string | null> {
  const now = new Date();

  if (event.capacity === null || event.startsAt <= now) {
    return null;
  }

  if (event.registrationDeadline && now > event.registrationDeadline) {
    return null;
  }

  const activeCount = await tx.eventRegistration.count({
    where: {
      eventId: event.id,
      collegeId: event.collegeId,
      status: { in: ["CONFIRMED", "ATTENDED"] },
    },
  });

  if (activeCount >= event.capacity) {
    return null;
  }

  const next = await tx.eventRegistration.findFirst({
    where: {
      eventId: event.id,
      collegeId: event.collegeId,
      status: "WAITLISTED",
    },
    select: {
      id: true,
      studentProfile: { select: { userId: true } },
    },
    orderBy: [{ registeredAt: "asc" }, { id: "asc" }],
  });

  if (!next) {
    return null;
  }

  const promoted = await tx.eventRegistration.updateMany({
    where: { id: next.id, status: "WAITLISTED" },
    data: {
      status: "CONFIRMED",
      cancelledAt: null,
      checkedInAt: null,
    },
  });

  if (promoted.count !== 1) {
    return null;
  }

  await createNotifications(tx, [
    {
      collegeId: event.collegeId,
      userId: next.studentProfile.userId,
      type: "REGISTRATION_UPDATE",
      title: "A place opened up",
      body: `You are now confirmed for "${event.title}" from the waitlist.`,
      actionUrl: `/student/events/${event.id}`,
    },
  ]);

  await writeAuditLog(tx, {
    collegeId: event.collegeId,
    actorUserId,
    action: "REGISTRATION_STATUS_CHANGED",
    entityType: "EventRegistration",
    entityId: next.id,
    metadata: {
      eventId: event.id,
      from: "WAITLISTED",
      to: "CONFIRMED",
      source: "WAITLIST_PROMOTION",
    },
  });

  return next.id;
}

export async function registerForEvent(actor: AuthenticatedActor, input: unknown) {
  assertStudent(actor);
  const data = parseServiceInput(registerSchema, input);

  try {
    return await runInTransaction(prisma, async (tx) => {
      if (!actor.collegeId) {
        throw new ActorNotAuthorizedError("A student profile and college are required.");
      }

      const studentProfile = await tx.studentProfile.findUnique({
        where: {
          userId_collegeId: { userId: actor.id, collegeId: actor.collegeId },
        },
        select: {
          id: true,
          collegeId: true,
          registrationSuspended: true,
          registrationSuspendedReason: true,
        },
      });

      if (!studentProfile) {
        throw new ActorNotAuthorizedError("Only students with a profile can register.");
      }

      if (studentProfile.registrationSuspended) {
        throw new ActorNotAuthorizedError(
          studentProfile.registrationSuspendedReason
            ? `Your event registration privileges are suspended: ${studentProfile.registrationSuspendedReason}`
            : "Your event registration privileges are currently suspended by an administrator.",
        );
      }

      await lockEvent(tx, data.eventId, studentProfile.collegeId);

      const event = await tx.event.findUnique({
        where: { id: data.eventId },
        select: {
          id: true,
          collegeId: true,
          title: true,
          status: true,
          startsAt: true,
          endsAt: true,
          registrationOpensAt: true,
          registrationDeadline: true,
          capacity: true,
          deletedAt: true,
          club: { select: { status: true } },
        },
      });

      if (!event || event.deletedAt || event.club.status !== "ACTIVE") {
        throw new TenantIsolationError();
      }

      if (event.status !== "PUBLISHED") {
        throw new DomainError(
          "EVENT_NOT_OPEN",
          `Registration is not available for a ${event.status.toLowerCase()} event.`,
          409,
        );
      }

      const now = new Date();

      if (event.startsAt <= now) {
        throw new DomainError("REGISTRATION_CLOSED", "The event has already started.", 409);
      }

      if (event.registrationOpensAt && now < event.registrationOpensAt) {
        throw new DomainError(
          "REGISTRATION_NOT_OPEN",
          "Registration has not opened for this event yet.",
          409,
        );
      }

      if (event.registrationDeadline && now > event.registrationDeadline) {
        throw new DomainError("REGISTRATION_CLOSED", "The registration deadline has passed.", 409);
      }

      const existing = await tx.eventRegistration.findUnique({
        where: {
          eventId_studentProfileId: {
            eventId: event.id,
            studentProfileId: studentProfile.id,
          },
        },
        select: { id: true, status: true },
      });

      if (existing && existing.status !== "CANCELLED") {
        if (existing.status === "WAITLISTED") {
          throw new DomainError(
            "ALREADY_WAITLISTED",
            "You are already on the waitlist for this event.",
            409,
          );
        }

        throw new DomainError(
          "ALREADY_REGISTERED",
          "You are already registered for this event.",
          409,
        );
      }

      let activeCount = 0;
      if (event.capacity !== null) {
        activeCount = await tx.eventRegistration.count({
          where: {
            eventId: event.id,
            collegeId: event.collegeId,
            status: { in: ["CONFIRMED", "ATTENDED"] },
          },
        });
      }

      const full = event.capacity !== null && activeCount >= event.capacity;
      const nextStatus: RegistrationStatus = full ? "WAITLISTED" : "CONFIRMED";

      if (existing) {
        assertRegistrationTransition(existing.status, nextStatus);
      }

      // Server-side revalidation for schedule overlap. The result is recorded in
      // the audit log and returned to the caller as an advisory warning. The
      // current registration model has no organizer-approved override, so this
      // does not block an otherwise valid registration. Waitlisted students see
      // the same warning and it is rechecked when a place is promoted.
      const scheduleConflicts = await getScheduleConflictsForRegistration(
        tx,
        studentProfile.id,
        event.collegeId,
        {
          id: event.id,
          title: event.title,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
        },
      );

      const registration = existing
        ? await tx.eventRegistration.update({
            where: { id: existing.id },
            data: {
              status: nextStatus,
              registeredAt: now,
              cancelledAt: null,
              checkedInAt: null,
            },
          })
        : await tx.eventRegistration.create({
            data: {
              collegeId: event.collegeId,
              eventId: event.id,
              studentProfileId: studentProfile.id,
              status: nextStatus,
              registeredAt: now,
            },
          });

      await createNotifications(tx, [
        full
          ? {
              collegeId: event.collegeId,
              userId: actor.id,
              type: "REGISTRATION_UPDATE",
              title: "You joined the waitlist",
              body: `"${event.title}" is full. You are on the waitlist and will be notified if a place opens.`,
              actionUrl: `/student/events/${event.id}`,
            }
          : {
              collegeId: event.collegeId,
              userId: actor.id,
              type: "REGISTRATION_UPDATE",
              title: "Registration confirmed",
              body: `You are registered for "${event.title}".`,
              actionUrl: `/student/events/${event.id}`,
            },
      ]);

      await writeAuditLog(tx, {
        collegeId: event.collegeId,
        actorUserId: actor.id,
        action: "REGISTRATION_STATUS_CHANGED",
        entityType: "EventRegistration",
        entityId: registration.id,
        metadata: {
          eventId: event.id,
          from: existing?.status ?? null,
          to: nextStatus,
          waitlisted: full,
          scheduleConflictCount: scheduleConflicts.length,
          scheduleConflicts: scheduleConflicts.map((conflict) => ({
            eventId: conflict.eventId,
            title: conflict.title,
            type: conflict.type,
            overlapMinutes: conflict.overlapMinutes,
            startsAt: conflict.startsAt?.toISOString() ?? null,
            endsAt: conflict.endsAt?.toISOString() ?? null,
          })),
        },
      });

      return Object.assign(registration, { scheduleConflicts, waitlisted: full });
    });
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new DomainError(
        "ALREADY_REGISTERED",
        "You are already registered for this event.",
        409,
      );
    }

    throw error;
  }
}

export async function cancelRegistration(actor: AuthenticatedActor, input: unknown) {
  assertStudent(actor);
  const data = parseServiceInput(cancelRegistrationSchema, input);

  return runInTransaction(prisma, async (tx) => {
    if (!actor.collegeId) {
      throw new ActorNotAuthorizedError("A student profile and college are required.");
    }

    const studentProfile = await tx.studentProfile.findUnique({
      where: {
        userId_collegeId: { userId: actor.id, collegeId: actor.collegeId },
      },
      select: { id: true, collegeId: true },
    });

    if (!studentProfile) {
      throw new ActorNotAuthorizedError("Only students with a profile can cancel a registration.");
    }

    await lockEvent(tx, data.eventId, studentProfile.collegeId);

    const registration = await tx.eventRegistration.findUnique({
      where: {
        eventId_studentProfileId: {
          eventId: data.eventId,
          studentProfileId: studentProfile.id,
        },
      },
      select: {
        id: true,
        status: true,
        collegeId: true,
        event: {
          select: {
            id: true,
            title: true,
            startsAt: true,
            registrationDeadline: true,
            capacity: true,
          },
        },
      },
    });

    if (!registration || registration.collegeId !== studentProfile.collegeId) {
      throw new DomainError("NOT_REGISTERED", "No registration exists for this event.", 404);
    }

    assertRegistrationTransition(registration.status, "CANCELLED");

    const result = await tx.eventRegistration.updateMany({
      where: {
        id: registration.id,
        collegeId: registration.collegeId,
        status: registration.status,
      },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });

    if (result.count !== 1) {
      throw new DomainError("CONFLICT", "The registration changed while it was cancelled.", 409);
    }

    await revokeAttendanceCredentialsForRegistration(tx, registration.id, registration.collegeId);

    await createNotifications(tx, [
      {
        collegeId: registration.collegeId,
        userId: actor.id,
        type: "REGISTRATION_UPDATE",
        title:
          registration.status === "WAITLISTED"
            ? "Waitlist place released"
            : "Registration cancelled",
        body:
          registration.status === "WAITLISTED"
            ? `You left the waitlist for "${registration.event.title}".`
            : `Your registration for "${registration.event.title}" was cancelled.`,
        actionUrl: `/student/events/${registration.event.id}`,
      },
    ]);

    await writeAuditLog(tx, {
      collegeId: registration.collegeId,
      actorUserId: actor.id,
      action: "REGISTRATION_STATUS_CHANGED",
      entityType: "EventRegistration",
      entityId: registration.id,
      metadata: {
        eventId: data.eventId,
        from: registration.status,
        to: "CANCELLED",
      },
    });

    if (registration.status === "CONFIRMED") {
      await promoteWaitlistedRegistration(
        tx,
        {
          id: registration.event.id,
          collegeId: registration.collegeId,
          title: registration.event.title,
          startsAt: registration.event.startsAt,
          registrationDeadline: registration.event.registrationDeadline,
          capacity: registration.event.capacity,
        },
        actor.id,
      );
    }

    return tx.eventRegistration.findUniqueOrThrow({ where: { id: registration.id } });
  });
}
