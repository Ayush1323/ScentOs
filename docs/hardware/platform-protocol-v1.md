# ScentOS Platform Protocol v1 (SPP/1)

SPP/1 is the platform's **own** open device protocol over MQTT. The simulator implements it, and gateways or custom firmware may implement it. **No third-party scent machine is assumed to speak SPP/1.** Real manufacturers are integrated through their own documented protocols via manufacturer adapters.

Reference implementation: `packages/device-core/src/protocol.ts` (topics, decoding, validation, ACL) and `apps/simulator/src/device.ts`.

## Topics (`{serial}` = `[A-Za-z0-9_-]{3,64}`)

| Topic | Direction | Payload |
|---|---|---|
| `scent/v1/{serial}/cmd` | server → device | `{ id, action, params, issuedAt, expiresAt }` (QoS 1) |
| `scent/v1/{serial}/ack` | device → server | `{ id, at }` (sent on receipt) |
| `scent/v1/{serial}/result` | device → server | `{ id, success, error?: {code,message}, state?, at }` |
| `scent/v1/{serial}/state` | device → server | retained partial status (`power`, `intensity`, `mode`, `paused`, `fan`, `errorCode`, `firmwareVersion`, …) |
| `scent/v1/{serial}/telemetry` | device → server | `{ at, metrics: {key: number\|string\|boolean}, source }` |
| `scent/v1/{serial}/event` | device → server | `{ kind: 'error'\|'error_cleared'\|'schedule_applied', code?, message?, at }` |
| `scent/v1/{serial}/availability` | device → server | retained `online` / `offline`; the device sets `offline` as its MQTT Last Will |

## Rules
- Devices **must de-duplicate** on command `id`. A redelivered or retried id replays the stored result and is never re-executed.
- Commands past `expiresAt` are rejected with `EXPIRED`. Unsupported actions are rejected with `UNSUPPORTED_CAPABILITY`.
- Server-side, `SUCCEEDED` is recorded only on a `result` with `success: true`.
- Payloads are capped at 16 KB. Invalid JSON, metric keys or ranges are rejected and counted in diagnostics.
- Simulated devices can never report `MEASURED` data; the server forces `SIMULATED`.

## Authentication & ACL
Each provisioned device has its own MQTT username and password (stored as a scrypt hash). A device may publish only its own uplink channels and subscribe only to its own `cmd` topic. A gateway's ACL also covers its child serials. The API connects with a service account limited to `scent/v1/#`.

## Actions
`power.set {on}`, `intensity.set {level}`, `mode.set {mode}`, `pause`, `resume`, `workDuration.set {seconds}`, `interval.set {seconds}`, `fan.set {on}`, `schedule.set {timezone, slots[]}`, `schedule.clear`, `config.reset`, `device.restart`, `diagnostics.run`. Each action requires the matching declared capability (`packages/device-core/src/capabilities.ts`).
