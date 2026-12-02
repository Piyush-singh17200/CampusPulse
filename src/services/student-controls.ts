import "server-only";

import { z } from "zod";

import type { AuthenticatedActor } from "@/server/auth/types";
import { writeAuditLog } from "@/server/db/audit";
import { prisma } from "@/server/db/client";
import { createNotifications } from "@/server/db/notifications";
import { runInTransaction } from "@/server/db/transactions";
import {
  ActorNotAuthorizedError,
  DomainError,
  InvalidInputError,
  TenantIsolationError,
} from "@/server/errors";
import { parseServiceInput, uuidSchema } from "@/services/validation";

const privilegeSchema = z.object({
  studentUserId: uuidSchema,
  suspend: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});

const overrideSchema = z.object({
  studentUserId: uuidSchema,
  eventId: uuidSchema,
  action: z.enum(["ENROLL", "CANCEL"]),
});

function assertAdminActor(actor: AuthenticatedActor) {
  if (actor.role !== "COLLEGE_ADMIN" && actor.role !== "SUPER_ADMIN") {
    throw new ActorNotAuthorizedError(
      "Only College Admins or Super Admins can manage student controls.",
    );
  }
}

export async function getAdminStudentControlsList(actor: AuthenticatedActor, search?: string) {
  assertAdminActor(actor);
  const query = search?.trim().slice(0, 100) ?? "";

  const students = await prisma.user.findMany({
    where: {
      role: "STUDENT",
      deletedAt: null,
      ...(actor.role === "COLLEGE_ADMIN" ? { collegeId: actor.collegeId! } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              { email: { contains: query, mode: "insensitive" } },
              { studentProfile: { rollNumber: { contains: query, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: { name: "asc" },
    take: 80,
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      collegeId: true,
      college: { select: { id: true, name: true, shortName: true } },
      studentProfile: {
        select: {
          id: true,
          rollNumber: true,
          department: true,
          graduationYear: true,
          registrationSuspended: true,
          registrationSuspendedReason: true,
          _count: {
            select: {
              registrations: true,
              feedback: true,
            },
          },
        },
      },
      _count: {
        select: { clubMemberships: true },
      },
    },
  });

  return students;
}

export async function getAdminStudentControlDetail(
  actor: AuthenticatedActor,
  studentUserId: string,
) {
  assertAdminActor(actor);
  if (!uuidSchema.safeParse(studentUserId).success) {
    throw new InvalidInputError("Invalid student identifier.");
  }

  const student = await prisma.user.findFirst({
    where: {
      id: studentUserId,
      role: "STUDENT",
      deletedAt: null,
      ...(actor.role === "COLLEGE_ADMIN" ? { collegeId: actor.collegeId! } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      collegeId: true,
      college: { select: { id: true, name: true } },
      studentProfile: {
        select: {
          id: true,
          rollNumber: true,
          department: true,
          graduationYear: true,
          registrationSuspended: true,
          registrationSuspendedReason: true,
          registrations: {
            orderBy: { createdAt: "desc" },
            take: 30,
            select: {
              id: true,
              status: true,
              checkedInAt: true,
              event: {
                select: {
                  id: true,
                  title: true,
                  startsAt: true,
                  status: true,
                  club: { select: { name: true } },
                },
              },
            },
          },
          feedback: {
            orderBy: { createdAt: "desc" },
            take: 15,
            select: {
              id: true,
              rating: true,
              comment: true,
              moderationStatus: true,
              event: { select: { id: true, title: true } },
            },
          },
        },
      },
      clubMemberships: {
        where: { status: "ACTIVE" },
        select: {
          id: true,
          role: true,
          club: { select: { id: true, name: true } },
        },
      },
    },
  });

  if (!student || !student.collegeId) {
    return null;
  }

  const availableEvents = await prisma.event.findMany({
    where: {
      collegeId: student.collegeId,
      status: "PUBLISHED",
      deletedAt: null,
    },
    orderBy: { startsAt: "asc" },
    take: 40,
    select: { id: true, title: true, startsAt: true },
  });

  return { student, availableEvents };
}

export async function toggleStudentRegistrationPrivilege(
  actor: AuthenticatedActor,
  input: unknown,
) {
  assertAdminActor(actor);
  const data = parseServiceInput(privilegeSchema, input);

  return runInTransaction(prisma, async (tx) => {
    const profile = await tx.studentProfile.findFirst({
      where: {
        userId: data.studentUserId,
        ...(actor.role === "COLLEGE_ADMIN" ? { collegeId: actor.collegeId! } : {}),
      },
      select: { id: true, collegeId: true, userId: true },
    });

    if (!profile) {
      throw new DomainError("NOT_FOUND", "Student profile not found.", 404);
    }

    const updated = await tx.studentProfile.update({
      where: { id: profile.id },
      data: {
        registrationSuspended: data.suspend,
        registrationSuspendedReason: data.suspend ? data.reason?.trim() || null : null,
      },
    });

    await createNotifications(tx, [
      {
        collegeId: profile.collegeId,
        userId: profile.userId,
        type: "SYSTEM",
        title: data.suspend
          ? "Event registration privileges suspended"
          : "Event registration privileges restored",
        body: data.suspend
          ? data.reason?.trim() || "An administrator suspended your event registration access."
          : "Your event registration privileges have been restored.",
        actionUrl: "/student/registrations",
      },
    ]);

    await writeAuditLog(tx, {
      collegeId: profile.collegeId,
      actorUserId: actor.id,
      action: "STUDENT_PRIVILEGES_UPDATED",
      entityType: "StudentProfile",
      entityId: profile.id,
      metadata: {
        studentUserId: profile.userId,
        registrationSuspended: data.suspend,
        reason: data.reason ?? null,
      },
    });

    return updated;
  });
}

export async function adminOverrideStudentRegistration(actor: AuthenticatedActor, input: unknown) {
  assertAdminActor(actor);
  const data = parseServiceInput(overrideSchema, input);

  return runInTransaction(prisma, async (tx) => {
    const [profile, event] = await Promise.all([
      tx.studentProfile.findFirst({
        where: {
          userId: data.studentUserId,
          ...(actor.role === "COLLEGE_ADMIN" ? { collegeId: actor.collegeId! } : {}),
        },
        select: { id: true, collegeId: true, userId: true },
      }),
      tx.event.findFirst({
        where: {
          id: data.eventId,
          deletedAt: null,
          ...(actor.role === "COLLEGE_ADMIN" ? { collegeId: actor.collegeId! } : {}),
        },
        select: { id: true, collegeId: true, title: true, status: true },
      }),
    ]);

    if (!profile || !event || profile.collegeId !== event.collegeId) {
      throw new TenantIsolationError();
    }

    const existing = await tx.eventRegistration.findUnique({
      where: {
        eventId_studentProfileId: { eventId: event.id, studentProfileId: profile.id },
      },
    });

    let registration;
    if (data.action === "ENROLL") {
      if (existing) {
        registration = await tx.eventRegistration.update({
          where: { id: existing.id },
          data: { status: "CONFIRMED", cancelledAt: null },
        });
      } else {
        registration = await tx.eventRegistration.create({
          data: {
            collegeId: profile.collegeId,
            eventId: event.id,
            studentProfileId: profile.id,
            status: "CONFIRMED",
          },
        });
      }
    } else {
      if (!existing) {
        throw new InvalidInputError("Student is not registered for this event.");
      }
      registration = await tx.eventRegistration.update({
        where: { id: existing.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
    }

    await createNotifications(tx, [
      {
        collegeId: profile.collegeId,
        userId: profile.userId,
        type: "REGISTRATION_UPDATE",
        title:
          data.action === "ENROLL"
            ? `Enrolled in ${event.title}`
            : `Registration cancelled for ${event.title}`,
        body:
          data.action === "ENROLL"
            ? "An administrator confirmed your registration for this event."
            : "An administrator cancelled your registration for this event.",
        actionUrl: `/student/events/${event.id}`,
      },
    ]);

    await writeAuditLog(tx, {
      collegeId: profile.collegeId,
      actorUserId: actor.id,
      action: "STUDENT_REGISTRATION_OVERRIDDEN",
      entityType: "EventRegistration",
      entityId: registration.id,
      metadata: {
        studentUserId: profile.userId,
        eventId: event.id,
        overrideAction: data.action,
      },
    });

    return registration;
  });
}
