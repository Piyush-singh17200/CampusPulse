# CampusPulse — Security and Privacy Report

## 1. Verified Security Controls

- **Authentication & Password Hashing:** Better Auth (`1.7.18`) with database-backed sessions (`sessions` table) and Argon2id hashing (`src/server/auth/password.ts`). Email/password raw signup is disabled (`disableSignUp: true`), forcing registration through `registerAction` (`role: "STUDENT"`).
- **Google OAuth Account-Linking Protection:** `requireLocalEmailVerified: true` prevents Google sign-in from linking to unverified local accounts (`src/server/auth/google-oauth.ts`).
- **Trusted Actor Reloading:** `getCurrentUser()` (`src/server/auth/session.ts`) + `loadActorContext()` (`src/server/auth/actor.ts`) re-read `role`, `collegeId`, `status`, and active `clubMemberships` from PostgreSQL on every request.
- **Role & Tenant Isolation:**
  - Route guards (`src/server/auth/page-guard.ts`) redirect mismatched roles and send inactive/suspended sessions to `/account-disabled`.
  - PostgreSQL composite foreign keys (`[id, collegeId]`) prevent cross-college links at the database constraint layer (`tests/db/relationships.test.ts` — 6/6 passing).
  - Roster management enforces last-manager and last-president protections server-side (`src/services/clubs.ts`, `tests/services/clubs.test.ts`).
- **CSRF, Rate Limiting & Headers:**
  - `assertSameOrigin()` protects Server Actions (`tests/auth/csrf.test.ts` — 4/4 passing).
  - Rate-limit keys use HMAC-SHA256 digests (`rate_limit_entries`), never raw IPs or emails (`tests/auth/rate-limit.test.ts` — 6/6 passing).
  - Live production headers verified on `https://campus-pulse-egdi.vercel.app/`: `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Referrer-Policy: strict-origin-when-cross-origin`, and per-request CSP `nonce` (`src/proxy.ts`).
- **Private Storage & QR Attendance:**
  - Unauthenticated requests to `/api/posters/*`, `/api/exports/*`, and `/api/calendar/*` return `401` (`tests/e2e/production-hardening.spec.ts` — 5/5 passing).
  - QR attendance tokens store only SHA-256 `tokenHash` and enforce single-use `usedAt` within `[startsAt - 2h, endsAt + 2h]`.

## 2. Residual Risks & Boundaries

- PostgreSQL Row-Level Security (RLS) is not enabled; tenant isolation relies on service scopes and composite foreign keys.
- Production `EMAIL_ENABLED=false` disables outbound verification/reset emails on the Hobby evaluation tier.
