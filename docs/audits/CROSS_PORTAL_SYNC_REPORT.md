# Cross-Portal Synchronization Report

## 1. Architecture

All four authenticated portals (`src/app/student/layout.tsx`, `src/app/club/layout.tsx`, `src/app/college/layout.tsx`, `src/app/platform/layout.tsx`) share `DashboardShell` (`src/components/dashboard/dashboard-shell.tsx`).

## 2. Improvements Implemented

Updated `src/components/dashboard/dashboard-shell.tsx` (lines 156–209):

- **Idle Polling:** Reduced polling interval from `30s` (`45s` throttle) to **`20s`** (`20_000ms`), calling `router.refresh()` for fresh server-rendered data.
- **Immediate Focus/Visibility/Reconnect Sync:** Added listeners for `visibilitychange`, `window.focus`, and `window.online` with a **`2s`** (`2_000ms`) debounce so switching between portal tabs refreshes immediately without waiting for the polling timer.
- **Same-Origin Tab Broadcast:** Added `BroadcastChannel("campuspulse-portal-sync")` listener (`1.5s` debounce) for cross-tab refresh signaling without exposing PII or adding server websocket overhead.
- **Non-Intrusive Guards Preserved:** Sync skips whenever `document.visibilityState !== "visible"`, `!navigator.onLine`, a `[role="dialog"]` / `[aria-modal="true"]` is open, or focus is inside `input`, `textarea`, `select`, or `[contenteditable='true']`.

## 3. Verified Cross-Portal Workflows

- **Club Application & Roster (`tests/e2e/club-workflows.spec.ts`):** **PASS** (`24.6s`) — Student application -> College rejection -> Student resubmission -> College approval -> Club officer promotion -> Student visibility.
- **Event Waitlist & Auto-Promotion (`tests/e2e/waitlist.spec.ts`):** **PASS** (`15.7s`) — Event capacity full -> Waitlist join -> First student cancellation -> Automatic promotion + notification.
