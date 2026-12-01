# CampusPulse — Remaining Limitations & Blockers

1. **Authenticated Production Writes Not Executed:**
   - Per safety rules, no production database writes, migrations (`20261201140441_add_waitlist_status`, `20261201145215_add_club_management_audit_actions`), or authenticated mutations were executed against `neondb` / `https://campus-pulse-egdi.vercel.app/`.
   - **Action Required Before Deploying `audit/complete-platform-hardening`:** Explicit user approval to commit/PR/merge and run the 2 new Prisma migrations against production `neondb`.
2. **Outbound Email Delivery (`EMAIL_ENABLED=false`):**
   - Disabled in the Vercel Hobby evaluation tier; password-reset and verification emails are not dispatched in production.
3. **Full Lighthouse CLI Audit:**
   - Direct browser `PerformanceNavigationTiming` and `PerformanceObserver` Core Web Vitals (`TTFB`, `FCP`, `LCP`, `CLS`) were measured; full Lighthouse CLI category scoring (`Performance`, `Accessibility`, `Best Practices`, `SEO`) was not executed.
4. **PostgreSQL Row-Level Security (RLS):**
   - Not enabled; isolation is enforced via server-side `collegeId` scopes and PostgreSQL composite foreign keys.
5. **Uncommitted Branch State:**
   - All changes on `audit/complete-platform-hardening` remain uncommitted locally awaiting user review and approval.
