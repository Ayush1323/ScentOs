---
name: fix-bug
description: Reproduce-first bug fixing workflow.
---
1. Reproduce with a failing automated test (unit or e2e) — or document why it can't be automated.
2. Find the root cause; don't patch symptoms. Check if the same bug exists elsewhere (grep).
3. Fix minimally; keep functionality; never weaken assertions.
4. Run the failing test → green, then the full suite.
5. Note the fix and evidence in `docs/TEST_REPORT.md` if it affected a tracked scenario.
