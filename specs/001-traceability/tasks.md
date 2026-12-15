# Tasks: traceability CI (VAL-1419, Principle II)

- [ ] T-001 (FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007, FR-010, FR-012) trace check engine — src/trace/check.mjs + test/trace.test.mjs, test-first (red proven against the prior R-# checker: 15 of 19 failed)
- [ ] T-002 (FR-008, FR-009, FR-011) collector + CI workflow — scripts/trace/collect.mjs gathers repo state (specs, tasks, decisions, commit trailers, test tags, changed files) and .github/workflows/trace.yml enforces the chain on every PR, posts the derived report, comments flags
- [ ] T-003 (FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007) fixture PRs — each failure class proven red on a live PR, then green, per the constitution
- [ ] T-004 (FR-014, FR-015, FR-016) the three exemption rules — merge / pre-activation / docs-only commits, red-test-first in test/trace.test.mjs (3 red proven against the current checker), implemented in src/trace/check.mjs + scripts/trace/collect.mjs
