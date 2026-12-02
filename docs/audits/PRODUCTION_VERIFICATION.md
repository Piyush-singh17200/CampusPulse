# Production Verification Report (Read-Only)

**Target:** `https://campus-pulse-egdi.vercel.app/`  
**Deployed Commit on `main`:** `2483341f8433f06ec469f36c324fdea9a8a7cd93`  
**Vercel Serving Region (`x-vercel-id`):** `bom1::sin1` (Singapore functions co-located with Neon `ap-southeast-1`)  
**Policy:** Strictly read-only unauthenticated HTTP `GET` checks after non-destructive `prisma migrate deploy` on `neondb`.

## 1. Production Neon Migration Verification

- **Applied Migrations:**
  - `20261201140441_add_waitlist_status` (`ALTER TYPE "RegistrationStatus" ADD VALUE 'WAITLISTED';`)
  - `20261201145215_add_club_management_audit_actions` (`ALTER TYPE "AuditAction" ADD VALUE ...`)
- **Post-Deploy `npx prisma migrate status`:** `10 migrations found in prisma/migrations`, **`Database schema is up to date!`**

## 2. Live 10-Sample Read-Only Endpoint & Latency Check

| Endpoint               | HTTP  | Cold (ms) | Warm Min (ms) | p50 (ms) | p95 (ms) | Security Headers / Cache                       |
| :--------------------- | :---: | :-------: | :-----------: | :------: | :------: | :--------------------------------------------- |
| `GET /`                | `200` |  `1266`   |     `676`     |  `728`   |  `1266`  | `CSP=True`, `XFO=DENY`, `HSTS=True`            |
| `GET /login`           | `200` |   `319`   |     `265`     |  `297`   |  `359`   | `CSP=True`, `XFO=DENY`, `HSTS=True`            |
| `GET /api/health`      | `200` |   `177`   |     `158`     |  `177`   |  `191`   | `XFO=DENY`, `HSTS=True`, `no-store`            |
| `GET /api/portal/sync` | `401` |   `155`   |     `126`     |  `143`   |  `370`   | `XFO=DENY`, `HSTS=True`, `no-store, max-age=0` |

- **`/api/health` JSON:** `{"status":"ok","checks":{"database":{"status":"ok","latencyMs":2}}}` (improved from `226 ms` on `iad1` to **`2 ms`** on `sin1`).
- **Protected Routes (`/student`, `/club`, `/college`, `/platform`):** All returned **`307` → `/login`** with zero `500` errors.
