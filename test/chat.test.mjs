import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// A chat in the session (Eric 2026-12-16): the person or the lead agent says something; the spec
// model replies, redraws the graph when the message clearly calls for it, and opens a question
// when the message opens one. Every chat turn is a version, so undo covers it.
const G1 = { components: [{ id: 'web', kind: 'service', label: 'next.js site' }, { id: 'pay', kind: 'service', label: 'stripe' }], edges: [['web', 'pay']] };
const G2 = { components: [{ id: 'web', kind: 'service', label: 'next.js site' }, { id: 'pay', kind: 'service', label: 'square' }], edges: [['web', 'pay']] };

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'chat-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model, extra = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...extra });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));
const mk = (chat) => { let n = 0; return new FakeModel({ ...SCRIPT, 'arch-draft': () => (n++ === 0 ? G1 : G2), 'chat-turn': chat }); };

describe('session chat (FR-719..722)', () => {
  // R: FR-719
  it('spec chat stores the message and the spec model reply in the session, and prints the reply', async () => {
    const m = mk(() => ({ reply: 'Got it, the groomer already takes Square.', redraw: false, question: null }));
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['chat', 'we', 'already', 'use', 'Square'], m);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/already takes Square/);
    const chat = read('state.json').chat;
    expect(chat.map((c) => c.from)).toEqual(['human', 'spec-model']);
    expect(chat[0].text).toBe('we already use Square');
    expect(SYSTEM_PROMPTS['chat-turn']).toMatch(/redraw/);
  });

  // R: FR-720
  it('a message that clearly calls for a change redraws the graph, with the chat in the drawing input, saved as a version', async () => {
    const m = mk(() => ({ reply: 'Swapping Stripe for Square.', redraw: true, question: null }));
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['chat', 'we already use Square, not Stripe'], m);
    expect(read('arch.json').components.map((c) => c.label)).toEqual(['next.js site', 'square']);
    const draws = m.calls.filter((c) => c.task === 'arch-draft');
    expect(draws.at(-1).input.chat.at(-2).text).toBe('we already use Square, not Stripe');
    const vs = readdirSync(join(dir(), 'versions')).sort();
    expect(read(`versions/${vs.at(-1)}`).trigger).toBe('chat');
  });

  // R: FR-720
  it('a message that opens a question puts that question next', async () => {
    const m = mk(() => ({ reply: 'Good point.', redraw: false, question: 'How should a booking for two dogs work?' }));
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['chat', 'customers might bring two dogs'], m);
    const r = await spec(['latest'], m);
    expect(r.text).toMatch(/Good point\./);
    expect(r.text).toMatch(/How should a booking for two dogs work\?/);
  });

  // R: FR-721
  it('the lead agent chats through the connector as the agent, and undo covers a chat turn', async () => {
    const m = mk(() => ({ reply: 'Swapping.', redraw: true, question: null }));
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['chat', 'use square'], m, { forcedBy: 'agent' });
    expect(read('state.json').chat[0].from).toBe('agent');
    await spec(['undo'], m); // the person undoes the agent's chat turn
    expect(read('arch.json').components.map((c) => c.label)).toEqual(['next.js site', 'stripe']);
  });
});

describe('chat question order (FR-720)', () => {
  // R: FR-720
  it('the newest question the chat opened is the one shown next', async () => {
    let k = 0;
    const m = mk(() => ({ reply: 'ok', redraw: false, question: ++k === 1 ? 'First question?' : 'Second question?' }));
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['chat', 'one'], m);
    await spec(['chat', 'two'], m);
    expect((await spec(['latest'], m)).text).toMatch(/Second question\?/);
  });
});

describe('the dashboard chat (FR-722)', async () => {
  const { startDashboard } = await import('../src/dashboard/server.mjs');
  const { makeRepo, req, authed } = await import('./helpers/dash-fixture.mjs');
  // R: FR-722
  it('POST /api/chat saves the person\'s message and the spec model reply, and the view carries the chat', async () => {
    const model = new FakeModel({ 'chat-turn': () => ({ reply: 'Noted.', redraw: false, question: null }), 'arch-draft': () => G1 });
    const repo = makeRepo({ mode: 'human' });
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model });
    try {
      const r = await req(d.port, { method: 'POST', path: '/api/chat', headers: authed(d), body: { text: 'it is one groomer' } });
      expect(r.status).toBe(200);
      const v = await r.json();
      expect(v.chat.map((c) => [c.from, c.text])).toEqual([['human', 'it is one groomer'], ['spec-model', 'Noted.']]);
      expect(v.chat[0].who).toBe('Eric');
      const empty = await req(d.port, { method: 'POST', path: '/api/chat', headers: authed(d), body: { text: '  ' } });
      expect(empty.status).toBe(400);
    } finally { await d.close(); }
  });
});
