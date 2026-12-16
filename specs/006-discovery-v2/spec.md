---
paths:
  - src/discover/
  - src/dashboard/
  - src/connector/
  - kit/
  - .claude/skills/discover/
---
# Spec: Discovery v2 — the spec engine that won't let anyone rush (VAL 1419 follow-on)

Status: APPROVED
APPROVED: Kira-prime (product owner for Vallarian internal use) 2026-12-15
Scoped with Eric Newbury (product owner) 2026-12-15, one question at a time; his answers are quoted where they decided something.

## Goal

Turn an idea into a complete, buildable plan whose size matches the real demands of the work, by forcing the questions an agent (or a person) normally rushes past, answering each with evidence or a human decision, and antagonizing every choice until nothing new turns up. Eric: "How do we push you to expand on specifications beyond very v1 answers of the goal." The first user is Kira-prime as lead agent; the same engine ships to humans and to clients' own agents.

## Who it is for (Q1: "all of the above")

Three pathways, one engine:
1. **Integrated (us):** Vallarian's lead agents spec our own builds; Eric answers only what needs a human.
2. **Adopted by a client's agent:** any coding agent (Claude Code, Cursor, others) drives it.
3. **Install kit:** a downloadable kit a team installs in its own repo. It must assume nothing of ours (no Kira app, no fleet).

## Surfaces (Q5/Q6 discussion)

- **Files in the repo are the source of truth:** spec, question log, answers, plan, stack map, all plain files under `specs/NNN-*/`. Works anywhere git works.
- **CLI** (humans and agents; agents mostly): `spec start "<idea>"`, `spec next`, `spec answer <id> <choice|custom text>`, `spec status`, `spec plan`, `spec approve`, `spec dashboard`.
- **Local dashboard:** one command opens it in a browser; shows the spec growing live, the open questions with one-tap options, who answered what and why, the plan, the diagram, costs.
- **Agent connector:** an MCP server exposing the same verbs as tools.
- **Notifications as plug-ins:** email and Slack generic; the Kira app is our own plug-in. None required.

## Behavior

### B1. The question format (Eric's technique)
Every question is shown with exactly three concrete options, one marked **Recommended** with a one-line reason, plus a **Custom** answer that accepts free text (and combinations, e.g. "D: all of the above"). A custom answer is parsed into the same structure as an option.

### B2. Forced questions (the things lead agents rush past)
Each spec must have, before approval, an answer to each of these, by evidence or by a human:
1. What does "done" look like, and the exact command/observation that proves it (including the OFF state).
2. Which environment(s), store(s), account(s) it touches; staging first?
3. Does it already exist, fully or partly (search the repo, tickets, merged PRs)? Is the request stale?
4. Does it touch money, prices, billing, or spend?
5. Who must see it before it ships (UI the owner must eyeball, outward-facing text)?
6. What happens on failure, and how is it undone?
7. What data does it touch (personal, secret, regulated) and where does that data go?
8. What existing tool/library covers it (build vs adopt)?
9. What breaks if a dependency goes down?
Packs may add questions per project kind (existing FR-105 mechanism).

### B3. Who answers (Q2: "D", a setting per install)
Config `answer_mode`: `human` (everything to a person) / `evidence` (the lead agent answers what it can prove from code, docs, tickets and past decisions, citing the evidence; goals, money, user-visible and risk questions go to a human) / `agent` (agent answers all; human approves the finished spec). Default for Vallarian: `evidence`. Every agent answer shows "answered by agent, because: <evidence links>" and a human can overrule it; an overrule reopens dependent sections.

### B4. Live spec, size follows demand (Q3 + Eric's refinement)
The spec is written as answers land, not at the end. An answer that opens new ground spawns follow-up questions and new sections; a closed answer ends its branch. An automatic estimate (systems/files touched, user-visible, money/data/security, reversibility) sets a **floor** only: e.g. "touches payments → cannot finish as a paragraph". Bumping the size up is free; going below the floor needs a written reason. Tiers: none (one-line fix), paragraph, full (pages).

### B5. Expansion past v1 (all five enforced — Eric: "All 5 of these should exist")
1. **Final form first:** the spec states the version worth demoing in six months before any v1; v1 is an explicitly named slice.
2. **Ambition pass:** a second agent as demanding product lead proposes the 5 best things nobody asked for; each is accepted or rejected on the record.
3. **"What about" probes** on every requirement: failure, undo, scale, many users, phone, cost, security, observability, onboarding, the demo.
4. **Compare to the best:** a research step names the 2–3 best products in the category and lists what they do that the plan doesn't.
5. **Thin-spec gate:** "basic", "v1", "later", "MVP", "TODO" need a written reason and a follow-up ticket; a spec below its tier's minimum depth is refused at approval.

### B6. Output: a mapped tech stack and build plan (Q4: "go nuts")
The answers become: a plan (components, tools/services chosen, with reasons), a diagram of how pieces connect, monthly running cost, build order, and tasks handed to builders with their tests attached (existing T-###/FR-### trace contract).

### B7. Every stack choice is antagonized
When a component enters the plan it gets its own round: new security holes? cost if the price triples? lock-in and the exit? what breaks if it is down? does it unlock a more ambitious final form? Answers feed back as new questions or a larger final form. The loop ends only when a full round adds nothing new.

### B8. Approval
The existing APPROVED-marker and no-`[NEEDS CLARIFICATION]` rules stand (FR-103, FR-107), plus: every forced question answered, every enforced expansion step recorded, the stack antagonized to quiescence.

## Requirements (stage 1: question engine and CLI)

EARS form; each is proven one-to-one by a test tagged `R: FR-6xx` in test/discover-v2*.test.mjs.
Stage 1 covers B1-B5 and B8 plus the CLI verbs. The dashboard, the MCP connector, the install kit and B6/B7 stack mapping are later stages; `spec plan` and `spec dashboard` exist only as seams that refuse loudly.

- **FR-601**: While a question is shown, when it is rendered, the engine shall present exactly three concrete options, exactly one marked Recommended with a one-line reason, and a Custom option that accepts free text and combinations (e.g. "D: all of the above", "A+C"), parsed into the same structure as an option.
- **FR-602**: While a spec is open, the engine shall carry the nine forced questions of B2 in its question set, let a pack add more, and refuse approval while any forced question is unanswered.
- **FR-603**: While `answer_mode` is set, when the next question is chosen, the engine shall route it by mode: `human` sends every question to a person; `evidence` lets the agent answer only code/docs/tickets questions and sends goal, money, user-visible and risk questions to a human; `agent` lets the agent answer all, with the human approving the finished spec.
- **FR-604**: While an answer is given by an agent, when it is stored, the engine shall require at least one evidence citation, shall refuse (and log) an agent answer without one, and shall render it as "answered by agent, because: <evidence>".
- **FR-605**: While an answered question has dependent sections, when a human answers it again (an overrule of an agent answer, or a revision), the engine shall reopen the dependent answers so they must be answered again, and shall log the reopening.
- **FR-606**: While answers land, when each answer is stored, the engine shall rewrite the spec file with that answer included, and an answer that opens new ground shall spawn a follow-up question that blocks approval until answered.
- **FR-607**: While a spec is sized, the engine shall compute a floor tier (none, paragraph, full) from systems touched, user-visible, money/data/security and reversibility; a chosen tier above the floor is free, and a chosen tier below the floor shall be refused at approval unless a written reason is recorded.
- **FR-608**: While a spec is started, the engine shall ask for the final form before any other question, then for v1 as an explicitly named slice of it, and shall refuse approval without both.
- **FR-609**: While an ambition pass is required, the engine shall obtain five proposals from a model behind the model interface, record each as accepted or rejected with a reason, and refuse approval until all five are decided; with no model configured it shall record "skipped: no model configured" loudly and refuse approval rather than pass. Additions made with `ambition add` shall append to the record, never replace it or drop a decided item, shall record the real author of each item, and shall not stop a record that already holds five or more proposals from counting as complete. No path that writes the ambition or compare records (run, add, a skipped or failed re-run) shall drop or change a decided item: a re-run appends new proposals or gaps, keeps every existing item in place, and a skipped or failed re-run leaves a recorded record untouched.
- **FR-610**: While requirements exist, the engine shall generate a "what about" probe for each requirement across failure, undo, scale, many users, phone, cost, security, observability, onboarding and the demo, and refuse approval until each probe has a substantive answer.
- **FR-611**: While a compare-to-best step is required, the engine shall record two or three best products in the category and what each does that the plan does not, each such gap accepted or rejected with a reason; with no model configured it shall record the skip loudly and refuse approval.
- **FR-612**: While a spec carries the words "basic", "v1", "later", "MVP" or "TODO" outside the named v1 slice, the engine shall refuse approval unless each such word has a written reason and a follow-up ticket, and shall refuse a spec whose body is below the minimum depth of its tier.
- **FR-613**: While approval is requested, the engine shall allow it only when the APPROVED-marker and no-`[NEEDS CLARIFICATION]` rules of FR-103 and FR-107 hold and every forced question is answered, every follow-up answered, final form and v1 named, the ambition pass, probes and compare-to-best recorded, the floor satisfied and the thin-spec gate clear; otherwise it shall list every blocker.
- **FR-614**: While the `spec` CLI runs, the CLI shall provide start, next, answer, status, approve (and tier, ambition, compare, allow-thin) verbs persisting plain files under specs/NNN-slug/, and `dashboard` shall refuse as a later-stage seam (`plan` is stage 2, FR-620 onward).
- **FR-615**: While a model is needed, the engine shall call it only through a model interface with a deterministic fake for tests, use Anthropic via ANTHROPIC_API_KEY when present, and otherwise report "skipped: no model configured" loudly.
- **FR-616**: When a spec run is configured with notification plug-ins under the `notify` key of spec.config.json, the notify interface shall deliver each of the question, spec-approved and approval-refused events through every configured plug-in (stdout, webhook, Slack incoming-webhook, email); a plug-in whose delivery fails shall be logged and shall neither block the other plug-ins nor the run; email host, user and password shall be read from the environment variables named in the config, never from values in it; and the default shall be no plug-ins. (Kira-prime, 2026-12-15.)
- **FR-640**: While an MCP client is connected to the `spec` connector over stdio, the connector shall expose the verbs start, next, answer (with by and evidence), status, approve, plan, tier, ambition, compare and allow-thin as the tools spec_start, spec_next, spec_answer, spec_status, spec_approve, spec_plan, spec_tier, spec_ambition, spec_compare and spec_allow_thin, and each tool shall return the same text and exit code the CLI verb prints.
- **FR-641**: If a connector tool is refused by the engine (a human-owned question answered by an agent, a blocked approval, a bad tier), then the connector shall return a tool error carrying the refusal text, exactly as the CLI prints it, and shall change nothing.
- **FR-642**: If spec_plan is called on a spec that is not approved, then the connector shall refuse as the CLI `plan` verb does; spec_plan shall pass through to the CLI plan function and add no behaviour of its own.
- **FR-643**: When `spec mcp` is run, the CLI shall start the connector server over stdio using the official @modelcontextprotocol/sdk.
- **FR-644**: When the install kit's init command is run in a team's repository, the kit shall write a default spec.config.json with answer_mode human and no model, the CLI entry, a Claude Code skill at .claude/skills/spec/SKILL.md, the MCP registration snippets for Claude Code, Cursor and other clients, and the trace CI workflow template, and shall not overwrite an existing file unless forced.
- **FR-645**: The install kit shall assume nothing of the vendor: no file it writes shall contain an internal host, product, path or key name.
- **FR-646**: The install kit shall document bring-your-own-model: Fable as the suggested default, any provider through config, only SPEC_-prefixed key names, and SPEC_BASE_URL or SPEC_KEY_HOSTS to send a key to a non-default host.
- **FR-647**: When a spec run shows a question that needs a human, approves a spec, or refuses approval, the CLI shall emit the question, spec-approved or approval-refused event (the last carrying the blockers) through the notify interface using the notify plug-ins in spec.config.json.
- **FR-648**: If a notify plug-in fails or the notify interface throws, then the spec operation shall still complete with the same output and exit code as without notification.
- **FR-649**: While a request arrives through the MCP connector, the connector shall treat the caller as an agent: spec_answer shall always answer as the agent and require evidence, spec_approve shall always approve as the agent, and neither tool shall accept a caller-supplied identity, so human-owned questions and approvals in human or evidence mode are refused; a person answers human questions in the CLI or the dashboard, never through the agent connector.
- **FR-650**: While the install kit's files run in a team's repository, they shall run the tool from what the kit installed into that repository and never from the npm registry: no `npx <name>` without `--no-install`, a missing tool failing CI loudly, and the package always named by its scoped name `@vallarian/spec-driven-delivery`.
- **FR-651**: While a connector tool passes user-supplied values to the CLI, the connector shall pass the caller identity outside argv (forcedBy), place the values after `--`, and reject an id, tier or term that begins with `-`; the CLI shall stop reading flags after `--`, shall ignore `--by` when an identity is forced, and shall refuse an unrecognised `--by` on answer rather than treat it as human.
- **FR-652**: While a mutating verb (ambition add, ambition and compare decide, tier, allow-thin) runs, the CLI shall log the identity that performed it and shall not hardcode a human; when the identity is forced to agent and answer_mode is not agent, the CLI shall allow the agent to propose ambition items but shall refuse to decide them, to set the tier below the floor, or to grant allow-thin, and shall log the refusal.
- **FR-653**: While the connector starts a spec, it shall take the answer mode from spec.config.json only and shall accept no mode or pack input; the CLI shall ignore --mode and SPEC_ANSWER_MODE when the identity is forced.
- **FR-654**: If a connector root or spec path resolves (after realpath) outside the server's working directory, then the connector shall refuse it as a tool error.
- **FR-655**: While the connector runs over stdio, the stdout notify plug-in shall write to stderr; webhook and Slack deliveries shall abort after 10 seconds; the spec operation shall wait for notification no longer than a fixed cap; and a delivery failure log shall carry the HTTP status only, never an error body or URL.
- **FR-656**: When the install kit writes a file, it shall refuse to write through a symlinked file or directory, even when forced.

## Requirements (stage 2: B6 plan and B7 stack antagonism)

EARS form; each is proven one-to-one by a test tagged `R: FR-6xx` in test/discover-v2-plan*.test.mjs and test/discover-v2-stack*.test.mjs. Stage 2 covers B6, B7 and the plan side of B8; `spec plan` works end to end. State lives in `state.plan` and `state.stack` inside state.json; the plan is written to plan.md, plan.json, stack.json and diagram.mmd under the spec folder.

- **FR-620**: While a plan is requested, when the spec is not APPROVED, the engine shall refuse to plan, list every approval blocker, write no plan file, and exit 1; with no model configured it shall record "skipped: no model configured" loudly and write no plan.
- **FR-621**: While a plan is drafted, when the model returns it, the engine shall validate the shape (every component has a tool, a reason, at least one alternative considered and a numeric monthly cost; stated cost assumptions; a build order that lists every component once; connections between known components; tasks each traced to FR ids of the spec with a test) and shall refuse a malformed plan with each defect listed, storing nothing.
- **FR-622**: While a plan is valid, the engine shall compute the monthly total cost itself as the sum of the component costs, refuse a model-supplied total that disagrees, and generate the Mermaid diagram from the components and connections.
- **FR-623**: While a plan is valid, the engine shall require every requirement of the spec to be covered by at least one task, and every task to name only FR ids that exist in the spec. When no requirement can be derived from the spec, the engine shall refuse to plan ("no requirements derived") instead of accepting any FR id.
- **FR-624**: When a plan is drafted or changed, the engine shall write plan.md, plan.json, stack.json and diagram.mmd under specs/NNN-slug/, plan.md carrying the components with reasons and alternatives, the cost table with assumptions and total, the build order, the traced tasks with their tests and the diagram. Text that came from the model shall be escaped in plan.md and stripped of <, >, [, ], quotes, pipes and newlines in diagram.mmd labels, so a model cannot forge a heading, a status line or a diagram directive.
- **FR-625**: While a component is in the stack, the engine shall put it through a challenge round of five questions (new security holes, cost if the price triples, lock-in and the exit, what breaks if it is down, whether it unlocks a more ambitious final form), and shall record each answer with exactly one decision: accept, change component, add question, or grow the final form.
- **FR-626**: When a challenge answer opens new ground, the engine shall turn it into a new spec question that blocks approval until answered, and shall withdraw an existing approval so the owner sees it again.
- **FR-627**: While the stack is challenged, the engine shall repeat full rounds over the whole stack until one full round adds nothing new (quiescence); an answer already on the record is not new; when `max_stack_rounds` (default 5) is reached without quiescence it shall record a blocker that appears in the approval blockers and the status, and shall never mark the plan final.
- **FR-628**: When a challenge decision changes a component, the engine shall replace it in the plan, recompute cost and diagram, and challenge the changed component again in the next full round.
- **FR-629**: When a challenge decision grows the final form, the engine shall record the growth and open a spec question to confirm it, so the larger final form is decided by a human.
- **FR-630**: While the stack is drafted or challenged, the engine shall make every model call through the budget caps (`max_model_calls`, `max_cost_usd`); at a cap it shall stop, record the stop as a blocker handed to a human, and never mark the plan final.
- **FR-631**: While a plan exists, the engine shall mark it final only when the spec is approved, the stack reached quiescence (or a human resolved the recorded blocker with a written reason) and no stack question is open; `spec status` shall show the stack state. When an answer withdraws the approval, the plan status shall return to draft and plan.md and plan.json shall be rewritten, so the files never read FINAL while the plan is not final.
- **FR-632**: While the `spec` CLI runs, the CLI shall provide `plan` (draft and challenge, `--redraft` to start over) and `stack run|status|resolve` verbs, read `max_stack_rounds` from spec.config.json, and exit 0 for a final plan, 1 refused, 4 model skipped, 5 handed to a human.
- **FR-633**: The README and the CLI usage text shall document `spec plan`, the stack verbs, the plan files and the challenge loop.
- **FR-634**: While a real provider (Anthropic or openai-compatible) is asked for a `plan` or a `stack-challenge`, the provider shall send a system prompt specific to that task that states the exact JSON shape the engine validates (components with tool, reason, alternatives, monthly cost and cost basis, stated cost assumptions, connections, build order, tasks each traced to FR ids and carrying a test; for a challenge, an answer and exactly one decision for each of the five questions), and shall allow a reply long enough for a full plan. A provider shall read the model's reply as the last fenced json block when one exists, otherwise the last balanced-brace object that parses, and shall fail closed when neither is found or parses.
- **FR-635**: While a scripted end-to-end run is replayed, the engine and CLI shall take a small answered spec through approval, `spec plan` and the stack challenge to quiescence using replies shaped like a real model's (prose around the JSON, a changed component in round one), and the recorded transcript shall show each step.
- **FR-636**: While a stack blocker is resolved, when the resolver is an agent identity (agent, ai, claude, model, bot) and answer_mode is not `agent`, the engine shall refuse the resolution and log it, so an agent may propose but only a named human resolves a blocker; the model's own challenge decisions are proposals that never resolve a blocker.
- **FR-637**: While a stack blocker is resolved, the engine shall decide who may resolve it through the one identity rule of FR-652 (`agentRefusal` in src/discover/identity.mjs) instead of a name list of its own, so under the connector's forced `agent` identity, outside answer_mode `agent`, the resolution is refused and logged as a refusal in the question log.
- **FR-638**: When the connector confines a root or spec path, it shall walk the path with lstat and refuse a path whose existing part is a dangling symlink, so a link inside the working directory that points nowhere cannot be created through. Over MCP the connector shall not accept a `root` input (the root is always the server's working directory), shall read answer_mode once, at server start, from that directory's spec.config.json, and shall refuse any operation on a spec whose recorded answer mode differs from it.
- **FR-639**: The README shall state that the CLI trusts its caller about who is acting, so a person must run `spec approve` and `spec stack resolve` in human mode, and that the connector, which forces the `agent` identity, is the only agent path.

### Stage 3 requirements (the live dashboard, `spec dashboard`)

Layout, colors, fonts and motion are the design Eric approved on 2026-12-15 (mock Main and Converge); nothing here is a new design choice.

- **FR-660**: When `spec dashboard` runs, the CLI shall start a local web server for the chosen spec, print the URL carrying its token, and exit 0 while the server runs, replacing the stage 1 refusal.
- **FR-661**: While the dashboard server runs, it shall bind to 127.0.0.1 only on a random free port, generate a random token at start, and refuse every API call that lacks that token.
- **FR-662**: While the dashboard server runs, it shall refuse a request whose Origin is not http://127.0.0.1:<port> or http://localhost:<port>, a state-changing request with no Origin, and a Host that is not 127.0.0.1:<port> or localhost:<port> (which blocks DNS rebinding).
- **FR-663**: When an answer arrives from the dashboard, the server shall record it as by:'human' under a name taken from `--as` or config `human_name`, shall refuse it when no name is set, and shall ignore any `by` the request carries.
- **FR-664**: When an answer is posted, the server shall apply it through the engine, rewrite state.json, spec.md and question-log.md, let the evidence mode answer what it can prove, and return the next question.
- **FR-665**: While the dashboard is open, when a file in the spec folder changes, the server shall push an update to every connected page over server-sent events, without polling.
- **FR-666**: When an answer lands and no stack.json exists, the server shall run the model task `arch-draft` on the spec so far, which returns {components:[{id,label,new?}], edges:[[from,to]]}, and cache it as arch.json with the newest component flagged new and an outside service the system calls (a voice API, a copy bot) optionally flagged external, which draws as a dashed card.
- **FR-667**: While the arch-draft task runs, it shall go through the same max_model_calls and max_cost_usd budget as every other model task, and when the budget is spent it shall stop, keep the last arch.json and say why.
- **FR-668**: While no model is configured, the diagram shall show the last arch.json if there is one, otherwise a plain "no model configured" panel, and shall never invent components.
- **FR-669**: When stack.json exists, the diagram shall be drawn from stack.json (and plan.json connections), and every diagram shall be laid out by the adopted elkjs library.
- **FR-670**: While the dashboard serves files, every path it reads shall resolve (realpath) inside the repo root, and it shall serve only its own page, its API and its self-hosted fonts.
- **FR-671**: While the dashboard is open, it shall load nothing from the internet: Inter and JetBrains Mono are self-hosted from the @fontsource packages.
- **FR-672**: The dashboard page shall use the approved tokens (background #0E1116, header #0B0E12, panel #151A21, border #262D37, card border #2F3743, text #E6EAF0, muted #8B95A3, body #B6BFCB, accent #6FD3AE, accent-light #9BE5C8, new-card #12251F, amber #E3A73B) with JetBrains Mono for labels and code and Inter for body, the recommended option bordered #6FD3AE, and the newest component lit with "+new" and a teal glow.
- **FR-673**: The dashboard shall lay out a status bar over three columns at 1600px wide (question and answer log left, architecture and the running tech-stack table in the middle, spec.md right) and stack them at 390px.
- **FR-674**: When an answer lands, the page shall run the convergence animation over about 1.5 seconds: points on a canvas converge from random positions into the diagram's cards with eased noise, cards fade in at 70 to 90 percent, and the new component pops in last with a scale and a teal glow.
- **FR-675**: When spec text is added, the page shall decode it from glyphs into the real words, and sections still waiting on an answer shall be marked "waiting on you" in amber.
- **FR-676**: When a person skips a question, the dashboard shall record the skip in state.json and the question log with who skipped, show the next unanswered question without recording an answer, and bring the skipped one back after the others, in the same order for a reload and for the CLI.
- **FR-677**: When an answer is recorded or refused from the dashboard, the server shall fire the question and approval-refused events through the same notifier path the CLI uses, and a failing plug-in shall never fail the answer.
- **FR-678**: While the dashboard streams live updates, the event stream shall carry the same nosniff, content-security-policy and referrer-policy headers as every other response.
- **FR-679**: When a person skips a question from the dashboard, the server shall require the human name as it does for an answer, and the skip shall be logged by:'human' with that name.
- **FR-680**: When the engine writes a file in the spec folder (state, spec, log, arch, plan, stack, diagram), it shall refuse to write through a symlink, using one shared safe-write helper at every such write.
- **FR-681**: After the page first loads with the token in its URL, the server shall set the token as an HttpOnly, SameSite=Strict, same-origin cookie, the page shall rewrite its URL without the token, and the page and the event stream shall authenticate by that cookie, never by a token in a query or in the page source.

## Requirements (dogfood fixes, 2026-12-15)

- **FR-682**: Where a model is configured and a core question (fullScope, v1slice, goal, behavior, who, trigger, definitionOfWorking, constraints, outOfScope, surfaces) is about to be shown, the engine shall ask the model, through the `options` task with its own system prompt, for three concrete options specific to the idea, one marked Recommended with a one-line reason, and the question shall show those instead of the generic ones.
- **FR-683**: When the engine takes options from the model, it shall accept them only if there are exactly three, exactly one is recommended, every text is non-empty and at most 240 characters, and the reason is non-empty and at most 240 characters; it shall sanitize every text as plain text, count the call under the existing max_model_calls and max_cost_usd caps, cache the accepted options in state.json so the question is not asked again, and fall back to the generic options (caching nothing) on any refusal, error or cap.
- **FR-684**: Where no model is configured, a core question shall keep the generic options and its rendering shall carry the label "(generic options: no model configured)"; the forced questions shall keep their fixed options in every case and carry no label.
- **FR-685**: When agent evidence is a bare file name (no slash) ending in .md, .mjs or .json, the engine shall accept it as a citation only if that file exists under the repo root or under a directory listed in `evidence_roots`; a bare name that resolves nowhere, and words such as "n/a" or "x", shall stay refused.
- **FR-686**: The `evidence_roots` key of spec.config.json shall be an array of directories (default empty), relative to the repo root or absolute, and the `spec` CLI and the dashboard shall pass it, with the repo root, to every evidence check.
- **FR-687**: When the engine writes a file in the spec folder, it shall write to a temporary file in the same folder and rename it over the target after fsync, so a failure part-way leaves the old file intact and no temporary file behind.
- **FR-688**: The temporary file shall be created with a random name and O_CREAT, O_EXCL and O_NOFOLLOW, and the write shall repeat until every byte is written.
- **FR-689**: When the target of a write is a symlink, the engine shall refuse before creating anything, as it did before the atomic write.
- **FR-690**: Where answer_mode lets an agent answer a core question, the engine shall ask for the model options (FR-682) before the evidence-answer call, so the agent chooses from the tailored options, and a failed options call shall leave the generic ones.
- **FR-691**: The README shall document `evidence_roots`, the `options` task with its generic-options label, and the rule that a bare file name must resolve to count as evidence.
- **FR-692**: Each `evidence_roots` entry shall resolve (realpath) to a directory inside the repo root; the engine shall refuse any other entry with a config error that names it.
- **FR-693**: When agent evidence is a local path (relative, or absolute under the repo root or an evidence root), the engine shall count it only if the path exists inside the repo root or an evidence root; an absolute path outside them, a `..` escape and a symlink out shall not count; URLs, ticket ids, `#` numbers and commit shas shall be unchanged.
- **FR-694**: When the engine takes option text from the model, it shall strip `*`, `_` and backticks and drop a leading "Recommended" or "(Recommended)", so the label comes only from the real recommended letter.
- **FR-695**: When the engine loads a spec folder it shall delete safe-write temp files that match its own name pattern and are older than one minute; a safe-write shall keep the target's existing file mode and fsync the folder after the rename.
- **FR-696**: When the model's options reply for a question fails, the engine shall record `optionsFailed` for that question in state and not ask again until the next answer clears it.
- **FR-697**: When the model's options reply has the right shape (three non-empty texts, a recommended letter A, B or C, a reason), the engine shall accept it even when a text or the reason is long: it shall trim anything over 400 characters at a word boundary and end it with an ellipsis, and the `options` prompt shall ask for under 300 characters; it shall refuse only a wrong count, a missing or empty text, or a bad recommended letter.
- **FR-698**: In answer_mode agent, the engine shall answer a human-owned question (core, forced or probe) through the `judgment-answer` model task, which has its own system prompt: pick one option letter or give a custom answer with a one-line rationale, never invent facts about the business, and say what is assumed and flag it when a fact is unknown; the answer shall be recorded by:'agent' with that rationale in place of evidence, shown in spec.md and the dashboard log, and refused when the rationale is missing.
- **FR-699**: In answer_mode evidence, the engine shall not use judgment-answer: a human-owned question stays with a human, and an evidence-owned question the agent cannot prove stays declined.
- **FR-700**: In answer_mode agent, when the agent cannot prove an evidence-owned question (the model says it is not answerable, or cites nothing that counts), the engine shall answer it through `judgment-answer`, recorded as a judgment whose rationale begins "No evidence found"; in evidence mode the question stays declined.
- **FR-701**: The model interface shall ask for these reply limits per task: options 3000, judgment-answer 4000, evidence-answer 3000, arch-draft 4000, ambition 3000, compare 3000, plan 12000, stack-challenge 6000, any other task 3000; `model.max_tokens` in spec.config.json (an object task to number) shall override a task's limit.
- **FR-702**: When a reply ends at the token limit (finish_reason "length", or stop_reason "max_tokens"), the engine shall retry that call once with double the limit, counted under the same max_model_calls and max_cost_usd caps; if the retry is cut off too, the call shall fail with the message "reply cut off at the token limit (task X)".
- **FR-703**: When an options reply failed only because it was cut off, the engine shall not record optionsFailed for that question.
- **FR-704**: While the agent answers questions, the engine shall hand the state to the caller after every step, and the `spec` CLI and the dashboard shall save it each time, so a crash or a cap part-way loses no answer and the dashboard sees each answer as it lands.
- **FR-705**: Each model task shall have its own default timeout: plan 300 seconds, stack-challenge 180, arch-draft 120, any other task 90; `model.timeout_ms` in spec.config.json shall override it, a number for every task or an object per task.
- **FR-706**: When a model call times out, the engine shall retry it once with 1.5 times the timeout, counted under the same max_model_calls and max_cost_usd caps; a second timeout shall fail with the message "model timed out after Ns (task X)".
- **FR-707**: When a reply is cut off at the token limit, the error shall carry the usage the provider returned (completion tokens, and reasoning tokens when the provider reports them, and the reply's content length) after the plain message, so the cause is visible.
- **FR-708**: `model.extra_body` in spec.config.json (an object) shall be merged into the request body of an openai-compatible model; it shall not set `model`, `messages` or `max_tokens`, and a config that tries shall be refused with an error naming the key.
- **FR-709**: For an openai-compatible model whose config says `reasoning_param: "openrouter"`, the request shall carry a `reasoning: {effort}` field with the effort for the task: `model.reasoning` (an object task to low, medium or high) overrides the default of medium for plan and stack-challenge; any other task sends nothing unless set; without `reasoning_param` no reasoning field is ever sent; an explicit `reasoning` in `extra_body` wins.
- **FR-710**: The engine shall store the input and output token totals (and the largest single call's tokens) in state.json usage, and shall price them at the current `price_in_per_mtok` / `price_out_per_mtok` whenever it checks the `max_cost_usd` cap, so changing the price (for example to 0 for a free local model) re-prices what was already spent; a state saved with only a dollar figure shall keep it, except that it counts as 0 when both prices are 0.
- **FR-711**: While the stack is challenged, the engine shall challenge up to `stack_concurrency` components at once (default 3, read from spec.config.json), never more than the calls left under `max_calls`, and one at a time when the next batch could pass `max_cost_usd`; it shall show the model what is already on the record for each component (onRecord) so a reworded repeat is not raised; it shall apply replies in plan order whatever order the calls finish in; and it shall save state after every batch so a stop part-way loses nothing.
- **FR-712**: If a stack-challenge reply comes back malformed (for example missing the answer to one of the questions), the engine shall record a `stack-retry` log entry and ask that component again once, on its own, under the same `max_calls` and `max_cost_usd` caps; only a reply still malformed after that one retry stops the run with a model blocker.
- **FR-713**: When a spec starts, the engine shall have the spec model draw the architecture graph before any question is answered: the literal pieces the idea implies (framework, hosting, domain, storage, outside services), each named as a concrete tool, marked assumed with a one-line why and one alternative, saved as arch.json (graph first, Eric 2026-12-16).
- **FR-714**: When an answer is recorded through the CLI or the connector (which runs the CLI), the engine shall redraw the graph as the dashboard already does, so a lead agent and a person see the same graph; a model problem shall never block the answer.
- **FR-715**: The CLI shall provide `spec graph` and the connector `spec_graph`, printing each piece with assumed or confirmed, why, its alternative, and the connections.
- **FR-716**: After a spec starts and after every answer (CLI, connector or dashboard), the engine shall save the spec as a numbered version under versions/NNNN.json holding the state, the graph, who acted, what triggered it, and which graph pieces were added, removed or changed.
- **FR-717**: `spec undo [--to N]`, the connector's `spec_undo` and the dashboard's undo shall restore a saved version (default: the one before the latest), append an `undo` entry to the CURRENT log (the log is never shortened), clear any approval (a restored spec must be approved again), and save the result as a new version, so an undo can itself be undone; undo with no earlier version is refused, and an agent may not undo outside answer_mode agent (FR-652).
- **FR-718**: `spec versions` and the connector's `spec_versions` shall list every version with its number, time, trigger and graph changes.
- **FR-719**: The session shall carry a chat in state.json: `spec chat "<message>"`, the connector's `spec_chat` (as the agent) and the dashboard chat send a message; the spec model (task `chat-turn`) replies in plain English and the reply is saved beside the message.
- **FR-720**: When the spec model says a chat message clearly calls for a change, the engine shall redraw the graph with the recent chat in the drawing input; when it opens a question, that question shall go to the front of the queue and withdraw any approval; every chat turn is saved as a version, so undo covers it.
- **FR-721**: `spec latest` and the connector's `spec_latest` shall print the spec model's last reply and the question waiting, so a lead agent can follow the session.
- **FR-722**: The dashboard shall show the chat at the top of the left column, as a real chat (Eric 2026-12-16): a scrolling history of message bubbles, a typing box (Enter sends, Shift+Enter new line) and a "thinking" line while the spec model replies, with the question card below it; with who said each message (you, lead agent, spec model), and accept a message through POST /api/chat.
- **FR-723**: After start and after every answer or chat turn, when no AI question is waiting, the spec model (task `next-question`) shall write the next question from the graph and the written spec: the gap whose answer would change the most, tied to a piece or a checklist topic, with three options (keep, swap to the alternative, reshape) and a recommended pick whose reason points at what was already said. It is shown after any chat-opened question and before the checklist, on every surface (one ordering: nextItem).
- **FR-724**: The fixed questions are a background checklist. When an AI question is answered, each open checklist item it named in `covers` is answered with "Covered by <ai question>: <answer>", its meta records `coveredBy`, and the log records it, so the spec shows which question covered it and undo can reverse it.
- **FR-725**: A `covers` id that is not an open checklist question is ignored; a malformed AI question is dropped and logged, and the checklist question is shown instead; a model problem never blocks a turn.
- **FR-726**: When the graph changes (and at Done), the spec model (task `review-suggest`) shall suggest the reviews this project needs from the menu security, cost, lock-in, outage, think-bigger, each with a one-line reason pointing at the graph or the spec; unknown kinds and kinds already run are dropped; a model problem never blocks a turn.
- **FR-727**: A review (`spec review <kind>`, connector `spec_review`, dashboard menu, POST /api/review) shall be ONE model call over the whole graph for that kind, never a loop; gaps become questions (rv-qN) asked after chat questions and before the AI's own; the chat gets a one-line summary; any approval is withdrawn if it opened questions; it is saved as a version.
- **FR-728**: `spec reviews`, connector `spec_reviews` and the dashboard show the suggestions with reasons, the full menu, and the reviews already run.
- **FR-729**: Done is a button (`spec done --by <name>`, connector `spec_done`, dashboard Done, POST /api/done): it refreshes the suggestions, approves the spec as the named person, and drafts the build plan (plan.md, plan.json, diagram.mmd); with anything still open it approves nothing and lists every blocker. The old loop-until-quiet stack challenge does not run.
- **FR-730**: The lead agent may press Done only in answer_mode agent (FR-652).
- **FR-731**: answer_mode `lead` (graph-first, two models): the spec model draws, asks and reviews but never answers its own questions; the lead agent answers every question, person-owned ones included, through the connector (`spec_answer` with `reason`) or `--by agent --reason`, and the reason is stored with the answer; an answer with neither reason nor evidence is refused; a person can overrule any answer; approval and Done stay a named person's.

## Proof of done (end to end, before any real project uses it)
1. A recorded run: `spec start` on a realistic idea → questions in the 3+recommended+custom format → some answered by evidence with citations, some by a human through the dashboard → the spec visibly grows → the five expansion steps fire and are recorded → a stack is mapped and antagonized → plan, diagram, cost, build order and traced tasks produced → approval refused while anything is open, allowed after.
2. The same run driven entirely through the CLI by an agent, and through the MCP connector.
3. A fresh-machine install from the kit with no Vallarian services present.
4. Red-first tests for every gate (thin-spec gate, floor, forced questions, overrule reopening, antagonist quiescence).

## Out of scope for this spec
Picking the first Vallarian package to build through it (happens after proof of done, per Eric). Hosted/multi-tenant SaaS version.

## Decisions (closed 2026-12-15, Kira-prime)
- Models: the suggested default is Fable (`claude-fable-5-2`, overridable per run with `SPEC_MODEL`); any provider works through config (`model.provider`: `anthropic` or `openai-compatible` with `model.base_url`, `model.name` and `model.api_key_env`); Vallarian internal runs use our own cluster. Cost cap per spec run is a config setting (`max_cost_usd`, default 2.00) beside `max_model_calls` (default 200 since graph-first, 2026-12-16: each turn adds a redraw and a next-question call); a run that would pass either stops and asks a human.
- Dashboard state: plain files under specs/NNN-slug/ only (diffable, no extra service); the dashboard reads them.
