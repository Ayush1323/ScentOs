---
name: release-readiness
description: Release manager checklist before declaring a build ready.
---
1. `pnpm lint && pnpm typecheck && pnpm build && pnpm test` all green — attach counts.
2. Android debug build: `pnpm android:build` produces an APK (record path). iOS: requires macOS + Xcode.
3. docs/TEST_REPORT.md updated; every scenario PASS / BLOCKED with reason.
4. docs/HARDWARE_COMPATIBILITY.md: no model claims HARDWARE_TESTED/VERIFIED without a physical test record.
5. Security review done; no open high findings.
6. docs/PROJECT_STATUS.md + BLOCKERS.md current.
7. Store release (Play/App Store) needs paid developer accounts + signing — never assume; ask the user.
