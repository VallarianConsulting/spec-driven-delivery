import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { recordVersion } from '../src/discover/versions.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const G1 = { components: [{ id: 'web', kind: 'service', label: 'next.js site' }], edges: [] };
const G2 = { components: [{ id: 'web', kind: 'service', label: 'next.js site' }, { id: 'pay', kind: 'service', label: 'stripe' }], edges: [['web', 'pay']] };

describe('the dashboard saves versions and can undo (FR-716, FR-717)', () => {
  // R: FR-716
  // R: FR-717
  it('an answer on the dashboard saves a version, and POST /api/undo goes back to the one before', async () => {
    let n = 0;
    const model = new FakeModel({ 'arch-draft': () => (n++ === 0 ? G1 : G2) });
    const repo = makeRepo({ mode: 'human' });
    recordVersion(repo.dir, { by: 'Eric', trigger: 'start' });
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model });
    open.push(d);
    await (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'C' } })).json();
    await (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'v1slice', input: 'A' } })).json();
    const files = () => readdirSync(join(repo.dir, 'versions')).sort();
    expect(files()).toEqual(['0001.json', '0002.json', '0003.json']);
    const r = await req(d.port, { method: 'POST', path: '/api/undo', headers: authed(d), body: {} });
    expect(r.status).toBe(200);
    expect(files()).toHaveLength(4);
    const arch = JSON.parse(readFileSync(join(repo.dir, 'arch.json'), 'utf8'));
    expect(arch.components.map((c) => c.id)).toEqual(['web']);
  });
});
