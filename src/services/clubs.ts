import "server-only";

import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import type { ClubMembershipRole, MembershipStatus } from "@/generated/prisma/enums";
import { prisma } from "@/server/db/client";
import { writeAuditLog } from "@/server/db/audit";
import { createNotifications } from "@/server/db/notifications";
import { runInTransaction } from "@/server/db/transactions";
import { ActorNotAuthorizedError, DomainError, InvalidTransitionError } from "@/server/errors";
import {
  assertActorActive,
  assertClubManagerFor,
  assertStudent,
  isSuperAdmin,
  type AuthenticatedActor,
} from "@/services/authorization";
import { parseServiceInput, slugify, uuidSchema } from "@/services/validation";

const clubDecisionSchema = z.object({
  clubId: uuidSchema,
  decision: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().max(500).optional(),
});

const clubApplicationSchema = z.object({
  name: z.string().trim().min(2, "Club name must be at least 2 characters.").max(160),
  description: z.string().trim().max(2000).optional(),
});

const resubmitClubApplicationSchema = clubApplicationSchema.extend({
  clubId: uuidSchema,
});

const addClubMemberSchema = z.object({
  clubId: uuidSchema,
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320),
});

const manageClubMemberSchema = z.object({
  clubId: uuidSchema,
  userId: uuidSchema,
  operation: z.enum(["SET_ROLE", "SUSPEND", "RESTORE", "REMOVE"]),
  role: z.enum(["PRESIDENT", "OFFICER", "MEMBER"]).optional(),
});

const MANAGER_ROLES: readonly ClubMembershipRole[] = ["PRESIDENT", "OFFICER"];

function isManagerRole(role: ClubMembershipRole): boolean {
  return MANAGER_ROLES.includes(role);
}

async function uniqueClubSlug(
  tx: Prisma.TransactionClient,
  collegeId: string,
  name: string,
  excludeClubId?: string,
): Promise<string> {
  const base = (slugify(name).slice(0, 70) || "club").replace(/-+$/g, "");
  let candidate = base;
  let suffix = 2;

  while (
    await tx.club.findFirst({
      where: {
        collegeId,
        slug: candidate,
        ...(excludeClubId ? { id: { not: excludeClubId } } : {}),
      },
      select: { id: true },
    })
  ) {
    candidate = `${base.slice(0, 72 - String(suffix).length)}-${suffix}`;
    suffix += 1;
  }

  return candidate;
}

async function activeCollegeAdminIds(
  tx: Prisma.TransactionClient,
  collegeId: string,
): Promise<string[]> {
  const admins = await tx.user.findMany({
    where: {
      collegeId,
      role: "COLLEGE_ADMIN",
      status: "ACTIVE",
      deletedAt: null,
    },
    select: { id: true },
    take: 100,
  });

  return admins.map((admin) => admin.id);
}

async function syncClubAdministratorRole(
  tx: Prisma.TransactionClient,
  userId: string,
  collegeId: string,
): Promise<void> {
  const [user, managerMembershipCount] = await Promise.all([
    tx.user.findUnique({
      where: { id: userId },
      select: { role: true },
    }),
    tx.clubMembership.count({
      where: {
        userId,
        collegeId,
        status: "ACTIVE",
        role: { in: ["PRESIDENT", "OFFICER"] },
      },
    }),
  ]);

  if (!user) {
    return;
  }

  if (managerMembershipCount > 0 && user.role === "STUDENT") {
    await tx.user.update({ where: { id: userId }, data: { role: "CLUB_ADMIN" } });
  }

  if (managerMembershipCount === 0 && user.role === "CLUB_ADMIN") {
    await tx.user.update({ where: { id: userId }, data: { role: "STUDENT" } });
  }
}

/**
 * A student can submit a club application for their own college. Admission is
 * deliberately separate from club management: the applicant keeps the student
 * role until a college administrator approves the club. Only the server-derived
 * session college and user identifier are persisted.
 */
export async function submitClubApplication(actor: AuthenticatedActor, input: unknown) {
  assertStudent(actor);
  const data = parseServiceInput(clubApplicationSchema, input);

  if (!actor.collegeId) {
    throw new ActorNotAuthorizedError("A student profile and college are required.");
  }

  return runInTransaction(prisma, async (tx) => {
    const profile = await tx.studentProfile.findUnique({
      where: {
        userId_collegeId: { userId: actor.id, collegeId: actor.collegeId! },
      },
      select: { id: true },
    });

    if (!profile) {
      throw new ActorNotAuthorizedError("Only students with a profile can apply for a club.");
    }

    const existing = await tx.club.findFirst({
      where: {
        collegeId: actor.collegeId!,
        createdById: actor.id,
        status: { in: ["PENDING", "ACTIVE"] },
        deletedAt: null,
      },
      select: { id: true, status: true },
    });

    if (existing) {
      throw new DomainError(
        "ALREADY_APPLIED",
        existing.status === "PENDING"
          ? "You already have a club application waiting for review."
          : "You already lead an active club in this college.",
        409,
      );
    }

    const slug = await uniqueClubSlug(tx, actor.collegeId!, data.name);
    const club = await tx.club.create({
      data: {
        collegeId: actor.collegeId!,
        createdById: actor.id,
        name: data.name,
        slug,
        description: data.description?.trim() ? data.description.trim() : null,
        status: "PENDING",
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        status: true,
        statusReason: true,
        createdAt: true,
      },
    });

    const [adminIds, superAdmins] = await Promise.all([
      activeCollegeAdminIds(tx, actor.collegeId!),
      tx.user.findMany({
        where: { role: "SUPER_ADMIN", status: "ACTIVE", deletedAt: null },
        select: { id: true },
      }),
    ]);

    await createNotifications(tx, [
      {
        collegeId: actor.collegeId!,
        userId: actor.id,
        type: "CLUB_UPDATE",
        title: "Club application submitted",
        body: `Your application for "${club.name}" was sent to your College Admin and Platform Super Admin for approval.`,
        actionUrl: "/student/clubs",
      },
      ...adminIds.map((userId) => ({
        collegeId: actor.collegeId!,
        userId,
        type: "CLUB_UPDATE" as const,
        title: "New club application",
        body: `${club.name} is waiting for a review decision.`,
        actionUrl: "/college/approvals",
      })),
      ...superAdmins.map((sa) => ({
        collegeId: actor.collegeId!,
        userId: sa.id,
        type: "CLUB_UPDATE" as const,
        title: "New student club application",
        body: `${club.name} was submitted and awaits college or platform approval.`,
        actionUrl: "/platform/clubs",
      })),
    ]);

    await writeAuditLog(tx, {
      collegeId: actor.collegeId!,
      actorUserId: actor.id,
      action: "CLUB_APPLICATION_SUBMITTED",
      entityType: "Club",
      entityId: club.id,
      metadata: {
        clubName: club.name,
        status: "PENDING",
        resubmission: false,
      },
    });

    return club;
  });
}

/**
 * A rejected applicant may revise and resubmit the same application. The club
 * identifier and applicant identity are both checked against the verified
 * student actor, so another student's application can never be edited.
 */
export async function resubmitClubApplication(actor: AuthenticatedActor, input: unknown) {
  assertStudent(actor);
  const data = parseServiceInput(resubmitClubApplicationSchema, input);

  if (!actor.collegeId) {
    throw new ActorNotAuthorizedError("A student profile and college are required.");
  }

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findFirst({
      where: {
        id: data.clubId,
        collegeId: actor.collegeId!,
        createdById: actor.id,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        statusReason: true,
        collegeId: true,
      },
    });

    if (!club) {
      throw new DomainError("NOT_FOUND", "The requested club application does not exist.", 404);
    }

    if (club.status !== "REJECTED") {
      throw new InvalidTransitionError("Only a rejected club application can be resubmitted.");
    }

    const slug =
      club.name === data.name
        ? club.slug
        : await uniqueClubSlug(tx, club.collegeId, data.name, club.id);

    const updated = await tx.club.update({
      where: { id: club.id },
      data: {
        name: data.name,
        slug,
        description: data.description?.trim() ? data.description.trim() : null,
        status: "PENDING",
        statusReason: null,
        approvedAt: null,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        status: true,
        statusReason: true,
        createdAt: true,
      },
    });

    const adminIds = await activeCollegeAdminIds(tx, club.collegeId);

    await createNotifications(
      tx,
      adminIds.map((userId) => ({
        collegeId: club.collegeId,
        userId,
        type: "CLUB_UPDATE" as const,
        title: "Club application resubmitted",
        body: `${updated.name} was revised and is waiting for a new review decision.`,
        actionUrl: "/college/approvals",
      })),
    );

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action: "CLUB_APPLICATION_SUBMITTED",
      entityType: "Club",
      entityId: club.id,
      metadata: {
        clubName: updated.name,
        from: club.status,
        to: updated.status,
        resubmission: true,
        previousReason: club.statusReason,
      },
    });

    return updated;
  });
}

const updateClubProfileSchema = z.object({
  clubId: uuidSchema,
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
});

/**
 * College administrators approve clubs only within their own college. Platform
 * administrators may act across colleges. Club administrators and students
 * cannot approve their own or any other club.
 */
export async function decideClub(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(clubDecisionSchema, input);

  if (data.decision === "REJECT" && (!data.reason || data.reason.trim().length < 3)) {
    throw new DomainError("INVALID_INPUT", "A rejection reason is required.", 422);
  }

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findUnique({
      where: { id: data.clubId },
      select: {
        id: true,
        collegeId: true,
        status: true,
        name: true,
        createdById: true,
      },
    });

    if (!club) {
      throw new DomainError("NOT_FOUND", "The requested club does not exist.", 404);
    }

    if (!isSuperAdmin(actor)) {
      if (actor.role !== "COLLEGE_ADMIN" || actor.collegeId !== club.collegeId) {
        throw new ActorNotAuthorizedError(
          "A college administrator for this college is required to review a club.",
        );
      }
    }

    if (club.status !== "PENDING") {
      throw new InvalidTransitionError(`A ${club.status.toLowerCase()} club cannot be reviewed.`);
    }

    const applicant = await tx.user.findUnique({
      where: { id: club.createdById },
      select: { id: true, role: true, status: true, deletedAt: true },
    });

    if (
      data.decision === "APPROVE" &&
      (!applicant || applicant.status !== "ACTIVE" || applicant.deletedAt)
    ) {
      throw new DomainError(
        "CONFLICT",
        "The applicant account is no longer active. The club cannot be approved.",
        409,
      );
    }

    const nextStatus = data.decision === "APPROVE" ? "ACTIVE" : "REJECTED";
    const result = await tx.club.updateMany({
      where: { id: club.id, collegeId: club.collegeId, status: "PENDING" },
      data: {
        status: nextStatus,
        approvedAt: data.decision === "APPROVE" ? new Date() : null,
        statusReason: data.decision === "REJECT" ? (data.reason ?? null) : null,
      },
    });

    if (result.count !== 1) {
      throw new DomainError("CONFLICT", "The club changed while it was being reviewed.", 409);
    }

    if (data.decision === "APPROVE" && applicant) {
      await tx.clubMembership.upsert({
        where: { clubId_userId: { clubId: club.id, userId: applicant.id } },
        update: {
          role: "PRESIDENT",
          status: "ACTIVE",
          joinedAt: new Date(),
        },
        create: {
          collegeId: club.collegeId,
          clubId: club.id,
          userId: applicant.id,
          role: "PRESIDENT",
          status: "ACTIVE",
        },
      });

      await syncClubAdministratorRole(tx, applicant.id, club.collegeId);

      await createNotifications(tx, [
        {
          collegeId: club.collegeId,
          userId: applicant.id,
          type: "CLUB_UPDATE",
          title: "Club approved",
          body: `"${club.name}" is now active. You can manage its events and members.`,
          actionUrl: "/club",
        },
      ]);
    }

    if (data.decision === "REJECT" && applicant && !applicant.deletedAt) {
      await createNotifications(tx, [
        {
          collegeId: club.collegeId,
          userId: applicant.id,
          type: "CLUB_UPDATE",
          title: "Club application needs changes",
          body: `Your application for "${club.name}" was not approved. Reason: ${data.reason}`,
          actionUrl: "/student/clubs",
        },
      ]);
    }

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action: data.decision === "APPROVE" ? "CLUB_APPROVED" : "CLUB_REJECTED",
      entityType: "Club",
      entityId: club.id,
      metadata: {
        clubName: club.name,
        from: club.status,
        to: nextStatus,
        reason: data.reason ?? null,
      },
    });

    return tx.club.findUniqueOrThrow({ where: { id: club.id } });
  });
}

/**
 * Club profile changes are limited to the active club's president/officer.
 * Ownership, college, status, and approval fields are never accepted from the
 * browser.
 */
export async function updateClubProfile(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(updateClubProfileSchema, input);

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findUnique({
      where: { id: data.clubId },
      select: {
        id: true,
        collegeId: true,
        status: true,
        name: true,
        description: true,
        deletedAt: true,
      },
    });

    if (!club || club.deletedAt) {
      throw new DomainError("NOT_FOUND", "The requested club does not exist.", 404);
    }

    if (club.status !== "ACTIVE") {
      throw new ActorNotAuthorizedError("Only active clubs can update their profile.");
    }

    assertClubManagerFor(actor, club.id, club.collegeId);

    const description = data.description?.trim() ? data.description.trim() : null;

    const updated = await tx.club.update({
      where: { id: club.id },
      data: { name: data.name, description },
    });

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action: "CLUB_UPDATED",
      entityType: "Club",
      entityId: club.id,
      metadata: {
        changedFields: [
          ...(club.name !== data.name ? ["name"] : []),
          ...(club.description !== description ? ["description"] : []),
        ],
      },
    });

    return updated;
  });
}

/**
 * Managers can add an active account from the same college as a club member.
 * The browser supplies only an email; the user, college, and membership role
 * are resolved server-side. Manager roles are granted separately by an active
 * president through manageClubMember.
 */
export async function addClubMember(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(addClubMemberSchema, input);

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findFirst({
      where: { id: data.clubId, deletedAt: null },
      select: { id: true, collegeId: true, name: true, status: true },
    });

    if (!club) {
      throw new DomainError("NOT_FOUND", "The requested club does not exist.", 404);
    }

    assertClubManagerFor(actor, club.id, club.collegeId);

    if (club.status !== "ACTIVE") {
      throw new InvalidTransitionError("Members can only be managed for an active club.");
    }

    const target = await tx.user.findFirst({
      where: {
        email: data.email,
        collegeId: club.collegeId,
        deletedAt: null,
      },
      select: { id: true, name: true, role: true, status: true },
    });

    if (!target || target.status !== "ACTIVE") {
      throw new DomainError(
        "NOT_FOUND",
        "No active CampusPulse account with that email was found in this college.",
        404,
      );
    }

    if (target.id === actor.id) {
      throw new DomainError("CONFLICT", "You are already a member of this club.", 409);
    }

    if (target.role !== "STUDENT" && target.role !== "CLUB_ADMIN") {
      throw new ActorNotAuthorizedError(
        "College and platform administrators cannot be added as club members.",
      );
    }

    const existing = await tx.clubMembership.findUnique({
      where: { clubId_userId: { clubId: club.id, userId: target.id } },
      select: { id: true, status: true },
    });

    if (existing?.status === "ACTIVE" || existing?.status === "SUSPENDED") {
      throw new DomainError(
        "ALREADY_MEMBER",
        existing.status === "SUSPENDED"
          ? "This person is already on the roster with a suspended membership. Restore it instead."
          : "This person is already a member of this club.",
        409,
      );
    }

    const membership = existing
      ? await tx.clubMembership.update({
          where: { id: existing.id },
          data: {
            role: "MEMBER",
            status: "ACTIVE",
            joinedAt: new Date(),
          },
          select: { id: true, role: true, status: true, joinedAt: true },
        })
      : await tx.clubMembership.create({
          data: {
            collegeId: club.collegeId,
            clubId: club.id,
            userId: target.id,
            role: "MEMBER",
            status: "ACTIVE",
          },
          select: { id: true, role: true, status: true, joinedAt: true },
        });

    await createNotifications(tx, [
      {
        collegeId: club.collegeId,
        userId: target.id,
        type: "CLUB_UPDATE",
        title: "Added to a club",
        body: `You were added to "${club.name}" as a member.`,
        actionUrl: "/student/clubs",
      },
    ]);

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action: "CLUB_MEMBER_ADDED",
      entityType: "ClubMembership",
      entityId: membership.id,
      metadata: {
        clubId: club.id,
        clubName: club.name,
        targetUserId: target.id,
        role: membership.role,
        status: membership.status,
      },
    });

    return membership;
  });
}

/**
 * Club membership changes are role-scoped:
 * - any active manager may suspend, restore, or remove regular members;
 * - only an active president may change roles or manage another manager;
 * - the last active manager and the last active president are protected.
 */
export async function manageClubMember(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  const data = parseServiceInput(manageClubMemberSchema, input);

  if (data.operation === "SET_ROLE" && !data.role) {
    throw new DomainError("INVALID_INPUT", "Choose a role for this member.", 422);
  }

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findFirst({
      where: { id: data.clubId, deletedAt: null },
      select: { id: true, collegeId: true, name: true, status: true },
    });

    if (!club) {
      throw new DomainError("NOT_FOUND", "The requested club does not exist.", 404);
    }

    assertClubManagerFor(actor, club.id, club.collegeId);

    if (club.status !== "ACTIVE") {
      throw new InvalidTransitionError("Members can only be managed for an active club.");
    }

    const membership = await tx.clubMembership.findUnique({
      where: { clubId_userId: { clubId: club.id, userId: data.userId } },
      select: {
        id: true,
        role: true,
        status: true,
        userId: true,
        user: { select: { name: true, status: true, deletedAt: true } },
      },
    });

    if (!membership || membership.status === "LEFT") {
      throw new DomainError("NOT_FOUND", "This person is not on the club roster.", 404);
    }

    if (membership.userId === actor.id) {
      throw new DomainError(
        "CONFLICT",
        "You cannot change your own membership. Ask another president to do so.",
        409,
      );
    }

    const actorMembership = actor.clubMemberships.find(
      (item) => item.clubId === club.id && item.status === "ACTIVE",
    );

    if (!actorMembership || !isManagerRole(actorMembership.role)) {
      throw new ActorNotAuthorizedError("An active club manager is required.");
    }

    if (
      actorMembership.role !== "PRESIDENT" &&
      (isManagerRole(membership.role) || data.role === "PRESIDENT" || data.role === "OFFICER")
    ) {
      throw new ActorNotAuthorizedError(
        "Only an active president may change roles or manage another manager.",
      );
    }

    let nextRole: ClubMembershipRole = membership.role;
    let nextStatus: MembershipStatus = membership.status;

    if (data.operation === "SET_ROLE") {
      if (membership.status !== "ACTIVE") {
        throw new InvalidTransitionError("Restore this membership before changing its role.");
      }

      if (!data.role || data.role === membership.role) {
        throw new DomainError("CONFLICT", "This person already has that role.", 409);
      }

      nextRole = data.role;
    }

    if (data.operation === "SUSPEND") {
      if (membership.status !== "ACTIVE") {
        throw new InvalidTransitionError("Only an active membership can be suspended.");
      }

      nextStatus = "SUSPENDED";
    }

    if (data.operation === "RESTORE") {
      if (membership.status !== "SUSPENDED") {
        throw new InvalidTransitionError("Only a suspended membership can be restored.");
      }

      nextStatus = "ACTIVE";
    }

    if (data.operation === "REMOVE") {
      nextStatus = "LEFT";
    }

    const remainsActiveManager = nextStatus === "ACTIVE" && isManagerRole(nextRole);

    if (membership.status === "ACTIVE" && isManagerRole(membership.role) && !remainsActiveManager) {
      const otherManagers = await tx.clubMembership.count({
        where: {
          collegeId: club.collegeId,
          clubId: club.id,
          userId: { not: membership.userId },
          status: "ACTIVE",
          role: { in: ["PRESIDENT", "OFFICER"] },
        },
      });

      if (otherManagers === 0) {
        throw new InvalidTransitionError(
          "A club must keep at least one active manager. Add or promote another manager first.",
        );
      }
    }

    const removesActivePresident =
      membership.status === "ACTIVE" &&
      membership.role === "PRESIDENT" &&
      !(nextStatus === "ACTIVE" && nextRole === "PRESIDENT");

    if (removesActivePresident) {
      const otherPresidents = await tx.clubMembership.count({
        where: {
          collegeId: club.collegeId,
          clubId: club.id,
          userId: { not: membership.userId },
          status: "ACTIVE",
          role: "PRESIDENT",
        },
      });

      if (otherPresidents === 0) {
        throw new InvalidTransitionError(
          "An active club must keep an active president. Promote or transfer the role first.",
        );
      }
    }

    const updated = await tx.clubMembership.update({
      where: { id: membership.id },
      data: { role: nextRole, status: nextStatus },
      select: { id: true, role: true, status: true },
    });

    await syncClubAdministratorRole(tx, membership.userId, club.collegeId);

    const notification = (() => {
      if (data.operation === "SET_ROLE") {
        return {
          title: "Club role updated",
          body: `Your role in "${club.name}" is now ${nextRole.toLowerCase()}.`,
        };
      }

      if (data.operation === "SUSPEND") {
        return {
          title: "Club membership suspended",
          body: `Your membership in "${club.name}" was suspended.`,
        };
      }

      if (data.operation === "RESTORE") {
        return {
          title: "Club membership restored",
          body: `Your membership in "${club.name}" is active again.`,
        };
      }

      return {
        title: "Club membership removed",
        body: `Your membership in "${club.name}" was removed.`,
      };
    })();

    if (!membership.user.deletedAt) {
      await createNotifications(tx, [
        {
          collegeId: club.collegeId,
          userId: membership.userId,
          type: "CLUB_UPDATE",
          title: notification.title,
          body: notification.body,
          actionUrl: remainsActiveManager ? "/club" : "/student/notifications",
        },
      ]);
    }

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action: data.operation === "REMOVE" ? "CLUB_MEMBER_REMOVED" : "CLUB_MEMBER_UPDATED",
      entityType: "ClubMembership",
      entityId: membership.id,
      metadata: {
        clubId: club.id,
        clubName: club.name,
        targetUserId: membership.userId,
        operation: data.operation,
        fromRole: membership.role,
        toRole: nextRole,
        fromStatus: membership.status,
        toStatus: nextStatus,
      },
    });

    return updated;
  });
}

const superAdminClubStatusSchema = z.object({
  clubId: uuidSchema,
  status: z.enum(["ACTIVE", "REJECTED", "SUSPENDED", "PENDING"]),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Allows Platform Super Admin to bypass or override any College Admin club
 * approval, rejection, or suspension decision at any time.
 */
export async function superAdminOverrideClubStatus(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  if (!isSuperAdmin(actor)) {
    throw new ActorNotAuthorizedError("Only a Platform Super Admin may override club approvals.");
  }

  const data = parseServiceInput(superAdminClubStatusSchema, input);
  if (
    (data.status === "REJECTED" || data.status === "SUSPENDED") &&
    data.reason &&
    data.reason.trim().length < 3
  ) {
    throw new DomainError("INVALID_INPUT", "Enter at least 3 characters for a reason.", 422);
  }

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findFirst({
      where: { id: data.clubId, deletedAt: null },
      select: { id: true, collegeId: true, name: true, status: true, createdById: true },
    });

    if (!club) {
      throw new DomainError("NOT_FOUND", "The requested club does not exist.", 404);
    }

    const updated = await tx.club.update({
      where: { id: club.id },
      data: {
        status: data.status,
        approvedAt: data.status === "ACTIVE" ? new Date() : null,
        statusReason: data.reason?.trim() || null,
      },
      select: { id: true, name: true, status: true, collegeId: true },
    });

    if (data.status === "ACTIVE") {
      await tx.clubMembership.upsert({
        where: { clubId_userId: { clubId: club.id, userId: club.createdById } },
        update: { role: "PRESIDENT", status: "ACTIVE", joinedAt: new Date() },
        create: {
          collegeId: club.collegeId,
          clubId: club.id,
          userId: club.createdById,
          role: "PRESIDENT",
          status: "ACTIVE",
        },
      });
      await syncClubAdministratorRole(tx, club.createdById, club.collegeId);
    }

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action:
        data.status === "ACTIVE"
          ? "CLUB_APPROVED"
          : data.status === "REJECTED"
            ? "CLUB_REJECTED"
            : "CLUB_UPDATED",
      entityType: "Club",
      entityId: club.id,
      metadata: {
        overrideBy: "SUPER_ADMIN",
        fromStatus: club.status,
        toStatus: data.status,
        reason: data.reason?.trim() || null,
      },
    });

    await createNotifications(tx, [
      {
        collegeId: club.collegeId,
        userId: club.createdById,
        type: "CLUB_UPDATE",
        title: `Club status updated: ${updated.name}`,
        body: `Platform Super Admin updated "${updated.name}" status to ${data.status}.`,
        actionUrl: data.status === "ACTIVE" ? "/club" : "/student/clubs",
      },
    ]);

    return updated;
  });
}

const superAdminAssignClubAdminSchema = z.object({
  clubId: uuidSchema,
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320),
  role: z.enum(["PRESIDENT", "OFFICER", "MEMBER", "REMOVE"]),
});

/**
 * Allows Platform Super Admin to assign, promote, or remove club
 * administrators for any club regardless of college-level decisions.
 */
export async function superAdminAssignClubAdmin(actor: AuthenticatedActor, input: unknown) {
  assertActorActive(actor);
  if (!isSuperAdmin(actor)) {
    throw new ActorNotAuthorizedError("Only a Platform Super Admin may manage club admins.");
  }

  const data = parseServiceInput(superAdminAssignClubAdminSchema, input);

  return runInTransaction(prisma, async (tx) => {
    const club = await tx.club.findFirst({
      where: { id: data.clubId, deletedAt: null },
      select: { id: true, collegeId: true, name: true },
    });

    if (!club) {
      throw new DomainError("NOT_FOUND", "The requested club does not exist.", 404);
    }

    const targetUser = await tx.user.findFirst({
      where: { email: data.email, collegeId: club.collegeId, deletedAt: null },
      select: { id: true, name: true, email: true, role: true, status: true },
    });

    if (!targetUser) {
      throw new DomainError(
        "NOT_FOUND",
        "No user with that email was found in this club's college.",
        404,
      );
    }

    if (data.role === "REMOVE") {
      await tx.clubMembership.updateMany({
        where: { clubId: club.id, userId: targetUser.id, collegeId: club.collegeId },
        data: { status: "LEFT" },
      });
      await syncClubAdministratorRole(tx, targetUser.id, club.collegeId);
    } else {
      await tx.clubMembership.upsert({
        where: { clubId_userId: { clubId: club.id, userId: targetUser.id } },
        update: { role: data.role, status: "ACTIVE", joinedAt: new Date() },
        create: {
          collegeId: club.collegeId,
          clubId: club.id,
          userId: targetUser.id,
          role: data.role,
          status: "ACTIVE",
        },
      });
      await syncClubAdministratorRole(tx, targetUser.id, club.collegeId);
    }

    await writeAuditLog(tx, {
      collegeId: club.collegeId,
      actorUserId: actor.id,
      action: data.role === "REMOVE" ? "CLUB_MEMBER_REMOVED" : "CLUB_MEMBER_UPDATED",
      entityType: "ClubMembership",
      entityId: club.id,
      metadata: {
        overrideBy: "SUPER_ADMIN",
        clubName: club.name,
        targetUserId: targetUser.id,
        assignedRole: data.role,
      },
    });

    return { clubName: club.name, userName: targetUser.name, assignedRole: data.role };
  });
}
