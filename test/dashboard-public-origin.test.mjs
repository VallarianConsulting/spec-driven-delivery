import { describe, it, expect, afterEach } from 'vitest';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// FR-732: watch from a phone through a private https proxy (e.g. tailscale serve). Only the configured https
// origin is added; the token is still required; everything else is refused exactly as before.
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const PUB = 'https://box.tailnet.ts.net:8448';
// Spec 013 FR-1250 changed the one thing this test pinned: a request with the public Host no longer takes the token (it needs a
// session). The token is accepted there only in the operator's weaker mode (FR-1271), which this first test asks for by name.
async function dash(dashboard, env = {}) {
  const repo = makeRepo();
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { dashboard }, env, model: null });
  open.push(d);
  return d;
}

describe('dashboard public origin (FR-732)', () => {
  // R: FR-732
  it('accepts the configured https host and origin, still needs the token, still refuses other hosts', async () => {
    const d = await dash({ public_origin: PUB }, { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' });
    const h = 'box.tailnet.ts.net:8448';
    // the public-facing listener is the one a proxy points at; the token path has a listener of its own (audit M3)
    expect(d.publicPort).not.toBe(d.port);
    expect((await req(d.publicPort, { path: '/api/view', headers: authed(d, { host: h, origin: PUB }) })).status).toBe(200);
    expect((await req(d.publicPort, { path: '/api/view', headers: { host: h, origin: PUB } })).status).not.toBe(200);
    expect((await req(d.publicPort, { path: '/api/view', headers: authed(d, { host: 'evil.example:8448' }) })).status).toBe(403);
    expect((await req(d.publicPort, { path: '/api/view', headers: authed(d, { host: h, origin: 'https://evil.example' }) })).status).toBe(403);
  });

  // R: FR-732
  it('without the setting the proxy host is refused, and a plain http public origin is rejected', async () => {
    const d = await dash(undefined);
    expect((await req(d.port, { path: '/api/view', headers: authed(d, { host: 'box.tailnet.ts.net:8448', origin: PUB }) })).status).toBe(403);
    const repo = makeRepo();
    await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { dashboard: { public_origin: 'http://box:8448' } }, env: {}, model: null })).rejects.toThrow(/https/);
  });
});
