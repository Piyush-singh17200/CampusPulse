import "server-only";

import { prismaAdapter } from "@better-auth/prisma-adapter";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";

import { buildGoogleCallbackUrl, resolveCanonicalOrigin } from "@/config/canonical-url";
import { env, isGoogleOAuthConfigured } from "@/config/env";
import { prisma } from "@/server/db/client";

import {
  assertActiveUserBeforeSessionCreate,
  finalizeGoogleUserAfterCreate,
  prepareGoogleUserBeforeCreate,
  recordOAuthSessionAfterCreate,
  validateGoogleUserInfo,
} from "./google-oauth";
import { hashPassword, verifyPassword } from "./password";

const appOrigin = new URL(env.NEXT_PUBLIC_APP_URL).origin;
const authOrigin = new URL(env.BETTER_AUTH_URL).origin;

export type AuthInstanceOverrides = {
  baseURL?: string;
  google?: {
    clientId: string;
    clientSecret: string;
    redirectURI?: string;
  } | null;
};

function resolveGoogleConfig(overrides?: AuthInstanceOverrides) {
  if (overrides && "google" in overrides) {
    return overrides.google ?? null;
  }

  if (isGoogleOAuthConfigured()) {
    return {
      clientId: env.GOOGLE_CLIENT_ID!,
      clientSecret: env.GOOGLE_CLIENT_SECRET!,
    };
  }

  return null;
}

export function createAuthInstance(overrides?: AuthInstanceOverrides) {
  const googleConfig = resolveGoogleConfig(overrides);
  const effectiveAuthOrigin = resolveCanonicalOrigin(overrides?.baseURL ?? authOrigin);
  const effectiveAppOrigin = overrides?.baseURL ? effectiveAuthOrigin : appOrigin;
  // Production cookies must always carry Secure, even if a deployment has not
  // yet corrected an HTTP base URL. Local/test HTTP remains usable outside
  // production. Production deployments must still use HTTPS end-to-end.
  const secureCookies =
    new URL(effectiveAuthOrigin).protocol === "https:" || process.env.NODE_ENV === "production";
  const googleRedirectUri =
    googleConfig?.redirectURI ?? buildGoogleCallbackUrl(effectiveAuthOrigin);

  return betterAuth({
    appName: "CampusPulse",
    baseURL: effectiveAuthOrigin,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: Array.from(new Set([effectiveAppOrigin, effectiveAuthOrigin])),
    database: prismaAdapter(prisma, {
      provider: "postgresql",
      transaction: true,
    }),
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "STUDENT",
          input: false,
        },
        status: {
          type: "string",
          required: false,
          defaultValue: "ACTIVE",
          input: false,
        },
        collegeId: {
          type: "string",
          required: false,
          input: false,
        },
      },
      validateUserInfo: (data, context) => validateGoogleUserInfo(data, context),
    },
    emailAndPassword: {
      enabled: true,
      // Registration is implemented by our validated server action so the role,
      // college, and student profile can never be supplied by the browser.
      disableSignUp: true,
      requireEmailVerification: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
    },
    ...(googleConfig
      ? {
          socialProviders: {
            google: {
              clientId: googleConfig.clientId,
              clientSecret: googleConfig.clientSecret,
              redirectURI: googleRedirectUri,
              prompt: "select_account",
              disableSignUp: false,
              disableImplicitSignUp: false,
              overrideUserInfoOnSignIn: false,
              mapProfileToUser(profile) {
                const email = profile.email.trim().toLowerCase();
                const fallbackName = email.split("@")[0] || "Student";
                const rawName = (profile.name || profile.given_name || fallbackName).trim();
                const safeName = (rawName.length >= 2 ? rawName : fallbackName).slice(0, 160);

                return {
                  name: safeName,
                  email,
                  image: profile.picture?.trim() ? profile.picture.trim().slice(0, 500) : undefined,
                  emailVerified: Boolean(profile.email_verified),
                };
              },
            },
          },
        }
      : {}),
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
        disableImplicitLinking: false,
        // Google verifies email ownership (`email_verified === true` enforced in
        // `validateGoogleUserInfo`). Because outbound email verification is disabled
        // (`EMAIL_ENABLED=false`), local email/password accounts start with
        // `emailVerified=false`; trusted Google sign-in may link to them safely.
        requireLocalEmailVerified: false,
        allowDifferentEmails: false,
        updateUserInfoOnLink: false,
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: false,
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => prepareGoogleUserBeforeCreate(user),
          after: async (user, context) => finalizeGoogleUserAfterCreate(user, context),
        },
      },
      session: {
        create: {
          before: async (session) => assertActiveUserBeforeSessionCreate(session),
          after: async (session, context) => recordOAuthSessionAfterCreate(session, context),
        },
      },
    },
    onAPIError: {
      errorURL: "/login",
    },
    disabledPaths: [
      "/sign-up/email",
      "/forget-password",
      "/request-password-reset",
      "/reset-password",
      "/change-password",
      "/set-password",
      "/change-email",
      "/delete-user",
      "/update-user",
      "/send-verification-email",
      "/verify-email",
    ],
    advanced: {
      database: {
        // The auth tables use PostgreSQL UUID primary keys.
        generateId: "uuid",
      },
      useSecureCookies: secureCookies,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: secureCookies,
        path: "/",
      },
      ipAddress: {
        ipAddressHeaders: ["x-forwarded-for", "x-real-ip", "cf-connecting-ip"],
      },
      disableCSRFCheck: false,
    },
    // The application uses a PostgreSQL-backed limiter for auth HTTP routes and
    // server actions. Better Auth's in-memory limiter is intentionally off.
    rateLimit: {
      enabled: false,
    },
    // nextCookies must be the last plugin so Server Action cookie mutations are
    // applied to the outgoing response.
    plugins: [nextCookies()],
  });
}

export const auth = createAuthInstance();
