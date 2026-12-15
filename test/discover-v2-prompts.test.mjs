import { describe, it, expect } from 'vitest';
import { AnthropicModel, OpenAICompatibleModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { STACK_QUESTIONS, DECISIONS } from '../src/discover/stack.mjs';

// Capture what each provider sends for a task, with a fake fetch (no network).
async function sent(kind, task) {
  let body;
  const fetch = async (url, init) => { body = JSON.parse(init.body); return { ok: true, json: async () => (kind === 'anthropic' ? { content: [{ text: '{"ok":true}' }] } : { choices: [{ message: { content: '{"ok":true}' } }] }) }; };
  const m = kind === 'anthropic' ? new AnthropicModel({ apiKey: 'k', fetch }) : new OpenAICompatibleModel({ baseUrl: 'http://localhost:1/v1', name: 'm', fetch });
  await m.run(task, { idea: 'x' });
  return { system: kind === 'anthropic' ? body.system : body.messages[0].content, max: body.max_tokens };
}

describe('provider prompts for plan and stack-challenge (FR-634)', () => {
  for (const kind of ['anthropic', 'openai-compatible']) {
    // R: FR-634
    it(`${kind} sends the plan prompt with the exact shape the engine validates`, async () => {
      const { system, max } = await sent(kind, 'plan');
      expect(system).toBe(SYSTEM_PROMPTS.plan);
      for (const w of ['components', 'tool', 'reason', 'alternatives', 'monthlyCostUsd', 'costBasis', 'assumptions', 'connections', 'buildOrder', 'tasks', 'fr', 'test', 'FR-', 'every requirement', 'JSON']) expect(system).toContain(w);
      expect(max).toBeGreaterThanOrEqual(4000);
    });

    // R: FR-634
    it(`${kind} sends the stack-challenge prompt naming the five questions and the four decisions`, async () => {
      const { system, max } = await sent(kind, 'stack-challenge');
      expect(system).toBe(SYSTEM_PROMPTS['stack-challenge']);
      for (const q of STACK_QUESTIONS) expect(system).toContain(`"${q.key}"`);
      for (const d of DECISIONS) expect(system).toContain(`"${d}"`);
      for (const w of ['replacement', 'question', 'growth', 'exactly one decision']) expect(system).toContain(w);
      expect(max).toBeGreaterThanOrEqual(2500);
    });

    // R: FR-634
    it(`${kind} sends the ambition and compare prompts, distinct per task`, async () => {
      const a = (await sent(kind, 'ambition')).system;
      const c = (await sent(kind, 'compare')).system;
      expect(a).toMatch(/exactly 5 things nobody asked for/);
      expect(c).toMatch(/2 or 3 strongest, real/);
      expect(new Set([a, c, SYSTEM_PROMPTS.plan, SYSTEM_PROMPTS['stack-challenge']]).size).toBe(4);
    });
  }
});
