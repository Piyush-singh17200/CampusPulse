import "server-only";

import { z } from "zod";

import type { EventStatus } from "@/generated/prisma/enums";
import { decodeEventAudience } from "@/lib/event-audience";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/db/audit";
import { createNotifications } from "@/server/db/notifications";
import { runInTransaction } from "@/server/db/transactions";
import { assertPlatformDashboard } from "@/server/dashboards/access";
import type { AuthenticatedActor } from "@/server/auth/types";
import { InvalidInputError } from "@/server/errors";
import { parseServiceInput, uuidSchema } from "@/services/validation";

const sendNotificationSchema = z.object({
  targetType: z.enum([
    "STUDENT_ONE",
    "STUDENT_COLLEGE",
    "STUDENT_ALL",
    "CLUB_ONE",
    "CLUB_ALL",
    "ADMIN_ONE",
    "ADMIN_ALL",
  ]),
  targetUserId: uuidSchema.optional(),
  targetCollegeId: uuidSchema.optional(),
  targetClubId: uuidSchema.optional(),
  title: z.string().trim().min(3, "Title must be at least 3 characters.").max(120),
  body: z.string().trim().min(5, "Message must be at least 5 characters.").max(1_000),
});

export async function sendPlatformDirectNotification(actor: AuthenticatedActor, input: unknown) {
  assertPlatformDashboard(actor);
  const data = parseServiceInput(sendNotificationSchema, input);

  return runInTransaction(prisma, async (tx) => {
    let recipients: { id: string; collegeId: string }[] = [];
    let actionUrl = "/student/notifications";

    if (data.targetType === "STUDENT_ONE") {
      if (!data.targetUserId) {
        throw new InvalidInputError("Select a student recipient.");
      }
      const student = await tx.user.findFirst({
        where: {
          id: data.targetUserId,
          role: "STUDENT",
          status: "ACTIVE",
          deletedAt: null,
          collegeId: { not: null },
        },
        select: { id: true, collegeId: true },
      });
      if (!student?.collegeId) {
        throw new InvalidInputError("The selected student is unavailable.");
      }
      recipients = [{ id: student.id, collegeId: student.collegeId }];
      actionUrl = "/student/notifications";
    } else if (data.targetType === "STUDENT_COLLEGE") {
      if (!data.targetCollegeId) {
        throw new InvalidInputError("Select a college.");
      }
      const rows = await tx.user.findMany({
        where: {
          collegeId: data.targetCollegeId,
          role: "STUDENT",
          status: "ACTIVE",
          deletedAt: null,
        },
        select: { id: true, collegeId: true },
      });
      recipients = rows.flatMap((r) => (r.collegeId ? [{ id: r.id, collegeId: r.collegeId }] : []));
      actionUrl = "/student/notifications";
    } else if (data.targetType === "STUDENT_ALL") {
      const rows = await tx.user.findMany({
        where: {
          role: "STUDENT",
          status: "ACTIVE",
          deletedAt: null,
          collegeId: { not: null },
          college: { status: "ACTIVE", deletedAt: null },
        },
        select: { id: true, collegeId: true },
      });
      recipients = rows.flatMap((r) => (r.collegeId ? [{ id: r.id, collegeId: r.collegeId }] : []));
      actionUrl = "/student/notifications";
    } else if (data.targetType === "CLUB_ONE") {
      if (!data.targetClubId) {
        throw new InvalidInputError("Select a club.");
      }
      const memberships = await tx.clubMembership.findMany({
        where: {
          clubId: data.targetClubId,
          status: "ACTIVE",
          role: { in: ["PRESIDENT", "OFFICER"] },
          user: { status: "ACTIVE", deletedAt: null, collegeId: { not: null } },
        },
        select: { user: { select: { id: true, collegeId: true } } },
      });
      const seen = new Set<string>();
      for (const m of memberships) {
        if (m.user.collegeId && !seen.has(m.user.id)) {
          seen.add(m.user.id);
          recipients.push({ id: m.user.id, collegeId: m.user.collegeId });
        }
      }
      actionUrl = `/club?club=${data.targetClubId}`;
    } else if (data.targetType === "CLUB_ALL") {
      const memberships = await tx.clubMembership.findMany({
        where: {
          status: "ACTIVE",
          role: { in: ["PRESIDENT", "OFFICER"] },
          club: { status: "ACTIVE", deletedAt: null },
          user: { status: "ACTIVE", deletedAt: null, collegeId: { not: null } },
        },
        select: { user: { select: { id: true, collegeId: true } } },
      });
      const seen = new Set<string>();
      for (const m of memberships) {
        if (m.user.collegeId && !seen.has(m.user.id)) {
          seen.add(m.user.id);
          recipients.push({ id: m.user.id, collegeId: m.user.collegeId });
        }
      }
      actionUrl = "/club";
    } else if (data.targetType === "ADMIN_ONE") {
      if (!data.targetUserId) {
        throw new InvalidInputError("Select a college administrator.");
      }
      const admin = await tx.user.findFirst({
        where: {
          id: data.targetUserId,
          role: "COLLEGE_ADMIN",
          status: "ACTIVE",
          deletedAt: null,
          collegeId: { not: null },
        },
        select: { id: true, collegeId: true },
      });
      if (!admin?.collegeId) {
        throw new InvalidInputError("The selected college administrator is unavailable.");
      }
      recipients = [{ id: admin.id, collegeId: admin.collegeId }];
      actionUrl = "/college";
    } else if (data.targetType === "ADMIN_ALL") {
      const rows = await tx.user.findMany({
        where: {
          role: "COLLEGE_ADMIN",
          status: "ACTIVE",
          deletedAt: null,
          collegeId: { not: null },
          college: { status: "ACTIVE", deletedAt: null },
        },
        select: { id: true, collegeId: true },
      });
      recipients = rows.flatMap((r) => (r.collegeId ? [{ id: r.id, collegeId: r.collegeId }] : []));
      actionUrl = "/college";
    }

    if (recipients.length === 0) {
      throw new InvalidInputError("No active recipients matched the selected target.");
    }

    await createNotifications(
      tx,
      recipients.map((recipient) => ({
        collegeId: recipient.collegeId,
        userId: recipient.id,
        type: "SYSTEM" as const,
        title: data.title,
        body: data.body,
        actionUrl,
      })),
    );

    const byCollege = new Map<string, number>();
    for (const r of recipients) {
      byCollege.set(r.collegeId, (byCollege.get(r.collegeId) ?? 0) + 1);
    }

    for (const [collegeId, count] of byCollege.entries()) {
      await writeAuditLog(tx, {
        collegeId,
        actorUserId: actor.id,
        action: "USER_PROFILE_UPDATED",
        entityType: "Notification",
        entityId: data.targetUserId ?? data.targetClubId ?? collegeId,
        metadata: {
          platformNotification: true,
          targetType: data.targetType,
          title: data.title,
          recipientCount: count,
        },
      });
    }

    return { sentCount: recipients.length };
  });
}

export async function getPlatformStudentsOverview(
  actor: AuthenticatedActor,
  filters: { search?: string; collegeId?: string } = {},
) {
  assertPlatformDashboard(actor);
  const search = filters.search?.trim() ?? "";

  const [colleges, users] = await Promise.all([
    prisma.college.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, shortName: true, status: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: {
        role: "STUDENT",
        deletedAt: null,
        ...(filters.collegeId ? { collegeId: filters.collegeId } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        createdAt: true,
        college: { select: { id: true, name: true, shortName: true } },
        studentProfile: {
          select: {
            id: true,
            _count: {
              select: {
                registrations: true,
                feedback: true,
              },
            },
          },
        },
        _count: {
          select: {
            clubMemberships: { where: { status: "ACTIVE" } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  const profileIds = users
    .map((u) => u.studentProfile?.id)
    .filter((id): id is string => Boolean(id));
  const attendedRows = profileIds.length
    ? await prisma.eventRegistration.groupBy({
        by: ["studentProfileId"],
        where: { studentProfileId: { in: profileIds }, status: "ATTENDED" },
        _count: { _all: true },
      })
    : [];
  const attendedByProfile = new Map(attendedRows.map((r) => [r.studentProfileId, r._count._all]));

  const students = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    status: u.status,
    college: u.college,
    registrationsCount: u.studentProfile?._count.registrations ?? 0,
    attendedCount: u.studentProfile ? (attendedByProfile.get(u.studentProfile.id) ?? 0) : 0,
    clubsCount: u._count.clubMemberships,
    feedbackCount: u.studentProfile?._count.feedback ?? 0,
  }));

  return { colleges, students };
}

export async function getPlatformClubsOverview(
  actor: AuthenticatedActor,
  filters: { search?: string; collegeId?: string } = {},
) {
  assertPlatformDashboard(actor);
  const search = filters.search?.trim() ?? "";

  const [colleges, clubs] = await Promise.all([
    prisma.college.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, shortName: true, status: true },
      orderBy: { name: "asc" },
    }),
    prisma.club.findMany({
      where: {
        deletedAt: null,
        ...(filters.collegeId ? { collegeId: filters.collegeId } : {}),
        ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
      },
      select: {
        id: true,
        name: true,
        status: true,
        college: { select: { id: true, name: true, shortName: true } },
        events: {
          where: { deletedAt: null },
          orderBy: { startsAt: "desc" },
          take: 6,
          select: {
            id: true,
            title: true,
            status: true,
            startsAt: true,
            _count: { select: { registrations: true } },
          },
        },
        _count: {
          select: {
            memberships: { where: { status: "ACTIVE" } },
            events: { where: { deletedAt: null } },
          },
        },
      },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      take: 100,
    }),
  ]);

  const clubIds = clubs.map((c) => c.id);
  const [feedbackRows, registrationRows] = clubIds.length
    ? await Promise.all([
        prisma.eventFeedback.findMany({
          where: {
            moderationStatus: "VISIBLE",
            event: { clubId: { in: clubIds }, deletedAt: null },
          },
          select: { rating: true, event: { select: { clubId: true } } },
        }),
        prisma.eventRegistration.groupBy({
          by: ["eventId", "status"],
          where: { event: { clubId: { in: clubIds }, deletedAt: null } },
          _count: { _all: true },
        }),
      ])
    : [[], []];

  const eventClubMap = new Map<string, string>();
  if (registrationRows.length > 0) {
    const events = await prisma.event.findMany({
      where: { id: { in: [...new Set(registrationRows.map((r) => r.eventId))] } },
      select: { id: true, clubId: true },
    });
    for (const e of events) eventClubMap.set(e.id, e.clubId);
  }

  const ratingsByClub = new Map<string, { sum: number; count: number }>();
  for (const row of feedbackRows) {
    const cur = ratingsByClub.get(row.event.clubId) ?? { sum: 0, count: 0 };
    cur.sum += row.rating;
    cur.count += 1;
    ratingsByClub.set(row.event.clubId, cur);
  }

  const attendanceByClub = new Map<string, { attended: number; total: number }>();
  for (const row of registrationRows) {
    const cId = eventClubMap.get(row.eventId);
    if (!cId) continue;
    const cur = attendanceByClub.get(cId) ?? { attended: 0, total: 0 };
    if (row.status === "ATTENDED") cur.attended += row._count._all;
    if (row.status === "CONFIRMED" || row.status === "ATTENDED" || row.status === "NO_SHOW") {
      cur.total += row._count._all;
    }
    attendanceByClub.set(cId, cur);
  }

  const enrichedClubs = clubs.map((club) => {
    const r = ratingsByClub.get(club.id);
    const att = attendanceByClub.get(club.id) ?? { attended: 0, total: 0 };
    return {
      id: club.id,
      name: club.name,
      status: club.status,
      college: club.college,
      membersCount: club._count.memberships,
      eventsCount: club._count.events,
      hostedEvents: club.events.map((ev) => ({
        id: ev.id,
        title: ev.title,
        status: ev.status,
        startsAt: ev.startsAt,
        registrationsCount: ev._count.registrations,
      })),
      averageRating: r ? Math.round((r.sum / r.count) * 10) / 10 : null,
      feedbackCount: r?.count ?? 0,
      attendedCount: att.attended,
      registeredCount: att.total,
    };
  });

  return { colleges, clubs: enrichedClubs };
}

export async function getPlatformCollegeAdminsOverview(
  actor: AuthenticatedActor,
  filters: { search?: string; collegeId?: string } = {},
) {
  assertPlatformDashboard(actor);
  const search = filters.search?.trim() ?? "";

  const [colleges, admins, pendingEventsByCollege] = await Promise.all([
    prisma.college.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, shortName: true, status: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: {
        role: "COLLEGE_ADMIN",
        deletedAt: null,
        ...(filters.collegeId ? { collegeId: filters.collegeId } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        college: { select: { id: true, name: true, shortName: true } },
        _count: {
          select: {
            auditLogs: {
              where: {
                action: {
                  in: ["EVENT_APPROVED", "EVENT_REJECTED", "CLUB_APPROVED", "CLUB_REJECTED"],
                },
              },
            },
          },
        },
      },
      orderBy: { name: "asc" },
      take: 100,
    }),
    prisma.event.groupBy({
      by: ["collegeId"],
      where: { status: "PENDING_APPROVAL", deletedAt: null },
      _count: { _all: true },
    }),
  ]);

  const pendingMap = new Map(pendingEventsByCollege.map((p) => [p.collegeId, p._count._all]));

  return {
    colleges,
    admins: admins.map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      status: a.status,
      college: a.college,
      pendingApprovalsCount: a.college ? (pendingMap.get(a.college.id) ?? 0) : 0,
      decisionsCount: a._count.auditLogs,
    })),
  };
}

export async function getPlatformLiveTelemetry(actor: AuthenticatedActor) {
  assertPlatformDashboard(actor);
  const now = new Date();

  const [activeSessionRows, ongoingEventRows] = await Promise.all([
    prisma.session.findMany({
      where: { expiresAt: { gt: now } },
      select: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            status: true,
            lastSeenAt: true,
            college: { select: { shortName: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.event.findMany({
      where: {
        status: "PUBLISHED",
        deletedAt: null,
        startsAt: { lte: now },
        endsAt: { gte: now },
      },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        title: true,
        summary: true,
        startsAt: true,
        endsAt: true,
        venueName: true,
        isOnline: true,
        capacity: true,
        college: { select: { id: true, name: true, shortName: true } },
        club: { select: { id: true, name: true } },
        registrations: {
          where: { status: { in: ["CONFIRMED", "ATTENDED"] } },
          select: {
            status: true,
            studentProfile: {
              select: {
                user: { select: { role: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  const uniqueUsers = new Map<
    string,
    {
      id: string;
      name: string;
      email: string;
      role: string;
      status: string;
      lastSeenAt: Date | null;
      collegeName: string;
    }
  >();

  for (const row of activeSessionRows) {
    if (!uniqueUsers.has(row.user.id)) {
      uniqueUsers.set(row.user.id, {
        id: row.user.id,
        name: row.user.name,
        email: row.user.email,
        role: row.user.role,
        status: row.user.status,
        lastSeenAt: row.user.lastSeenAt,
        collegeName: row.user.college?.shortName ?? row.user.college?.name ?? "Platform",
      });
    }
  }

  const usersList = Array.from(uniqueUsers.values());
  const byRole = {
    SUPER_ADMIN: usersList.filter((u) => u.role === "SUPER_ADMIN").length,
    COLLEGE_ADMIN: usersList.filter((u) => u.role === "COLLEGE_ADMIN").length,
    CLUB_ADMIN: usersList.filter((u) => u.role === "CLUB_ADMIN").length,
    STUDENT: usersList.filter((u) => u.role === "STUDENT").length,
  };

  const ongoingEvents = ongoingEventRows.map((ev) => {
    const { audience } = decodeEventAudience(ev.summary);
    const totalRegistered = ev.registrations.length;
    const checkedIn = ev.registrations.filter((r) => r.status === "ATTENDED").length;
    const studentsAttending = ev.registrations.filter(
      (r) => r.studentProfile.user.role === "STUDENT",
    ).length;
    const staffTeachersAdminsAttending =
      totalRegistered - studentsAttending + (audience === "ADMINS_STAFF_TEACHERS" ? 0 : 0);

    return {
      id: ev.id,
      title: ev.title,
      audience,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      venue: ev.isOnline ? "Online" : ev.venueName,
      capacity: ev.capacity,
      collegeName: ev.college.shortName ?? ev.college.name,
      clubName: ev.club.name,
      totalRegistered,
      checkedIn,
      studentsAttending,
      staffTeachersAdminsAttending,
    };
  });

  return {
    activeLogins: {
      total: usersList.length,
      admins: byRole.SUPER_ADMIN + byRole.COLLEGE_ADMIN + byRole.CLUB_ADMIN,
      students: byRole.STUDENT,
      byRole,
      recentUsers: usersList.slice(0, 12),
    },
    ongoingEvents,
  };
}

export async function getPlatformEventsOverview(
  actor: AuthenticatedActor,
  filters: { search?: string; collegeId?: string; status?: string } = {},
) {
  assertPlatformDashboard(actor);
  const now = new Date();
  const search = filters.search?.trim() ?? "";
  const statusFilter = filters.status?.trim() ?? "";
  const allowedStatuses = new Set<EventStatus>([
    "DRAFT",
    "PENDING_APPROVAL",
    "PUBLISHED",
    "REJECTED",
    "CANCELLED",
    "COMPLETED",
  ]);

  const [colleges, events] = await Promise.all([
    prisma.college.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, shortName: true },
      orderBy: { name: "asc" },
    }),
    prisma.event.findMany({
      where: {
        deletedAt: null,
        ...(filters.collegeId ? { collegeId: filters.collegeId } : {}),
        ...(statusFilter === "ONGOING"
          ? { status: "PUBLISHED", startsAt: { lte: now }, endsAt: { gte: now } }
          : allowedStatuses.has(statusFilter as EventStatus)
            ? { status: statusFilter as EventStatus }
            : {}),
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: "insensitive" } },
                { venueName: { contains: search, mode: "insensitive" } },
                { club: { name: { contains: search, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      orderBy: [{ startsAt: "desc" }],
      take: 100,
      select: {
        id: true,
        title: true,
        summary: true,
        status: true,
        startsAt: true,
        endsAt: true,
        registrationDeadline: true,
        venueName: true,
        isOnline: true,
        capacity: true,
        college: { select: { id: true, name: true, shortName: true } },
        club: { select: { id: true, name: true, status: true } },
        registrations: {
          where: { status: { in: ["CONFIRMED", "ATTENDED"] } },
          select: {
            status: true,
            studentProfile: { select: { user: { select: { role: true } } } },
          },
        },
      },
    }),
  ]);

  return {
    colleges,
    events: events.map((ev) => {
      const { audience, cleanSummary } = decodeEventAudience(ev.summary);
      const totalConfirmedOrAttended = ev.registrations.length;
      const attendedCount = ev.registrations.filter((r) => r.status === "ATTENDED").length;
      const studentsCount = ev.registrations.filter(
        (r) => r.studentProfile.user.role === "STUDENT",
      ).length;
      const adminsStaffCount = totalConfirmedOrAttended - studentsCount;
      const isOngoing = ev.status === "PUBLISHED" && ev.startsAt <= now && ev.endsAt >= now;

      return {
        id: ev.id,
        title: ev.title,
        cleanSummary,
        audience,
        status: ev.status,
        startsAt: ev.startsAt,
        endsAt: ev.endsAt,
        registrationDeadline: ev.registrationDeadline,
        venue: ev.isOnline ? "Online" : ev.venueName,
        capacity: ev.capacity,
        college: ev.college,
        club: ev.club,
        totalConfirmedOrAttended,
        attendedCount,
        studentsCount,
        adminsStaffCount,
        isOngoing,
      };
    }),
  };
}
