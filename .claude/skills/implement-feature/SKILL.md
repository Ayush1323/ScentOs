---
name: implement-feature
description: End-to-end workflow for adding a feature to the scent platform (requirements → acceptance criteria → design → code → tests → review → docs → verification).
---
1. **Requirements** — restate the user goal and the roles involved (Individual/Owner/Manager/Staff).
2. **Acceptance criteria** — Given/When/Then, including permission, tenant, offline and device-capability cases.
3. **Technical design** — which packages change; contract changes go through `product-architect`. Prefer extending existing modules.
4. **Implementation** — shared Zod schema in `packages/validation`; API module with `@RequirePermissions` + `AccessService`; mobile screen using `src/components/ui.tsx` with loading/empty/error states.
5. **Unit tests** for pure logic (device-core, analytics helpers).
6. **Integration tests** in `apps/api/test/e2e` against real Postgres/broker/simulator.
7. **Code review** — run the `code-review` skill.
8. **Security review** when auth, tenancy, secrets or devices are touched.
9. **Docs** — update `docs/IMPLEMENTATION_TRACKER.md` (status IMPLEMENTED → TESTED only with evidence).
10. **Verify** — `pnpm lint && pnpm typecheck && pnpm test`; exercise it in the running app. Compiling ≠ done.
