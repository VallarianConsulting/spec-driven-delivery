import { describe, it, expect } from 'vitest';
import { costView } from '../src/dashboard/cost.mjs';

// Task: T-1820. Eric's note 4 on the home tiles: the cost is real math for the model the instance is CONNECTED to. A model on our own hosts
// (mithra) costs $0 in tokens, with the counts shown; a paid API is priced from the config's per-token prices; no known price is "not measured".
const MITHRA = { provider: 'openai-compatible', base_url: 'http://mithra:8000/v1', name: 'deepseek-v4-flash-0731' };
const usage = { calls: 14, usd: 0.42, maxCall: 0.01, inTok: 120000, outTok: 30000, byRole: {} };

describe('costView: self-hosted (note 4)', () => {
  it('a base_url on our own host costs $0 in tokens, names the host, and keeps the token and call counts', () => {
    const c = costView({ model: MITHRA }, usage);
    expect(c.kind).toBe('self-hosted');
    expect(c.usd).toBe(0);
    expect(c.models).toHaveLength(1);
    expect(c.models[0]).toMatchObject({ name: 'deepseek-v4-flash-0731', where: 'mithra', kind: 'self-hosted', calls: 14, tokensIn: 120000, tokensOut: 30000, usd: 0 });
    expect(c.tokensIn).toBe(120000); expect(c.tokensOut).toBe(30000);
    expect(c.electricity).toBe('not measured');
  });
  it('a price in the config does not turn our own host into a paid one', () => {
    expect(costView({ model: { ...MITHRA, price_in_per_mtok: 3, price_out_per_mtok: 15 } }, usage).usd).toBe(0);
  });
  it.each(['http://localhost:8000/v1', 'http://127.0.0.1:8000/v1', 'http://192.168.1.20:8000/v1', 'http://10.0.0.4/v1', 'http://ascent.local:8000/v1'])('%s is our own host', (u) => {
    expect(costView({ model: { ...MITHRA, base_url: u } }, usage).kind).toBe('self-hosted');
  });
});

describe('costView: a paid API (note 4)', () => {
  const OR = { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'vendor/model-x', price_in_per_mtok: 3, price_out_per_mtok: 15 };
  it('prices the tokens at the configured per-million prices: 120k in at $3 and 30k out at $15 is $0.81', () => {
    const c = costView({ model: OR }, usage);
    expect(c.kind).toBe('api');
    expect(c.usd).toBeCloseTo(0.81, 6);
    expect(c.models[0]).toMatchObject({ name: 'vendor/model-x', where: 'openrouter.ai', kind: 'api', usd: expect.closeTo(0.81, 6), tokensIn: 120000, tokensOut: 30000 });
  });
  it('the Anthropic provider is an API too, and its own price in the config is the one used', () => {
    const c = costView({ model: { provider: 'anthropic', name: 'claude-x', price_in_per_mtok: 1, price_out_per_mtok: 5 } }, usage);
    expect(c.models[0]).toMatchObject({ where: 'Anthropic API', kind: 'api' });
    expect(c.usd).toBeCloseTo(0.27, 6);
  });
  it('each role is priced with its own model: a cluster interviewer is $0, a paid writer is priced', () => {
    const u = { calls: 4, usd: 9, inTok: 3000000, outTok: 0, byRole: { interviewer: { calls: 3, inTok: 2000000, outTok: 0 }, writer: { calls: 1, inTok: 1000000, outTok: 0 } } };
    const c = costView({ model: MITHRA, roles: { writer: { ...OR, price_in_per_mtok: 2 } } }, u);
    expect(c.models.map((m) => [m.name, m.kind, m.usd])).toEqual([['deepseek-v4-flash-0731', 'self-hosted', 0], ['vendor/model-x', 'api', 2]]);
    expect(c.usd).toBe(2);
    expect(c.kind).toBe('api');
  });
});

describe('costView: an unknown price is "not measured", never a guess (note 4)', () => {
  it('a paid API with no price in the config has no dollar figure', () => {
    const c = costView({ model: { provider: 'openai-compatible', base_url: 'https://api.example.com/v1', name: 'm' } }, usage);
    expect(c.kind).toBe('unknown');
    expect(c.usd).toBeNull();
    expect(c.models[0].usd).toBeNull();
    expect(c.models[0].tokensIn).toBe(120000);
  });
  it('no model in the config at all is not measured either', () => {
    const c = costView({}, usage);
    expect(c.kind).toBe('unknown');
    expect(c.usd).toBeNull();
    expect(c.models).toEqual([]);
  });
});
