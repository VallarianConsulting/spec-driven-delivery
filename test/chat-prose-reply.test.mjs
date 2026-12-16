import { describe, it, expect } from 'vitest';
import { resolveModel } from '../src/discover/model.mjs';

// Eric 2026-12-16 07:58: "it says no reply, the model failed: model server reply had no JSON".
// In a chat the model sometimes answers in plain prose. For the chat-turn task a prose answer IS
// the reply (no graph change, no new question); every other task still fails closed on no JSON.
const prose = (content) => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) });
const build = (reply) => resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', name: 'm' } }, fetch: async () => reply }).model;

describe('a prose chat reply is still a reply (FR-719)', () => {
  // R: FR-719
  it('chat-turn: plain prose becomes the reply, with no redraw and no question', async () => {
    const r = await build(prose('Vercel is only my default guess for a Next.js site.')).run('chat-turn', {});
    expect(r).toEqual({ reply: 'Vercel is only my default guess for a Next.js site.', redraw: false, question: null });
  });

  // R: FR-719
  it('chat-turn: a JSON reply is still read as JSON', async () => {
    const r = await build(prose('{"reply":"ok","redraw":true,"question":null}')).run('chat-turn', {});
    expect(r).toEqual({ reply: 'ok', redraw: true, question: null });
  });

  // R: FR-719
  it('every other task still fails closed when the reply has no JSON', async () => {
    await expect(build(prose('just prose')).run('arch-draft', {})).rejects.toThrow(/no JSON object/);
  });
});
