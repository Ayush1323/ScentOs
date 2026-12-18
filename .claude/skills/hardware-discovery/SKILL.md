---
name: hardware-discovery
description: Safe, evidence-based investigation of an unknown scent machine (manufacturer, model, connectivity, protocol). Never invents protocol details.
---
Ask the user for physical facts you cannot observe (label photo, brand/model, existing vendor app, button presses). Then:
1. **Identify**: manufacturer, model, serial format, FCC ID (search FCC database for internal photos/manuals), vendor app name.
2. **Official sources**: manufacturer API docs/SDK, developer programmes, manuals. Record URLs in `hardware/protocol-notes/<maker>-<model>.md`.
3. **Connectivity (authorised, read-only)**: BLE scan from the app (More → Add device → Bluetooth) and submit a discovery report (advertised services, GATT table, properties). Wi-Fi: check if the device is reachable on LAN and whether a documented local API exists — Wi-Fi alone proves nothing.
4. **Record findings** with evidence level; mark unknowns as unknown.
5. **Decide**: adapter only when commands/acks/state are sufficiently documented or verified with the owner's authorisation. Otherwise mark the model `BLOCKED` in docs/HARDWARE_COMPATIBILITY.md with the exact reason.
Never: guess UUIDs/opcodes, brute-force writes, bypass pairing/auth, flash firmware, or use credentials you were not given.
