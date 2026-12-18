# Implementation tracker

Statuses: NOT_STARTED · IN_PROGRESS · BLOCKED · IMPLEMENTED · TESTED · VERIFIED
**TESTED** means automated tests ran against real services (PostgreSQL, broker, simulated devices). **VERIFIED** requires physical hardware and has not been reached by anything that depends on it.

| Module | Backend | Mobile UI | Evidence |
|---|---|---|---|
| M0 Monorepo, CI, infra (embedded PG, broker, compose) | TESTED | — | `pnpm build/lint/typecheck/test` green; `.github/workflows/ci.yml` |
| Shared contracts, capability model, SPP/1 protocol, schedule engine | TESTED | — | device-core: 25 tests |
| A. Auth (register, login, verify email (dev mailbox), forgot/reset, refresh rotation, logout, change password, lockout) | TESTED | EMULATOR-verified (sign in) | auth.e2e: 11 tests; emulator screenshots 01–03 |
| Organizations, invitations, roles, permissions, location scope, ownership transfer | TESTED | IMPLEMENTED | tenancy-rbac.e2e: 11 tests |
| B. Dashboard (real recorded data, simulated count) | TESTED | EMULATOR-verified | operations.e2e overview test; screenshot 03 |
| C. Discovery & pairing (QR, serial + claim code, network, BLE scan/inspect, duplicate, unsupported, wrong code, transfer, removal) | TESTED | IMPLEMENTED | devices-commands.e2e pairing tests; BLE: code only (no phone) |
| D/E. Devices & control panel (capability-only controls, lifecycle display) | TESTED | EMULATOR-verified + component-tested | e2e lifecycle tests; screenshots 04–06 (command confirmed by device) |
| Command engine (idempotency, duplicate collapse, retry, timeout, queue, expiry, cancel, broker down) | TESTED | — | devices-commands.e2e (19 tests) |
| F. Schedules (one-time/daily/weekly, multi-slot, overnight, holiday, override, templates, duplicate, conflicts, timezone, DST, device-side, history, drift correction) | TESTED | IMPLEMENTED | groups-schedules.e2e (9) + device-core schedule tests |
| G. Groups & bulk control (per-device outcome, partial failure) | TESTED | IMPLEMENTED | groups-schedules.e2e |
| H. Locations (hierarchy, dashboards, scope) | TESTED | IMPLEMENTED | groups-schedules.e2e, tenancy-rbac.e2e |
| I. Fragrance & liquid (types, refills, cartridges, sensor-only levels, ESTIMATED consumption) | TESTED | IMPLEMENTED | operations.e2e, devices-commands.e2e (no-sensor test) |
| J. Notifications (in-app history, read/unread, prefs, realtime, local notifications) | TESTED | IMPLEMENTED | operations.e2e; remote push: BLOCKED (B3) |
| K. Analytics & reports (uptime, operating time, schedules, errors, maintenance, fragrance; CSV/PDF) | TESTED | IMPLEMENTED | operations.e2e export tests; API unit tests |
| L. Team (invite, accept, roles, grants, revoke, activity, ownership transfer) | TESTED | IMPLEMENTED | tenancy-rbac.e2e |
| M. Maintenance (plans, reminders, records, fault codes, troubleshooting, support requests, warranty, firmware policy) | TESTED | IMPLEMENTED | operations.e2e, devices-commands.e2e |
| N. Settings (profile, org, theme light/dark, notification prefs, security, privacy, logs, API URL) | TESTED (API) | IMPLEMENTED | — |
| Automation rules | IMPLEMENTED | IMPLEMENTED | API compiled; no dedicated e2e yet |
| Realtime (socket.io, tenant-checked) | TESTED | IMPLEMENTED | operations.e2e realtime test |
| Simulator + QA panel | TESTED | — | simulator: 7 tests; e2e uses it throughout |
| Adapters: MQTT, simulator, gateway, HTTP, BLE-remote | TESTED | — | device-adapters: 8 tests |
| Mobile offline mode (persisted cache, offline banner, controls disabled) | IMPLEMENTED | IMPLEMENTED | not exercised on a device |
| M3 Physical hardware adapter | BLOCKED | BLOCKED | docs/BLOCKERS.md B1 |
| iOS build | — | BLOCKED | B2 (no Xcode) |
