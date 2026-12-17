# Quick start — from an empty repo to an approved spec

This walkthrough takes a small idea through the install kit and the `spec` CLI to an
**approved spec** in about ten minutes. Every block of terminal output below is real —
it was pasted from an actual run on 2026-12-15 against `main`, in a fresh empty repo.

What you need:

- **Node 20 or newer** (the webhook notification plug-in uses the built-in `fetch`).
- **git** and an empty directory for your project.
- Optionally an **Anthropic API key** (`ANTHROPIC_API_KEY`) if you want the model-driven
  passes to call a real model. Without one, this walkthrough uses the deterministic
  scripted model that ships with the CLI — the steps are identical either way.

## 1. Install the kit into your repo

The install is one command. It runs in a git repo that has a `package.json`, and it checks for both: it will not make them for you. In an empty folder:

    mkdir my-flowershop && cd my-flowershop
    git init
    npm init -y

Then the install itself:

    npx --yes github:VallarianConsulting/spec-driven-delivery install

You should see a line starting `ok` for each check (node, git, npm, writable, package.json, links, config), then the files it wrote, then a list of next steps. It added the tool to your project as a dev dependency, wrote `spec.config.json` (`answer_mode: human`, no model, no notifications), your CLI entry at `scripts/spec.mjs`, a Claude Code skill, MCP registration for Claude Code and Cursor, the bring-your-own-model and MCP docs, a trace CI workflow, and `docs/GUIDE.md`. If a check fails it says what is wrong and the one fix, and changes nothing. Run it again later and it keeps every file you changed.

Until the package is published on npm the command names GitHub; once it is, `npx @vallarian/spec-driven-delivery install` does the same. To read about the whole path for a team that is not ours (connecting Linear and GitHub, signing in, pushing tickets into an epic), see `docs/GUIDE.md`. This walkthrough stops earlier, at an approved spec.

## 2. What the install wrote

Nothing else is needed on your machine: CI and your scripts run only the installed copy. Check it any time, read only and offline:

    node scripts/spec.mjs doctor

To take it all back out (your specs and every file you changed stay): `node scripts/spec.mjs uninstall`.

## 3. Start a spec

    node scripts/spec.mjs start "a contact form for a flower shop so customers can ask about bouquets"

    Started specs/001-a-contact-form-for-a-flower (answer_mode=human). The spec is live at specs/001-a-contact-form-for-a-flower/spec.md and grows with every answer.

    [fullScope] Describe the final, complete form — including nice-to-haves. Not the minimum, not a "v1".
      (generic options: no model configured)
      A) Take it from the idea as written: "a contact form for a flower shop so customers can ask about bouquets"
      B) Narrower than the idea: only the part the idea names explicitly
      C) Broader than the idea: include the adjacent needs the idea implies
         Recommended because the final form should be the ambitious one; the slice that ships first is chosen separately.
      D) Custom: free text, or a combination such as "A+C" or "D: all of the above"

    Answer with: spec answer fullScope <A|B|C|recommended|"free text">

The spec now lives under `specs/001-.../` as plain files, and it grows with every answer.

## 4. Answer the questions

Every question offers the same four shapes: take the idea as written, narrower, broader,
or your own words (`recommended` follows the engine's own recommendation). Answer, and
the spec records it:

With no model configured, the engine labels the choices it generates itself — the
`(generic options: no model configured)` line under a question tells you the choices are
not tailored to your idea. With a model configured, the choices come from your idea and
the label drops away.

    node scripts/spec.mjs answer fullScope C

    Recorded fullScope: Broader than the idea: include the adjacent needs the idea implies

Then ask for the next question and answer it — here with a custom answer, which is how
you write anything the choices do not cover:

    node scripts/spec.mjs next

      [v1slice] Name v1 explicitly as a slice of the final form: which parts ship first, and which parts of the final form are left out of it?
      (generic options: no model configured)
      A) Take it from the idea as written: "a contact form for a flower shop so customers can ask about bouquets"
         Recommended because staying with the idea as written is the least surprising starting point.
      B) Narrower than the idea: only the part the idea names explicitly
      C) Broader than the idea: include the adjacent needs the idea implies
      D) Custom: free text, or a combination such as "A+C" or "D: all of the above"

    Answer with: spec answer v1slice <A|B|C|recommended|"free text">

    node scripts/spec.mjs answer v1slice "D: only the form itself ships first; delivery scheduling waits for v2"

    Recorded v1slice: only the form itself ships first; delivery scheduling waits for v2

Keep answering until the questions run out. This session had 25 required questions;
when they are all answered, `spec next` prints:

    All required questions are answered.
    Still blocking approval:
      - ambition pass not run
      - compare-to-best not run

Those two passes are the next step — an ambition pass (five things nobody asked for that
would make the idea excellent) and a compare-to-best pass (what the best products in the
category do that the plan does not). A spec is not approved until both have run and every
item they raised has a written decision.

## 5. Run the two passes

**With a real model** (bring your own — see `docs/spec-model.md`): configure one
(`ANTHROPIC_API_KEY` plus `answer_mode: evidence` is the suggested default), then:

    node scripts/spec.mjs ambition run
    node scripts/spec.mjs compare run

**With no model at hand**, the CLI ships a deterministic scripted model for demos and
recorded runs. Point `SPEC_FAKE_MODEL` at a script of the replies:

    cat > demo-model.json <<'EOF'
    {
      "ambition": {
        "proposals": [
          "photo upload so a customer can send the bouquet they saw",
          "a delivery-date picker on the form",
          "an auto-reply that includes the shop's opening hours",
          "a spam filter on submissions",
          "a copy-paste block with the shop's WhatsApp number"
        ]
      },
      "compare": {
        "products": [
          {"name": "Bouqs", "gaps": ["online checkout with delivery scheduling", "photo of the actual arrangement before sending"]},
          {"name": "1-800-Flowers", "gaps": ["same-day local delivery tracking", "a contact form that routes by bouquet type"]}
        ]
      }
    }
    EOF

    SPEC_FAKE_MODEL=demo-model.json node scripts/spec.mjs ambition run
    SPEC_FAKE_MODEL=demo-model.json node scripts/spec.mjs compare run

    ambition recorded: 
      #1 photo upload so a customer can send the bouquet they saw
      #2 a delivery-date picker on the form
      #3 an auto-reply that includes the shop's opening hours
      #4 a spam filter on submissions
      #5 a copy-paste block with the shop's WhatsApp number
    Decide each: spec ambition decide <n> accepted|rejected "<reason>"

    compare recorded: 
      #1 Bouqs: online checkout with delivery scheduling
      #2 Bouqs: photo of the actual arrangement before sending
      #3 1-800-Flowers: same-day local delivery tracking
      #4 1-800-Flowers: a contact form that routes by bouquet type
    Decide each: spec compare decide <n> accepted|rejected "<reason>"

Decide every item, each with a written reason — the reason is part of the record:

    node scripts/spec.mjs ambition decide 1 accepted "worth doing once the form is live"
    node scripts/spec.mjs ambition decide 2 accepted "worth doing once the form is live"
    ...
    node scripts/spec.mjs compare decide 1 accepted "closes a real gap the plan misses"
    ...

    #1 accepted.
    #2 accepted.

Approval refuses while anything is undecided — and a refusal names what is missing:

    node scripts/spec.mjs approve --by "Eric"

    Approval refused (1):
      - compare-to-best not run

## 6. Approve

When `spec status` says nothing blocks approval, a named human approves:

    node scripts/spec.mjs status

    idea: a contact form for a flower shop so customers can ask about bouquets
    answer_mode: human   status: DRAFT
    required questions answered: 25/25
    size: floor paragraph (user-visible (+1)); chosen paragraph
    stack: not planned (run `spec plan` on an approved spec)
    nothing blocks approval

    node scripts/spec.mjs approve --by "Eric"

    APPROVED by Eric on 2026-12-15. Handoff allowed.

`approve` takes the name of the human who said yes; an agent may not approve unless
`answer_mode` is `agent`. Handoff is now allowed: the approved spec is the contract the
build starts from.

## 7. Watch it live: the dashboard

`spec dashboard` opens a live local dashboard for the spec in your current directory —
the same engine and the same records as the CLI, in a browser:

    node scripts/spec.mjs dashboard --as "Eric"

    Live dashboard for 001-a-contact-form-for-a-flower at http://127.0.0.1:37207/?t=<token>
    Bound to 127.0.0.1 only; the token in the URL is required. Answering as Eric. Ctrl+C stops it.

The token is random on every run — redacted here — and so is the port. Add `--no-open`
to print the URL instead of opening a browser.

What loads (no screenshot needed — it is one small page):

- A single dark page titled **spec: live**, with self-hosted fonts and zero external
  calls — everything is served from your machine.
- The **spec header**: status (draft or approved, and by whom), the tier and its floor,
  answered/total progress, model spend against your caps (`usd` against
  `max_cost_usd`, `calls` against `max_model_calls`), and the human the dashboard
  answers as.
- The **next question** with its options — answer it from the browser, or skip it. The
  answer goes through the same engine and lands in the same `specs/001-.../` files the
  CLI writes.
- The **answer log**: every answer so far, who gave it (human or agent), the choice,
  and the evidence behind agent answers.
- The **approval blockers** once the questions run out — the same list `spec status`
  prints.
- The **parsed spec** with its word count against the tier's minimum, the **architecture
  diagram** (drawn after the first answer, and only with a model configured), and the
  **stack rows** once a plan exists.
- **Live without polling**: the page subscribes to Server-Sent Events and repaints when
  the spec folder changes — answer in the CLI and watch it appear in the browser.

The security model in one breath: it binds to `127.0.0.1` only, on a random port, with a
random token per run. The token in the URL opens the page once and is then swapped for
an `HttpOnly` `SameSite=Strict` cookie; every API call requires the token (header or
cookie), and an `Origin` header, when present, must be this server — state changes must
carry it. An agent may not open the dashboard: only a person at the CLI, answering as
the human named by `--as` (or `human_name` in `spec.config.json`).

### All specs, and closing a finished spec

`/library?t=<token>` (printed by `spec dashboard` as "All specs") opens the **All specs** home: every
spec under the dashboard's own `specs/*`, plus every root listed in `spec.config.json` under
`dashboard.spec_roots` (an array of paths, each a folder that holds a `specs/` folder; roots come from the
config only, never from a request). Rows run Needs you, Interview running, Approved, then Closed, with the
filters Live, Closed and Archived and a "+ New spec" button (it starts the spec the way `spec start` does, as
the person named by `--as`). A spec opens at `/s/<id>`, so a bookmark carries it; `/?t=` still opens the
single spec the dashboard was started for.

When a spec is approved and its tickets exist, `spec close --as "<name>"` (or "Close this spec" on the
Wrap-up tab) closes it: it records who and when, and every answer, chat, kind, stakes and cut change is
refused until `spec reopen` makes a new version (`<name>-v2`) that copies it, unlocked; the closed one stays
as the record. `spec archive` hides a spec from the Live and Closed lists (`spec unarchive` brings it back).
The agent may close or reopen only where `answer_mode` is `agent`; the connector tools are `spec_close`,
`spec_reopen` and `spec_archive`. The close-out screen reads each ticket's state from Linear when
`tracker` is `{"kind":"linear","team":"<id>"}` (cached five minutes, never blocking the page) and shows
"Status unknown" otherwise.

## 8. What comes next

- **Plan the build**: `node scripts/spec.mjs plan` turns the approved spec into
  `plan.md`, `plan.json`, `stack.json` and a diagram, then runs the stack challenge.
  See `docs/spec-mcp.md`.
- **Bring your own model**: `docs/spec-model.md` covers Fable as the suggested default,
  any OpenAI-compatible provider, and the rules for keys (only `SPEC_`-prefixed
  environment variable names, ever; a key goes only to a host you chose).
- **Notifications**: set `"notify"` in `spec.config.json` — for example
  `[{"type": "stdout"}]` — and the CLI tells a human when a question needs them, when a
  spec is approved, and when approval is refused. Webhook, Slack and email plug-ins are
  there too; none are required.
- **Claude Code and MCP**: the skill is installed at `.claude/skills/spec/SKILL.md` and
  the MCP registrations are in `.mcp.json` and `.cursor/mcp.json`.
- **Trace CI**: `.github/workflows/trace.yml` checks that every requirement traces to a
  test on every push.

---

*This walkthrough was run on 2026-12-15 against `main` (commit `e25b69e`, after #100).
All terminal output above is verbatim from that run; the only edits are the `...` lines
marking repeated decisions and the redacted dashboard token.*
