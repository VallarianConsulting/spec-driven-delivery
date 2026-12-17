# Tasks: spec 011 epic attachment

- [ ] T-1100 (FR-1100, FR-1102, FR-1103) `pushTickets` accepts an epic target and does NOT create an epic when one is given; the recorded EPIC id is the target's id so a rerun attaches: src/discover/tickets.mjs; test/epic-attachment.test.mjs, red first.
- [ ] T-1101 (FR-1100, FR-1103) the Linear client attaches children to a Project and to a parent ticket, and the two are not interchangeable: src/discover/tickets.mjs; test/epic-attachment.test.mjs, red first.
- [ ] T-1102 (FR-1101) an epic target naming neither kind, or an unknown kind, is refused and creates nothing: src/discover/tickets.mjs; test/epic-attachment.test.mjs, red first.
- [ ] T-1103 (FR-1100, FR-1101) the CLI flags `--epic-parent` and `--epic-project`, and the usage line names them: src/discover/spec-cli.mjs; test/epic-attachment.test.mjs, red first.
