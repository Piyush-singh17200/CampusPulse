# CampusPulse — End-to-End Performance & Interaction Latency Optimization Report

**Branch:** `audit/complete-platform-hardening`  
**Local Runtime Verified:** `http://localhost:3000` (`npm run build && npm run start`) + PostgreSQL (`127.0.0.1:5434`)  
**Vercel Region Config (`vercel.json`):** `["sin1"]` (aligned with Neon PostgreSQL `ap-southeast-1`)

## 1. Root Causes Identified

1. **Redundant `prisma.college.findUnique` on Every Portal Layout Render:**
   - `StudentLayout`, `ClubLayout`, and `CollegeLayout` each called `requireDashboardRole(...)` (which already joined `college` in `loadActorContext()`) and then ran a **second** sequential `prisma.college.findUnique` query for `name` and `shortName` on every route transition.
2. **Sequential `logoutAction()` DB Waterfalls:**
   - `logoutAction()` (`src/features/auth/actions.ts`) awaited `getCurrentUser()`, then awaited `recordAuthAuditEvent()`, and then awaited `auth.api.signOut()` sequentially.
3. **Mount-Time `/api/portal/sync` Contention & Missing Visual Pending Feedback:**
   - `DashboardShell` (`src/components/dashboard/dashboard-shell.tsx`) fired `/api/portal/sync` immediately at `0ms` on mount (competing with initial hydration), had no immediate visual pending state on sidebar `<Link>` clicks, and `/account` lacked `loading.tsx`.
4. **Database Indexes & Prisma Pooling:**
   - Verified `prisma/schema.prisma` already includes composite indexes for `(collegeId, status, startsAt)`, `(collegeId, createdAt)`, `(collegeId, userId, readAt)`, `(collegeId, eventId, status)`, and `(userId, expiresAt)`. No schema migration was required.
   - Verified `src/server/db/factory.ts` uses `PrismaPg` with pooled connections, `keepAlive: true`, and `-c timezone=UTC` set at connection startup.

## 2. Optimizations Implemented

1. **Layout Query Elimination (`src/server/auth/types.ts`, `src/server/auth/actor.ts`, `src/app/{student,club,college}/layout.tsx`):**
   - Extended `loadActorContext()`'s existing `college` `select` to include `name` and `shortName` and removed the duplicate `prisma.college.findUnique` query from all three college-scoped layouts.
2. **Concurrent Sign-Out (`src/features/auth/actions.ts`):**
   - Parallelized `recordAuthAuditEvent()` and `auth.api.signOut()` via `Promise.allSettled()`.
3. **Instant Sidebar Feedback, `/account` Skeleton & Deferred Sync Baseline (`src/components/dashboard/dashboard-shell.tsx`, `src/app/account/loading.tsx`):**
   - Added immediate pending highlight + spinner (`pendingHrefAtPath` state) on sidebar `<Link>` clicks, added `src/app/account/loading.tsx`, and deferred the initial `/api/portal/sync` baseline cursor fetch by `1.5s` so initial navigation/hydration is uncontended.

## 3. Before vs. After Click-to-Render Latency (`http://localhost:3000`)

Measured with headless Chromium (`bench-latency.mjs`) across all four roles:

| Interaction / Route                             |    Before (ms)    |    After (ms)     |     Delta     |
| :---------------------------------------------- | :---------------: | :---------------: | :-----------: |
| `GET /login` (cold)                             |      `1405`       |      `1157`       |    `-18%`     |
| Login submit → `/account` (student, cold)       |      `1460`       |       `974`       |    `-33%`     |
| Login submit → `/account` (club admin, warm)    |       `371`       |       `224`       |    `-40%`     |
| Login submit → `/account` (college admin, warm) |       `349`       |       `214`       |    `-39%`     |
| Click `Discover events` (`/student/discover`)   |       `489`       |       `212`       |  **`-57%`**   |
| Click `Clubs` (`/student/clubs`)                |       `186`       |       `92`        |  **`-51%`**   |
| Navigate `/college/approvals`                   |       `442`       |       `273`       |  **`-38%`**   |
| Navigate `/club/events`                         |       `263`       |       `247`       |     `-6%`     |
| Sign out → `/login` (student / club / college)  | `290 / 407 / 423` | `241 / 371 / 343` | `-9% to -19%` |
| Full 5-suite Playwright E2E run (9 tests)       |      `2.1m`       |      `1.5m`       |  **`-29%`**   |

## 4. Final Verification Gate

- **`npm run typecheck`:** **PASS** (`0` errors)
- **`npm run lint`:** **PASS** (`0` errors, `0` warnings)
- **`npm run format:check`:** **PASS**
- **`npm run build`:** **PASS** (`45/45` static + dynamic routes)
- **`npm test` (Vitest):** **PASS** (**38/38** files, **306/306** tests in `149.14s`)
- **Playwright E2E (5 suites):** **PASS** (**9/9** tests in `1.5m`)
