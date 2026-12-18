---
name: implement-device-adapter
description: Build a manufacturer-specific DeviceAdapter once a protocol is documented.
---
Prerequisite: `hardware/protocol-notes/<maker>-<model>.md` with sources (hardware-discovery skill).
1. Add a `ManufacturerProfile` (simulated:false, verificationStatus:'DOCUMENTED', evidence links) to `packages/device-core/src/registry.ts`; capabilities = only what is documented.
2. If BLE: add a `BLE_IDENTIFICATION_RULES` entry with the documented name prefix/service UUID.
3. Implement `DeviceAdapter` in `packages/device-adapters/src/manufacturer/<maker>/`: map commands → protocol, protocol → `AdapterEvent` (ack/result/status/telemetry). Dispatch returns SENT only.
4. Unit-test against recorded fixtures → status IMPLEMENTED.
5. Register in the API (`IotService`/`CommandEngine.adapters`) and add simulator support if useful → SIMULATOR_TESTED.
6. Physical test with the owner's device, recorded in `hardware/integration-tests/` → HARDWARE_TESTED; full feature pass signed by release-manager → VERIFIED.
7. Update docs/HARDWARE_COMPATIBILITY.md.
