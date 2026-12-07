import "server-only";

import { env } from "@/config/env";
import { ActorNotAuthorizedError } from "@/server/errors";

import type { AuthenticatedActor } from "@/server/auth/types";

export type { ActorMembership, AuthenticatedActor } from "@/server/auth/types";

export function assertActorActive(actor: AuthenticatedActor): void {
  if (actor.deletedAt || actor.status !== "ACTIVE") {
    throw new ActorNotAuthorizedError(
      "Your account is suspended or blocked. Talk to the Super Admin to unblock your account so you can perform future actions.",
    );
  }
}

export function assertStudent(actor: AuthenticatedActor): void {
  assertActorActive(actor);

  if (actor.role !== "STUDENT") {
    throw new ActorNotAuthorizedError("A student account is required for this action.");
  }
}

export function isSuperAdmin(actor: AuthenticatedActor): boolean {
  return actor.role === "SUPER_ADMIN";
}

export function assertCollegeAdmin(actor: AuthenticatedActor, collegeId: string): void {
  assertActorActive(actor);

  if (actor.role !== "COLLEGE_ADMIN" || actor.collegeId !== collegeId) {
    throw new ActorNotAuthorizedError("A college administrator for this college is required.");
  }
}

export function assertSuperAdmin(actor: AuthenticatedActor): void {
  assertActorActive(actor);

  if (!isSuperAdmin(actor)) {
    throw new ActorNotAuthorizedError("A platform administrator is required.");
  }

  if (env.EMAIL_ENABLED && !actor.emailVerified) {
    throw new ActorNotAuthorizedError(
      "A verified email address is required for platform administrative operations.",
    );
  }
}

export function isClubManagerFor(
  actor: AuthenticatedActor,
  clubId: string,
  collegeId: string,
): boolean {
  if (actor.role !== "CLUB_ADMIN" || actor.collegeId !== collegeId) {
    return false;
  }

  return actor.clubMemberships.some(
    (membership) =>
      membership.clubId === clubId &&
      membership.status === "ACTIVE" &&
      (membership.role === "PRESIDENT" || membership.role === "OFFICER"),
  );
}

export function assertClubManagerFor(
  actor: AuthenticatedActor,
  clubId: string,
  collegeId: string,
): void {
  assertActorActive(actor);

  if (!isClubManagerFor(actor, clubId, collegeId)) {
    throw new ActorNotAuthorizedError(
      "Only an active president or officer of this club may perform this action.",
    );
  }
}
