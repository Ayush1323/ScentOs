# Architecture

```
 Mobile app (Expo SDK 58, RN 0.88)                        QA browser
   │ REST /api/v1 (JWT, X-Organization-Id)                    │
   │ socket.io /realtime (JWT + org membership)               ▼
   ▼                                              Simulator control panel :4100
 API — NestJS 11 modular monolith :4000  ◀───── dev-only provisioning (x-simulator-key)
   ├─ auth · users · organizations · locations · devices · device-groups
   ├─ device-commands (CommandEngine) · iot (IotService) · schedules (SchedulerService)
   ├─ fragrance · maintenance · notifications · analytics · automation · audit · integrations
   │  Prisma 6                      │ MQTT (service account)
   ▼                                ▼
 PostgreSQL 17 :55432        MQTT broker :1883 (Aedes; auth + SPP/1 ACL from PostgreSQL)
                                    ▲
                    SIMULATED devices / gateways (apps/simulator) — future: real gateways & SPP/1 firmware
```

## Key decisions
- **Modular monolith.** One deployable with feature folders and no microservices (ADR-001).
- **Local-first infrastructure** without Docker or Homebrew: embedded PostgreSQL binaries plus a Node MQTT broker. Docker Compose with Mosquitto is provided as the alternative (ADR-002).
- **Universal device abstraction** (`packages/device-core`):
  - normalized contracts (`DeviceIdentity`, `DeviceCapabilities`, `DeviceStatus`, `DeviceTelemetry`, `DeviceCommand`, `CommandResult`, `DeviceSchedule`, `DeviceConnection`, `ManufacturerProfile`);
  - a `DeviceAdapter` interface (`discover / connect / disconnect / getCapabilities / getStatus / executeCommand / configureSchedule / getDiagnostics / onEvent`);
  - capability-driven validation and UI (`controlsFor`).
- **Adapters** (`packages/device-adapters`): SPP/1-MQTT, Simulator, Gateway (child reachability), SPP/1-HTTP (LAN), BLE-remote (refuses remote control without a gateway), plus a manufacturer template. They are registered by `adapterId` in an `AdapterRegistry`, and one MQTT connection serves all SPP/1 aliases.
- **Command engine.** States are PENDING → QUEUED → SENT → ACKNOWLEDGED → SUCCEEDED / FAILED / TIMED_OUT / CANCELLED, with guarded atomic transitions (`updateMany where status in …`).
  - Idempotency uses a unique `(deviceId, idempotencyKey)`.
  - Duplicate in-flight commands are collapsed.
  - Retries reuse the same command ID, and devices de-duplicate on it.
  - Commands time out if the device never acknowledges or never returns a result, and queued commands expire.
  - Offline devices get their commands queued and flushed when they come back online.
- **Scheduler.** State-based and serialized: each tick resolves the desired state per device with the pure `resolveDesiredState` (OVERRIDE > HOLIDAY > NORMAL, IANA timezones, DST-safe, overnight slots) and issues commands only on change. Device-side schedules are validated against firmware limits and pushed as `schedule.set`.
- **Security.**
  - Passwords are hashed with scrypt, with lockout after repeated failures.
  - Access JWTs last 15 minutes; refresh tokens rotate, and reuse revokes the whole token family.
  - RBAC and location-scoped access are enforced server-side.
  - Cross-tenant requests return 404.
  - Rate limiting (throttler) applies.
  - Integration secrets are encrypted with AES-256-GCM.
  - Audit logs redact secrets.
  - Each device has its own MQTT credentials and ACL.
  - Helmet headers are set, and dev endpoints return 404 in production.
- **Honesty invariants.** The mobile app never displays success before a device result. Data is flagged `simulated`. Liquid level comes only from a declared sensor. Consumption is labelled ESTIMATED.

## Data model
See `packages/database/prisma/schema.prisma`. Tenant-owned tables carry `organizationId` plus an index. A factory registry (`ProvisionedDevice`) holds the claim-code hash and per-device MQTT credentials. A `Device` row exists only once the device is claimed by an organization.

## Mobile
Expo Router with route groups `(auth)` and `(app)/(tabs)`, gated by `Stack.Protected`.
- **Navigation:** five tabs — Home, Devices, Schedules, Alerts, More.
- **State:** Zustand for the session and preferences; TanStack Query for server state, persisted to SQLite (`expo-sqlite/kv-store`) for offline reading.
- **Credentials:** the refresh token is kept in SecureStore.
- **Realtime:** socket.io pushes invalidate the query cache.
- **Bluetooth:** scan, identify and read-only GATT inspection via `react-native-ble-plx`, available in the development build only.
