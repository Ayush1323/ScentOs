# ScentOS — Universal Scent Management Platform

Manage, schedule and monitor scent diffusers from different manufacturers in one mobile app. It is built for homes, hotels, offices, retail and restaurants.

- **Mobile app:** Expo SDK 58 / React Native 0.88 (Android and iOS), with Bluetooth, QR and network pairing, plus offline reading.
- **Backend:** NestJS modular monolith, PostgreSQL 17, a local MQTT broker with per-device auth and ACLs, and socket.io for realtime updates.
- **Universal device engine:** normalized contracts, capability-driven controls, and a reliable command lifecycle (success only on device confirmation).
- **Device simulator:** with a QA panel. Everything simulated is labelled **SIMULATED**.

> **Hardware status:** no physical scent machine has been integrated yet. All supported models are simulators. See [docs/HARDWARE_COMPATIBILITY.md](docs/HARDWARE_COMPATIBILITY.md) and [docs/BLOCKERS.md](docs/BLOCKERS.md).

## Quick start
```bash
pnpm install
node infrastructure/scripts/setup.mjs   # generate .env (local secrets)
pnpm dev                                # Postgres + migrate + seed + broker + API + simulator + Metro
```
- API: http://localhost:4000/api/v1 — Swagger at http://localhost:4000/api/docs
- Simulator: http://localhost:4100
- Demo login: `owner@demo.scentos.local` / `DemoPass123!` (demo data)

Android dev build: `pnpm android:build`, then install `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

Full instructions (prerequisites, emulator, physical phone, iOS, pairing, troubleshooting): **[docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md)**.

## Scripts
| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm dev:stack` / `pnpm dev:infra` | Whole stack / without mobile / only Postgres + broker |
| `pnpm dev:api` `dev:broker` `dev:simulator` `dev:mobile` | Start an individual service |
| `pnpm db:start` `db:migrate` `db:seed` `db:reset` | Database lifecycle |
| `pnpm test` / `pnpm test:e2e` | All tests / API full-system tests |
| `pnpm lint` `typecheck` `build` | Quality gates |
| `pnpm android:build` | Android debug APK |

## Repository
```
apps/        api · broker · simulator · mobile
packages/    shared-types · validation · device-core · device-adapters · database · config
hardware/    discovery logs · protocol notes · device profiles · hardware test records
infrastructure/  scripts (dev, postgres, setup, tests) · docker · mqtt · postgres
docs/        ARCHITECTURE · PROJECT_STATUS · IMPLEMENTATION_TRACKER · TEST_REPORT · BLOCKERS · HARDWARE_COMPATIBILITY · LOCAL_SETUP · decisions/ · hardware/
.claude/     agents/ (9 specialists) · skills/ (9 workflows)   — symlinked as agents/ and skills/
```

Engineering rules: [CLAUDE.md](CLAUDE.md) · Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
