import "server-only";

import crypto from "node:crypto";

import type { GenericEndpointContext, Session, User } from "better-auth";
import { z } from "zod";

import { env } from "@/config/env";
import type { UserRole } from "@/generated/prisma/enums";
import { dashboardPathForRole } from "@/lib/roles";
import { writeAuditLog } from "@/server/db/audit";
import { prisma } from "@/server/db/client";
import { runInTransaction } from "@/server/db/transactions";
import { ActorNotAuthorizedError, InvalidInputError } from "@/server/errors";
import { parseServiceInput, uuidSchema } from "@/services/validation";

import { recordAuthAuditEvent, writeAuthAuditEvent } from "./audit";
import { hashIp, sanitizeUserAgent } from "./request-context";
import type { RequestAuditContext } from "./types";
import { normalizeEmail } from "./validation";

export const GOOGLE_ONBOARDING_COOKIE_NAME = "campuspulse_google_onboarding";
const GOOGLE_ONBOARDING_IDENTIFIER_PREFIX = "google-onboarding:";
const GOOGLE_ONBOARDING_TTL_MS = 15 * 60 * 1000;

export type OAuthValidationData = {
  user: Partial<User> & Record<string, unknown>;
  source: {
    action: "create-user" | "link-account" | "sign-in";
    method: string;
    oauth?: {
      providerId: string;
      profile?: Record<string, unknown>;
    };
  };
};

export type OAuthValidationResult = {
  error: string;
  errorDescription?: string;
} | void;

export type PendingGoogleIdentity = {
  sub: string;
  email: string;
  name: string;
  image: string | null;
};

const onboardingSchema = z.object({
  collegeId: uuidSchema,
});

const pendingIdentitySchema = z.object({
  sub: z.string().trim().min(1).max(255),
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(160),
  image: z.string().trim().max(500).nullable(),
});

function usesSecureCookies(): boolean {
  return (
    new URL(env.BETTER_AUTH_URL).protocol === "https:" || process.env.NODE_ENV === "production"
  );
}

function onboardingIdentifier(rawToken: string): string {
  const hash = crypto.createHash("sha256").update(rawToken).digest("hex");
  return `${GOOGLE_ONBOARDING_IDENTIFIER_PREFIX}${hash}`;
}

function sanitizeGoogleName(rawName: unknown, normalizedEmail: string): string {
  const trimmed = typeof rawName === "string" ? rawName.trim() : "";
  const fallback = normalizedEmail.split("@")[0] || "Student";
  return (trimmed.length >= 2 ? trimmed : fallback).slice(0, 160);
}

function sanitizeGoogleImage(rawImage: unknown): string | null {
  if (typeof rawImage !== "string") {
    return null;
  }

  const trimmed = rawImage.trim();
  return trimmed ? trimmed.slice(0, 500) : null;
}

function extractEmailDomain(email: string): string | null {
  const normalized = normalizeEmail(email);
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === normalized.length - 1) {
    return null;
  }

  const domain = normalized.slice(atIndex + 1).trim();
  return domain.includes(".") ? domain : null;
}

function isAllowlistedSuperAdminEmail(email: string): boolean {
  const raw = process.env.SUPER_ADMIN_EMAILS ?? env.SUPER_ADMIN_EMAILS ?? "";
  if (!raw) {
    return false;
  }

  const normalized = normalizeEmail(email);
  return raw
    .split(",")
    .map((entry) => normalizeEmail(entry))
    .filter(Boolean)
    .includes(normalized);
}

export async function resolveCollegeIdByEmailDomain(email: string): Promise<string | null> {
  const domain = extractEmailDomain(email);
  if (!domain) {
    return null;
  }

  const college = await prisma.college.findFirst({
    where: {
      primaryDomain: domain,
      status: "ACTIVE",
      deletedAt: null,
    },
    select: { id: true },
  });

  return college?.id ?? null;
}

async function issuePendingGoogleOnboarding(
  context: GenericEndpointContext | undefined,
  identity: PendingGoogleIdentity,
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const identifier = onboardingIdentifier(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + GOOGLE_ONBOARDING_TTL_MS);

  await prisma.verification.deleteMany({
    where: {
      identifier: { startsWith: GOOGLE_ONBOARDING_IDENTIFIER_PREFIX },
      expiresAt: { lte: now },
    },
  });

  await prisma.verification.create({
    data: {
      identifier,
      value: JSON.stringify(identity),
      expiresAt,
    },
  });

  context?.setCookie?.(GOOGLE_ONBOARDING_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: usesSecureCookies(),
    path: "/",
    maxAge: Math.floor(GOOGLE_ONBOARDING_TTL_MS / 1000),
  });

  return rawToken;
}

export async function getPendingGoogleOnboarding(
  rawToken: string | null | undefined,
): Promise<PendingGoogleIdentity | null> {
  if (typeof rawToken !== "string" || rawToken.length < 20 || rawToken.length > 200) {
    return null;
  }

  const record = await prisma.verification.findFirst({
    where: {
      identifier: onboardingIdentifier(rawToken),
      expiresAt: { gt: new Date() },
    },
    select: { value: true },
  });

  if (!record) {
    return null;
  }

  try {
    const parsed = pendingIdentitySchema.safeParse(JSON.parse(record.value));
    if (!parsed.success) {
      return null;
    }

    return {
      ...parsed.data,
      email: normalizeEmail(parsed.data.email),
    };
  } catch {
    return null;
  }
}

/**
 * Enforces CampusPulse invariants before Better Auth creates, links, or signs in
 * an OAuth identity. Non-OAuth methods are untouched.
 */
export async function validateGoogleUserInfo(
  data: OAuthValidationData,
  context?: GenericEndpointContext,
): Promise<OAuthValidationResult> {
  if (data.source.method !== "oauth") {
    return;
  }

  if (data.source.oauth?.providerId !== "google") {
    return {
      error: "unsupported_provider",
      errorDescription: "Only Google sign-in is enabled.",
    };
  }

  const email = typeof data.user.email === "string" ? normalizeEmail(data.user.email) : "";
  if (!email || data.user.emailVerified !== true) {
    return {
      error: "email_not_verified",
      errorDescription: "Your Google account must have a verified email address.",
    };
  }

  if (data.source.action === "create-user") {
    const requestedRole = data.user.role;
    if (requestedRole !== undefined && requestedRole !== "STUDENT") {
      return {
        error: "invalid_role",
        errorDescription: "Google registration can only create student accounts.",
      };
    }

    const matchedCollegeId = await resolveCollegeIdByEmailDomain(email);
    if (matchedCollegeId || isAllowlistedSuperAdminEmail(email)) {
      return;
    }

    // PostgreSQL enforces users_role_requires_college (`role = 'SUPER_ADMIN' OR collegeId IS NOT NULL`).
    // Pause user creation cleanly and hold the verified Google claims in a short-lived single-use
    // Verification token until the student selects their active college on /onboarding.
    const profile = data.source.oauth.profile;
    const rawSub =
      typeof profile?.sub === "string"
        ? profile.sub.trim()
        : typeof profile?.id === "string"
          ? profile.id.trim()
          : "";

    if (!rawSub || rawSub.length > 255) {
      return {
        error: "invalid_oauth_profile",
        errorDescription: "Google did not supply a valid account identifier.",
      };
    }

    await issuePendingGoogleOnboarding(context, {
      sub: rawSub,
      email,
      name: sanitizeGoogleName(data.user.name, email),
      image: sanitizeGoogleImage(data.user.image),
    });

    return {
      error: "onboarding_required",
      errorDescription: "Select your college to finish creating your student account.",
    };
  }

  const userId = typeof data.user.id === "string" ? data.user.id : "";
  if (!userId) {
    return {
      error: "account_disabled",
      errorDescription: "This CampusPulse account is unavailable.",
    };
  }

  const existing = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      status: true,
      deletedAt: true,
      college: {
        select: { status: true, deletedAt: true },
      },
      accounts: {
        where: { providerId: "google" },
        select: { accountId: true },
      },
    },
  });

  if (!existing || existing.deletedAt || existing.status !== "ACTIVE") {
    return {
      error: "account_disabled",
      errorDescription: "This CampusPulse account is disabled.",
    };
  }

  if (existing.college && (existing.college.deletedAt || existing.college.status !== "ACTIVE")) {
    return {
      error: "college_inactive",
      errorDescription: "Your college account is currently suspended or archived.",
    };
  }

  if (data.source.action === "link-account" && existing.accounts.length > 0) {
    const profile = data.source.oauth.profile;
    const incomingSub =
      typeof profile?.sub === "string"
        ? profile.sub.trim()
        : typeof profile?.id === "string"
          ? profile.id.trim()
          : "";

    if (!incomingSub || existing.accounts.some((acc) => acc.accountId !== incomingSub)) {
      return {
        error: "account_not_linked",
        errorDescription: "This account is already linked to a different Google profile.",
      };
    }
  }
}

/**
 * Server-side user creation guard for Better Auth OAuth sign-ups. Always forces
 * STUDENT + ACTIVE and never accepts privileged roles or arbitrary collegeIds
 * from provider profiles or client inputs.
 */
export async function prepareGoogleUserBeforeCreate(
  user: User & Record<string, unknown>,
): Promise<{ data: Partial<User> & Record<string, unknown> }> {
  const email = normalizeEmail(user.email);
  const emailVerified = user.emailVerified === true;
  const allowlistedSuperAdmin = emailVerified && isAllowlistedSuperAdminEmail(email);
  const collegeId =
    emailVerified && !allowlistedSuperAdmin ? await resolveCollegeIdByEmailDomain(email) : null;

  return {
    data: {
      name: sanitizeGoogleName(user.name, email),
      email,
      image: sanitizeGoogleImage(user.image),
      emailVerified,
      role: allowlistedSuperAdmin ? "SUPER_ADMIN" : "STUDENT",
      status: "ACTIVE",
      collegeId,
    },
  };
}

/**
 * Completes post-transaction side effects after Better Auth inserts a new
 * Google user: creates a StudentProfile when domain-matched and records an audit event.
 */
export async function finalizeGoogleUserAfterCreate(
  user: User & Record<string, unknown>,
  context: GenericEndpointContext | null,
): Promise<void> {
  const collegeId = typeof user.collegeId === "string" ? user.collegeId : null;
  const assignedRole = user.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "STUDENT";

  if (assignedRole === "STUDENT" && collegeId) {
    await prisma.studentProfile.upsert({
      where: {
        userId_collegeId: {
          userId: user.id,
          collegeId,
        },
      },
      update: {},
      create: {
        userId: user.id,
        collegeId,
      },
    });
  }

  try {
    const forwardedIp = context?.headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
    const userAgent = context?.headers?.get("user-agent") ?? undefined;
    await recordAuthAuditEvent({
      userId: user.id,
      collegeId,
      event: "REGISTERED",
      email: user.email,
      ipHash: forwardedIp ? hashIp(forwardedIp) : undefined,
      userAgent: sanitizeUserAgent(userAgent ?? null) ?? undefined,
      metadata: {
        provider: "google",
        role: assignedRole,
        domainMatched: Boolean(collegeId),
      },
    });
  } catch {
    // Non-critical audit write must not invalidate the newly created user.
  }
}

/**
 * Blocks session issuance for disabled, deleted, or inactive-college accounts
 * across both OAuth callbacks and direct Better Auth handler calls.
 */
export async function assertActiveUserBeforeSessionCreate(
  session: Session & Record<string, unknown>,
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      status: true,
      deletedAt: true,
      college: {
        select: { status: true, deletedAt: true },
      },
    },
  });

  if (!user || user.deletedAt || user.status !== "ACTIVE") {
    return false;
  }

  if (user.college && (user.college.deletedAt || user.college.status !== "ACTIVE")) {
    return false;
  }

  return true;
}

export async function recordOAuthSessionAfterCreate(
  session: Session & Record<string, unknown>,
  context: GenericEndpointContext | null,
): Promise<void> {
  const path = context?.path ?? "";
  if (!path.startsWith("/callback/")) {
    return;
  }

  try {
    const user = await prisma.user.update({
      where: { id: session.userId },
      data: { lastSeenAt: new Date() },
      select: { id: true, email: true, collegeId: true, role: true },
    });

    await recordAuthAuditEvent({
      userId: user.id,
      collegeId: user.collegeId,
      event: "LOGIN_SUCCEEDED",
      email: user.email,
      ipHash: session.ipAddress ? hashIp(session.ipAddress) : undefined,
      userAgent: sanitizeUserAgent(session.userAgent ?? null) ?? undefined,
      metadata: { provider: "google", role: user.role },
    });
  } catch {
    // Audit/lastSeen updates must not invalidate an established session.
  }
}

/**
 * Resolves the post-authentication destination strictly from the database-backed
 * user role and college tenant state.
 */
export function resolvePostAuthRedirectPath(user: {
  role: UserRole;
  collegeId: string | null;
}): string {
  if (user.role === "STUDENT" && !user.collegeId) {
    return "/onboarding";
  }

  if (user.role !== "SUPER_ADMIN" && !user.collegeId) {
    return "/unauthorized";
  }

  return dashboardPathForRole(user.role);
}

/**
 * Atomically provisions a new STUDENT user, StudentProfile, and linked Google
 * account from a single-use pre-onboarding token after selecting an active college.
 */
export async function completePendingGoogleOnboarding(
  input: { token: string; collegeId: unknown; role?: unknown },
  auditContext: RequestAuditContext = {},
): Promise<{ userId: string; email: string; collegeId: string; profileId: string }> {
  if (typeof input.token !== "string" || input.token.length < 20 || input.token.length > 200) {
    throw new InvalidInputError(
      "Your Google sign-up session expired. Please continue with Google again.",
    );
  }

  const parsed = parseServiceInput(onboardingSchema, { collegeId: input.collegeId });
  const identifier = onboardingIdentifier(input.token);

  return runInTransaction(prisma, async (tx) => {
    const now = new Date();
    const record = await tx.verification.findFirst({
      where: { identifier, expiresAt: { gt: now } },
      select: { id: true, value: true },
    });

    if (!record) {
      throw new InvalidInputError(
        "Your Google sign-up session expired. Please continue with Google again.",
      );
    }

    let identity: PendingGoogleIdentity;
    try {
      const parsedIdentity = pendingIdentitySchema.safeParse(JSON.parse(record.value));
      if (!parsedIdentity.success) {
        throw new Error("Invalid identity payload");
      }
      identity = {
        ...parsedIdentity.data,
        email: normalizeEmail(parsedIdentity.data.email),
      };
    } catch {
      throw new InvalidInputError(
        "Your Google sign-up session is invalid. Please continue with Google again.",
      );
    }

    const college = await tx.college.findFirst({
      where: { id: parsed.collegeId, status: "ACTIVE", deletedAt: null },
      select: { id: true },
    });

    if (!college) {
      throw new InvalidInputError("Select an active college to continue.");
    }

    const claimed = await tx.verification.deleteMany({
      where: {
        id: record.id,
        identifier,
        expiresAt: { gt: now },
      },
    });

    if (claimed.count !== 1) {
      throw new InvalidInputError(
        "Your Google sign-up session has already been used. Please sign in from the login page.",
      );
    }

    const [existingUser, existingAccount] = await Promise.all([
      tx.user.findUnique({
        where: { email: identity.email },
        select: { id: true },
      }),
      tx.account.findUnique({
        where: {
          providerId_accountId: {
            providerId: "google",
            accountId: identity.sub,
          },
        },
        select: { id: true },
      }),
    ]);

    if (existingUser || existingAccount) {
      throw new InvalidInputError(
        "An account for this email or Google profile already exists. Please sign in from the login page.",
      );
    }

    const user = await tx.user.create({
      data: {
        name: identity.name,
        email: identity.email,
        image: identity.image,
        emailVerified: true,
        role: "STUDENT",
        status: "ACTIVE",
        collegeId: college.id,
        lastSeenAt: now,
      },
      select: { id: true, email: true, collegeId: true },
    });

    const profile = await tx.studentProfile.create({
      data: {
        userId: user.id,
        collegeId: college.id,
      },
      select: { id: true },
    });

    await tx.account.create({
      data: {
        userId: user.id,
        providerId: "google",
        accountId: identity.sub,
      },
    });

    await writeAuthAuditEvent(tx, {
      userId: user.id,
      collegeId: college.id,
      event: "REGISTERED",
      email: user.email,
      ipHash: auditContext.ipHash,
      userAgent: auditContext.userAgent,
      metadata: {
        provider: "google",
        role: "STUDENT",
        domainMatched: false,
      },
    });

    await writeAuditLog(tx, {
      collegeId: college.id,
      actorUserId: user.id,
      action: "USER_PROFILE_UPDATED",
      entityType: "StudentProfile",
      entityId: profile.id,
      metadata: {
        onboarding: "google_college_assignment",
        userId: user.id,
        ipHash: auditContext.ipHash,
      },
    });

    return {
      userId: user.id,
      email: user.email,
      collegeId: college.id,
      profileId: profile.id,
    };
  });
}

type AuthContextLike = {
  $context: Promise<{
    authCookies: {
      sessionToken: {
        name: string;
        attributes: {
          httpOnly?: boolean;
          sameSite?: "lax" | "strict" | "none" | "Lax" | "Strict" | "None" | boolean;
          secure?: boolean;
          path?: string;
        };
      };
    };
    sessionConfig: { expiresIn: number };
    internalAdapter: {
      createSession: (
        userId: string,
        dontRememberMe?: boolean,
        override?: Record<string, unknown>,
      ) => Promise<{ id: string; token: string; userId: string; expiresAt: Date } | null>;
    };
  }>;
};

/**
 * Issues a signed Better Auth database session cookie after transactional
 * student provisioning completes outside the OAuth callback request.
 */
export async function createOnboardingSessionCookie(
  authInstance: AuthContextLike,
  userId: string,
  requestContext?: { ipAddress?: string; userAgent?: string; email?: string; collegeId?: string },
): Promise<{
  name: string;
  value: string;
  attributes: {
    httpOnly: boolean;
    sameSite: "lax";
    secure: boolean;
    path: string;
    maxAge: number;
  };
  session: { id: string; token: string; userId: string; expiresAt: Date };
}> {
  const authContext = await authInstance.$context;
  const session = await authContext.internalAdapter.createSession(userId, false, {
    ipAddress: requestContext?.ipAddress ?? "",
    userAgent: requestContext?.userAgent ?? "",
  });

  if (!session) {
    throw new ActorNotAuthorizedError("Your account cannot start a session right now.");
  }

  try {
    if (requestContext?.email) {
      await recordAuthAuditEvent({
        userId,
        collegeId: requestContext.collegeId,
        event: "LOGIN_SUCCEEDED",
        email: requestContext.email,
        ipHash: requestContext.ipAddress ? hashIp(requestContext.ipAddress) : undefined,
        userAgent: sanitizeUserAgent(requestContext.userAgent ?? null) ?? undefined,
        metadata: { provider: "google", role: "STUDENT", onboarding: true },
      });
    }
  } catch {
    // Audit failure must not invalidate a freshly created session.
  }

  const signature = crypto
    .createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(session.token)
    .digest("base64");
  const signedValue = `${session.token}.${signature}`;

  return {
    name: authContext.authCookies.sessionToken.name,
    value: signedValue,
    attributes: {
      httpOnly: authContext.authCookies.sessionToken.attributes.httpOnly ?? true,
      sameSite: "lax",
      secure: Boolean(authContext.authCookies.sessionToken.attributes.secure),
      path: authContext.authCookies.sessionToken.attributes.path ?? "/",
      maxAge: authContext.sessionConfig.expiresIn,
    },
    session,
  };
}
