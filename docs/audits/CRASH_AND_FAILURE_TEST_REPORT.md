# Crash & Failure Recovery Test Report

## 1. Failure-Mode Coverage Verified

All failure and recovery assertions below passed in the latest `npm test` (**38/38 files, 304/304 tests**) and Playwright E2E (**7/7 tests**) runs:

| Failure / Edge Scenario                                                                  | Verification Source                                                   | Observed Result                                                            |
| :--------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------- |
| Unreachable database (`127.0.0.1:1`)                                                     | `tests/db/client.test.ts` (12 tests)                                  | **PASS** — Fails safely without leaking DB credentials                     |
| Invalid / tampered OAuth state, `access_denied`, `email_verified: false`, bad token code | `tests/auth/google-oauth.test.ts` (9 tests)                           | **PASS** — Redirects safely to `/login?error=...`, 0 orphan users/sessions |
| Unconfigured Google OAuth env vars                                                       | `tests/auth/google-oauth.test.ts`                                     | **PASS** — POST returns `503 GOOGLE_NOT_CONFIGURED`, GET redirects cleanly |
| Concurrent rate-limit attempts & window expiry                                           | `tests/auth/rate-limit.test.ts` (6 tests)                             | **PASS** — Atomic PostgreSQL limiter fails closed at limit                 |
| Invalid UUIDs, missing records, invalid attendance transitions                           | `tests/services/dashboard-student.test.ts`, `dashboard-admin.test.ts` | **PASS** — Safe domain errors (`InvalidInputError`), no raw Prisma leaks   |
| Last-president / last-manager club removal                                               | `tests/services/clubs.test.ts`                                        | **PASS** — Server-enforced rejection preserving club governance            |
| Unauthenticated private exports, calendars, posters                                      | `tests/e2e/production-hardening.spec.ts`                              | **PASS** — Returns `401`                                                   |
| Attendance export rate limit exhaustion                                                  | `tests/e2e/production-hardening.spec.ts`                              | **PASS** — Rate-limited and audited end to end                             |
