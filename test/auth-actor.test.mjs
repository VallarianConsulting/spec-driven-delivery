import { describe, it, expect, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadState } from '../src/discover/store.mjs';
import { Sessions } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const as = async (a, login, display = null, id = 1) => { await new AccessList(a.dir, { now: () => a.clock.t }).allow(login); return (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login, id, display })).value; };
const everything = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath || e.path, e.name), 'utf8')).join('\n');
const logs = (a) => loadState(a.repo.dir).log;

describe('on a public request the person is the one the session names (spec 013 FR-1262)', () => {
  // R: FR-1262
  it('records an answer under the signed-in login, with the display name, never under --as', async () => {
    const a = await go({ as: 'Operator' });
    const ada = await as(a, 'ada', 'Ada Lovelace');
    const r = await a.pub('/api/answer', { method: 'POST', session: ada, body: { qid: 'fullScope', input: 'A' } });
    expect(r.status).toBe(200);
    const e = logs(a).find((x) => x.ev === 'dashboard-answer');
    expect(e).toMatchObject({ by: 'human', name: 'ada', display: 'Ada Lovelace', qid: 'fullScope' });
    expect(everything(a.repo.dir)).not.toContain('Operator');
    expect((await a.pub('/api/view', { session: ada })).json().header.human).toBe('ada');
    expect((await a.local('/api/view')).json().header.human).toBe('Operator');
  });
  // R: FR-1262
  it('the identity comes from the session and never from the request body: a body that names someone else changes nothing', async () => {
    const a = await go({ as: 'Operator' });
    const ada = await as(a, 'ada');
    const r = await a.pub('/api/answer?name=mallory&as=mallory&human=mallory', { method: 'POST', session: ada, body: { qid: 'fullScope', input: 'A', name: 'mallory', by: 'agent', human: 'mallory', who: 'mallory', as: 'mallory', login: 'mallory', evidence: ['x'] } });
    expect(r.status).toBe(200);
    const text = everything(a.repo.dir);
    expect(text).not.toContain('mallory');
    expect(logs(a).find((x) => x.ev === 'dashboard-answer').name).toBe('ada');
    expect(text).not.toMatch(/"by": "agent"/);
  });
  // R: FR-1262
  it('records a Done press, a stakes change, a skip and a chat message as the person, and a new spec under their name', async () => {
    const a = await go({ as: 'Operator' });
    const ada = await as(a, 'ada', 'Ada Lovelace');
    expect((await a.pub('/api/stakes', { method: 'POST', session: ada, body: { level: 'customer' } })).status).toBe(200);
    expect((await a.pub('/api/skip', { method: 'POST', session: ada, body: { qid: 'fullScope' } })).status).toBe(200);
    const done = await a.pub('/api/done', { method: 'POST', session: ada, body: {} });
    expect(done.status).toBe(200);
    const nw = await a.pub('/api/specs/new', { method: 'POST', session: ada, body: { idea: 'a flower shop contact form' } });
    expect(nw.status).toBe(200);
    expect(logs(a).find((x) => x.ev === 'dashboard-stakes')).toMatchObject({ name: 'ada', display: 'Ada Lovelace' });
    expect(logs(a).find((x) => x.ev === 'done-refused')).toMatchObject({ by: 'ada' });
    expect(everything(a.repo.root)).not.toContain('Operator');
    const created = readdirSync(join(a.repo.root, 'specs')).filter((n) => /flower/.test(n));
    expect(created).toHaveLength(1);
    expect(readFileSync(join(a.repo.root, 'specs', created[0], 'state.json'), 'utf8')).toMatch(/"name": "ada"/);
  });
  // R: FR-1262
  it('a local request still records --as, and the same server records two people at once under their own names', async () => {
    const a = await go({ as: 'Operator' });
    const ada = await as(a, 'ada'); const bob = await as(a, 'bob', 'Bob Q.');
    const local = await a.local('/api/answer', { method: 'POST', body: { qid: 'fullScope', input: 'A' } });
    expect(local.status).toBe(200);
    expect(logs(a).find((e) => e.ev === 'dashboard-answer').name).toBe('Operator');
    const [x, y] = await Promise.all([
      a.pub('/api/stakes', { method: 'POST', session: ada, body: { level: 'customer' } }),
      a.pub('/api/stakes', { method: 'POST', session: bob, body: { level: 'sensitive' } }),
    ]);
    expect([x.status, y.status]).toEqual([200, 200]);
    const stakes = logs(a).filter((e) => e.ev === 'dashboard-stakes');
    expect(stakes.map((e) => e.name).sort()).toEqual(['ada', 'bob']);
    expect(stakes.find((e) => e.name === 'bob')).toMatchObject({ display: 'Bob Q.', level: 'sensitive' });
    expect(stakes.find((e) => e.name === 'ada')).toMatchObject({ level: 'customer' });
  });
  // R: FR-1262
  it('a person can act on a dashboard started with no --as and no human_name, where a local request is still told to say who it is', async () => {
    const a = await go({ as: null });
    const ada = await as(a, 'ada');
    expect((await a.local('/api/answer', { method: 'POST', body: { qid: 'fullScope', input: 'A' } })).status).toBe(400);
    expect((await a.pub('/api/answer', { method: 'POST', session: ada, body: { qid: 'fullScope', input: 'A' } })).status).toBe(200);
  });
  // R: FR-1262
  it('a link session acts under the name it was made for and says so, so it can never pass for a GitHub login', async () => {
    const a = await go({ as: 'Operator' });
    const { value } = await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', kind: 'link' });
    expect((await a.pub('/api/answer', { method: 'POST', session: value, body: { qid: 'fullScope', input: 'A' } })).status).toBe(200);
    expect(logs(a).find((x) => x.ev === 'dashboard-answer').name).toBe('ada (by link)');
  });
});
