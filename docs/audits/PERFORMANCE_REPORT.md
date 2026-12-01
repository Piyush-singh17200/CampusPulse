# CampusPulse — Performance Report

Measured via headless Chromium (`1440×900`) `PerformanceNavigationTiming` and `PerformanceObserver` (`largest-contentful-paint`, `layout-shift`) on both the local production server (`http://localhost:3000`) and public production (`https://campus-pulse-egdi.vercel.app/`).

## 1. Core Web Vitals Measurements

| Target URL                                   | HTTP  | TTFB (ms) | FCP (ms) | LCP (ms) |   CLS    | Overflow |
| :------------------------------------------- | :---: | :-------: | :------: | :------: | :------: | :------: |
| `http://localhost:3000/`                     | `200` |   `537`   |  `1652`  |  `1652`  |   `0`    | `false`  |
| `http://localhost:3000/login`                | `200` |   `27`    |  `392`   |  `392`   |   `0`    | `false`  |
| `http://localhost:3000/register`             | `200` |   `243`   |  `664`   |  `664`   |   `0`    | `false`  |
| `https://campus-pulse-egdi.vercel.app/`      | `200` |   `133`   |  `6348`  |  `6348`  |   `0`    | `false`  |
| `https://campus-pulse-egdi.vercel.app/login` | `200` |   `87`    |  `2808`  |  `2808`  | `0.0001` | `false`  |

## 2. Assessment vs. Targets

- **Local Production Build (`http://localhost:3000`):**
  - **LCP:** `392 ms – 1652 ms` (**Meets `< 2500 ms` target**).
  - **CLS:** `0` across all measured routes (**Meets `< 0.1` target**).
  - **Responsive Overflow:** `false` (`scrollWidth <= innerWidth`).
- **Live Production (`https://campus-pulse-egdi.vercel.app/`):**
  - **TTFB:** `87 ms – 133 ms` (fast edge/SSR initial response).
  - **CLS:** `0 – 0.0001` (**Meets `< 0.1` target**).
  - **LCP:** `2808 ms` (`/login`) and `6348 ms` (`/`) on cold client asset fetch from India to Vercel `iad1`.
  - **Database Health Latency (`/api/health`):** `2326 ms` (cross-region Vercel `iad1` → Neon `ap-southeast-1` cold/pooler round-trip).
- **Note:** Automated Lighthouse CLI scoring (`90+`) was not run; real browser Core Web Vitals (`TTFB`, `FCP`, `LCP`, `CLS`) were measured directly above.
