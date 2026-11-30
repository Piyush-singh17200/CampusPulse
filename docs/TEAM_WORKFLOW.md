# CampusPulse — Four-Member Team Workflow

This document defines how our four-person team collaborates on **CampusPulse** (`https://github.com/Piyush-singh17200/CampusPulse`) without breaking `main` or creating avoidable merge conflicts.

## 1. Team Structure

- **Member 1 — Project Lead & Integration:** Architecture, shared configs (`next.config.ts`, `src/proxy.ts`, `src/config/*`), PR coordination, and final merges to `main`.
- **Member 2 — Frontend & UX:** UI primitives (`src/components/*`), React forms & client components (`src/features/**/components/*`), portal pages, and responsive Tailwind CSS.
- **Member 3 — Backend & Database:** Prisma schema/migrations (`prisma/*`), services (`src/services/*`), Server Actions (`src/features/dashboards/actions.ts`), and dashboard queries.
- **Member 4 — Auth, Security, Testing & DevOps:** Better Auth & Google OAuth (`src/server/auth/*`), RBAC/QR/S3 security, Vitest & Playwright suites (`tests/*`), and GitHub Actions CI.

## 2. Daily Collaboration Cycle

1. **Sync `main` first:**
   ```bash
   git checkout main
   git pull origin main
   ```
2. **Create a task branch** following [BRANCH_STRATEGY.md](./BRANCH_STRATEGY.md).
3. **Keep PRs small and single-purpose:** One feature or bug fix per PR (ideally under ~300 lines changed).
4. **Coordinate on shared hubs:** Before editing `prisma/schema.prisma`, `src/features/dashboards/actions.ts`, or `src/server/dashboards/queries.ts`, post in the team channel so two members do not rewrite the same file simultaneously.
5. **Run verification locally:** `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm test`, and `npm run build`.
6. **Open a Pull Request** targeting `main` using `.github/pull_request_template.md`.
7. **Wait for CI + Peer Review:**
   - GitHub Actions CI (`ci.yml`) must be green.
   - At least **1 teammate review** (plus **Member 1** or **Member 4** review on protected/security/schema files).
8. **Squash and Merge** into `main`, then delete the merged feature branch.

## 3. Merge Conflict Prevention Rules

- **Never push directly to `main`.** Direct pushes bypass CI and risk breaking the automatic Vercel production deployment.
- **Rebase or merge `main` into your branch** before requesting review if `main` has moved ahead.
- **Do not run `npm run format` across unrelated files**—only format files you edited (`npx prettier --write <your-files>`).
