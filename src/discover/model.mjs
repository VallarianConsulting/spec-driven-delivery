// Discovery v2 — the single door to a language model (spec 006 FR-615).
// Everything that needs judgement (evidence answering, the ambition pass,
// compare-to-best) calls `model.run(task, input)` and gets back plain JSON.
//   FakeModel      deterministic, scripted: for tests and recorded runs
//   AnthropicModel real provider, used only when ANTHROPIC_API_KEY is set
//   resolveModel   picks one; with neither, `model` is null and `note` is the
//                  loud "skipped: no model configured" the callers must print
//                  and record. A gate never passes because the model was absent.
import { readFileSync } from 'node:fs';

export const NO_MODEL_MESSAGE = 'skipped: no model configured';

export class FakeModel {
  // `usage` ({input_tokens, output_tokens}) is reported after every call, so
  // cost caps can be tested without a network.
  constructor(script = {}, { usage = null } = {}) {
    this.script = script;
    this.calls = [];
    this.usage = usage;
    this.lastUsage = null;
  }
  async run(task, input = {}) {
    this.calls.push({ task, input });
    this.lastUsage = this.usage;
    const s = this.script[task];
    if (s === undefined) throw new Error(`FakeModel has no script for task "${task}"`);
    if (task === 'evidence-answer') return s[input.question?.id] ?? { answerable: false };
    return typeof s === 'function' ? s(input) : s;
  }
}

const SYSTEM = {
  'evidence-answer': 'You answer one scoping question about a software idea using ONLY evidence you can cite (file:line, ticket, PR, doc). If you cannot prove an answer, reply {"answerable":false}. Otherwise reply JSON {"answerable":true,"choice":"A|B|C" or "text":"...","evidence":["<citation>",...]}.',
  ambition: 'You are a demanding product lead. Propose the 5 best things nobody asked for that would make this idea excellent. Reply JSON {"proposals":["...","...","...","...","..."]}.',
  compare: 'Name the 2 or 3 best products in this idea\'s category and list what each does that the plan does not. Reply JSON {"products":[{"name":"...","gaps":["..."]}]}.',
};

// Stage 3 prompt: the dashboard's architecture diagram, redrawn after every answer.
SYSTEM['arch-draft'] = [
  'You draw the architecture of a software idea from its spec so far. The input holds the idea, the answers given so far and the previous diagram (if any).',
  'Reply with ONE JSON object and nothing else: {"components":[{"id":"lowercase-dash-id","label":"short lowercase name","new":true}],"edges":[["from id","to id"]]}.',
  'Rules: only components the answers actually call for; never invent a component the spec does not imply; keep the ids of the previous diagram stable; set "new":true only on a component the latest answer added; edges only join ids you listed, pointing the way data or control flows; order the components from entry point to delivery.',
].join('\n');
export const SYSTEM_PROMPTS = SYSTEM;

export const DEFAULT_TIMEOUT_MS = 60000;
export const DEFAULT_ANTHROPIC_MODEL = 'claude-fable-5-2';

// Only the HTTP status and a short fixed reason ever leave this module in an
// error: never the response body (it can echo prompts) and never a key.
const REASONS = { 400: 'bad request', 401: 'unauthorized', 403: 'forbidden', 404: 'not found', 408: 'request timeout', 413: 'request too large', 429: 'rate limited' };
const httpError = (who, status) => new Error(`${who} request failed: HTTP ${status} (${REASONS[status] || (status >= 500 ? 'server error' : 'error')})`);

function parseJsonReply(who, text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`${who} reply had no JSON object`);
  try { return JSON.parse(m[0]); } catch { throw new Error(`${who} reply was not valid JSON`); }
}

export class AnthropicModel {
  constructor({ apiKey, model = process.env.SPEC_MODEL || DEFAULT_ANTHROPIC_MODEL, fetch: f = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = f;
    this.timeoutMs = timeoutMs;
    this.lastUsage = null;
  }
  async run(task, input = {}) {
    this.lastUsage = null;
    const res = await this.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1500,
        system: SYSTEM[task] || 'Reply with JSON only.',
        messages: [{ role: 'user', content: JSON.stringify(input) }],
      }),
    });
    if (!res.ok) throw httpError('anthropic', res.status);
    const body = await res.json();
    if (body.usage) this.lastUsage = { input_tokens: body.usage.input_tokens || 0, output_tokens: body.usage.output_tokens || 0 };
    return parseJsonReply('anthropic', (body.content || []).map((c) => c.text || '').join(''));
  }
}

// Any OpenAI-compatible chat-completions server (vLLM, litellm, a cloud
// gateway). The key, if the server wants one, is read by the caller from the
// env var the config NAMES; it is never part of the config itself.
export class OpenAICompatibleModel {
  constructor({ baseUrl, name, apiKey = null, fetch: f = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    if (!baseUrl) throw new Error('openai-compatible provider needs model.base_url (or SPEC_BASE_URL)');
    if (!name) throw new Error('openai-compatible provider needs model.name');
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.name = name;
    this.apiKey = apiKey;
    this.fetch = f;
    this.timeoutMs = timeoutMs;
    this.lastUsage = null;
  }
  async run(task, input = {}) {
    this.lastUsage = null;
    const headers = { 'content-type': 'application/json' };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    const res = await this.fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers,
      body: JSON.stringify({
        model: this.name,
        max_tokens: 1500,
        messages: [{ role: 'system', content: SYSTEM[task] || 'Reply with JSON only.' }, { role: 'user', content: JSON.stringify(input) }],
      }),
    });
    if (!res.ok) throw httpError('model server', res.status);
    const body = await res.json();
    if (body.usage) this.lastUsage = { input_tokens: body.usage.prompt_tokens || 0, output_tokens: body.usage.completion_tokens || 0 };
    return parseJsonReply('model server', body.choices?.[0]?.message?.content ?? '');
  }
}

// Picks the model. `config` is the parsed spec.config.json. Order: the fake
// (tests), then config `model.provider: "openai-compatible"`, then
// ANTHROPIC_API_KEY, then nothing (loud skip).
export function resolveModel({ env = process.env, config = {}, readFile = (p) => readFileSync(p, 'utf8'), fetch: f } = {}) {
  if (env.SPEC_FAKE_MODEL) return { model: new FakeModel(JSON.parse(readFile(env.SPEC_FAKE_MODEL))), note: null };
  const mc = config.model || {};
  const timeoutMs = mc.timeout_ms || DEFAULT_TIMEOUT_MS;
  if (mc.provider === 'openai-compatible') {
    // spec.config.json lives in the repo, so a PR can edit it. It may only name
    // a key in the SPEC_* namespace (never an arbitrary secret like AWS_*), and a
    // key is only ever sent over https or to this machine.
    if (mc.api_key_env && !/^SPEC_[A-Z0-9_]+$/.test(mc.api_key_env)) {
      throw new Error(`model.api_key_env must name a SPEC_* variable (got "${mc.api_key_env}")`);
    }
    const baseUrl = env.SPEC_BASE_URL || mc.base_url;
    const apiKey = mc.api_key_env ? env[mc.api_key_env] || null : null;
    if (apiKey && baseUrl) {
      const u = new URL(baseUrl);
      const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
      if (u.protocol !== 'https:' && !local) throw new Error('refusing to send an API key over plain http: use an https base_url');
      // The key only goes where the USER (env), not the repo file, said it may.
      const trusted = (env.SPEC_KEY_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
      if (!env.SPEC_BASE_URL && !local && !trusted.includes(u.hostname.toLowerCase())) {
        throw new Error(`refusing to send an API key to ${u.hostname}, which came from repo config: set SPEC_BASE_URL or list the host in SPEC_KEY_HOSTS`);
      }
    }
    return { model: new OpenAICompatibleModel({ baseUrl, name: env.SPEC_MODEL || mc.name, apiKey, fetch: f, timeoutMs }), note: null };
  }
  if (mc.provider && mc.provider !== 'anthropic') throw new Error(`unknown model.provider "${mc.provider}": use anthropic or openai-compatible`);
  if (env.ANTHROPIC_API_KEY) return { model: new AnthropicModel({ apiKey: env.ANTHROPIC_API_KEY, model: env.SPEC_MODEL || mc.name || undefined, fetch: f, timeoutMs }), note: null };
  return { model: null, note: NO_MODEL_MESSAGE };
}
