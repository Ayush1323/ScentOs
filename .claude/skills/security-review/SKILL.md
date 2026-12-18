---
name: security-review
description: Security review for auth, tenancy, device and secret-handling changes.
---
1. AuthN: scrypt hashing, lockout, JWT TTL, refresh rotation + reuse detection, logout revocation.
2. AuthZ: every org route has `@RequirePermissions`; device/location access via `AccessService`; staff/manager location scope; owner-only transfer.
3. Tenant isolation: run `pnpm --filter @scent/api test:e2e -- tenancy`; add cases for new endpoints.
4. Input: Zod on body/query; params via `UuidPipe`; CSV formula-injection safe.
5. Secrets: none in source, bundle or logs; integration secrets AES-256-GCM; MQTT per-device creds + ACL (`aclAllows`).
6. Rate limiting on auth/pairing; dev endpoints 404 in production.
7. `pnpm audit --prod` — record findings in docs/TEST_REPORT.md.
