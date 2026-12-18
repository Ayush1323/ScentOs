---
name: run-tests
description: How to run every test layer locally and record results.
---
Prereq: PostgreSQL running (`pnpm db:start` or `pnpm dev:infra`).
- All: `pnpm test` (unit + e2e per package, sequential)
- API e2e only: `pnpm test:e2e` (real broker child process + simulated devices + scent_test DB)
- Device core: `pnpm --filter @scent/device-core test` · adapters: `--filter @scent/device-adapters` · simulator: `--filter @scent/simulator`
- Mobile components: `pnpm --filter @scent/mobile test`
- Gates: `pnpm lint && pnpm typecheck && pnpm build`
Record pass/fail counts, date and any skipped/blocked scenario (e.g. physical hardware) in docs/TEST_REPORT.md.
