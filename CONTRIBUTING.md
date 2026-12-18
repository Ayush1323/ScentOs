# Contributing

1. Read [CLAUDE.md](CLAUDE.md), especially the non-negotiable rules on hardware honesty, simulated labelling and command confirmation.
2. Follow `.claude/skills/implement-feature/SKILL.md`: requirements → acceptance criteria → design → code → unit and e2e tests → review → docs → verification.
3. Before opening a PR, run `pnpm lint && pnpm typecheck && pnpm build && pnpm test` (with PostgreSQL running).
4. Contract changes (`packages/shared-types`, `device-core` contracts, `validation`) need product-architect review. Schema changes need a new Prisma migration (`pnpm db:migrate:dev --name <change>`); never edit applied migrations.
5. Device integrations require protocol evidence in `hardware/protocol-notes/`. Never guess UUIDs, commands or credentials.
6. Update `docs/IMPLEMENTATION_TRACKER.md` and `docs/TEST_REPORT.md` with evidence. IMPLEMENTED ≠ TESTED ≠ VERIFIED.
7. Do not commit `.env`, `.data/` or any credentials.
