# Contributing to CampusPulse

Thank you for contributing to **CampusPulse**. Because CampusPulse is deployed to production on Vercel and Neon PostgreSQL, all changes must follow our branch, security, and verification workflow.

## 1. Local Setup

1. **Node.js:** Use Node `24.13.0` (see `.nvmrc`, minimum `>=20.19.0`).
2. **Install dependencies:**
   ```bash
   npm ci
   ```
3. **Environment variables:**
   Copy `.env.example` to `.env.local` and configure local-only values:
   ```bash
   cp .env.example .env.local
   ```
   - Never copy production `DATABASE_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`, or `S3_SECRET_ACCESS_KEY` into tracked files.
   - Start the isolated local PostgreSQL container for development and tests:
     ```bash
     docker compose up -d
     ```
4. **Prisma client & migrations (local DB only):**
   ```bash
   npm run db:generate
   npm run db:migrate
   ```
5. **Run dev server:**
   ```bash
   npm run dev
   ```

## 2. Team Roles & Ownership

| Member       | Focus Area                            | Primary Directories                                                                                |
| :----------- | :------------------------------------ | :------------------------------------------------------------------------------------------------- |
| **Member 1** | Project Lead & Full-Stack Integration | `next.config.ts`, `src/proxy.ts`, `src/config/*`, `src/app/layout.tsx`, `src/app/api/health/*`     |
| **Member 2** | Frontend & User Experience            | `src/components/*`, `src/features/**/components/*`, `src/app/**/page.tsx`, `src/app/globals.css`   |
| **Member 3** | Backend, Database & Events            | `prisma/*`, `src/server/db/*`, `src/services/*`, `src/features/dashboards/actions.ts`              |
| **Member 4** | Auth, Security, Testing & DevOps      | `src/server/auth/*`, `src/server/storage/*`, `src/lib/attendance-token.ts`, `tests/*`, `.github/*` |

## 3. Protected Files (Require Project Lead + Area Owner Review)

Do **not** modify these files casually without coordinating with the team:

- `prisma/schema.prisma` and `prisma/migrations/**` (database schema changes affect all environments)
- `src/server/auth/**` and `src/services/authorization.ts` (session, OAuth, and RBAC security)
- `src/config/env.ts` and `.env.example` (startup validation and environment contracts)
- `next.config.ts`, `src/proxy.ts`, and `.github/workflows/**` (CSP, security headers, and CI)
- `src/features/dashboards/actions.ts` and `src/server/dashboards/queries.ts` (high-churn shared hubs)

## 4. Required Local Checks Before Opening a PR

Run all verified `package.json` checks locally before pushing:

```bash
npm run lint
npm run typecheck
npm run format:check
npm test
npm run build
```

## 5. Security Rules

- Never commit `.env`, `.env.local`, `*.pem`, API keys, tokens, or local credential files.
- Never weaken authentication, `requireDashboardRole`, `assertSameOrigin`, or tenant `collegeId` checks.
- Never run `prisma migrate reset`, `db:seed`, or destructive scripts against production.
