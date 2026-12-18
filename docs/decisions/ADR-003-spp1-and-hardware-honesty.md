# ADR-003: Platform protocol (SPP/1) and the hardware-honesty rule
Status: accepted (2026-12-18)
No physical scent machine or manufacturer protocol was available. To build and test the full device pipeline we defined our **own** open protocol, SPP/1 (docs/hardware/platform-protocol-v1.md), implemented by the simulator and suitable for gateways and custom firmware.
- Real manufacturers are never assumed to speak SPP/1.
- The BLE identification registry is intentionally empty.
- Manufacturer adapters are added only with protocol evidence (`skills/implement-device-adapter`).
