# Google OAuth Investigation & Security Remediation Report

## 1. Symptom & Security Review

Previously, signing in with Google using a Gmail address that already had an unverified local email/password account displayed `"An account with this email already exists, but its email is not yet verified for automatic Google sign-in..."` (`?error=account_not_linked`).

During the security gate review, relaxing `requireLocalEmailVerified` to `false` was identified as a **pre-account hijacking risk**: if an attacker registers `victim@gmail.com` with a password (`emailVerified: false`, since `EMAIL_ENABLED=false`) and the victim later signs in with Google, implicit linking would bind the victim's Google identity to the attacker's password-accessible account.

## 2. Final Security-Hardened Architecture

1. **`src/server/auth/auth.ts`:**
   - Restored `requireLocalEmailVerified: true` alongside `trustedProviders: ["google"]`, `allowDifferentEmails: false`, and `updateUserInfoOnLink: false`.
   - **Verified local accounts (`emailVerified: true`):** Automatically link Google on sign-in while preserving `user.id`, `role`, `collegeId`, and memberships.
   - **Unverified local accounts (`emailVerified: false`):** Implicit Google linking is **blocked** (`error=account_not_linked`), preventing pre-account hijacking.
2. **Explicit Authenticated Linking Flow (`src/features/auth/components/link-google-button.tsx`, `src/app/account/page.tsx`):**
   - Legitimate existing email/password users sign in with their password, open `/account`, and click **Link Google account** (`authClient.linkSocial({ provider: "google", callbackURL: "/account" })`).
   - Better Auth enforces an active authenticated session (`sensitiveSessionMiddleware`), matching email (`allowDifferentEmails: false`), and no existing conflicting Google link (`SOCIAL_ACCOUNT_ALREADY_LINKED`).
3. **`src/server/auth/google-oauth.ts` (`validateGoogleUserInfo`):**
   - Rejects `emailVerified !== true`, disabled/deleted users (`account_disabled`), inactive colleges (`college_inactive`), and conflicting Google `accountId` (`sub`) links.
4. **Consequence When `EMAIL_ENABLED=false`:**
   - Self-service email verification and SMTP password reset emails are disabled. Users who forgot their password on an unverified local account must use College Admin / Platform Admin account assistance or enable `EMAIL_ENABLED=true` with verified SMTP rather than bypassing email ownership verification.

## 3. Verification (`tests/auth/google-oauth.test.ts`)

- **Pre-account hijacking blocked:** Unverified local `registerStudent` account refuses implicit Google linking (`error=account_not_linked`), creating 0 Google accounts and 0 sessions.
- **Explicit linking verified:** Password-authenticated user links Google via `POST /api/auth/link-social`, preserves `user.id`, `role`, and `collegeId`, and subsequent Google sign-in succeeds.
- **Cross-user theft blocked:** Attempting to link a Google `sub` already owned by another user fails cleanly.
- Included in full `npm test` pass (**38/38 files, 304/304 tests**).
