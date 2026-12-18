# Hardware compatibility

Verification ladder: DOCUMENTED → IMPLEMENTED → SIMULATOR_TESTED → HARDWARE_TESTED → VERIFIED (or BLOCKED).
**Simulator testing never counts as hardware testing.**

## Real machines

| Manufacturer / model | Connectivity | Protocol source | Status | Reason |
|---|---|---|---|---|
| *(the physical machine for this project)* | unknown | none available | **BLOCKED** | No machine, model name, label, vendor app or manufacturer documentation has been provided. The development PC's Bluetooth sees no paired peripheral (see hardware/discovery/2026-12-18-development-pc.md). |

No real manufacturer or model is claimed as supported. The BLE identification registry (`BLE_IDENTIFICATION_RULES`) is intentionally empty.

## Simulated machines (SPP/1, development & QA only)

| Model | Capabilities | Status |
|---|---|---|
| SCENTOS-SIM / SIM-AURA-PRO | power, intensity 1–10, modes MANUAL/AUTO, pause/resume, work duration, interval, fan, on-device schedules (4 slots, overnight), **simulated** liquid sensor, restart, reset, diagnostics | SIMULATOR_TESTED |
| SCENTOS-SIM / SIM-BASIC | power, diagnostics — **no liquid sensor** | SIMULATOR_TESTED |
| SCENTOS-SIM / SIM-MINI | power, intensity 1–3, on-device schedules (2 daytime every-day slots only) | SIMULATOR_TESTED |
| SCENTOS-SIM / SIM-GATEWAY | BLE→MQTT gateway with child devices, restart, diagnostics | SIMULATOR_TESTED |

## Transports implemented

| Transport | Implementation | Evidence |
|---|---|---|
| MQTT (SPP/1) | `MqttPlatformAdapter`, `apps/broker` (auth + ACL) | adapter tests + 59 API e2e tests against the real broker |
| Gateway | `GatewayAdapter`, child offline propagation | e2e "gateway offline" + simulator tests |
| Wi-Fi/LAN HTTP (SPP/1 HTTP binding) | `HttpPlatformAdapter` | adapter tests against a local HTTP server |
| BLE | mobile `BleService`: scan, permissions, state handling, read-only GATT inspection, discovery reports | typechecked and bundled; **not run on a physical phone** (no device attached) |
| Manufacturer cloud APIs | `IntegrationCredential` encrypted storage + adapter template | no manufacturer API available |

## To add your machine
Follow `.claude/skills/hardware-discovery/SKILL.md` and then `implement-device-adapter`. What's needed from you is listed in docs/BLOCKERS.md.
