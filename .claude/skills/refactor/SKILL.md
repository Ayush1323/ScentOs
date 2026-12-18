---
name: refactor
description: Behaviour-preserving refactoring workflow.
---
1. Ensure the area is covered by tests; add characterization tests first if not.
2. Refactor in small steps; keep public contracts (shared-types, device-core, REST) stable unless product-architect approves.
3. `pnpm typecheck && pnpm lint && pnpm test` after each step.
4. No functional change in the same change set.
