# Manufacturer-specific adapters

No manufacturer-specific adapter exists yet, because no physical scent machine's protocol has been
documented and verified on this project (see `docs/HARDWARE_COMPATIBILITY.md`).

To add one, follow `skills/implement-device-adapter/SKILL.md`:

1. Record the evidence in `hardware/protocol-notes/<manufacturer>-<model>.md` (official docs, captured
   GATT tables, authorised traffic captures). Never guess UUIDs, opcodes or credentials.
2. Add a `ManufacturerProfile` to `packages/device-core/src/registry.ts` with `simulated: false`
   and `verificationStatus: 'DOCUMENTED'`.
3. Implement `DeviceAdapter` in `src/manufacturer/<manufacturer>/`, mapping the protocol to the
   normalized contracts. Declare only the capabilities the device actually has.
4. Unit-test it against recorded fixtures (status: `IMPLEMENTED`), then against the physical machine
   (`hardware/integration-tests/`, status: `HARDWARE_TESTED`). `VERIFIED` requires a recorded
   end-to-end test on the hardware, signed off by the release manager.
