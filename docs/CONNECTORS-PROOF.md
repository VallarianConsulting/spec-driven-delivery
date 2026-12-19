# Connectors proof

Spec 009, FR-971: on a fresh Linear workspace and a repo the connecting person owns, connect both, run one spec from idea to an approved plan, push its tickets into an epic that already exists in that workspace, and record the run verbatim.

## Real run: pending

The real run has not been done. It needs the two shared apps Vallarian publishes (the Linear OAuth application and the GitHub App), a fresh Linear workspace and a repo a person owns, and a person signing in at linear.app and github.com. None of that was available to the build, so nothing below claims it. The apps are registered (2026-12-19) and their client ids ship in `src/connectors/constants.mjs`, no longer placeholders; the stand-in run below used them.

When it is done, record here, verbatim and in order: each command and its exact output, the workspace and repo used, the epic pushed into, the Linear tickets created (with their creator and the "via Spec tool" footer visible), and what Linear and GitHub actually asked on the authorize pages. Also settle the assumptions the plan names, each with the evidence: that Linear accepts the loopback redirect, that `read` and `issues:create` are enough to create a child issue and an attachment, that a plain member can authorize the shared app, that the hidden marker survives Linear's markdown, and that GitHub's device flow is enabled on the App.

## Stand-in run (not the acceptance)

The same steps against local stand-in servers for Linear and GitHub (`test/connectors-acceptance.test.mjs`), with a scripted model. It proves the tool's side of the flow and that no token appears anywhere but the encrypted file. It does not prove anything about the real services. Every line below is the run's own output.

```
$ spec connect linear
Open this address to connect Linear (it asks for read access and permission to create issues, as you):
http://127.0.0.1:34005/oauth/authorize?client_id=abc4d0f94b46ff98df80b0dcb62557b6&redirect_uri=http%3A%2F%2F127.0.0.1%3A47231%2Foauth%2Flinear%2Fcallback&response_type=code&scope=read%2Cissues%3Acreate&state=LGhg03DgkxuCQwdHSKLEpnNTqFATYeGiOWeLNkdIC3Q&actor=user&code_challenge=XxNyz-rhYUUyjB3GvSoNxAy-ktNFEQFmop2QRcq65l4&code_challenge_method=S256
Waiting up to ten minutes for the answer on 127.0.0.1:47231 ...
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
Open http://127.0.0.1:41751/login/device and enter the code WDJB-MJHT
Waiting for you to finish (the code works for 15 minutes) ...
Connected to GitHub as octo (acme (organization)). Granted: contents:read, issues:read, metadata:read, pull_requests:read.
[exit 0]
$ spec connect status
linear: connected to Acme Inc
  connected by Ada on 2026-12-17
  granted: read, issues:create
  access expires 2026-12-18 21:32 UTC
github: connected to acme (organization)
  connected by octo on 2026-12-17
  granted: contents:read, issues:read, metadata:read, pull_requests:read
  access expires 2026-12-18 05:33 UTC
[exit 0]
$ spec config check
Settings from /tmp/acc-root-sS7nB9/spec.config.json (checked: no problems).

$schema                               (not set)  [default]
answer_mode                           "human"  [default]
human_name                            (not set)  [default]
max_model_calls                       200  [default]
max_cost_usd                          2  [default]
price_in_per_mtok                     3  [default]
price_out_per_mtok                    15  [default]
max_stack_rounds                      2  [default]
stack_concurrency                     3  [default]
evidence_roots                        []  [default]
evidence_repos                        []  [default]
notify                                []  [default]
tracker.kind                          "linear"  [file]
tracker.repo                          "acme/app"  [file]
tracker.team                          "team-1"  [file]
tracker.project                       (not set)  [default]
tracker.epic                          "ENG-12"  [file]
tracker.epic_kind                     "issue"  [default]
dashboard.port                        0  [default]
dashboard.idle_minutes                0  [default]
dashboard.persist_token               false  [default]
dashboard.public_origin               (not set)  [default]
dashboard.status_timeout_ms           4000  [default]
dashboard.spec_roots                  []  [default]
model.provider                        (not set)  [default]
model.base_url                        (not set)  [default]
model.name                            (not set)  [default]
model.api_key_env                     (not set)  [default]
model.timeout_ms                      (not set)  [default]
model.max_tokens                      (not set)  [default]
model.extra_body                      (not set)  [default]
model.reasoning_param                 (not set)  [default]
model.reasoning                       (not set)  [default]
model.price_in_per_mtok               (not set)  [default]
model.price_out_per_mtok              (not set)  [default]
roles.interviewer.provider            (not set)  [default]
roles.interviewer.base_url            (not set)  [default]
roles.interviewer.name                (not set)  [default]
roles.interviewer.api_key_env         (not set)  [default]
roles.interviewer.timeout_ms          (not set)  [default]
roles.interviewer.max_tokens          (not set)  [default]
roles.interviewer.reasoning_param     (not set)  [default]
roles.interviewer.price_in_per_mtok   (not set)  [default]
roles.interviewer.price_out_per_mtok  (not set)  [default]
roles.writer.provider                 (not set)  [default]
roles.writer.base_url                 (not set)  [default]
roles.writer.name                     (not set)  [default]
roles.writer.api_key_env              (not set)  [default]
roles.writer.timeout_ms               (not set)  [default]
roles.writer.max_tokens               (not set)  [default]
roles.writer.reasoning_param          (not set)  [default]
roles.writer.price_in_per_mtok        (not set)  [default]
roles.writer.price_out_per_mtok       (not set)  [default]
roles.reviewer.provider               (not set)  [default]
roles.reviewer.base_url               (not set)  [default]
roles.reviewer.name                   (not set)  [default]
roles.reviewer.api_key_env            (not set)  [default]
roles.reviewer.timeout_ms             (not set)  [default]
roles.reviewer.max_tokens             (not set)  [default]
roles.reviewer.reasoning_param        (not set)  [default]
roles.reviewer.price_in_per_mtok      (not set)  [default]
roles.reviewer.price_out_per_mtok     (not set)  [default]
connectors.linear.client_id           (not set)  [default]
connectors.github.client_id           (not set)  [default]
[exit 0]
$ spec start Add a refund button to the shop admin so staff can refund an order --stakes customer --mode human
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Started specs/001-add-a-refund-button-to-the (answer_mode=human). The spec is live at specs/001-add-a-refund-button-to-the/spec.md and grows with every answer.
!! [fullScope] options-error: model error: unexpected prompt for task options; the generic options stay

[fullScope] Describe the final, complete form — including nice-to-haves. Not the minimum, not a "v1".
  (generic options: the model gave no usable options)
  A) Keep it as the idea describes
  B) Narrower than the idea: only the part the idea names explicitly
  C) Broader than the idea: include the adjacent needs the idea implies
     Recommended because the final form should be the ambitious one; the slice that ships first is chosen separately.
  D) Custom: free text, or a combination such as "A+C" or "D: all of the above"

Answer with: spec answer fullScope <A|B|C|recommended|"free text">
[exit 0]
$ spec answer fullScope D: Staff refund whole or partial orders from the shop admin; the customer is emailed a receipt; finance gets a report; every refund is audited and reconciled against the payment provider.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded fullScope: Staff refund whole or partial orders from the shop admin; the customer is emailed a receipt; finance gets a report; every refund is audited and reconciled against the payment provider.
[exit 0]
$ spec answer v1slice D: Whole-order refunds through the payment provider with an audit row and the receipt email; partial refunds and reports are the rest of the final form.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded v1slice: Whole-order refunds through the payment provider with an audit row and the receipt email; partial refunds and reports are the rest of the final form.
[exit 0]
$ spec answer goal D: Stop staff leaving the admin to refund orders by hand in the payment dashboard, which loses the audit trail.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded goal: Stop staff leaving the admin to refund orders by hand in the payment dashboard, which loses the audit trail.
[exit 0]
$ spec answer behavior D: When a staff member presses Refund on a paid order, the system refunds the order through the payment provider, writes an audit row and emails the customer.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded behavior: When a staff member presses Refund on a paid order, the system refunds the order through the payment provider, writes an audit row and emails the customer.
[exit 0]
$ spec answer who D: Support staff press the button; the shop manager approves refunds above two hundred dollars.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded who: Support staff press the button; the shop manager approves refunds above two hundred dollars.
[exit 0]
$ spec answer f-done A
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-done: A command whose output proves it works, and a second command that proves the off state
[exit 0]
$ spec answer f-env A
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-env: Staging only first, promoted to production by a human after checking
[exit 0]
$ spec answer f-exists A
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-exists: It does not exist: the repo, tickets and merged PRs were searched and nothing matches
[exit 0]
$ spec answer f-adopt B
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-adopt: An existing tool covers the core, and we write only the glue around it
[exit 0]
$ spec answer f-deps A
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-deps: It degrades gracefully: the core keeps working and the dependent feature reports unavailable
[exit 0]
$ spec answer f-money C
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-money: It moves, charges or changes money, prices or billing
New follow-up: money-detail
[exit 0]
$ spec answer money-detail D: Up to the original charge only; a manager approves above two hundred dollars; an environment variable kill switch disables the endpoint.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded money-detail: Up to the original charge only; a manager approves above two hundred dollars; an environment variable kill switch disables the endpoint.
[exit 0]
$ spec answer f-eyes C
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-eyes: Customers will see it, so the owner and a second reviewer sign off first
[exit 0]
$ spec answer f-failure B
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-failure: It fails safe by doing nothing and retrying, and undo is a documented rollback command
[exit 0]
$ spec answer f-data B
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded f-data: Personal data that stays inside our own systems
New follow-up: data-detail
[exit 0]
$ spec answer data-detail D: Order id, customer email and refund amount, kept seven years in the existing database, readable by finance and support only.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded data-detail: Order id, customer email and refund amount, kept seven years in the existing database, readable by finance and support only.
[exit 0]
$ spec answer errors D: When the payment provider rejects the refund, the system keeps the order paid, records the failure and shows the provider message.
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded errors: When the payment provider rejects the refund, the system keeps the order paid, records the failure and shows the provider message.
[exit 0]
$ spec answer probe:FR-001:failure R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:failure: It retries safely and alerts after the retries are spent
[exit 0]
$ spec answer probe:FR-001:undo R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:undo: A documented command restores the previous state
[exit 0]
$ spec answer probe:FR-001:scale R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:scale: It slows down gracefully and a limit is documented
[exit 0]
$ spec answer probe:FR-001:many-users R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:many-users: Concurrent use is safe because each action is independent
[exit 0]
$ spec answer probe:FR-001:phone R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:phone: It works on a phone with the same layout, reflowed
[exit 0]
$ spec answer probe:FR-001:cost R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:cost: It adds a small known monthly cost with a budget alert
[exit 0]
$ spec answer probe:FR-001:security R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:security: Role-based access with every action written to an audit log
[exit 0]
$ spec answer probe:FR-001:observability R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:observability: A health check and an alert fire when it stops working
[exit 0]
$ spec answer probe:FR-001:onboarding R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:onboarding: A short written guide and an in-place hint explain it
[exit 0]
$ spec answer probe:FR-001:demo R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-001:demo: A live walkthrough including the failure and the undo
[exit 0]
$ spec answer probe:FR-002:failure R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:failure: It retries safely and alerts after the retries are spent
[exit 0]
$ spec answer probe:FR-002:undo R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:undo: A documented command restores the previous state
[exit 0]
$ spec answer probe:FR-002:scale R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:scale: It slows down gracefully and a limit is documented
[exit 0]
$ spec answer probe:FR-002:many-users R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:many-users: Concurrent use is safe because each action is independent
[exit 0]
$ spec answer probe:FR-002:phone R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:phone: It works on a phone with the same layout, reflowed
[exit 0]
$ spec answer probe:FR-002:cost R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:cost: It adds a small known monthly cost with a budget alert
[exit 0]
$ spec answer probe:FR-002:security R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:security: Role-based access with every action written to an audit log
[exit 0]
$ spec answer probe:FR-002:observability R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:observability: A health check and an alert fire when it stops working
[exit 0]
$ spec answer probe:FR-002:onboarding R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
!! no AI question: the model failed (unexpected prompt for task next-question)
Recorded probe:FR-002:onboarding: A short written guide and an in-place hint explain it
[exit 0]
$ spec answer probe:FR-002:demo R
!! diagram not redrawn: the model failed (unexpected prompt for task arch-draft)
Recorded probe:FR-002:demo: A live walkthrough including the failure and the undo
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
APPROVED by Eric on 2026-12-17. Handoff allowed.
[exit 0]
$ spec plan
Plan written to /tmp/acc-root-sS7nB9/specs/001-add-a-refund-button-to-the: plan.md, plan.json, stack.json, diagram.mmd (total $39.00 per month).
stack: quiescent after 2 rounds over 4 components; plan FINAL
[exit 0]
$ spec tickets --push
Attached 3 ticket(s) to parent ENG-12. No epic was created. Ids are in report/tickets.json; a rerun attaches to the same target. Workspace: Acme Inc.
[exit 0]
$ spec tickets --link
T-001: added https://github.com/acme/app/pull/1
Linked 1 address(es) to Linear (0 already there). Read from acme/app; nothing was written to GitHub.
[exit 0]
$ spec tickets --push
Attached 3 ticket(s) to parent ENG-12. No epic was created. Ids are in report/tickets.json; a rerun attaches to the same target. Workspace: Acme Inc.
[exit 0]
```
