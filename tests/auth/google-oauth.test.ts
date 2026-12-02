import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as authRouteGET, POST as authRoutePOST } from "@/app/api/auth/[...all]/route";
import { ActorNotAuthorizedError, InvalidInputError } from "@/server/errors";
import { loadActorContext } from "@/server/auth/actor";
import { createAuthInstance } from "@/server/auth/auth";
import {
  completePendingGoogleOnboarding,
  createOnboardingSessionCookie,
  getPendingGoogleOnboarding,
  GOOGLE_ONBOARDING_COOKIE_NAME,
  resolvePostAuthRedirectPath,
} from "@/server/auth/google-oauth";
import { registerStudent } from "@/server/auth/registration";
import {
  assertClubDashboard,
  assertCollegeDashboard,
  assertPlatformDashboard,
  assertStudentDashboard,
} from "@/server/dashboards/access";
import { prisma } from "@/server/db/client";
import { signInWithPassword } from "@tests/helpers/auth";
import { resetDatabase } from "@tests/helpers/db";
import { createClub, createCollege, createUser } from "@tests/helpers/factories";

const APP_ORIGIN = "http://localhost:3000";
const GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";
const GOOGLE_CLIENT_SECRET = "test-google-client-secret";
const KEY_ID = "google-test-key-1";

let privateKey: CryptoKey;
let publicJwk: Record<string, unknown>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = KEY_ID;
  publicJwk.use = "sig";
  publicJwk.alg = "RS256";
});

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function createGoogleAuth() {
  return createAuthInstance({
    google: {
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: GOOGLE_CLIENT_SECRET,
    },
  });
}

function cookiePairsFromResponse(response: Response): string {
  const cookies = response.headers.getSetCookie();
  return cookies
    .map((header) => header.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

function extractSetCookieValue(response: Response, cookieName: string): string | null {
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(";")[0]?.trim();
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    if (name === cookieName) {
      return decodeURIComponent(pair.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

async function createGoogleIdToken(claims: {
  sub: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
  nonce?: string;
  extra?: Record<string, unknown>;
}): Promise<string> {
  return new SignJWT({
    sub: claims.sub,
    email: claims.email,
    email_verified: claims.emailVerified ?? true,
    name: claims.name ?? "Google Test User",
    picture: claims.picture ?? "https://lh3.googleusercontent.com/a/test-avatar",
    ...(claims.nonce ? { nonce: claims.nonce } : {}),
    ...(claims.extra ?? {}),
  })
    .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
    .setIssuer("https://accounts.google.com")
    .setAudience(GOOGLE_CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(privateKey);
}

function mockGoogleOAuthEndpoints(options: {
  sub?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
  extraClaims?: Record<string, unknown>;
  tokenStatus?: number;
  omitIdToken?: boolean;
}) {
  const originalFetch = globalThis.fetch;

  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      if (options.tokenStatus && options.tokenStatus >= 400) {
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: options.tokenStatus,
          headers: { "content-type": "application/json" },
        });
      }

      const idToken = options.omitIdToken
        ? undefined
        : await createGoogleIdToken({
            sub: options.sub ?? "google-sub-123456",
            email: options.email ?? "student@campus.edu",
            emailVerified: options.emailVerified ?? true,
            name: options.name ?? "Google Student",
            picture: options.picture,
            extra: options.extraClaims,
          });

      return new Response(
        JSON.stringify({
          access_token: "mock-google-access-token",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "openid email profile",
          ...(idToken ? { id_token: idToken } : {}),
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    }

    if (url.startsWith("https://www.googleapis.com/oauth2/v3/certs")) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return originalFetch(input, init);
  });
}

async function runGoogleOAuthFlow(
  authInstance: ReturnType<typeof createGoogleAuth>,
  mockOptions: Parameters<typeof mockGoogleOAuthEndpoints>[0],
  callbackOverrides?: {
    callbackURL?: string;
    errorCallbackURL?: string;
    tamperState?: (state: string) => string;
    omitState?: boolean;
    errorParam?: string;
    code?: string;
  },
) {
  mockGoogleOAuthEndpoints(mockOptions);

  const initResponse = await authInstance.handler(
    new Request(`${APP_ORIGIN}/api/auth/sign-in/social`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: APP_ORIGIN,
      },
      body: JSON.stringify({
        provider: "google",
        callbackURL: callbackOverrides?.callbackURL ?? "/auth/redirect",
        newUserCallbackURL: "/auth/redirect",
        errorCallbackURL: callbackOverrides?.errorCallbackURL ?? "/login",
      }),
    }),
  );

  expect(initResponse.status).toBe(200);
  const initPayload = (await initResponse.json()) as { url?: string; redirect?: boolean };
  expect(initPayload.url).toBeTruthy();

  const authUrl = new URL(initPayload.url!);
  expect(authUrl.origin).toBe("https://accounts.google.com");
  expect(authUrl.searchParams.get("client_id")).toBe(GOOGLE_CLIENT_ID);
  expect(authUrl.searchParams.get("redirect_uri")).toBe(`${APP_ORIGIN}/api/auth/callback/google`);
  expect(authUrl.searchParams.get("prompt")).toBe("select_account");

  const rawState = authUrl.searchParams.get("state") ?? "";
  const state = callbackOverrides?.tamperState ? callbackOverrides.tamperState(rawState) : rawState;
  const callbackUrl = new URL(`${APP_ORIGIN}/api/auth/callback/google`);

  if (!callbackOverrides?.omitState && state) {
    callbackUrl.searchParams.set("state", state);
  }
  if (callbackOverrides?.errorParam) {
    callbackUrl.searchParams.set("error", callbackOverrides.errorParam);
  } else if (callbackOverrides?.code !== "") {
    callbackUrl.searchParams.set("code", callbackOverrides?.code ?? "valid-google-code");
  }

  const stateCookieHeader = cookiePairsFromResponse(initResponse);

  const callbackResponse = await authInstance.handler(
    new Request(callbackUrl.toString(), {
      method: "GET",
      headers: stateCookieHeader ? { cookie: stateCookieHeader } : undefined,
    }),
  );

  return { initResponse, callbackResponse, authUrl };
}

describe("Google OAuth authentication and security boundaries", () => {
  it("registers a new student via matching college primaryDomain and ignores privileged role claims", async () => {
    const college = await createCollege({ primaryDomain: "campus.edu", status: "ACTIVE" });
    const authInstance = createGoogleAuth();

    const { callbackResponse } = await runGoogleOAuthFlow(authInstance, {
      sub: "google-sub-domain-match",
      email: "  New.Student@CAMPUS.EDU ",
      name: "Meera Nair",
      extraClaims: { role: "SUPER_ADMIN", collegeId: "00000000-0000-4000-8000-000000000000" },
    });

    expect(callbackResponse.status).toBe(302);
    expect(callbackResponse.headers.get("location")).toBe("/auth/redirect");

    const cookie = cookiePairsFromResponse(callbackResponse);
    const session = await authInstance.api.getSession({
      headers: new Headers({ cookie }),
      query: { disableCookieCache: true },
    });
    expect(session?.user.email).toBe("new.student@campus.edu");

    const createdUser = await prisma.user.findUniqueOrThrow({
      where: { email: "new.student@campus.edu" },
      include: { accounts: true, studentProfile: true },
    });
    expect(createdUser.role).toBe("STUDENT");
    expect(createdUser.status).toBe("ACTIVE");
    expect(createdUser.collegeId).toBe(college.id);
    expect(createdUser.emailVerified).toBe(true);
    expect(createdUser.studentProfile?.collegeId).toBe(college.id);
    expect(createdUser.accounts).toHaveLength(1);
    expect(createdUser.accounts[0]?.providerId).toBe("google");
    expect(createdUser.accounts[0]?.accountId).toBe("google-sub-domain-match");

    const actor = await loadActorContext(createdUser.id);
    expect(actor).not.toBeNull();
    expect(resolvePostAuthRedirectPath(actor!)).toBe("/student");
    expect(() => assertStudentDashboard(actor!)).not.toThrow();
    expect(() => assertClubDashboard(actor!)).toThrow(ActorNotAuthorizedError);
    expect(() => assertCollegeDashboard(actor!)).toThrow(ActorNotAuthorizedError);
    expect(() => assertPlatformDashboard(actor!)).toThrow(ActorNotAuthorizedError);

    const auditEvents = await prisma.authAuditEvent.findMany({
      where: { userId: createdUser.id },
      orderBy: { createdAt: "asc" },
    });
    expect(auditEvents.map((item) => item.event)).toEqual(
      expect.arrayContaining(["REGISTERED", "LOGIN_SUCCEEDED"]),
    );
  });

  it("forces unmatched Google sign-ups through student onboarding and locks tenant assignment", async () => {
    const collegeA = await createCollege({ primaryDomain: "alpha.edu" });
    const collegeB = await createCollege({ primaryDomain: "beta.edu" });
    const suspendedCollege = await createCollege({ status: "SUSPENDED" });
    const authInstance = createGoogleAuth();

    const { callbackResponse } = await runGoogleOAuthFlow(authInstance, {
      sub: "google-sub-gmail",
      email: "public.student@gmail.com",
      name: "Aarav Mehta",
    });

    expect(callbackResponse.status).toBe(302);
    expect(callbackResponse.headers.get("location")).toContain("error=onboarding_required");
    // Database check constraint users_role_requires_college is preserved: no collegeId=null User exists.
    expect(await prisma.user.count({ where: { email: "public.student@gmail.com" } })).toBe(0);

    const onboardingToken = extractSetCookieValue(callbackResponse, GOOGLE_ONBOARDING_COOKIE_NAME);
    expect(onboardingToken).toBeTruthy();

    const pending = await getPendingGoogleOnboarding(onboardingToken);
    expect(pending).toMatchObject({
      sub: "google-sub-gmail",
      email: "public.student@gmail.com",
      name: "Aarav Mehta",
    });

    // Tampered onboarding tokens are rejected without touching the database.
    await expect(
      completePendingGoogleOnboarding({
        token: "tampered-invalid-onboarding-token-value",
        collegeId: collegeA.id,
      }),
    ).rejects.toBeInstanceOf(InvalidInputError);

    // Suspended colleges cannot be selected during onboarding, and failed attempts preserve the token.
    await expect(
      completePendingGoogleOnboarding({
        token: onboardingToken!,
        collegeId: suspendedCollege.id,
      }),
    ).rejects.toBeInstanceOf(InvalidInputError);

    // Privileged role parameters are ignored; assigning active college succeeds once.
    const completed = await completePendingGoogleOnboarding({
      token: onboardingToken!,
      collegeId: collegeA.id,
      role: "SUPER_ADMIN",
    });
    expect(completed.collegeId).toBe(collegeA.id);

    const createdUser = await prisma.user.findUniqueOrThrow({
      where: { id: completed.userId },
      include: { accounts: true, studentProfile: true },
    });
    expect(createdUser.role).toBe("STUDENT");
    expect(createdUser.collegeId).toBe(collegeA.id);
    expect(createdUser.studentProfile?.collegeId).toBe(collegeA.id);
    expect(createdUser.accounts[0]?.providerId).toBe("google");
    expect(createdUser.accounts[0]?.accountId).toBe("google-sub-gmail");

    // Token is strictly single-use: replaying it to switch colleges fails cleanly.
    expect(await getPendingGoogleOnboarding(onboardingToken)).toBeNull();
    await expect(
      completePendingGoogleOnboarding({
        token: onboardingToken!,
        collegeId: collegeB.id,
      }),
    ).rejects.toBeInstanceOf(InvalidInputError);

    const onboardedActor = await loadActorContext(completed.userId);
    expect(onboardedActor?.role).toBe("STUDENT");
    expect(onboardedActor?.collegeId).toBe(collegeA.id);
    expect(resolvePostAuthRedirectPath(onboardedActor!)).toBe("/student");
    expect(() => assertStudentDashboard(onboardedActor!)).not.toThrow();
    expect(() => assertPlatformDashboard(onboardedActor!)).toThrow(ActorNotAuthorizedError);

    // Issuing the post-onboarding session cookie produces a valid Better Auth session.
    const issued = await createOnboardingSessionCookie(authInstance, completed.userId, {
      email: completed.email,
      collegeId: completed.collegeId,
    });
    const issuedSession = await authInstance.api.getSession({
      headers: new Headers({
        cookie: `${issued.name}=${encodeURIComponent(issued.value)}`,
      }),
      query: { disableCookieCache: true },
    });
    expect(issuedSession?.user.email).toBe("public.student@gmail.com");

    // Subsequent Google logins sign directly in as the onboarded student without prompting again.
    const secondLogin = await runGoogleOAuthFlow(authInstance, {
      sub: "google-sub-gmail",
      email: "public.student@gmail.com",
      name: "Aarav Mehta",
    });
    expect(secondLogin.callbackResponse.status).toBe(302);
    expect(secondLogin.callbackResponse.headers.get("location")).toBe("/auth/redirect");
  });

  it("links verified existing users without creating duplicates and preserves each role redirect", async () => {
    const college = await createCollege({ primaryDomain: "inst.edu" });
    const authInstance = createGoogleAuth();

    const clubCreator = await createUser({ collegeId: college.id, role: "CLUB_ADMIN" });
    const club = await createClub({ collegeId: college.id, createdById: clubCreator.id });

    const student = await createUser({
      email: "existing.student@inst.edu",
      role: "STUDENT",
      collegeId: college.id,
      emailVerified: true,
    });
    const clubAdmin = await createUser({
      email: "existing.club@inst.edu",
      role: "CLUB_ADMIN",
      collegeId: college.id,
      emailVerified: true,
    });
    await prisma.clubMembership.create({
      data: {
        collegeId: college.id,
        clubId: club.id,
        userId: clubAdmin.id,
        role: "PRESIDENT",
        status: "ACTIVE",
      },
    });
    const collegeAdmin = await createUser({
      email: "existing.college@inst.edu",
      role: "COLLEGE_ADMIN",
      collegeId: college.id,
      emailVerified: true,
    });
    const superAdmin = await createUser({
      email: "existing.super@campuspulse.example",
      role: "SUPER_ADMIN",
      collegeId: null,
      emailVerified: true,
    });

    const cases = [
      { user: student, sub: "sub-student", expectedPath: "/student" },
      { user: clubAdmin, sub: "sub-club", expectedPath: "/club" },
      { user: collegeAdmin, sub: "sub-college", expectedPath: "/college" },
      { user: superAdmin, sub: "sub-super", expectedPath: "/platform" },
    ] as const;

    for (const entry of cases) {
      const beforeCount = await prisma.user.count();
      const { callbackResponse } = await runGoogleOAuthFlow(authInstance, {
        sub: entry.sub,
        email: entry.user.email,
        name: "Updated Name Attempt",
      });

      expect(callbackResponse.status).toBe(302);
      expect(callbackResponse.headers.get("location")).toBe("/auth/redirect");
      expect(await prisma.user.count()).toBe(beforeCount);

      const linkedAccount = await prisma.account.findFirstOrThrow({
        where: { userId: entry.user.id, providerId: "google" },
      });
      expect(linkedAccount.accountId).toBe(entry.sub);

      const actor = await loadActorContext(entry.user.id);
      expect(actor?.role).toBe(entry.user.role);
      expect(actor?.collegeId).toBe(entry.user.collegeId);
      expect(resolvePostAuthRedirectPath(actor!)).toBe(entry.expectedPath);
    }
  });

  it("blocks pre-account hijacking of unverified local accounts and supports explicit authenticated linking", async () => {
    const college = await createCollege();
    const victimEmail = "victim.gmail.user@gmail.com";
    const registered = await registerStudent({
      name: "Local Password Student",
      email: victimEmail,
      password: "CampusPulse!2026",
      collegeId: college.id,
    });

    const authInstance = createGoogleAuth();

    // 1. Pre-hijacking attack: implicit Google sign-in must NOT link to an unverified local account.
    const implicitAttempt = await runGoogleOAuthFlow(authInstance, {
      sub: "google-sub-victim",
      email: victimEmail.toUpperCase(),
      emailVerified: true,
    });

    expect(implicitAttempt.callbackResponse.status).toBe(302);
    expect(implicitAttempt.callbackResponse.headers.get("location")).toContain(
      "error=account_not_linked",
    );
    expect(await prisma.user.count({ where: { email: victimEmail } })).toBe(1);
    expect(
      await prisma.account.count({ where: { userId: registered.user.id, providerId: "google" } }),
    ).toBe(0);
    expect(await prisma.session.count({ where: { userId: registered.user.id } })).toBe(0);

    // 2. Legitimate explicit linking: user signs in with password, then calls /api/auth/link-social.
    const passwordSignIn = await signInWithPassword(victimEmail, "CampusPulse!2026");
    expect(passwordSignIn.status).toBe(200);
    const sessionCookie = cookiePairsFromResponse(passwordSignIn);
    expect(sessionCookie).toBeTruthy();

    mockGoogleOAuthEndpoints({
      sub: "google-sub-victim",
      email: victimEmail,
      emailVerified: true,
      name: "Legitimate Google Name",
    });

    const linkInit = await authInstance.handler(
      new Request(`${APP_ORIGIN}/api/auth/link-social`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: APP_ORIGIN,
          cookie: sessionCookie,
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/account",
          errorCallbackURL: "/account?error=link_failed",
        }),
      }),
    );
    expect(linkInit.status).toBe(200);
    const linkPayload = (await linkInit.json()) as { url?: string };
    expect(linkPayload.url).toBeTruthy();

    const linkAuthUrl = new URL(linkPayload.url!);
    const linkState = linkAuthUrl.searchParams.get("state") ?? "";
    const linkCallbackUrl = new URL(`${APP_ORIGIN}/api/auth/callback/google`);
    linkCallbackUrl.searchParams.set("state", linkState);
    linkCallbackUrl.searchParams.set("code", "valid-link-code");

    const linkCookies = [sessionCookie, cookiePairsFromResponse(linkInit)]
      .filter(Boolean)
      .join("; ");
    const linkCallbackRes = await authInstance.handler(
      new Request(linkCallbackUrl.toString(), {
        method: "GET",
        headers: { cookie: linkCookies },
      }),
    );
    expect(linkCallbackRes.status).toBe(302);
    expect(linkCallbackRes.headers.get("location")).toBe("/account");

    expect(await prisma.user.count({ where: { email: victimEmail } })).toBe(1);
    const linkedUser = await prisma.user.findUniqueOrThrow({
      where: { id: registered.user.id },
      include: { accounts: true },
    });
    expect(linkedUser.role).toBe("STUDENT");
    expect(linkedUser.collegeId).toBe(college.id);
    expect(
      linkedUser.accounts.filter((acc) => acc.providerId === "google").map((acc) => acc.accountId),
    ).toEqual(["google-sub-victim"]);

    // 3. Subsequent Google sign-in succeeds directly on the same user ID.
    const googleSignIn = await runGoogleOAuthFlow(authInstance, {
      sub: "google-sub-victim",
      email: victimEmail,
      emailVerified: true,
    });
    expect(googleSignIn.callbackResponse.status).toBe(302);
    expect(googleSignIn.callbackResponse.headers.get("location")).toBe("/auth/redirect");
    const googleCookie = cookiePairsFromResponse(googleSignIn.callbackResponse);
    const googleSession = await authInstance.api.getSession({
      headers: new Headers({ cookie: googleCookie }),
      query: { disableCookieCache: true },
    });
    expect(googleSession?.user.id).toBe(registered.user.id);

    // 4. Another user cannot link a Google sub already owned by victim.
    const otherUser = await registerStudent({
      name: "Other Student",
      email: "other.student@gmail.com",
      password: "CampusPulse!2026",
      collegeId: college.id,
    });
    const otherSignIn = await signInWithPassword(otherUser.user.email, "CampusPulse!2026");
    const otherSessionCookie = cookiePairsFromResponse(otherSignIn);

    mockGoogleOAuthEndpoints({
      sub: "google-sub-victim",
      email: victimEmail,
      emailVerified: true,
    });
    const hijackInit = await authInstance.handler(
      new Request(`${APP_ORIGIN}/api/auth/link-social`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: APP_ORIGIN,
          cookie: otherSessionCookie,
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/account",
          errorCallbackURL: "/account?error=link_failed",
        }),
      }),
    );
    expect(hijackInit.status).toBe(200);
    const hijackState = new URL(
      ((await hijackInit.json()) as { url: string }).url,
    ).searchParams.get("state");
    const hijackCb = new URL(`${APP_ORIGIN}/api/auth/callback/google`);
    hijackCb.searchParams.set("state", hijackState ?? "");
    hijackCb.searchParams.set("code", "valid-hijack-code");
    const hijackRes = await authInstance.handler(
      new Request(hijackCb.toString(), {
        method: "GET",
        headers: {
          cookie: [otherSessionCookie, cookiePairsFromResponse(hijackInit)]
            .filter(Boolean)
            .join("; "),
        },
      }),
    );
    expect(hijackRes.status).toBe(302);
    expect(hijackRes.headers.get("location")).toContain("error=");
    expect(
      await prisma.account.count({ where: { userId: otherUser.user.id, providerId: "google" } }),
    ).toBe(0);
  });

  it("blocks Google sign-in for disabled accounts and suspended college tenants", async () => {
    const activeCollege = await createCollege({ status: "ACTIVE" });
    const suspendedCollege = await createCollege({ status: "SUSPENDED" });

    const disabledUser = await createUser({
      email: "disabled.oauth@example.test",
      collegeId: activeCollege.id,
      status: "DISABLED",
      emailVerified: true,
    });
    const suspendedCollegeUser = await createUser({
      email: "suspended.college@example.test",
      collegeId: suspendedCollege.id,
      status: "ACTIVE",
      emailVerified: true,
    });

    const authInstance = createGoogleAuth();

    const disabledResult = await runGoogleOAuthFlow(authInstance, {
      sub: "sub-disabled",
      email: disabledUser.email,
    });
    expect(disabledResult.callbackResponse.status).toBe(302);
    expect(disabledResult.callbackResponse.headers.get("location")).toContain(
      "error=account_disabled",
    );
    expect(await prisma.session.count({ where: { userId: disabledUser.id } })).toBe(0);

    const collegeResult = await runGoogleOAuthFlow(authInstance, {
      sub: "sub-suspended-college",
      email: suspendedCollegeUser.email,
    });
    expect(collegeResult.callbackResponse.status).toBe(302);
    expect(collegeResult.callbackResponse.headers.get("location")).toContain(
      "error=college_inactive",
    );
    expect(await prisma.session.count({ where: { userId: suspendedCollegeUser.id } })).toBe(0);
  });

  it("rejects failed, cancelled, tampered-state, and unverified Google callbacks safely", async () => {
    const authInstance = createGoogleAuth();

    // Missing state
    const missingState = await authInstance.handler(
      new Request(`${APP_ORIGIN}/api/auth/callback/google?code=abc`),
    );
    expect(missingState.status).toBe(302);
    expect(missingState.headers.get("location")).toContain("/login");
    expect(missingState.headers.get("location")).toContain("error=state_not_found");

    // Provider error (user cancelled consent)
    const cancelled = await runGoogleOAuthFlow(
      authInstance,
      { sub: "unused", email: "unused@example.test" },
      { errorParam: "access_denied" },
    );
    expect(cancelled.callbackResponse.status).toBe(302);
    expect(cancelled.callbackResponse.headers.get("location")).toContain("/login");
    expect(cancelled.callbackResponse.headers.get("location")).toContain("error=access_denied");

    // Tampered state
    const tampered = await runGoogleOAuthFlow(
      authInstance,
      { sub: "unused", email: "unused@example.test" },
      { tamperState: () => "tampered-state-value" },
    );
    expect(tampered.callbackResponse.status).toBe(302);
    expect(tampered.callbackResponse.headers.get("location")).toContain("/login");

    // Google reports email_verified: false
    const unverifiedGoogle = await runGoogleOAuthFlow(authInstance, {
      sub: "sub-unverified-google",
      email: "unverified-claim@gmail.com",
      emailVerified: false,
    });
    expect(unverifiedGoogle.callbackResponse.status).toBe(302);
    expect(unverifiedGoogle.callbackResponse.headers.get("location")).toContain(
      "error=email_not_verified",
    );
    expect(await prisma.user.count({ where: { email: "unverified-claim@gmail.com" } })).toBe(0);

    // Token endpoint rejects invalid authorization code
    const badCode = await runGoogleOAuthFlow(
      authInstance,
      { tokenStatus: 400 },
      { code: "expired-code" },
    );
    expect(badCode.callbackResponse.status).toBe(302);
    expect(badCode.callbackResponse.headers.get("location")).toContain("error=invalid_code");
  });

  it("supports signOut revocation for Google sessions and fails closed on unconfigured route", async () => {
    const college = await createCollege({ primaryDomain: "logout.edu" });
    const authInstance = createGoogleAuth();

    const { callbackResponse } = await runGoogleOAuthFlow(authInstance, {
      sub: "sub-logout-test",
      email: "logout.student@logout.edu",
      name: "Logout Student",
    });

    const cookie = cookiePairsFromResponse(callbackResponse);
    const activeSession = await authInstance.api.getSession({
      headers: new Headers({ cookie }),
      query: { disableCookieCache: true },
    });
    expect(activeSession?.user.email).toBe("logout.student@logout.edu");
    expect(await prisma.session.count()).toBe(1);

    await authInstance.api.signOut({ headers: new Headers({ cookie }) });
    expect(
      await authInstance.api.getSession({
        headers: new Headers({ cookie }),
        query: { disableCookieCache: true },
      }),
    ).toBeNull();
    expect(await prisma.session.count()).toBe(0);

    // Public route guard returns clean 503 JSON when Google env vars are unset in test env.
    const routeRes = await authRoutePOST(
      new Request(`${APP_ORIGIN}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: APP_ORIGIN },
        body: JSON.stringify({ provider: "google" }),
      }),
    );
    expect(routeRes.status).toBe(503);
    expect(await routeRes.json()).toMatchObject({ code: "GOOGLE_NOT_CONFIGURED" });

    // GET callback guard redirects safely when unconfigured.
    const routeGetRes = await authRouteGET(
      new Request(`${APP_ORIGIN}/api/auth/callback/google?code=test&state=test`),
    );
    expect(routeGetRes.status).toBe(302);
    expect(routeGetRes.headers.get("location")).toContain("/login?error=google_not_configured");
    expect(college.id).toBeTruthy();
  });

  it("disables public credential sign-up and unused password mutation routes on Better Auth handler", async () => {
    const authInstance = createGoogleAuth();

    const signUpRes = await authInstance.handler(
      new Request(`${APP_ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: APP_ORIGIN },
        body: JSON.stringify({
          name: "Attacker",
          email: "attacker@example.test",
          password: "CampusPulse!2026",
        }),
      }),
    );
    expect(signUpRes.status).toBe(404);

    const resetRes = await authInstance.handler(
      new Request(`${APP_ORIGIN}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: APP_ORIGIN },
        body: JSON.stringify({ email: "attacker@example.test" }),
      }),
    );
    expect(resetRes.status).toBe(404);
  });

  it("emits exact production/local Google redirect URIs with account chooser and preserves password login", async () => {
    const prodOrigin = "https://campus-pulse-egdi.vercel.app";
    const prodAuth = createAuthInstance({
      baseURL: `${prodOrigin}/`,
      google: {
        clientId: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
      },
    });

    const prodInit = await prodAuth.handler(
      new Request(`${prodOrigin}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: prodOrigin },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/auth/redirect",
          errorCallbackURL: "/login",
        }),
      }),
    );
    expect(prodInit.status).toBe(200);
    const prodUrl = new URL(((await prodInit.json()) as { url: string }).url);
    expect(prodUrl.searchParams.get("redirect_uri")).toBe(
      "https://campus-pulse-egdi.vercel.app/api/auth/callback/google",
    );
    expect(prodUrl.searchParams.get("prompt")).toBe("select_account");

    // Verify canonical Vercel fallback corrects a stale *.vercel.app hostname in production.
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "campus-pulse-egdi.vercel.app");
    const driftedAuth = createAuthInstance({
      baseURL: "https://campuspulse-piyush-singh17200.vercel.app",
      google: {
        clientId: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
      },
    });
    const driftedInit = await driftedAuth.handler(
      new Request(`${prodOrigin}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: prodOrigin },
        body: JSON.stringify({ provider: "google", callbackURL: "/auth/redirect" }),
      }),
    );
    expect(driftedInit.status).toBe(200);
    const driftedUrl = new URL(((await driftedInit.json()) as { url: string }).url);
    expect(driftedUrl.searchParams.get("redirect_uri")).toBe(
      "https://campus-pulse-egdi.vercel.app/api/auth/callback/google",
    );
    expect(driftedUrl.searchParams.get("prompt")).toBe("select_account");

    // Email/password authentication continues working alongside Google OAuth.
    const college = await createCollege();
    const { user } = await registerStudent({
      name: "Password Student",
      email: "password.user@campus.test",
      password: "CampusPulse!2026",
      collegeId: college.id,
    });
    const passwordSignIn = await signInWithPassword(user.email, "CampusPulse!2026");
    expect(passwordSignIn.status).toBe(200);
  });

  it("provisions allowlisted SUPER_ADMIN_EMAILS as SUPER_ADMIN with strict /platform isolation", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "founder@campuspulse.test, ops@campuspulse.test");
    await createCollege({ primaryDomain: "campuspulse.test" });
    const authInstance = createGoogleAuth();

    const { callbackResponse } = await runGoogleOAuthFlow(authInstance, {
      sub: "google-sub-super-admin",
      email: "founder@campuspulse.test",
      name: "Platform Founder",
    });

    expect(callbackResponse.status).toBe(302);
    expect(callbackResponse.headers.get("location")).toBe("/auth/redirect");

    const createdUser = await prisma.user.findUniqueOrThrow({
      where: { email: "founder@campuspulse.test" },
      include: { accounts: true, studentProfile: true },
    });
    expect(createdUser.role).toBe("SUPER_ADMIN");
    expect(createdUser.collegeId).toBeNull();
    expect(createdUser.studentProfile).toBeNull();
    expect(createdUser.emailVerified).toBe(true);
    expect(createdUser.accounts[0]?.providerId).toBe("google");

    const actor = await loadActorContext(createdUser.id);
    expect(actor).not.toBeNull();
    expect(resolvePostAuthRedirectPath(actor!)).toBe("/platform");
    expect(() => assertPlatformDashboard(actor!)).not.toThrow();
    expect(() => assertCollegeDashboard(actor!)).toThrow(ActorNotAuthorizedError);
    expect(() => assertClubDashboard(actor!)).toThrow(ActorNotAuthorizedError);
    expect(() => assertStudentDashboard(actor!)).toThrow(ActorNotAuthorizedError);
  });
});
