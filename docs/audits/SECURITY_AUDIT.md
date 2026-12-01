# CampusPulse — Security Audit

## 1. Security Controls Verified

- **Authentication & Google OAuth:**
  - Public credential sign-up (`/sign-up/email`) and unused password reset/change endpoints are disabled on Better Auth (`404` verified in `tests/auth/google-oauth.test.ts`).
  - `validateGoogleUserInfo()` enforces `emailVerified === true`, `providerId === "google"`, active user status, active college status, and rejects linking if an account already has a different Google `sub`.
  - `prepareGoogleUserBeforeCreate()` forces `role: "STUDENT"` and `status: "ACTIVE"`, ignoring any privileged claims in OAuth tokens.
- **Authorization & Tenant Isolation:**
  - Server-side `loadActorContext()` reloads role, college, and active club memberships from PostgreSQL (`tests/auth/authorization.test.ts` 4/4).
  - Cross-college saves, registrations, attendance scans, club profile updates, and user status changes are rejected (`tests/services/dashboard-student.test.ts`, `dashboard-admin.test.ts`).
- **HTTP Security Headers & CSP:**
  - Verified on both `http://localhost:3000` (`production-hardening.spec.ts`) and `https://campus-pulse-egdi.vercel.app/`: `Content-Security-Policy` with per-request nonce, `X-Frame-Options: DENY`, `Strict-Transport-Security`.
- **Rate Limiting & Private Endpoints:**
  - PostgreSQL-backed HMAC-keyed rate limiting (`tests/auth/rate-limit.test.ts` 6/6) and `401` enforcement on unauthenticated `/api/exports/*`, `/api/calendar/*`, and `/api/posters/*` (`production-hardening.spec.ts`).
- **Static & Dependency Hygiene:**
  - `npm run typecheck`, `npm run lint`, and `npm run format:check` all pass with zero errors.
