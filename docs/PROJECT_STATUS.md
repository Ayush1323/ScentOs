# Project status — 2026-12-18

| Milestone | Status | Notes |
|---|---|---|
| M0 Environment & foundation | TESTED | Monorepo, CI workflow, embedded PostgreSQL, MQTT broker, Compose alternative, CLAUDE.md, 9 agents, 9 skills |
| M1 Authentication & organizations | TESTED | Including tenant isolation and RBAC e2e |
| M2 Universal device engine | TESTED | Contracts, adapters, command engine, simulator, MQTT |
| M3 Hardware discovery | **BLOCKED** | No physical machine or model information (BLOCKERS B1) |
| M4 Device management | TESTED (API) / EMULATOR-verified (app) | Pairing, details, control, diagnostics, transfer |
| M5 Groups & locations | TESTED | |
| M6 Schedules & automation | TESTED (schedules) / IMPLEMENTED (automation rules) | Drift correction added |
| M7 Fragrance & maintenance | TESTED | Sensor-only levels, ESTIMATED consumption |
| M8 Notifications & analytics | TESTED | Local notifications only; remote push not configured (B3) |
| M9 Additional integrations | IMPLEMENTED | HTTP binding, gateway, manufacturer adapter template; no real manufacturer (B1) |
| M10 Final verification | DONE locally | 125/125 tests, lint, typecheck and build green; Android APK built and running on the emulator; iOS blocked (B2) |

Running locally right now: PostgreSQL :55432, MQTT broker :1883, API :4000, simulator :4100, Metro :8081, and the Android emulator `scentos` with the dev build installed.
