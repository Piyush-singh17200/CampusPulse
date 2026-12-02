# CampusPulse — Performance Report

## 1. Repeated 10-Sample HTTP Latency Measurements

Measured across 10 sequential requests per endpoint on both the local production build (`http://localhost:3000`) and live Vercel production (`https://campus-pulse-egdi.vercel.app/`):

| Environment & Endpoint                            | HTTP  | Cold (ms) | Warm Min (ms) | Median p50 (ms) | p95 (ms) |
| :------------------------------------------------ | :---: | :-------: | :-----------: | :-------------: | :------: |
| `http://localhost:3000/`                          | `200` |  `1320`   |     `321`     |      `336`      |  `1320`  |
| `http://localhost:3000/login`                     | `200` |   `157`   |     `106`     |      `117`      |  `157`   |
| `http://localhost:3000/api/health`                | `200` |   `489`   |     `40`      |      `41`       |  `489`   |
| `https://campus-pulse-egdi.vercel.app/`           | `200` |  `4014`   |     `797`     |      `983`      |  `5994`  |
| `https://campus-pulse-egdi.vercel.app/login`      | `200` |   `942`   |     `451`     |      `586`      |  `942`   |
| `https://campus-pulse-egdi.vercel.app/api/health` | `200` |  `3563`   |     `538`     |      `568`      |  `3563`  |

## 2. Bottleneck Analysis

- **Outlier Explanation:** Earlier single-sample spikes (`10296 ms` on `/login`, `3744 ms` on `/api/health`) were cold serverless + Neon compute wake-up + cross-region (`iad1` -> `ap-southeast-1`) round-trips. Warm p50 on production is `586 ms` (`/login`), `568 ms` (`/api/health`), and `983 ms` (`/`).
- **Dashboard Polling Optimization:** Replaced unconditional `router.refresh()` polling with `GET /api/portal/sync` lightweight cursor checks so full RSC re-renders only execute when tenant state changes.
- **Note:** Automated Lighthouse CLI (`90+`) was not executed in this run; real HTTP latency distributions and Playwright UI responsiveness (`production-hardening.spec.ts`) were measured directly.
