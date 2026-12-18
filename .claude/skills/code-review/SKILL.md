---
name: code-review
description: Review checklist for platform changes.
---
Check, in order:
- Correctness & edge cases (offline device, gateway offline, broker down, duplicate commands, DST/overnight schedules).
- **Honesty rules:** no success before device confirmation; no invented capabilities/liquid levels; SIMULATED labelled.
- AuthZ: `@RequirePermissions`, `AccessService` scope, 404 cross-tenant.
- Validation via shared Zod schemas; error codes meaningful.
- Tests exist at the right level and assert real behaviour.
- UI: uses design system, handles loading/empty/error, accessible labels.
- No secrets/logging of tokens; audit entries for state changes.
Report findings by severity with file:line.
