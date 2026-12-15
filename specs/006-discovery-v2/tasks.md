# Tasks: discovery v2, stage 1 (question engine and CLI)

- [x] T-601 (FR-601, FR-602) question format and forced questions: src/discover/answer-format.mjs, src/discover/v2.mjs; test/discover-v2-questions.test.mjs, red first.
- [x] T-602 (FR-603, FR-604, FR-605) answer modes, evidence citations, overrule reopening; test/discover-v2-modes.test.mjs, red first.
- [x] T-603 (FR-606, FR-607) live spec, follow-ups, floor and tiers; test/discover-v2-live.test.mjs, red first.
- [x] T-604 (FR-608, FR-609, FR-610, FR-611, FR-612) the five expansion steps and thin-spec gate; test/discover-v2-expansion.test.mjs, red first.
- [x] T-605 (FR-613) aggregate approval gate; test/discover-v2-approval.test.mjs, red first.
- [x] T-606 (FR-614, FR-615) model interface (fake + Anthropic) and the `spec` CLI incl. scripted end-to-end run; test/discover-v2-cli.test.mjs, test/discover-v2-model.test.mjs.
- [x] T-607 (FR-616) notification plug-ins: src/notify/index.mjs (notify(event, payload), plug-in builder, config loader); email rides on nodemailer as an OPTIONAL dependency loaded by dynamic import — when absent the plug-in logs "install nodemailer to enable email" and is skipped while the others run; config key `notify: [{type, ...}]` in spec.config.json; injected transports so tests touch no network; a failing plug-in logs and never blocks the others or the run; test/notify.test.mjs, red first.

# Stage 4: connector, install kit, notification wiring

- [x] T-630 (FR-640, FR-641, FR-642, FR-643) MCP connector: src/connector/, `spec mcp` verb; test/connector.test.mjs, red first.
- [x] T-631 (FR-644, FR-645, FR-646) install kit: kit/init.mjs and templates, BYO-model doc; test/kit.test.mjs, red first.
- [x] T-632 (FR-647, FR-648) notify wiring into the spec lifecycle: src/discover/events.mjs and spec-cli.mjs call sites; test/notify-wiring.test.mjs, red first.
- [x] T-633 (FR-649) connector never speaks as a human: drop `by` from spec_answer and spec_approve; test/connector.test.mjs, red first.
- [x] T-634 (FR-650) kit runs the installed tool only, scoped package name; test/kit.test.mjs, red first.
- [x] T-635 (FR-651) flag-injection hardening of connector and CLI; test/connector.test.mjs, red first.
- [x] T-636 (FR-652) identity on every mutating verb; test/connector-hardening.test.mjs, red first.
- [x] T-637 (FR-653) no mode or pack choice over MCP.
- [x] T-638 (FR-654) connector path confinement.
- [x] T-639 (FR-655) notify hardening: stderr under MCP, timeouts, capped wait, status-only logs.
- [x] T-640 (FR-656) kit refuses symlinks; test/kit.test.mjs.
## Stage 3: the live dashboard

- [ ] T-650 (FR-660) `spec dashboard` verb starts the server and prints the tokenized URL: src/discover/spec-cli.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-651 (FR-661, FR-662, FR-670) loopback bind, token, Origin and Host refusal, path containment: src/dashboard/server.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-652 (FR-663, FR-664, FR-676) human answers through the engine, skip: src/dashboard/server.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-653 (FR-665) folder watch pushed over SSE: src/dashboard/server.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-654 (FR-666, FR-667, FR-668) arch-draft model task, arch.json cache, budget, no-model state: src/dashboard/arch.mjs, src/discover/model.mjs; test/spec-dashboard-arch.test.mjs, red first.
- [ ] T-655 (FR-669) diagram from stack.json and elkjs layout: src/dashboard/layout.mjs; test/spec-dashboard-arch.test.mjs, red first.
- [ ] T-656 (FR-671, FR-672, FR-673) the page, tokens, fonts, three columns: src/dashboard/public; test/spec-dashboard-ui.test.mjs, red first.
- [ ] T-657 (FR-674, FR-675) convergence animation, glyph decode, waiting-on-you: src/dashboard/public; test/spec-dashboard-ui.test.mjs, red first.
