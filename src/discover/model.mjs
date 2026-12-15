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
  constructor(script = {}) {
    this.script = script;
    this.calls = [];
  }
  async run(task, input = {}) {
    this.calls.push({ task, input });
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

export class AnthropicModel {
  constructor({ apiKey, model = process.env.SPEC_MODEL || 'claude-sonnet-4-5', fetch: f = globalThis.fetch } = {}) {
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = f;
  }
  async run(task, input = {}) {
    const res = await this.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1500,
        system: SYSTEM[task] || 'Reply with JSON only.',
        messages: [{ role: 'user', content: JSON.stringify(input) }],
      }),
    });
    if (!res.ok) throw new Error(`anthropic request failed: ${res.status} ${(await res.text?.()) || ''}`.trim());
    const body = await res.json();
    const text = (body.content || []).map((c) => c.text || '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('anthropic reply had no JSON object');
    return JSON.parse(m[0]);
  }
}

export function resolveModel({ env = process.env, readFile = (p) => readFileSync(p, 'utf8'), fetch: f } = {}) {
  if (env.SPEC_FAKE_MODEL) return { model: new FakeModel(JSON.parse(readFile(env.SPEC_FAKE_MODEL))), note: null };
  if (env.ANTHROPIC_API_KEY) return { model: new AnthropicModel({ apiKey: env.ANTHROPIC_API_KEY, fetch: f }), note: null };
  return { model: null, note: NO_MODEL_MESSAGE };
}
