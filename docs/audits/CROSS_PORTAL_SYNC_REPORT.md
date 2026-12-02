# Cross-Portal Synchronization Report

## 1. Architecture Evaluated & Selected

Evaluated SSE, WebSockets, `BroadcastChannel`-only, and database-backed cursor polling. Because CampusPulse runs on Vercel Serverless + Neon PostgreSQL without paid WebSocket brokers, `DashboardShell` (`src/components/dashboard/dashboard-shell.tsx`) now uses **database-backed state-version polling (`GET /api/portal/sync`)** combined with immediate focus/visibility/online triggers and same-origin `BroadcastChannel("campuspulse-portal-sync")`:

- **`GET /api/portal/sync` (`src/app/api/portal/sync/route.ts`):**
  - Enforces `getCurrentUser()`, returns `401` when unauthenticated, and sets `Cache-Control: no-store, max-age=0`.
  - Queries only the latest `AuditLog` timestamp/ID scoped strictly to `user.collegeId` (or platform-wide for `SUPER_ADMIN`) plus the user's unread `Notification` cursor.
  - `DashboardShell` polls every **5s** (`5_000ms`), checks immediately on `visibilitychange`, `window.focus`, `window.online`, and `BroadcastChannel`, and **only triggers `router.refresh()` when `version` advances** (skipping while a modal dialog is open or an input is focused).

## 2. Multi-Context E2E Verification (`tests/e2e/cross-portal-sync.spec.ts`)

Executed with **3 independent Playwright `BrowserContext`s** (Club Admin, College Admin, Student — zero shared cookies or `BroadcastChannel`), with no manual `page.reload()`:

| Cross-Portal Transition                                                                         | Measured Latency (latest run) |
| :---------------------------------------------------------------------------------------------- | :---------------------------: |
| Club Admin submits event -> College Admin (`/college/approvals`) sees pending event             |         **`2308 ms`**         |
| College Admin approves -> Student (`/student/discover`) sees published event                    |         **`5104 ms`**         |
| Student registers -> Club Admin (`/club/events/[id]`) sees updated count + Student notification |         **`799 ms`**          |

- **Result:** **PASS** (`18.5s` total E2E test duration).
