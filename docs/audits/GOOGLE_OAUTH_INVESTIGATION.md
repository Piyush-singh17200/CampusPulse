# Google OAuth Investigation & Resolution Report

## 1. Symptom

Signing in with Google using a Gmail address that already had a CampusPulse account displayed:
`"An account with this email already exists, but its email is not yet verified for automatic Google sign-in. Sign in with your email and password instead."` (mapped from `?error=account_not_linked` in `src/app/(auth)/login/page.tsx`).

## 2. Root Cause Analysis

Inspected `node_modules/better-auth/dist/oauth2/link-account.mjs` (`handleOAuthUserInfo`, lines 168–177) for `better-auth@1.7.18`:

1. When an OAuth user's email matches an existing `User` row without a matching `(providerId, accountId)` row in `Account`, Better Auth checks:
   `!opts.selectedUser && ((!isTrustedProvider && !userInfo.emailVerified) || (requireLocalEmailVerified && !dbUser.user.emailVerified) || accountLinking?.enabled === false || accountLinking?.disableImplicitLinking === true)`.
2. In `src/server/auth/registration.ts`, `registerStudent()` creates local email/password accounts with `emailVerified: false`. Because outbound email verification is disabled (`EMAIL_ENABLED=false` and `/verify-email` is listed in `disabledPaths` in `src/server/auth/auth.ts`), local accounts remain `emailVerified: false`.
3. `src/server/auth/auth.ts` previously set `requireLocalEmailVerified: true` and omitted `trustedProviders`. Consequently, Better Auth returned `error: "account not linked"` for every existing email/password user attempting Google sign-in.

## 3. Security-Preserving Fix

1. **`src/server/auth/auth.ts`:**
   - Added `trustedProviders: ["google"]` under `account.accountLinking`.
   - Set `requireLocalEmailVerified: false` while retaining `allowDifferentEmails: false` and `updateUserInfoOnLink: false` so `user.id`, `name`, `role`, `collegeId`, memberships, and permissions are preserved.
   - Better Auth's `handleOAuthUserInfo` automatically sets `emailVerified: true` on the existing user once Google's verified email links.
2. **`src/server/auth/google-oauth.ts` (`validateGoogleUserInfo`):**
   - Continues to reject `data.user.emailVerified !== true` with `email_not_verified`, disabled/deleted users with `account_disabled`, and inactive colleges with `college_inactive`.
   - Added a check during `data.source.action === "link-account"`: if the existing user already has a `google` `Account` with a different `accountId` (`sub`), reject with `account_not_linked`.
3. **`src/app/(auth)/login/page.tsx`:**
   - Updated the `account_not_linked` user message to accurately describe profile-linking rejection without blaming local email verification.

## 4. Verification (`tests/auth/google-oauth.test.ts`)

All **9/9** tests in `tests/auth/google-oauth.test.ts` passed (`25.00s` targeted run, and included in `304/304` `npm test`):

- Domain-matched new Google registration -> `STUDENT` + `StudentProfile`, ignores privileged claims.
- Unmatched-domain Google sign-up -> `/onboarding` single-use verification token flow.
- Existing verified users across `STUDENT`, `CLUB_ADMIN`, `COLLEGE_ADMIN`, `SUPER_ADMIN` -> preserves role/college/redirect, zero duplicates.
- Existing unverified email/password student (`registerStudent`) -> links Google account, sets `emailVerified: true`, preserves `user.id`, `role`, `collegeId`, and password login, while rejecting a different Google `sub` claiming the same email.
- Disabled user & suspended college blocking, tampered state / cancelled / `email_verified: false` rejection, sign-out revocation, disabled credential sign-up/reset routes, and production Vercel redirect URI validation.
