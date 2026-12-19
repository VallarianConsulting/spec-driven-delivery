# Tasks: discovery v2, stage 1 (question engine and CLI)

- [x] T-601 (FR-601, FR-602) question format and forced questions: src/discover/answer-format.mjs, src/discover/v2.mjs; test/discover-v2-questions.test.mjs, red first.
- [x] T-602 (FR-603, FR-604, FR-605) answer modes, evidence citations, overrule reopening; test/discover-v2-modes.test.mjs, red first.
- [x] T-603 (FR-606, FR-607) live spec, follow-ups, floor and tiers; test/discover-v2-live.test.mjs, red first.
- [x] T-604 (FR-608, FR-609, FR-610, FR-611, FR-612) the five expansion steps and thin-spec gate; test/discover-v2-expansion.test.mjs, red first.
- [x] T-605 (FR-613) aggregate approval gate; test/discover-v2-approval.test.mjs, red first.
- [x] T-606 (FR-614, FR-615) model interface (fake + Anthropic) and the `spec` CLI incl. scripted end-to-end run; test/discover-v2-cli.test.mjs, test/discover-v2-model.test.mjs.
- [x] T-607 (FR-616) notification plug-ins: src/notify/index.mjs (notify(event, payload), plug-in builder, config loader); email rides on nodemailer as an OPTIONAL dependency loaded by dynamic import — when absent the plug-in logs "install nodemailer to enable email" and is skipped while the others run; config key `notify: [{type, ...}]` in spec.config.json; injected transports so tests touch no network; a failing plug-in logs and never blocks the others or the run; test/notify.test.mjs, red first.

# Tasks: discovery v2, stage 2 (plan and stack antagonism)

- [x] T-610 (FR-620, FR-621, FR-622, FR-623) plan drafting, shape validation, cost and diagram: src/discover/plan.mjs; test/discover-v2-plan.test.mjs, red first.
- [x] T-611 (FR-624) plan files written under the spec folder: src/discover/plan-store.mjs; test/discover-v2-plan.test.mjs.
- [x] T-612 (FR-625, FR-626, FR-627, FR-628, FR-629) the stack challenge loop, quiescence, cap blocker, changed component re-entry, final form growth: src/discover/stack.mjs; test/discover-v2-stack.test.mjs, red first.
- [x] T-613 (FR-630, FR-631) budget caps on the loop, plan finality gate, stack in approval blockers and status: src/discover/v2.mjs; test/discover-v2-stack.test.mjs.
- [x] T-614 (FR-632, FR-633) `spec plan` and stack verbs, config, README and usage: src/discover/spec-cli.mjs, README.md; test/discover-v2-plan-cli.test.mjs, red first.
- [x] T-615 (FR-634) real-provider system prompts for `plan` and `stack-challenge`: src/discover/model.mjs; test/discover-v2-prompts.test.mjs, red first.
- [x] T-616 (FR-635) scripted end-to-end transcript through the CLI with real-shaped replies: test/discover-v2-e2e.test.mjs, test/fixtures/v2-e2e.mjs, red first.
- [x] T-617 (FR-636) agent identities may not resolve a stack blocker outside agent mode: src/discover/stack.mjs, src/discover/spec-cli.mjs; test/discover-v2-stack.test.mjs, red first.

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
- [x] T-641 (FR-644, FR-645, FR-646) install-kit quick-start walkthrough, docs/QUICKSTART.md, real terminal output.
- [x] T-642 (FR-640, FR-641, FR-642, FR-643) connector proof run: a real @modelcontextprotocol/sdk stdio client (no mocks) against `spec mcp` — spec_start, spec_next, spec_answer (evidence-owned, real file path as evidence), spec_status, spec_answer on a human-owned question (refused, FR-641) and spec_plan on an unapproved spec (refused, FR-642); literal tool results in docs/CONNECTOR-PROOF.md.
- [x] T-618 (FR-637) stack resolve through identity.mjs agentRefusal: src/discover/stack.mjs, src/discover/spec-cli.mjs; test/discover-v2-stack.test.mjs, red first.
- [x] T-619 (FR-638, FR-639) lstat confinement of dangling symlinks and the README trust note: src/connector/server.mjs, README.md; test/discover-v2-nits.test.mjs, red first.
- [x] T-620 (FR-609, FR-638) connector root removed and answer mode locked at server start; ambition add appends and records its author: src/connector/server.mjs, src/discover/spec-cli.mjs, src/discover/v2.mjs; test/discover-v2-lockdown.test.mjs, red first.
- [x] T-621 (FR-631, FR-624, FR-623, FR-634) review fixes: stale FINAL, model text sanitised, no-requirements refusal, last-JSON-block parsing: src/discover/plan.mjs, plan-store.mjs, spec-cli.mjs, model.mjs; test/discover-v2-review-fixes.test.mjs, red first.
- [x] T-622 (FR-609) ambition and compare re-runs append and never drop a decided item: src/discover/v2.mjs; test/discover-v2-rerun.test.mjs, red first.

## Stage 3: the live dashboard

- [ ] T-650 (FR-660) `spec dashboard` verb starts the server and prints the tokenized URL: src/discover/spec-cli.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-651 (FR-661, FR-662, FR-670) loopback bind, token, Origin and Host refusal, path containment: src/dashboard/server.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-652 (FR-663, FR-664, FR-676, FR-677) human answers through the engine, skip: src/dashboard/server.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-653 (FR-665) folder watch pushed over SSE: src/dashboard/server.mjs; test/spec-dashboard-server.test.mjs, red first.
- [ ] T-654 (FR-666, FR-667, FR-668) arch-draft model task, arch.json cache, budget, no-model state: src/dashboard/arch.mjs, src/discover/model.mjs; test/spec-dashboard-arch.test.mjs, red first.
- [ ] T-655 (FR-669) diagram from stack.json and elkjs layout: src/dashboard/layout.mjs; test/spec-dashboard-arch.test.mjs, red first.
- [ ] T-656 (FR-671, FR-672, FR-673) the page, tokens, fonts, three columns: src/dashboard/public; test/spec-dashboard-ui.test.mjs, red first.
- [ ] T-657 (FR-674, FR-675) convergence animation, glyph decode, waiting-on-you: src/dashboard/public; test/spec-dashboard-ui.test.mjs, red first.

## Stage 3 follow-up (review nits)

- [ ] T-658 (FR-678, FR-681) SSE headers; token to a same-origin cookie and a clean URL: src/dashboard/server.mjs, src/dashboard/public; test/spec-dashboard-nits.test.mjs, red first.
- [ ] T-659 (FR-679) skip needs the human name and logs it: src/dashboard/server.mjs, src/discover/v2.mjs; test/spec-dashboard-nits.test.mjs, red first.
- [ ] T-660 (FR-680) one safe-write helper that refuses a symlink, used at every spec-folder write: src/discover/safe-write.mjs, store.mjs, plan-store.mjs, src/dashboard/arch.mjs; test/spec-dashboard-nits.test.mjs, red first.
- [ ] T-661 (FR-681) README "Who is acting": README.md.

## Dogfood fixes (2026-12-15)

- [x] T-670 (FR-682..689) spec and tasks for the three dogfood fixes: specs/006-discovery-v2.
- [x] T-671 (FR-682, FR-683, FR-684) concrete model-generated options, cached, validated, labelled generic fallback: src/discover/v2.mjs, model.mjs, answer-format.mjs, spec-cli.mjs, src/dashboard/server.mjs; test/discover-v2-options.test.mjs, red first.
- [x] T-672 (FR-685, FR-686) bare-filename evidence resolves under the repo root or evidence_roots: src/discover/v2.mjs, spec-cli.mjs; test/discover-v2-evidence-roots.test.mjs, red first.
- [x] T-673 (FR-687, FR-688, FR-689) atomic safe-write: src/discover/safe-write.mjs; test/safe-write-atomic.test.mjs, red first.
- [x] T-674 (FR-690) agent and evidence mode choose against the tailored options: src/discover/v2.mjs; test/discover-v2-options-agent.test.mjs, red first.
- [x] T-675 (FR-691) README: evidence_roots, options task and label, bare-filename rule: README.md.

## Evidence hardening (review of #100)

- [x] T-676 (FR-692..696) spec and tasks for the hardening: specs/006-discovery-v2.
- [x] T-677 (FR-692, FR-693) evidence_roots inside the repo; local path evidence must exist: src/discover/v2.mjs, spec-cli.mjs, src/dashboard/server.mjs, README.md; test/evidence-hardening.test.mjs, red first.
- [x] T-678 (FR-694, FR-696) option text stripped; a failed options reply is not re-billed: src/discover/v2.mjs; test/options-hardening.test.mjs, red first.
- [x] T-679 (FR-695) stale temp sweep, mode kept, folder fsync: src/discover/safe-write.mjs, store.mjs; test/safe-write-hardening.test.mjs, red first.

## First real model run (fix/real-model-run-1)

- [x] T-680 (FR-697..699) spec and tasks for the two bugs of the first real run: specs/006-discovery-v2.
- [x] T-681 (FR-697) long option text is trimmed, not rejected: src/discover/v2.mjs, model.mjs; test/options-length.test.mjs, red first.
- [x] T-682 (FR-698, FR-699) judgment-answer task for agent mode; evidence mode unchanged: src/discover/v2.mjs, model.mjs, spec-cli.mjs, src/dashboard/view.mjs; test/discover-v2-judgment.test.mjs, red first.
- [x] T-683 (FR-700) agent mode falls back to judgment-answer for unprovable evidence questions: src/discover/v2.mjs; test/discover-v2-judgment-fallback.test.mjs, red first.

## Real model run 2 (fix/real-model-run-2)

- [x] T-684 (FR-701..704) spec and tasks for the token-limit failures of the second real run: specs/006-discovery-v2.
- [x] T-685 (FR-701) per-task token limits and `model.max_tokens` override: src/discover/model.mjs; test/model-token-limits.test.mjs, red first.
- [x] T-686 (FR-702, FR-703) one retry at double the limit, clear cut-off message, no optionsFailed: src/discover/model.mjs, v2.mjs; test/model-token-limits.test.mjs, red first.
- [x] T-687 (FR-704) state saved after every agent step: src/discover/v2.mjs, spec-cli.mjs, src/dashboard/server.mjs; test/autoanswer-save.test.mjs, red first.

## Real model run 3 (fix/real-model-run-3)

- [x] T-688 (FR-705, FR-706) spec and tasks for the plan timeout of the third real run: specs/006-discovery-v2.
- [x] T-689 (FR-705) per-task default timeouts and `model.timeout_ms`: src/discover/model.mjs; test/model-timeouts.test.mjs, red first.
- [x] T-690 (FR-706) one retry at 1.5x the timeout, plain message: src/discover/model.mjs, v2.mjs; test/model-timeouts.test.mjs, red first.

## Real model run 4 (fix/real-model-run-4)

- [x] T-691 (FR-707..709) spec and tasks for the plan cut-off of the fourth real run: specs/006-discovery-v2.
- [x] T-692 (FR-707) the cut-off error carries the returned usage: src/discover/model.mjs; test/model-reasoning.test.mjs, red first.
- [x] T-693 (FR-708) `model.extra_body` passthrough with a denylist: src/discover/model.mjs; test/model-reasoning.test.mjs, red first.
- [x] T-694 (FR-709) per-task reasoning effort for OpenRouter: src/discover/model.mjs; test/model-reasoning.test.mjs, red first.
- [x] T-695 (FR-705, FR-706) model fetch passes an undici Agent dispatcher whose headersTimeout/bodyTimeout follow the call timeout (injectable `limits` for tests), so a call configured past 300 s no longer dies at 5m0.8s; src/discover/model.mjs; test/model-dispatcher-timeout.test.mjs, red first.
- [x] T-696 (FR-710) usage keeps token totals and the cap re-prices them at the current pricing, so a free cluster run blocked at the $3/$15 default price can continue after setting the price to 0: src/discover/v2.mjs; test/budget-reprice.test.mjs, red first.
- [x] T-697 (FR-711) stack challenge runs components in batches of `stack_concurrency` (default 3, capped by calls left, 1 when the cost cap is near), passes onRecord to the model, applies replies in plan order, saves after every batch: src/discover/stack.mjs, src/discover/model.mjs, src/discover/spec-cli.mjs; test/stack-fast-converge.test.mjs, red first (3/4 red on main, 4/4 green).
- [x] T-698 (FR-711, FR-710) the parallel stack batch prices its base with pricedUsage (the same pricing metered() uses), so an old dollar-only spend under free pricing no longer merges to a negative figure: src/discover/v2.mjs, src/discover/stack.mjs; test/stack-usage-merge.test.mjs, red first (-1.649301, the live run's figure).
- [x] T-699 (FR-712) a malformed stack-challenge reply is retried once before the run stops: src/discover/stack.mjs; test/stack-retry-malformed.test.mjs, red first (2/2 red on main).
- [x] T-701 (FR-713, FR-714, FR-715) graph drawn at spec start and redrawn on every CLI/connector answer; arch-draft prompt draws concrete assumed pieces with why + alternative; `spec graph` / `spec_graph`: src/discover/spec-cli.mjs, src/dashboard/arch.mjs, src/discover/model.mjs, src/connector/server.mjs; test/graph-at-start.test.mjs, red first (4/4 red on main).
- [x] T-702 (FR-716, FR-717, FR-718) versions/NNNN.json after start and every answer, undo (CLI, connector, dashboard button + POST /api/undo), versions list: src/discover/versions.mjs, src/discover/spec-cli.mjs, src/dashboard/server.mjs, src/dashboard/public/app.js, src/connector/server.mjs; test/versions-undo.test.mjs, test/versions-dashboard.test.mjs, red first.
- [x] T-703 (FR-719, FR-720, FR-721, FR-722) session chat: src/discover/chat.mjs (chat-turn), chat-first question order in nextItem, chat in arch-draft input, CLI chat/latest, connector spec_chat/spec_latest, dashboard chat panel + POST /api/chat: test/chat.test.mjs, red first.
- [x] T-704 (FR-722) chat moved to the top of the left column as a real chat (bubbles, scrolling history, textarea, thinking line, auto-scroll, focus kept): src/dashboard/public/app.js; checked on the live dashboard by screenshot (vision description), no browser test on this box.
- [x] T-705 (FR-719) a chat-turn reply in plain prose is taken as the reply (no redraw, no question) instead of failing; every other task still fails closed on no JSON: src/discover/model.mjs; test/chat-prose-reply.test.mjs, red first.
- [x] T-706 (FR-723, FR-724, FR-725) AI-written next question from graph + written spec, checklist auto-cover, one question ordering for every surface (dashboard pickQuestion now uses nextItem), default max_model_calls 200: src/discover/ai-question.mjs, src/discover/v2.mjs, src/discover/spec-cli.mjs, src/dashboard/server.mjs, src/dashboard/view.mjs, src/discover/model.mjs; test/ai-question.test.mjs, red first.
- [x] T-707 (FR-726, FR-727, FR-728, FR-729, FR-730) review suggestions, one-pass reviews, reviews menu, the Done button (approve + plan, no stack loop): src/discover/reviews.mjs, src/discover/spec-cli.mjs, src/discover/v2.mjs, src/discover/model.mjs, src/connector/server.mjs, src/dashboard/server.mjs, src/dashboard/view.mjs, src/dashboard/public/app.js; test/reviews-done.test.mjs, red first.
- [x] T-708 (FR-731) answer_mode lead: routeFor returns lead (no self-answer), agent answers with a reason on person-owned questions, CLI --reason, connector spec_answer reason: src/discover/v2.mjs, src/discover/spec-cli.mjs, src/connector/server.mjs; test/lead-mode.test.mjs, red first.
- [x] T-709 (FR-732) dashboard public_origin + port: src/dashboard/server.mjs; test/dashboard-public-origin.test.mjs, red first.
- [x] T-710 (FR-733) coverage fills sections in lead/agent mode, plain text, accumulates without reopening dependents: src/discover/ai-question.mjs; test/lead-mode.test.mjs (3 new), red first.
- [x] T-711 (FR-734) quiet answer log: src/dashboard/public/app.js; test/spec-dashboard-ui.test.mjs (Playwright, cannot run on kira-prime) plus a live check in the headed browser on beelink.
- [x] T-712 (FR-735, FR-736, FR-737) dashboard on demand: socket activation, idle exit, stable token file: src/dashboard/server.mjs, src/discover/spec-cli.mjs, README.md; test/dashboard-on-demand.test.mjs (7, red first), test/helpers/dash-child.mjs.
- [x] T-713 (FR-738, FR-739, FR-740) contract cards, roles, bindings: src/discover/cards.mjs, src/discover/model.mjs, src/discover/store.mjs, src/discover/spec-cli.mjs, src/connector/server.mjs, src/dashboard/server.mjs, src/dashboard/public/app.js; test/contract-cards.test.mjs (5, red first), test/spec-dashboard-ui.test.mjs (Playwright; live check in the headed browser).
- [x] T-714 (FR-741) Done report: src/discover/report.mjs, src/discover/spec-cli.mjs, src/connector/server.mjs, src/dashboard/server.mjs, src/dashboard/public/app.js; test/done-report.test.mjs (4, red first), test/connector.test.mjs.
- [x] T-715 (FR-742) tickets under an epic: src/discover/tickets.mjs, src/discover/spec-cli.mjs; test/done-tickets.test.mjs (3, red first).
- [x] T-716 (FR-743) lead-mode Done ratifies the lead's answers: src/discover/v2.mjs; test/lead-mode.test.mjs, red first.
- [x] T-717 (FR-744) lead decides, person presses Done: src/discover/identity.mjs; test/lead-mode.test.mjs, red first.
- [x] T-718 (FR-745..748) shorter runs: src/discover/ai-question.mjs, src/discover/reviews.mjs, src/discover/model.mjs, src/discover/stack.mjs; test/shorter-runs.test.mjs (8, red first), test/discover-v2-stack.test.mjs, test/model-token-limits.test.mjs.
- [x] T-719 (FR-749) thin-word notes per word, fewer false hits: src/discover/v2.mjs, src/discover/spec-cli.mjs; test/thin-word-runs.test.mjs (4 red first), test/discover-v2-review.test.mjs.
- [x] T-1901 (FR-750) interview prompts stay bounded: the newest answers whole, older ones a gist, the oldest a count; asked list and chat cut the same way; applied to arch-draft, next-question, chat-turn, options, review and the agent answer calls: src/discover/prompt-context.mjs, src/discover/ai-question.mjs, src/discover/chat.mjs, src/dashboard/arch.mjs, src/discover/reviews.mjs, src/discover/v2.mjs; test/prompt-context-cap.test.mjs (7, 5 red first).
- [x] T-1902 (FR-751) Speckter is safe on the shared cluster: call cap by where the model runs (150 self-hosted, 200 paid unchanged, an explicit value wins, shown by spec config check); arch-draft timeout 240 s; the upstream request is cancelled on abort and a timeout is never retried; a 429 is waited out with jitter (Retry-After first, 10 minutes at most, not counted as a call); model.max_concurrent (default 2) limits one process, first come first served; an unreachable endpoint is named and no other address is tried; Tailscale addresses count as our own hosts: src/discover/model-gate.mjs, src/discover/model.mjs, src/config/calls.mjs, src/dashboard/cost.mjs, src/discover/v2.mjs, src/discover/plain-model.mjs; test/cluster-safety.test.mjs (21, red first). Cost guard follows the host too: a self-hosted model is priced at 0 unless the settings set a price, each role by its own base_url, shown by spec config check and the run report: src/config/price.mjs, src/config/calls.mjs, src/discover/stack.mjs, src/dashboard/view.mjs; test/cost-guard-self-hosted.test.mjs (10, red first).
- [x] T-2040 (FR-752) interview question ids stay stable when the graph is redrawn: every box checklist and kind question id is built from a stable box key (first-seen id, re-matched by name after a redraw, remembered after a box is dropped), never from the model graph id or position; an answer to a question that was shown but whose box left the graph is kept as an orphan answer with a plain note (log, spec status, dashboard orphans), never refused; an id never shown is still refused; probes (FR-id based), ai-q, chat-q, rv-q, stack-q/stack-g, req- ids were already counter or requirement keyed and are covered by the orphan registry: src/discover/shapes.mjs, src/discover/v2.mjs, src/discover/spec-cli.mjs, src/dashboard/view.mjs; test/stable-question-ids.test.mjs (7, 5 red first).
