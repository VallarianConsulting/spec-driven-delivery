# Settings: spec.config.json

This file is generated from the one definition in `src/config/definition.mjs` by `spec config doc`; do not edit it by hand (a test fails when it is out of date).

`spec.config.json` sits at the root of your repo. Every key is optional. The whole file is checked each time the CLI, the dashboard or the MCP connector starts: one wrong key stops the command with exit code 2 and one message that lists every problem. A key the tool does not know is refused and the closest known key is suggested.

Run `spec config check` to see every setting with its value and where the value came from (default, file or environment). It works offline and on a broken file.

## Secrets never go in this file

The file lives in the repo, so a pull request can edit it. A key whose name holds `api_key`, `token`, `secret` or `password`, or a value shaped like a token, is refused and never printed. Name an environment variable instead (it must start with `SPEC_`). Connections to Linear and GitHub keep their tokens outside the repo (see CONNECT-LINEAR.md and CONNECT-GITHUB.md).

## Roles

Models are chosen per role. The `roles` object has the keys `interviewer`, `writer`, `reviewer`; each holds any key a `model` block holds. A role key that is not set inherits from `model`, and a model task that no role owns uses `model`. A file with only `model` behaves as it always did.

| Role | Model tasks |
|---|---|
| interviewer | options, judgment-answer, evidence-answer, next-question, chat-turn, kind-classify |
| writer | arch-draft, card-draft, requirement-sentence, plan |
| reviewer | review-suggest, review, ambition, compare, proportionality, stack-challenge |

## Environment variables

- `SPEC_MODEL`: the model name for every role that has no `SPEC_MODEL_<ROLE>`.
- `SPEC_MODEL_INTERVIEWER`, `SPEC_MODEL_WRITER`, `SPEC_MODEL_REVIEWER`: the model name for that role.
- `SPEC_BASE_URL`, `SPEC_KEY_HOSTS`: where a key may be sent (a key goes only to https hosts you name here, or to this machine).
- `SPEC_FAKE_MODEL`: a script file that replaces every model (tests and recorded runs).
- `SPEC_SAFE_MODE=1`: ignore this file and use the built-in defaults with a person answering.
- `SPEC_CONNECTOR_KEY`: the key that encrypts stored Linear and GitHub connections.

## Keys

### `$schema`

Points an editor at spec.config.schema.json so it can check and complete this file.

- Type: string
- Default: none
- Allowed: text
- Example: `{"$schema":"./spec.config.schema.json"}`

### `answer_mode`

Who answers the questions of a spec: a person, an agent, an agent that must cite evidence, or a lead agent.

- Type: string
- Default: `"human"`
- Allowed: human, agent, evidence or lead
- Example: `{"answer_mode":"human"}`

### `approvers`

The agents that may approve a spec, and the human each one acts for. Only in answer_mode lead, and only through `spec approve --as <agent>` or the MCP approve tool. An agent not on the list is refused; with no list, agents cannot approve. The approval line names both the agent and the human.

- Type: array
- Default: `[]`
- Allowed: a list of object with the keys listed below
- Example: `{"approvers":[{"agent":"build-agent","for":"Ada Lovelace"}]}`

### `approvers[].agent`

The name of the agent that may approve.

- Type: string
- Default: none
- Allowed: text matching ^\S.*$
- Example: `{"approvers":[{"agent":"build-agent"}]}`

### `approvers[].for`

The name of the human the agent approves for.

- Type: string
- Default: none
- Allowed: text matching ^\S.*$
- Example: `{"approvers":[{"for":"Ada Lovelace"}]}`

### `human_name`

The name recorded when a person answers without saying who they are.

- Type: string
- Default: none
- Allowed: text
- Example: `{"human_name":"Ada Lovelace"}`

### `max_model_calls`

The most model calls one spec may make, counted across every role. Left out, it is 150 for a model on your own hosts and 200 for a paid API; `spec config check` shows which one applies.

- Type: integer
- Default: `200`
- Allowed: a whole number, 1 or more
- Example: `{"max_model_calls":200}`

### `max_cost_usd`

The most a spec may spend on model calls, in US dollars, counted across every role.

- Type: number
- Default: `2`
- Allowed: a number, 0 or more
- Example: `{"max_cost_usd":2}`

### `price_in_per_mtok`

The price per million input tokens, in US dollars, for any model that has no price of its own.

- Type: number
- Default: `3`
- Allowed: a number, 0 or more
- Example: `{"price_in_per_mtok":3}`

### `price_out_per_mtok`

The price per million output tokens, in US dollars, for any model that has no price of its own.

- Type: number
- Default: `15`
- Allowed: a number, 0 or more
- Example: `{"price_out_per_mtok":15}`

### `max_stack_rounds`

How many rounds the stack challenge may run before a person takes over.

- Type: integer
- Default: `2`
- Allowed: a whole number, 1 or more
- Example: `{"max_stack_rounds":2}`

### `stack_concurrency`

How many stack challenges may run side by side.

- Type: integer
- Default: `3`
- Allowed: a whole number, 1 or more
- Example: `{"stack_concurrency":3}`

### `evidence_roots`

Folders inside the repo whose files an agent may cite as evidence.

- Type: array
- Default: `[]`
- Allowed: a list of text
- Example: `{"evidence_roots":["docs"]}`

### `evidence_repos`

GitHub repos an agent may cite as evidence, as owner/name, or owner/name@ref to allow only that ref (read only, needs the GitHub connection).

- Type: array
- Default: `[]`
- Allowed: a list of text matching ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(@[^\s:@]+)?$
- Example: `{"evidence_repos":["acme/app@main"]}`

### `notify`

Where the tool tells people what happened (each entry has a type and the fields of that type).

- Type: array
- Default: `[]`
- Allowed: a list of object with the keys listed below
- Example: `{"notify":[{"type":"stdout"}]}`

### `notify[].type`

Which plug-in this entry is.

- Type: string
- Default: none
- Allowed: stdout, webhook, slack or email
- Example: `{"notify":[{"type":"webhook"}]}`

### `notify[].url`

The address a webhook or slack plug-in posts to.

- Type: string
- Default: none
- Allowed: text
- Example: `{"notify":[{"url":"https://hooks.example.com/spec"}]}`

### `notify[].to`

The address an email plug-in sends to.

- Type: string
- Default: none
- Allowed: text
- Example: `{"notify":[{"to":"team@example.com"}]}`

### `notify[].from`

The address an email plug-in sends from.

- Type: string
- Default: none
- Allowed: text
- Example: `{"notify":[{"from":"spec@example.com"}]}`

### `notify[].hostEnv`

The NAME of the environment variable holding the SMTP host.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"notify":[{"hostEnv":"SPEC_NOTIFY_SMTP_HOST"}]}`

### `notify[].portEnv`

The NAME of the environment variable holding the SMTP port.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"notify":[{"portEnv":"SPEC_NOTIFY_SMTP_PORT"}]}`

### `notify[].userEnv`

The NAME of the environment variable holding the SMTP user.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"notify":[{"userEnv":"SPEC_NOTIFY_SMTP_USER"}]}`

### `notify[].passEnv`

The NAME of the environment variable holding the SMTP password.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"notify":[{"passEnv":"SPEC_NOTIFY_SMTP_PASS"}]}`

### `tracker`

Where the tickets of a spec are created: a GitHub repo or a Linear team.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"tracker":{"kind":"linear","team":"TEAM-ID"}}`

### `tracker.kind`

Which tracker holds the tickets.

- Type: string
- Default: none
- Allowed: github or linear
- Example: `{"tracker":{"kind":"linear"}}`

### `tracker.repo`

The repo as owner/name: where a GitHub tracker puts tickets, and the repo spec tickets --link reads pull requests from.

- Type: string
- Default: none
- Allowed: text matching ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$
- Example: `{"tracker":{"repo":"acme/app"}}`

### `tracker.team`

For a Linear tracker: the team id.

- Type: string
- Default: none
- Allowed: text
- Example: `{"tracker":{"team":"TEAM-ID"}}`

### `tracker.project`

For a Linear tracker: the id of a Linear Project of that team (used when epic_kind is project).

- Type: string
- Default: none
- Allowed: text
- Example: `{"tracker":{"project":"PROJECT-ID"}}`

### `tracker.epic`

For a Linear tracker: the id or key of an existing epic ticket to create every ticket under.

- Type: string
- Default: none
- Allowed: text
- Example: `{"tracker":{"epic":"ENG-12"}}`

### `tracker.epic_kind`

Whether an epic is a parent ticket (issue) or a Linear Project (project).

- Type: string
- Default: `"issue"`
- Allowed: issue or project
- Example: `{"tracker":{"epic_kind":"issue"}}`

### `dashboard`

The local dashboard.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"dashboard":{"port":0}}`

### `dashboard.port`

The port the dashboard listens on; 0 picks a free one.

- Type: integer
- Default: `0`
- Allowed: a whole number, 0 or more
- Example: `{"dashboard":{"port":0}}`

### `dashboard.idle_minutes`

Close the dashboard after this many minutes with nobody connected (a fraction is allowed); 0 never closes it.

- Type: number
- Default: `0`
- Allowed: a number, 0 or more
- Example: `{"dashboard":{"idle_minutes":30}}`

### `dashboard.persist_token`

Keep the dashboard link token across restarts so a bookmark keeps working.

- Type: boolean
- Default: `false`
- Allowed: true or false
- Example: `{"dashboard":{"persist_token":false}}`

### `dashboard.public_origin`

The https address the dashboard is reached at when it sits behind a proxy.

- Type: string
- Default: none
- Allowed: text
- Example: `{"dashboard":{"public_origin":"https://spec.example.com"}}`

### `dashboard.auth`

How long a person stays signed in on the public address (it applies only when public_origin is set); who may sign in is never a setting.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"dashboard":{"auth":{"idle_hours":8,"max_days":7}}}`

### `dashboard.auth.idle_hours`

A session ends after this many hours without a request.

- Type: integer
- Default: `8`
- Allowed: a whole number from 1 to 24
- Example: `{"dashboard":{"auth":{"idle_hours":8}}}`

### `dashboard.auth.max_days`

A session ends this many days after it began, however often it was used.

- Type: integer
- Default: `7`
- Allowed: a whole number from 1 to 30
- Example: `{"dashboard":{"auth":{"max_days":7}}}`

### `dashboard.status_timeout_ms`

How long the dashboard waits for the tracker before it shows "status unknown", in milliseconds.

- Type: integer
- Default: `4000`
- Allowed: a whole number, 1 or more
- Example: `{"dashboard":{"status_timeout_ms":4000}}`

### `dashboard.spec_roots`

More folders whose specs the dashboard library lists.

- Type: array
- Default: `[]`
- Allowed: a list of text
- Example: `{"dashboard":{"spec_roots":["../other-repo"]}}`

### `model`

The one model every task uses unless a role below says otherwise.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"model":{"provider":"anthropic","name":"claude-fable-5-2"}}`

### `model.provider`

Which kind of model server to call.

- Type: string
- Default: none
- Allowed: anthropic or openai-compatible
- Example: `{"model":{"provider":"openai-compatible"}}`

### `model.base_url`

Where an openai-compatible server answers; a key is only ever sent over https or to this machine.

- Type: string
- Default: none
- Allowed: text
- Example: `{"model":{"base_url":"http://localhost:8000/v1"}}`

### `model.name`

The model name the server knows; with the anthropic provider and no name, the default is Fable (claude-fable-5-2).

- Type: string
- Default: none
- Allowed: text
- Example: `{"model":{"name":"claude-fable-5-2"}}`

### `model.api_key_env`

The NAME of the environment variable that holds the key (never the key itself); it must start with SPEC_.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"model":{"api_key_env":"SPEC_MODEL_KEY"}}`

### `model.max_concurrent`

How many model calls this one process may have in flight at once; the rest wait their turn, first come first served. With roles, the smallest value named anywhere is used.

- Type: integer
- Default: `2`
- Allowed: a whole number, 1 or more
- Example: `{"model":{"max_concurrent":2}}`

### `model.timeout_ms`

How long one model call may take before it is cut off, in milliseconds: one number for every task, or an object of task name to number. A number you set always wins. Left out, each task has its own default (90 s to 300 s), and a model on your own hosts waits at least 240 s; `spec config check` shows each task and why. A call that times out is never retried.

- Type: either
- Default: none
- Allowed: a whole number, 1 or more, or an object of task name to whole number, 1 or more
- Example: `{"model":{"timeout_ms":90000}}`

### `model.max_tokens`

The reply limit in tokens: an object of task name to number (a task not named keeps its own generous limit).

- Type: either
- Default: none
- Allowed: an object of task name to whole number, 1 or more
- Example: `{"model":{"max_tokens":{"plan":32000}}}`

### `model.extra_body`

Extra fields sent with every request to an openai-compatible server (it may not set model, messages or max_tokens).

- Type: object
- Default: none
- Allowed: an object
- Example: `{"model":{"extra_body":{"top_p":0.9}}}`

### `model.reasoning_param`

How reasoning effort is sent; only "openrouter" is known.

- Type: string
- Default: none
- Allowed: openrouter
- Example: `{"model":{"reasoning_param":"openrouter"}}`

### `model.reasoning`

The reasoning effort per task name: low, medium or high.

- Type: object
- Default: none
- Allowed: an object of task name to low, medium or high
- Example: `{"model":{"reasoning":{"plan":"high"}}}`

### `model.price_in_per_mtok`

What this model charges per million input tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"model":{"price_in_per_mtok":3}}`

### `model.price_out_per_mtok`

What this model charges per million output tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"model":{"price_out_per_mtok":15}}`

### `roles`

A model per role: interviewer, writer and reviewer; a role key that is not set inherits from model.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"roles":{"reviewer":{"name":"claude-fable-5-2"}}}`

### `roles.interviewer`

The interviewer role's model; any key of model.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"roles":{"interviewer":{"name":"claude-fable-5-2"}}}`

### `roles.interviewer.provider`

Which kind of model server to call.

- Type: string
- Default: none
- Allowed: anthropic or openai-compatible
- Example: `{"roles":{"interviewer":{"provider":"openai-compatible"}}}`

### `roles.interviewer.base_url`

Where an openai-compatible server answers; a key is only ever sent over https or to this machine.

- Type: string
- Default: none
- Allowed: text
- Example: `{"roles":{"interviewer":{"base_url":"http://localhost:8000/v1"}}}`

### `roles.interviewer.name`

The model name the server knows; with the anthropic provider and no name, the default is Fable (claude-fable-5-2).

- Type: string
- Default: none
- Allowed: text
- Example: `{"roles":{"interviewer":{"name":"claude-fable-5-2"}}}`

### `roles.interviewer.api_key_env`

The NAME of the environment variable that holds the key (never the key itself); it must start with SPEC_.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"roles":{"interviewer":{"api_key_env":"SPEC_MODEL_KEY"}}}`

### `roles.interviewer.max_concurrent`

How many model calls this one process may have in flight at once; the rest wait their turn, first come first served. With roles, the smallest value named anywhere is used.

- Type: integer
- Default: `2`
- Allowed: a whole number, 1 or more
- Example: `{"roles":{"interviewer":{"max_concurrent":2}}}`

### `roles.interviewer.timeout_ms`

How long one model call may take before it is cut off, in milliseconds: one number for every task, or an object of task name to number. A number you set always wins. Left out, each task has its own default (90 s to 300 s), and a model on your own hosts waits at least 240 s; `spec config check` shows each task and why. A call that times out is never retried.

- Type: either
- Default: none
- Allowed: a whole number, 1 or more, or an object of task name to whole number, 1 or more
- Example: `{"roles":{"interviewer":{"timeout_ms":90000}}}`

### `roles.interviewer.max_tokens`

The reply limit in tokens: an object of task name to number (a task not named keeps its own generous limit).

- Type: either
- Default: none
- Allowed: an object of task name to whole number, 1 or more
- Example: `{"roles":{"interviewer":{"max_tokens":{"plan":32000}}}}`

### `roles.interviewer.extra_body`

Extra fields sent with every request to an openai-compatible server (it may not set model, messages or max_tokens).

- Type: object
- Default: none
- Allowed: an object
- Example: `{"roles":{"interviewer":{"extra_body":{"top_p":0.9}}}}`

### `roles.interviewer.reasoning_param`

How reasoning effort is sent; only "openrouter" is known.

- Type: string
- Default: none
- Allowed: openrouter
- Example: `{"roles":{"interviewer":{"reasoning_param":"openrouter"}}}`

### `roles.interviewer.reasoning`

The reasoning effort per task name: low, medium or high.

- Type: object
- Default: none
- Allowed: an object of task name to low, medium or high
- Example: `{"roles":{"interviewer":{"reasoning":{"plan":"high"}}}}`

### `roles.interviewer.price_in_per_mtok`

What this model charges per million input tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"roles":{"interviewer":{"price_in_per_mtok":3}}}`

### `roles.interviewer.price_out_per_mtok`

What this model charges per million output tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"roles":{"interviewer":{"price_out_per_mtok":15}}}`

### `roles.writer`

The writer role's model; any key of model.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"roles":{"writer":{"name":"claude-fable-5-2"}}}`

### `roles.writer.provider`

Which kind of model server to call.

- Type: string
- Default: none
- Allowed: anthropic or openai-compatible
- Example: `{"roles":{"writer":{"provider":"openai-compatible"}}}`

### `roles.writer.base_url`

Where an openai-compatible server answers; a key is only ever sent over https or to this machine.

- Type: string
- Default: none
- Allowed: text
- Example: `{"roles":{"writer":{"base_url":"http://localhost:8000/v1"}}}`

### `roles.writer.name`

The model name the server knows; with the anthropic provider and no name, the default is Fable (claude-fable-5-2).

- Type: string
- Default: none
- Allowed: text
- Example: `{"roles":{"writer":{"name":"claude-fable-5-2"}}}`

### `roles.writer.api_key_env`

The NAME of the environment variable that holds the key (never the key itself); it must start with SPEC_.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"roles":{"writer":{"api_key_env":"SPEC_MODEL_KEY"}}}`

### `roles.writer.max_concurrent`

How many model calls this one process may have in flight at once; the rest wait their turn, first come first served. With roles, the smallest value named anywhere is used.

- Type: integer
- Default: `2`
- Allowed: a whole number, 1 or more
- Example: `{"roles":{"writer":{"max_concurrent":2}}}`

### `roles.writer.timeout_ms`

How long one model call may take before it is cut off, in milliseconds: one number for every task, or an object of task name to number. A number you set always wins. Left out, each task has its own default (90 s to 300 s), and a model on your own hosts waits at least 240 s; `spec config check` shows each task and why. A call that times out is never retried.

- Type: either
- Default: none
- Allowed: a whole number, 1 or more, or an object of task name to whole number, 1 or more
- Example: `{"roles":{"writer":{"timeout_ms":90000}}}`

### `roles.writer.max_tokens`

The reply limit in tokens: an object of task name to number (a task not named keeps its own generous limit).

- Type: either
- Default: none
- Allowed: an object of task name to whole number, 1 or more
- Example: `{"roles":{"writer":{"max_tokens":{"plan":32000}}}}`

### `roles.writer.extra_body`

Extra fields sent with every request to an openai-compatible server (it may not set model, messages or max_tokens).

- Type: object
- Default: none
- Allowed: an object
- Example: `{"roles":{"writer":{"extra_body":{"top_p":0.9}}}}`

### `roles.writer.reasoning_param`

How reasoning effort is sent; only "openrouter" is known.

- Type: string
- Default: none
- Allowed: openrouter
- Example: `{"roles":{"writer":{"reasoning_param":"openrouter"}}}`

### `roles.writer.reasoning`

The reasoning effort per task name: low, medium or high.

- Type: object
- Default: none
- Allowed: an object of task name to low, medium or high
- Example: `{"roles":{"writer":{"reasoning":{"plan":"high"}}}}`

### `roles.writer.price_in_per_mtok`

What this model charges per million input tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"roles":{"writer":{"price_in_per_mtok":3}}}`

### `roles.writer.price_out_per_mtok`

What this model charges per million output tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"roles":{"writer":{"price_out_per_mtok":15}}}`

### `roles.reviewer`

The reviewer role's model; any key of model.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"roles":{"reviewer":{"name":"claude-fable-5-2"}}}`

### `roles.reviewer.provider`

Which kind of model server to call.

- Type: string
- Default: none
- Allowed: anthropic or openai-compatible
- Example: `{"roles":{"reviewer":{"provider":"openai-compatible"}}}`

### `roles.reviewer.base_url`

Where an openai-compatible server answers; a key is only ever sent over https or to this machine.

- Type: string
- Default: none
- Allowed: text
- Example: `{"roles":{"reviewer":{"base_url":"http://localhost:8000/v1"}}}`

### `roles.reviewer.name`

The model name the server knows; with the anthropic provider and no name, the default is Fable (claude-fable-5-2).

- Type: string
- Default: none
- Allowed: text
- Example: `{"roles":{"reviewer":{"name":"claude-fable-5-2"}}}`

### `roles.reviewer.api_key_env`

The NAME of the environment variable that holds the key (never the key itself); it must start with SPEC_.

- Type: string
- Default: none
- Allowed: text matching ^SPEC_[A-Z0-9_]+$
- Example: `{"roles":{"reviewer":{"api_key_env":"SPEC_MODEL_KEY"}}}`

### `roles.reviewer.max_concurrent`

How many model calls this one process may have in flight at once; the rest wait their turn, first come first served. With roles, the smallest value named anywhere is used.

- Type: integer
- Default: `2`
- Allowed: a whole number, 1 or more
- Example: `{"roles":{"reviewer":{"max_concurrent":2}}}`

### `roles.reviewer.timeout_ms`

How long one model call may take before it is cut off, in milliseconds: one number for every task, or an object of task name to number. A number you set always wins. Left out, each task has its own default (90 s to 300 s), and a model on your own hosts waits at least 240 s; `spec config check` shows each task and why. A call that times out is never retried.

- Type: either
- Default: none
- Allowed: a whole number, 1 or more, or an object of task name to whole number, 1 or more
- Example: `{"roles":{"reviewer":{"timeout_ms":90000}}}`

### `roles.reviewer.max_tokens`

The reply limit in tokens: an object of task name to number (a task not named keeps its own generous limit).

- Type: either
- Default: none
- Allowed: an object of task name to whole number, 1 or more
- Example: `{"roles":{"reviewer":{"max_tokens":{"plan":32000}}}}`

### `roles.reviewer.extra_body`

Extra fields sent with every request to an openai-compatible server (it may not set model, messages or max_tokens).

- Type: object
- Default: none
- Allowed: an object
- Example: `{"roles":{"reviewer":{"extra_body":{"top_p":0.9}}}}`

### `roles.reviewer.reasoning_param`

How reasoning effort is sent; only "openrouter" is known.

- Type: string
- Default: none
- Allowed: openrouter
- Example: `{"roles":{"reviewer":{"reasoning_param":"openrouter"}}}`

### `roles.reviewer.reasoning`

The reasoning effort per task name: low, medium or high.

- Type: object
- Default: none
- Allowed: an object of task name to low, medium or high
- Example: `{"roles":{"reviewer":{"reasoning":{"plan":"high"}}}}`

### `roles.reviewer.price_in_per_mtok`

What this model charges per million input tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"roles":{"reviewer":{"price_in_per_mtok":3}}}`

### `roles.reviewer.price_out_per_mtok`

What this model charges per million output tokens, in US dollars, used to count cost.

- Type: number
- Default: none
- Allowed: a number, 0 or more
- Example: `{"roles":{"reviewer":{"price_out_per_mtok":15}}}`

### `connectors`

The connections to Linear and GitHub.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"connectors":{"linear":{"client_id":"your-own-app-client-id"}}}`

### `connectors.linear`

The Linear connection.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"connectors":{"linear":{"client_id":"your-own-app-client-id"}}}`

### `connectors.linear.client_id`

The public client id of the Linear OAuth app to connect through; the one Vallarian publishes is used when this is not set.

- Type: string
- Default: none
- Allowed: text matching ^[A-Za-z0-9_.-]{4,200}$
- Example: `{"connectors":{"linear":{"client_id":"your-own-app-client-id"}}}`

### `connectors.github`

The GitHub connection.

- Type: object
- Default: none
- Allowed: an object with the keys listed below
- Example: `{"connectors":{"github":{"client_id":"Iv1.your-own-app-client-id"}}}`

### `connectors.github.client_id`

The public client id of the GitHub App to connect through; the one Vallarian publishes is used when this is not set.

- Type: string
- Default: none
- Allowed: text matching ^[A-Za-z0-9_.-]{4,200}$
- Example: `{"connectors":{"github":{"client_id":"Iv1.your-own-app-client-id"}}}`
