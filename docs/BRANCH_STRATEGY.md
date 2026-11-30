# CampusPulse — Branch & Pull Request Strategy

## 1. Branch Model

- **`main`**: Production-ready branch. Every commit pushed or merged to `main` triggers automatic Vercel deployment. **Protected — no direct commits.**
- **Task branches**: Short-lived branches created from `main` for every issue, feature, or fix. Deleted after merge.

## 2. Branch Naming Convention

Use the format:

```text
<type>/<member-or-area>-<short-kebab-description>
```

### Allowed `<type>` prefixes

- `feat/` — New feature or enhancement
- `fix/` — Bug fix
- `sec/` — Security hardening or auth/permission fix
- `db/` — Prisma schema or migration change
- `test/` — Unit, integration, or E2E test additions
- `docs/` — Documentation updates
- `ci/` — GitHub Actions or tooling updates

### Examples by Team Member

- Member 1 (Lead/Integration): `ci/lead-pr-verification-workflow`, `feat/lead-health-metrics`
- Member 2 (Frontend/UX): `feat/fe-student-filter-bar`, `fix/fe-register-select-caret`
- Member 3 (Backend/DB): `feat/be-event-capacity-badge`, `db/be-add-department-index`
- Member 4 (Auth/Security/QA): `sec/auth-session-revocation-test`, `test/e2e-qr-checkin-flow`

## 3. Pull Request Review Matrix

| Files Touched                                         | Required Reviewers             |
| :---------------------------------------------------- | :----------------------------- |
| UI / Components / Docs                                | Any 1 teammate                 |
| `src/services/*` / `actions.ts`                       | Member 3 + Member 1            |
| `prisma/schema.prisma` / `migrations/*`               | Member 3 + Member 1 + Member 4 |
| `src/server/auth/*` / `authorization.ts` / `proxy.ts` | Member 4 + Member 1            |

## 4. Commit Message Convention

Follow Conventional Commits:

- `feat(scope): short imperative summary`
- `fix(scope): short imperative summary`
- `sec(scope): short imperative summary`
- `docs(scope): short imperative summary`
- `test(scope): short imperative summary`
- `ci(scope): short imperative summary`
