# CampusPulse — Cross-Portal Workflow Report

All cross-portal workflows communicate through PostgreSQL (`Prisma 7`) and `src/services/*` with server-side authorization and audit logging.

| Workflow                                                                        | Portals Involved                                                                                     | Verification Method                                                        |         Result         |
| :------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- | :--------------------: |
| **Club Application → Rejection → Resubmission → Approval → Student Visibility** | Student (`/student/clubs`) ↔ College Admin (`/college/approvals`) ↔ Club Admin (`/club/members`)     | `tests/e2e/club-workflows.spec.ts` + `tests/services/clubs.test.ts`        | **PASS** (`19.0s` E2E) |
| **Club Roster Role Promotion & Last-President Guard**                           | Club Admin (`/club/members`)                                                                         | `tests/e2e/club-workflows.spec.ts` + `tests/services/clubs.test.ts`        |        **PASS**        |
| **Event Capacity → Waitlist → Cancellation → Auto-Promotion & Notification**    | Student (`/student/events/[eventId]`, `/student/registrations`) ↔ Club Admin (`/club/registrations`) | `tests/e2e/waitlist.spec.ts` + `tests/services/registrations.test.ts`      | **PASS** (`15.9s` E2E) |
| **Event Creation → Submission (`PENDING_APPROVAL`) → College Approval**         | Club Admin (`/club/events/create`) ↔ College Admin (`/college/approvals`)                            | `tests/auth/create-event-action.test.ts` + `tests/services/events.test.ts` |        **PASS**        |
| **Attendance Export, Rate Limiting & Audit Logging**                            | Club Admin (`/club/attendance`, `/api/exports/club/attendance`)                                      | `tests/e2e/production-hardening.spec.ts`                                   |  **PASS** (`5/5` E2E)  |

## Cleanup Verification

- Both `club-workflows.spec.ts` and `waitlist.spec.ts` clean up temporary test records cleanly; the full 304-test Vitest suite passes sequentially against `campuspulse_test`.
