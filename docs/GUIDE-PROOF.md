# Guide proof

Spec 012, FR-1226: on a fresh machine account with only Node and git, a person who did not write the tool follows only the guide (`docs/GUIDE.md`) from an empty folder to tickets pushed into an epic that already exists, and the run is recorded verbatim, with every place they stopped or asked a question.

## Real run: pending

The real run has not been done. It needs:

- a person who did not write the tool, on a machine (or machine account) with only Node 20 and git, with only the guide in front of them (Eric's recommendation: one friendly team lead, run on a call);
- a Linear workspace where they can add an app, with an epic that already exists, and a GitHub repo they can read;
- the two apps Vallarian publishes, registered and their client ids in the tool (registered 2026-12-19), or the team's own through `connectors.linear.client_id` and `connectors.github.client_id`;
- the install command working for them: from GitHub today (`npx --yes github:VallarianConsulting/spec-driven-delivery install`), or from npm once the package is published.

Not decided by Eric yet, and needed before this run: whether the package is published to npm (the build does not publish; it only makes sure it could be), and who the outside team lead is.

When it is done, record here, verbatim and in order: each command and its exact output, every place they stopped or asked a question, and the Linear tickets that were created (their parent epic, their creator, the "via Spec tool" footer). Each place they stopped is fixed in the guide, or in a message the tool prints, before the spec is closed.

### What the real run must settle

- `npx --yes github:...` runs the `spec-driven-delivery` bin on a clean machine and does it in under a minute on an ordinary line. The stand-in proves npm picks that bin from a package with this package's four bin names; the real GitHub fetch is the part still to prove.
- `npm install -D github:...` leaves `package.json` valid and a second run is harmless.
- The suite passes on the Node minimum chosen (20): it ran on the build machine's Node, not on a fresh machine with only Node 20.
- Git worktree checkouts answer `git rev-parse --is-inside-work-tree` correctly (the reason `--skip-checks` exists is the case that does not).
- The guide is enough: that is the point of the run. Nothing in it has been read by anyone who did not write it.

## Stand-in run (not the acceptance)

The same steps against stand-in Linear and GitHub servers and a scripted model (`test/guide-acceptance.test.mjs`), starting from an empty folder made with the real `git init` and `npm init -y`: the install (real git, real `npm --version`, the dependency step stands in because it needs the network), `doctor`, adding a person who may sign in, connecting both, starting a spec and answering it by the engine's command line (a person answers in the dashboard), approving and planning, pushing the tickets into the epic that already exists, a rerun that creates nothing twice, and the way back out. Every command the run uses from the guide is checked to be one the guide gives. It proves the tool's side of the flow and that no token appears anywhere but the encrypted file. It does not prove that the guide is enough for a person who did not write it, that the real GitHub fetch works, or that the placeholder client ids have been replaced.

```
$ git init
$ npm init -y
$ npx --yes github:VallarianConsulting/spec-driven-delivery install
ok   node: <version> (needs >=20)
ok   git: inside a git work tree
ok   npm: npm <version>
ok   writable: the folder is writable
ok   package.json: found and valid
ok   links: no kit file is a link (15 checked)
ok   config: no spec.config.json yet
ok   dependency: added @vallarian/spec-driven-delivery as a dev dependency
wrote spec.config.json
wrote scripts/spec.mjs
wrote .claude/skills/spec/SKILL.md
wrote .mcp.json
wrote .cursor/mcp.json
wrote docs/spec-mcp.md
wrote docs/spec-model.md
wrote .github/workflows/trace.yml
wrote spec.config.schema.json
wrote docs/SETTINGS.md
wrote docs/GUIDE.md
wrote docs/CONNECT-LINEAR.md
wrote docs/CONNECT-GITHUB.md
wrote docs/SIGN-IN.md

Next steps (the same order as docs/GUIDE.md):
  1. Open docs/GUIDE.md. It takes about 30 minutes from here to your first tickets.
  2. Sign in: on your own computer there is nothing to do. For people on other computers: node scripts/spec.mjs auth allow <their GitHub name>   (docs/SIGN-IN.md)
  3. Connect Linear:  node scripts/spec.mjs connect linear
  4. Connect GitHub:  node scripts/spec.mjs connect github
  5. Describe one piece of work:  node scripts/spec.mjs start "<your idea>"
  (Your own model key, OpenRouter or Anthropic: docs/GUIDE.md, section 4.)
  6. Open the dashboard and answer its questions:  node scripts/spec.mjs dashboard --as "<your name>"
  7. Push the tickets into an epic you already have:  node scripts/spec.mjs tickets --push --epic-parent <the epic's id or key>
Optional, separate and later (this install does not run it): the trace dashboard workflow, from a copy of the tool's repository: node scripts/dashboard/install.mjs --repo <your repo>
[exit 0]
$ spec doctor
ok   node: <version> (needs >=20)
ok   git: inside a git work tree
ok   npm: npm <version>
ok   writable: the folder is writable
ok   package.json: found and valid
ok   links: no kit file is a link (15 checked)
ok   config: spec.config.json is valid JSON
ok   manifest: .spec-install.json lists 14 files (installed version 0.1.0)
ok   file .claude/skills/spec/SKILL.md: present and unchanged
ok   file .cursor/mcp.json: present and unchanged
ok   file .github/workflows/trace.yml: present and unchanged
ok   file .mcp.json: present and unchanged
ok   file docs/CONNECT-GITHUB.md: present and unchanged
ok   file docs/CONNECT-LINEAR.md: present and unchanged
ok   file docs/GUIDE.md: present and unchanged
ok   file docs/SETTINGS.md: present and unchanged
ok   file docs/SIGN-IN.md: present and unchanged
ok   file docs/spec-mcp.md: present and unchanged
ok   file docs/spec-model.md: present and unchanged
ok   file scripts/spec.mjs: present and unchanged
ok   file spec.config.json: present and unchanged
ok   file spec.config.schema.json: present and unchanged
Everything checked is in order. Doctor changed nothing.
model key: none (a model step is skipped; save one in the dashboard, or see docs/GUIDE.md, section 4)
To use your own model key (OpenRouter or Anthropic): docs/GUIDE.md, section 4.
[exit 0]
$ spec auth allow ada
Added ada to the list. They sign in with their GitHub account.
dashboard.public_origin is not set in spec.config.json, so nobody can reach the dashboard from outside yet (see docs/SIGN-IN.md).
[exit 0]
$ spec auth list
ada  (has not signed in yet; added <date>)
[exit 0]
$ spec connect linear
Open this address to connect Linear (it asks for read access and permission to create issues, as you):
http://<local>/oauth/authorize?client_id=abc4d0f94b46ff98df80b0dcb62557b6&redirect_uri=http%3A%2F%2F127.0.0.1%3A47231%2Foauth%2Flinear%2Fcallback&response_type=code&scope=read%2Cissues%3Acreate&state=<state>&actor=user&code_challenge=<challenge>&code_challenge_method=S256
Waiting up to ten minutes for the answer on <local> ...
Connected to Linear workspace "Acme Inc" as Ada. Granted: read, issues:create.
Linear workspace: Acme Inc
Teams:
  1) ENG  Engineering
  2) OPS  Operations
? Team number or key: 
> ENG
Projects of ENG (optional):
  1) Launch
? Project number, or Enter for none: 
> 
? An existing epic ticket to put every ticket under (id or key like ENG-12), or Enter to create a new epic each time: 
> ENG-12
Saved to spec.config.json: tracker {"kind":"linear","team":"team-1","epic":"ENG-12"}
[exit 0]
$ spec connect github
Open http://<local>/login/device and enter the code WDJB-MJHT
Waiting for you to finish (the code works for 15 minutes) ...
Connected to GitHub as octo (acme (organization)). Granted: contents:read, issues:read, metadata:read, pull_requests:read.
[exit 0]
$ spec connect status
linear: connected to Acme Inc
  connected by Ada on <date>
  granted: read, issues:create
  access expires <date> UTC
github: connected to acme (organization)
  connected by octo on <date>
  granted: contents:read, issues:read, metadata:read, pull_requests:read
  access expires <date> UTC
[exit 0]
$ spec start "<the idea>"
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Started specs/001-add-a-refund-button-to-the (answer_mode=human). The spec is live at specs/001-add-a-refund-button-to-the/spec.md and grows with every answer.

[f-stakes] What is at stake if this goes wrong?
  A) Internal: our own tool or team uses it
     Recommended because this sets how hard the security and outage reviews push, so a small internal tool is not buried in controls it does not need.
  B) Customer-facing: outside users see it or rely on it
  C) Money, health or personal data is involved
  D) Custom: free text, or a combination such as "A+C" or "D: all of the above"

Answer with: spec answer f-stakes <A|B|C|recommended|"free text">
[exit 0]
$ spec answer f-stakes <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-stakes: Customer-facing: outside users see it or rely on it
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
Answer with: spec answer probe:FR-001:failure <A|B|C|recommended|"free text">
  C) It stops the whole flow and asks a human to decide
     Recommended because retry then alert avoids both silent failure and alert spam.
  B) It retries safely and alerts after the retries are spent
  A) It surfaces the error to the user and logs it
[probe:FR-001:failure] What about failure for FR-001? What if it fails?
$ spec next
Recorded f-scope: Ongoing: it keeps running, so someone has to operate, watch and fix it day to day
$ spec answer f-scope <the answer>
[exit 0]
$ spec answer fullScope <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded fullScope: Staff refund whole or partial orders from the shop admin; the customer is emailed a receipt; finance gets a report; every refund is audited and reconciled against the payment provider.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer v1slice <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded v1slice: Whole-order refunds through the payment provider with an audit row and the receipt email; partial refunds and reports are the rest of the final form.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer goal <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded goal: Stop staff leaving the admin to refund orders by hand in the payment dashboard, which loses the audit trail.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer behavior <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded behavior: When a staff member presses Refund on a paid order, the system refunds the order through the payment provider, writes an audit row and emails the customer.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer who <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded who: Support staff press the button; the shop manager approves refunds above two hundred dollars.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-done <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-done: A command whose output proves it works, and a second command that proves the off state
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-env <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-env: Staging only first, promoted to production by a human after checking
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-exists <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-exists: It does not exist: the repo, tickets and merged PRs were searched and nothing matches
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-adopt <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-adopt: An existing tool covers the core, and we write only the glue around it
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-deps <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-deps: It degrades gracefully: the core keeps working and the dependent feature reports unavailable
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-money <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-money: It moves, charges or changes money, prices or billing
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
New follow-up: money-detail
[exit 0]
$ spec answer money-detail <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded money-detail: Up to the original charge only; a manager approves above two hundred dollars; an environment variable kill switch disables the endpoint.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-eyes <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-eyes: Customers will see it, so the owner and a second reviewer sign off first
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-failure <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-failure: It fails safe by doing nothing and retrying, and undo is a documented rollback command
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer f-data <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-data: Personal data that stays inside our own systems
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
New follow-up: data-detail
[exit 0]
$ spec answer data-detail <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded data-detail: Order id, customer email and refund amount, kept seven years in the existing database, readable by finance and support only.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer errors <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded errors: When the payment provider rejects the refund, the system keeps the order paid, records the failure and shows the provider message.
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:failure <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:failure: It retries safely and alerts after the retries are spent
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:undo <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:undo: A documented command restores the previous state
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:scale <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:scale: It slows down gracefully and a limit is documented
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:many-users <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:many-users: Concurrent use is safe because each action is independent
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:phone <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:phone: It works on a phone with the same layout, reflowed
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:cost <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:cost: It adds a small known monthly cost with a budget alert
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:security <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:security: Role-based access with every action written to an audit log
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:observability <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:observability: A health check and an alert fire when it stops working
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:onboarding <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:onboarding: A short written guide and an in-place hint explain it
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-001:demo <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:demo: A live walkthrough including the failure and the undo
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:failure <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:failure: It retries safely and alerts after the retries are spent
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:undo <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:undo: A documented command restores the previous state
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:scale <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:scale: It slows down gracefully and a limit is documented
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:many-users <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:many-users: Concurrent use is safe because each action is independent
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:phone <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:phone: It works on a phone with the same layout, reflowed
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:cost <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:cost: It adds a small known monthly cost with a budget alert
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:security <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:security: Role-based access with every action written to an audit log
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:observability <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:observability: A health check and an alert fire when it stops working
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:onboarding <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:onboarding: A short written guide and an in-place hint explain it
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec answer probe:FR-002:demo <the answer>
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
Recorded probe:FR-002:demo: A live walkthrough including the failure and the undo
Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.
[exit 0]
$ spec ambition run
ambition recorded: 
  #1 Partial refunds by line item
  #2 Automatic customer email with the refund receipt
  #3 A refund report for finance
  #4 Fraud flag on repeat refunds
  #5 Restock the item when it is refunded
Decide each: spec ambition decide <n> accepted|rejected "<reason>"
[exit 0]
$ spec ambition decide 1 accepted decided with the owner
#1 accepted.
[exit 0]
$ spec ambition decide 2 accepted decided with the owner
#2 accepted.
[exit 0]
$ spec ambition decide 3 accepted decided with the owner
#3 accepted.
[exit 0]
$ spec ambition decide 4 rejected decided with the owner
#4 rejected.
[exit 0]
$ spec ambition decide 5 rejected decided with the owner
#5 rejected.
[exit 0]
$ spec compare run
compare recorded: 
  #1 Shopify admin: refund reason codes
  #2 Stripe dashboard: partial refund by amount
  #3 Stripe dashboard: dispute handling
Decide each: spec compare decide <n> accepted|rejected "<reason>"
[exit 0]
$ spec compare decide 1 rejected covered by the audit report
#1 rejected.
[exit 0]
$ spec compare decide 2 rejected covered by the audit report
#2 rejected.
[exit 0]
$ spec compare decide 3 rejected covered by the audit report
#3 rejected.
[exit 0]
$ spec approve --by Eric
!! the proportionality pass failed: unexpected prompt for task proportionality
APPROVED by Eric on <date>. Handoff allowed.
[exit 0]
$ spec plan
Plan written to <folder>/specs/001-add-a-refund-button-to-the: plan.md, plan.json, stack.json, diagram.mmd (total $39.00 per month).
stack: quiescent after 2 rounds over 4 components; plan FINAL
[exit 0]
$ spec dashboard --as "Eric"
Live dashboard for 001-add-a-refund-button-to-the at http://<local>/?t=<token>
All specs: http://<local>/library?t=<token>
Bound to 127.0.0.1 only; the token in the URL is required. Answering as Eric. Ctrl+C stops it.
[exit 0]
$ spec tickets --push --epic-parent ENG-12
Attached 3 ticket(s) to parent ENG-12. No epic was created. Ids are in report/tickets.json; a rerun attaches to the same target. Workspace: Acme Inc.
[exit 0]
$ spec tickets --push --epic-parent ENG-12
Attached 3 ticket(s) to parent ENG-12. No epic was created. Ids are in report/tickets.json; a rerun attaches to the same target. Workspace: Acme Inc.
[exit 0]
$ spec uninstall --yes
remove  .claude/skills/spec/SKILL.md
remove  .cursor/mcp.json
remove  .github/workflows/trace.yml
remove  .mcp.json
remove  docs/CONNECT-GITHUB.md
remove  docs/CONNECT-LINEAR.md
remove  docs/GUIDE.md
remove  docs/SETTINGS.md
remove  docs/SIGN-IN.md
remove  docs/spec-mcp.md
remove  docs/spec-model.md
remove  scripts/spec.mjs
remove  spec.config.schema.json
keep    spec.config.json (you changed it, so it is yours now; delete it yourself or run `spec uninstall --discard-edits`)
remove  the dev dependency @vallarian/spec-driven-delivery from package.json (the install added it)
Stored connections (they live outside this repository, so the uninstall leaves them):
  linear: connected to Acme Inc
    connected by Ada on <date>
    granted: read, issues:create
    access expires <date> UTC
  github: connected to acme (organization)
    connected by octo on <date>
    granted: contents:read, issues:read, metadata:read, pull_requests:read
    access expires <date> UTC
To remove them: `spec connect revoke linear` and `spec connect revoke github` tell the service to end the grant (they need the network); `spec connect reset all` deletes the copies on this machine and needs no network.
Removed 13 files and 8 empty folders and the dev dependency. Your specs, reports, settings you changed and git history were not touched.
[exit 0]
```
