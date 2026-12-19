// Spec 009 FR-900: the ONE definition of spec.config.json. Every key is described here once: its type, its
// default, the values it allows, a one-sentence description and an example. Three things come from this file and
// from nothing else: the validator (validate.mjs), spec.config.schema.json (jsonSchema() below) and
// docs/SETTINGS.md (doc.mjs). Two drift tests compare the committed files with what this file generates.
//
// A small hand-written definition rather than a second source of truth: plan.md allows this fallback when
// a schema library cannot carry a default and a description for every key.

// A node: { type, description, example, default?, enum?, min?, pattern?, items?, props?, open? }
//   type    string | integer | number | boolean | array | object
//   props   the keys of an object node (a strict object: any other key is refused)
//   items   the node every element of an array node must satisfy
//   max     an upper limit for a number or an integer (spec 013: the session settings)
//   open    an object node whose keys are free (extra_body, reasoning: key names the user picks)
const str = (description, example, o = {}) => ({ type: 'string', description, example, ...o });
const int = (description, example, o = {}) => ({ type: 'integer', description, example, ...o });
const num = (description, example, o = {}) => ({ type: 'number', description, example, ...o });
const bool = (description, example, o = {}) => ({ type: 'boolean', description, example, ...o });
const arr = (description, example, items, o = {}) => ({ type: 'array', description, example, items, ...o });
const obj = (description, example, props, o = {}) => ({ type: 'object', description, example, props, ...o });
// A value that may be one of several shapes (a number for every task, or an object of task to number).
const either = (description, example, ...anyOf) => ({ type: 'either', description, example, anyOf });
// An object whose keys are free (task names) and whose values all satisfy `values`.
const mapOf = (description, example, values) => ({ type: 'object', description, example, props: {}, open: true, values });

// SPEC_ names only: spec.config.json lives in the repo, so a pull request can edit it, and it may never point at
// an arbitrary secret of the machine (AWS_*). The rule that existed before spec 009 and stays (FR-904).
const ENV_NAME = '^SPEC_[A-Z0-9_]+$';
export const ENV_NAME_RE = new RegExp(ENV_NAME);

// The keys a model block holds. A role (interviewer, writer, reviewer) holds the same keys (FR-905).
const modelProps = () => ({
  provider: str('Which kind of model server to call.', 'openai-compatible', { enum: ['anthropic', 'openai-compatible'] }),
  base_url: str('Where an openai-compatible server answers; a key is only ever sent over https or to this machine.', 'http://localhost:8000/v1'),
  name: str('The model name the server knows; with the anthropic provider and no name, the default is Fable (claude-fable-5-2).', 'claude-fable-5-2'),
  api_key_env: str('The NAME of the environment variable that holds the key (never the key itself); it must start with SPEC_.', 'SPEC_MODEL_KEY', { pattern: ENV_NAME }),
  max_concurrent: int('How many model calls this one process may have in flight at once; the rest wait their turn, first come first served. With roles, the smallest value named anywhere is used.', 2, { min: 1, default: 2 }),
  timeout_ms: either('How long one model call may take before it is cut off, in milliseconds: one number for every task, or an object of task name to number. A number you set always wins. Left out, each task has its own default (90 s to 300 s), and a model on your own hosts waits at least 240 s; `spec config check` shows each task and why. A call that times out is never retried.', 90000, int('One timeout for every task.', 90000, { min: 1 }), mapOf('A timeout per task name.', { plan: 300000 }, int('A timeout in milliseconds.', 300000, { min: 1 }))),
  max_tokens: either('The reply limit in tokens: an object of task name to number (a task not named keeps its own generous limit).', { plan: 32000 }, mapOf('A reply limit per task name.', { plan: 32000 }, int('A reply limit in tokens.', 32000, { min: 1 }))),
  extra_body: obj('Extra fields sent with every request to an openai-compatible server (it may not set model, messages or max_tokens).', { top_p: 0.9 }, {}, { open: true }),
  reasoning_param: str('How reasoning effort is sent; only "openrouter" is known.', 'openrouter', { enum: ['openrouter'] }),
  reasoning: mapOf('The reasoning effort per task name: low, medium or high.', { plan: 'high' }, str('One effort level.', 'high', { enum: ['low', 'medium', 'high'] })),
  price_in_per_mtok: num('What this model charges per million input tokens, in US dollars, used to count cost.', 3, { min: 0 }),
  price_out_per_mtok: num('What this model charges per million output tokens, in US dollars, used to count cost.', 15, { min: 0 }),
});

export const ROLE_NAMES = ['interviewer', 'writer', 'reviewer'];

export const DEFINITION = obj('The settings file of the spec tool.', {}, {
  $schema: str('Points an editor at spec.config.schema.json so it can check and complete this file.', './spec.config.schema.json'),
  answer_mode: str('Who answers the questions of a spec: a person, an agent, an agent that must cite evidence, or a lead agent.', 'human', { enum: ['human', 'agent', 'evidence', 'lead'], default: 'human' }),
  approvers: arr('The agents that may approve a spec, and the human each one acts for. Only in answer_mode lead, and only through `spec approve --as <agent>` or the MCP approve tool. An agent not on the list is refused; with no list, agents cannot approve. The approval line names both the agent and the human.', [{ agent: 'build-agent', for: 'Ada Lovelace' }], obj('One agent and the human it approves for.', { agent: 'build-agent', for: 'Ada Lovelace' }, {
    agent: str('The name of the agent that may approve.', 'build-agent', { pattern: '^\\S.*$' }),
    for: str('The name of the human the agent approves for.', 'Ada Lovelace', { pattern: '^\\S.*$' }),
  }), { default: [] }),
  human_name: str('The name recorded when a person answers without saying who they are.', 'Ada Lovelace'),
  max_model_calls: int('The most model calls one spec may make, counted across every role. Left out, it is 150 for a model on your own hosts and 200 for a paid API; `spec config check` shows which one applies.', 200, { min: 1, default: 200 }),
  max_cost_usd: num('The most a spec may spend on model calls, in US dollars, counted across every role.', 2, { min: 0, default: 2 }),
  price_in_per_mtok: num('The price per million input tokens, in US dollars, for any model that has no price of its own.', 3, { min: 0, default: 3 }),
  price_out_per_mtok: num('The price per million output tokens, in US dollars, for any model that has no price of its own.', 15, { min: 0, default: 15 }),
  max_stack_rounds: int('How many rounds the stack challenge may run before a person takes over.', 2, { min: 1, default: 2 }),
  stack_concurrency: int('How many stack challenges may run side by side.', 3, { min: 1, default: 3 }),
  evidence_roots: arr('Folders inside the repo whose files an agent may cite as evidence.', ['docs'], str('A folder path inside the repo.', 'docs'), { default: [] }),
  evidence_repos: arr('GitHub repos an agent may cite as evidence, as owner/name, or owner/name@ref to allow only that ref (read only, needs the GitHub connection).', ['acme/app@main'], str('A repo as owner/name, with an optional @ref.', 'acme/app@main', { pattern: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(@[^\\s:@]+)?$' }), { default: [] }),
  notify: arr('Where the tool tells people what happened (each entry has a type and the fields of that type).', [{ type: 'stdout' }], obj('One notification plug-in.', { type: 'stdout' }, {
    type: str('Which plug-in this entry is.', 'webhook', { enum: ['stdout', 'webhook', 'slack', 'email'] }),
    url: str('The address a webhook or slack plug-in posts to.', 'https://hooks.example.com/spec'),
    to: str('The address an email plug-in sends to.', 'team@example.com'),
    from: str('The address an email plug-in sends from.', 'spec@example.com'),
    hostEnv: str('The NAME of the environment variable holding the SMTP host.', 'SPEC_NOTIFY_SMTP_HOST', { pattern: ENV_NAME }),
    portEnv: str('The NAME of the environment variable holding the SMTP port.', 'SPEC_NOTIFY_SMTP_PORT', { pattern: ENV_NAME }),
    userEnv: str('The NAME of the environment variable holding the SMTP user.', 'SPEC_NOTIFY_SMTP_USER', { pattern: ENV_NAME }),
    passEnv: str('The NAME of the environment variable holding the SMTP password.', 'SPEC_NOTIFY_SMTP_PASS', { pattern: ENV_NAME }),
  }), { default: [] }),
  tracker: obj('Where the tickets of a spec are created: a GitHub repo or a Linear team.', { kind: 'linear', team: 'TEAM-ID' }, {
    kind: str('Which tracker holds the tickets.', 'linear', { enum: ['github', 'linear'] }),
    repo: str('The repo as owner/name: where a GitHub tracker puts tickets, and the repo spec tickets --link reads pull requests from.', 'acme/app', { pattern: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' }),
    team: str('For a Linear tracker: the team id.', 'TEAM-ID'),
    project: str('For a Linear tracker: the id of a Linear Project of that team (used when epic_kind is project).', 'PROJECT-ID'),
    epic: str('For a Linear tracker: the id or key of an existing epic ticket to create every ticket under.', 'ENG-12'),
    epic_kind: str('Whether an epic is a parent ticket (issue) or a Linear Project (project).', 'issue', { enum: ['issue', 'project'], default: 'issue' }),
  }),
  dashboard: obj('The local dashboard.', { port: 0 }, {
    port: int('The port the dashboard listens on; 0 picks a free one.', 0, { min: 0, default: 0 }),
    idle_minutes: num('Close the dashboard after this many minutes with nobody connected (a fraction is allowed); 0 never closes it.', 30, { min: 0, default: 0 }),
    persist_token: bool('Keep the dashboard link token across restarts so a bookmark keeps working.', false, { default: false }),
    public_origin: str('The https address the dashboard is reached at when it sits behind a proxy.', 'https://spec.example.com'),
    auth: obj('How long a person stays signed in on the public address (it applies only when public_origin is set); who may sign in is never a setting.', { idle_hours: 8, max_days: 7 }, {
      idle_hours: int('A session ends after this many hours without a request.', 8, { min: 1, max: 24, default: 8 }),
      max_days: int('A session ends this many days after it began, however often it was used.', 7, { min: 1, max: 30, default: 7 }),
    }),
    status_timeout_ms: int('How long the dashboard waits for the tracker before it shows "status unknown", in milliseconds.', 4000, { min: 1, default: 4000 }),
    spec_roots: arr('More folders whose specs the dashboard library lists.', ['../other-repo'], str('A folder path.', '../other-repo'), { default: [] }),
  }),
  model: obj('The one model every task uses unless a role below says otherwise.', { provider: 'anthropic', name: 'claude-fable-5-2' }, modelProps()),
  roles: obj('A model per role: interviewer, writer and reviewer; a role key that is not set inherits from model.', { reviewer: { name: 'claude-fable-5-2' } }, Object.fromEntries(ROLE_NAMES.map((r) => [r, obj(`The ${r} role's model; any key of model.`, { name: 'claude-fable-5-2' }, modelProps())]))),
  connectors: obj('The connections to Linear and GitHub.', { linear: { client_id: 'your-own-app-client-id' } }, {
    linear: obj('The Linear connection.', { client_id: 'your-own-app-client-id' }, {
      client_id: str('The public client id of the Linear OAuth app to connect through; the one Vallarian publishes is used when this is not set.', 'your-own-app-client-id', { pattern: '^[A-Za-z0-9_.-]{4,200}$' }),
    }),
    github: obj('The GitHub connection.', { client_id: 'Iv1.your-own-app-client-id' }, {
      client_id: str('The public client id of the GitHub App to connect through; the one Vallarian publishes is used when this is not set.', 'Iv1.your-own-app-client-id', { pattern: '^[A-Za-z0-9_.-]{4,200}$' }),
    }),
  }),
});

// -- walking the definition ------------------------------------------------------------------------

/** Every key as a flat list: { path, type, default, allowed, description, example } in definition order. */
export function flatten(node = DEFINITION, prefix = '') {
  const rows = [];
  const visit = (n, path) => {
    if (path) rows.push({ path, type: n.type, default: n.default, hasDefault: 'default' in n, allowed: allowedOf(n), description: n.description, example: n.example });
    if (n.type === 'object' && n.props) for (const [k, v] of Object.entries(n.props)) visit(v, path ? `${path}.${k}` : k);
    if (n.type === 'array' && n.items && n.items.type === 'object') for (const [k, v] of Object.entries(n.items.props || {})) visit(v, `${path}[].${k}`);
  };
  visit(node, prefix);
  return rows;
}

export function allowedOf(n) {
  if (n.type === 'either') return n.anyOf.map((x) => allowedOf(x)).join(', or ');
  if (n.type === 'object' && n.values) return `an object of task name to ${allowedOf(n.values).replace(/^an? /, '')}`;
  if (n.enum) return n.enum.length > 2 ? `${n.enum.slice(0, -1).join(', ')} or ${n.enum[n.enum.length - 1]}` : n.enum.join(' or ');
  if (n.pattern) return `text matching ${n.pattern}`;
  if (n.type === 'integer') return n.min !== undefined && n.max !== undefined ? `a whole number from ${n.min} to ${n.max}` : n.min !== undefined ? `a whole number, ${n.min} or more` : 'a whole number';
  if (n.type === 'number') return n.min !== undefined ? `a number, ${n.min} or more` : 'a number';
  if (n.type === 'boolean') return 'true or false';
  if (n.type === 'array') return `a list of ${n.items ? allowedOf(n.items).replace(/^an? /, '') : 'values'}`;
  if (n.type === 'object') return n.open ? 'an object' : 'an object with the keys listed below';
  return 'text';
}

const jsType = { string: 'string', integer: 'integer', number: 'number', boolean: 'boolean', array: 'array', object: 'object' };

function schemaOf(n) {
  if (n.type === 'either') return { anyOf: n.anyOf.map(schemaOf), description: n.description };
  const s = { type: jsType[n.type], description: n.description };
  if (n.enum) s.enum = n.enum;
  if (n.pattern) s.pattern = n.pattern;
  if (n.min !== undefined) s.minimum = n.min;
  if (n.max !== undefined) s.maximum = n.max;
  if ('default' in n) s.default = n.default;
  if (n.type === 'array' && n.items) s.items = schemaOf(n.items);
  if (n.type === 'object') {
    if (n.props && Object.keys(n.props).length) { s.properties = Object.fromEntries(Object.entries(n.props).map(([k, v]) => [k, schemaOf(v)])); s.additionalProperties = false; }
    else s.additionalProperties = n.values ? schemaOf(n.values) : true;
  }
  return s;
}

/** spec.config.schema.json, generated (FR-900). Pretty-printed with a trailing newline, exactly as committed. */
export function jsonSchema() {
  const root = schemaOf(DEFINITION);
  return JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'spec.config.json', ...root }, null, 2) + '\n';
}

/** The paths of every key that has no one-sentence description (FR-901: a test fails when this is not empty). */
export function undescribed(node = DEFINITION) {
  return flatten(node).filter((r) => typeof r.description !== 'string' || !/^[^\n]{12,}[.)]$/.test(r.description.trim())).map((r) => r.path);
}
