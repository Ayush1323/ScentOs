# Test report — 2026-12-18

Environment: macOS 15.4.1 (Intel x86_64, 6 cores, 16 GB), Node 26.14, embedded PostgreSQL 17, Aedes MQTT broker, Android emulator (API 35, x86_64, Hypervisor.framework).

**Evidence levels:**
- **E2E** — automated test against the real API, PostgreSQL, the MQTT broker (with auth and ACLs) and simulated devices. No mocks in the device path.
- **UNIT** — pure logic.
- **COMPONENT** — React Native component tests (jest-expo); native modules are stubbed.
- **EMULATOR** — manually driven on the Android emulator against the live local stack.
- **HARDWARE** — a physical scent machine. **None performed** (see BLOCKERS B1).

## Automated suites (all passing)

| Suite | Tests | Result |
|---|---|---|
| `@scent/api` e2e: auth, tenancy-rbac, devices-commands, groups-schedules, operations | 60 | ✅ pass |
| `@scent/api` unit (intervals, CSV safety, group summary, redaction) | 7 | ✅ pass |
| `@scent/device-core` (capabilities, lifecycle, SPP/1 protocol and ACL, schedule engine and DST) | 25 | ✅ pass |
| `@scent/device-adapters` (MQTT, simulator, gateway, HTTP, BLE-remote, registry) | 8 | ✅ pass |
| `@scent/simulator` (ack/dedup, unsupported/expired, drop/fail, device schedules, LWT, gateway children) | 7 | ✅ pass |
| `@scent/validation` | 4 | ✅ pass |
| `@scent/database` (scrypt, AES-GCM tamper detection, claim codes) | 3 | ✅ pass |
| `@scent/mobile` components (lifecycle display, SIMULATED tag, no invented liquid level, stepper, states, pairing errors) | 11 | ✅ pass |
| **Total** | **125** | **✅ 125 / 125** |

Gates: `pnpm lint` ✅ · `pnpm typecheck` ✅ · `pnpm build` ✅ · `expo export` (Android bundle) ✅ · Gradle `assembleDebug` ✅ (47 min 35 s on the first build).

## Required scenarios

| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | Registration and login | PASS | E2E auth; EMULATOR sign-in (02/03 screenshots) |
| 2 | Invalid credentials | PASS | E2E: generic 401, no enumeration, lockout after 5 failures |
| 3 | Expired session | PASS | E2E: expired and forged JWT → 401; refresh rotation and reuse detection |
| 4 | Role permission restrictions | PASS | E2E tenancy-rbac (staff, manager, grants, revoke, ownership transfer) |
| 5 | Cross-tenant access | PASS | E2E: 404 on device, status, diagnostics, fragrance, location, commands and refills; 403 for a foreign org header |
| 6 | Device discovery | PASS (network/MQTT) · NOT RUN (BLE) | E2E network discovery; BLE scan code typechecked, no phone with a radio |
| 7 | Bluetooth disabled | IMPLEMENTED, not executed | `BleService.ensureBleReady` POWERED_OFF path; no physical phone |
| 8 | Bluetooth permission denied | IMPLEMENTED, not executed | `requestBlePermissions` PERMISSION_DENIED path; no physical phone |
| 9 | Device unavailable | PASS | E2E offline → QUEUED; adapter HTTP unreachable → FAILED/OFFLINE |
| 10 | Incorrect pairing | PASS | E2E PAIRING_FAILED, DEVICE_NOT_FOUND, QR_UNRECOGNISED; COMPONENT error mapping |
| 11 | Duplicate registration | PASS | E2E ALREADY_REGISTERED (same org and cross-tenant) |
| 12 | Unsupported device model | PASS | E2E 422 UNSUPPORTED_MODEL; capability-gated commands |
| 13 | Device disconnect | PASS | E2E abrupt drop → broker last will → OFFLINE + notification |
| 14 | Device reconnect | PASS | E2E queued command delivered after reconnect |
| 15 | Command timeout | PASS | E2E retries with the same ID (2 attempts) → TIMED_OUT NO_ACKNOWLEDGEMENT; queue expiry |
| 16 | Duplicate command | PASS | E2E idempotency key + in-flight collapse; simulator de-duplicates on command ID |
| 17 | Command acknowledgement | PASS | E2E SENT → ACKNOWLEDGED → SUCCEEDED; EMULATOR lifecycle UI (06 screenshot) |
| 18 | Partial group-command failure | PASS | E2E PARTIAL_FAILURE with per-device results (UNSUPPORTED, FAILED) |
| 19 | Schedule creation | PASS | E2E create, conflict 409, self-overlap, invalid timezone, duplicate |
| 20 | Overnight schedules | PASS | UNIT overnight slots across midnight and weekdays; E2E creation |
| 21 | Timezone changes | PASS | E2E PATCH timezone → re-evaluated; UNIT DST spring-forward gap |
| 22 | Device-side schedule limitations | PASS | E2E DEVICE_SCHEDULE_LIMIT (slots, overnight), unsupported model, push to firmware + clear |
| 23 | No liquid sensor | PASS | E2E: level never recorded for SIM-BASIC even if a metric arrives; COMPONENT |
| 24 | MQTT broker unavailable | PASS | E2E: broker stopped → FAILED BROKER_UNAVAILABLE, health false, auto-reconnect |
| 25 | Gateway offline | PASS | E2E: children marked OFFLINE, commands queued, delivered on return |
| 26 | Invalid telemetry | PASS | UNIT decoder rejections; E2E counted in diagnostics |
| 27 | Maintenance recording | PASS | E2E records, plan advance, future-date rejection, reminders once per window |
| 28 | Notification history | PASS | E2E read/unread/read-all and preferences honoured |
| 29 | CSV/PDF export | PASS | E2E CSV (with formula-injection guard) and six PDF reports (`%PDF` header) |
| 30 | Offline mobile operation | IMPLEMENTED, not executed | Persisted query cache, offline banner, controls disabled; not exercised with networking cut on the emulator |

Additional checks: schedule **drift correction** (device rebooted and lost its scheduled state) — E2E plus live verification; realtime socket.io isolation — E2E; refresh-token reuse revoking the family — E2E.

## Defects found and fixed during verification
1. Organization `:id` route shadowed `/organizations/members`. Fixed by route ordering.
2. Scheduler ticks requested during a running tick were dropped. They are now queued (found by e2e).
3. **Scheduler did not correct drift** after a simulator restart (found on the emulator dashboard). Added drift correction plus an e2e test.
4. Devices tab pre-selected "Online" when opened without a filter (found on the emulator). Fixed.
5. Gateways were counted and displayed as "Inactive/Off" though they have no power control. Now shown as not applicable and excluded from active/inactive counts.
6. Simulator stale MQTT client could resurrect a device after an abrupt drop. Fixed.
7. Unhandled rejection in realtime status emission during shutdown. Made safe.

## Not tested / blocked
- **Physical hardware:** none available (B1). No model is HARDWARE_TESTED or VERIFIED.
- **Physical phone (BLE, camera QR scan, push):** not connected (B5). QR pairing was verified through the API (`/devices/pair` with a QR payload) and the camera screen is compiled into the APK, but the camera was not exercised.
- **iOS:** not built; no Xcode (B2).
- **Mobile end-to-end automation** (Maestro/Detox): not set up. The emulator flows above were driven manually via adb.
- `pnpm audit`: not reviewed in this pass (CI runs it in report-only mode).

Screenshots: [docs/testing/evidence/](testing/evidence/)
