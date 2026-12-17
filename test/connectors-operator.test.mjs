import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync, readdirSync, statSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { startLinear } from './helpers/linear-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { createServer } from '../src/connector/server.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { findSecrets } from './helpers/secrets.mjs';
import { loadState } from '../src/discover/store.mjs';

let L; let root; let state; let env; let store;
beforeEach(async () => {
  L = await startLinear();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'op-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'op-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'operator-test-key' };
  store = new ConnectionStore({ root, env });
  await connectLinear({ store, config: {}, env, endpoints: L.endpoints, port: 0, openUrl: async (u) => { await fetch(L.authorize(u)); } });
});
afterEach(async () => { await L.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

const cli = async (args, { e = env, connect = {}, ...rest } = {}) => {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: e, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), connect: { endpoints: L.endpoints, ...connect }, ...rest });
  return { code, text: out.join('\n') };
};
const cfg = (x) => writeFileSync(join(root, 'spec.config.json'), typeof x === 'string' ? x : JSON.stringify(x));
const logText = () => readFileSync(join(store.dir, 'connections.log'), 'utf8');
const dead = async () => { throw new TypeError('fetch failed'); };

describe('spec connect reset needs no network, no connection that works and no valid spec.config.json (FR-960)', () => {
  it('deletes the stored connection and its key with a broken settings file, an unreadable store and Linear down', async () => {
    cfg('{ this is not json');
    const k = new ConnectionStore({ root, env: { XDG_STATE_HOME: state } });
    k.write('github', { service: 'github', accessToken: 'x', workspace: { name: 'w' } }); // a second store whose key file the env key cannot open
    const r = await cli(['connect', 'reset', 'all'], { connect: { fetch: dead, endpoints: { ...L.endpoints, graphql: 'http://127.0.0.1:1/graphql' } } });
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Deleted every stored connection and the connection key/);
    expect(readdirSync(store.dir).filter((n) => /\.enc$|^key$/.test(n))).toEqual([]);
    expect(existsSync(join(store.dir, 'connections.log'))).toBe(true);
  });
  it('resets one service, and keeps the other and the key', async () => {
    store.write('github', { service: 'github', accessToken: 'gh', workspace: { name: 'w' } });
    const r = await cli(['connect', 'reset', 'linear']);
    expect(r.code).toBe(0);
    expect(store.exists('linear')).toBe(false);
    expect(store.exists('github')).toBe(true);
  });
  it('works on a connection folder whose files are damaged or have the wrong mode', async () => {
    writeFileSync(join(store.dir, 'linear.enc'), 'garbage', { mode: 0o644 });
    chmodSync(join(store.dir, 'linear.enc'), 0o644);
    expect((await cli(['connect', 'reset', 'linear'])).code).toBe(0);
    expect(store.exists('linear')).toBe(false);
  });
  it('a usage mistake is exit 2 and deletes nothing', async () => {
    expect((await cli(['connect', 'reset', 'everything'])).code).toBe(2);
    expect(store.exists('linear')).toBe(true);
  });
  it('runs with nothing to reset and says so without failing', async () => {
    await cli(['connect', 'reset', 'all']);
    expect((await cli(['connect', 'reset', 'all'])).code).toBe(0);
  });
});

describe('who may use it (FR-961)', () => {
  it('is authorized only by owning the account that owns the state folder: another owner is refused and nothing is deleted', async () => {
    const r = await cli(['connect', 'reset', 'all'], { connect: { uid: 424242 } });
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/belongs to another account/);
    expect(store.exists('linear')).toBe(true);
    const rv = await cli(['connect', 'revoke', 'linear'], { connect: { uid: 424242 } });
    expect(rv.code).toBe(2);
    expect(store.exists('linear')).toBe(true);
    expect(L.revokes).toHaveLength(0);
  });
  it('cannot be switched off by spec.config.json, whatever it says, valid or not', async () => {
    for (const c of [{ connectors: { linear: { client_id: 'abcd1234' } } }, { operator: false, allow_reset: false, connections: { reset: false } }, '{ nope', { answer_mode: 'agent' }]) {
      cfg(c);
      store.write('linear', { service: 'linear', accessToken: 'a', workspace: { name: 'w' } });
      expect((await cli(['connect', 'reset', 'all'])).code, JSON.stringify(c)).toBe(0);
      expect(store.exists('linear')).toBe(false);
    }
  });
  it('is not reachable through the dashboard\'s web address', async () => {
    const { root: r2, dir } = makeRepo();
    const d = await startDashboard({ root: r2, specDir: dir, as: 'Eric', config: {}, env, model: null });
    for (const [method, path] of [['POST', '/api/connect/reset'], ['POST', '/api/reset'], ['POST', '/api/connections/reset'], ['POST', '/api/safe-mode'], ['GET', '/api/safe-mode']]) {
      const r = await req(d.port, { method, path, headers: authed(d, { connection: 'close' }), body: method === 'GET' ? null : '{"what":"all"}' });
      expect(r.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    }
    await d.close(); rmSync(r2, { recursive: true, force: true });
  });
  it('is not reachable through the MCP connector: no tool, and the verb refuses an agent caller', async () => {
    const server = createServer({ cwd: root, env });
    expect(JSON.stringify(Object.keys(server._registeredTools || {}))).not.toMatch(/reset|revoke|connect|safe/);
    const r = await cli(['connect', 'reset', 'all'], { forcedBy: 'agent' });
    expect(r.code).not.toBe(0);
    expect(store.exists('linear')).toBe(true);
  });
});

describe('connections.log (FR-962)', () => {
  it('records each reset and revoke with the time and the operating-system user, and never a secret', async () => {
    const rec = store.read('linear');
    await cli(['connect', 'revoke', 'linear']);
    store.write('linear', rec);
    await cli(['connect', 'reset', 'linear']);
    const lines = logText().trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z user=${userInfo().username} revoke linear$`));
    expect(lines[1]).toMatch(/ reset linear$/);
    expect(statSync(join(store.dir, 'connections.log')).mode & 0o777).toBe(0o600);
    expect(findSecrets([store.dir], [rec.accessToken, rec.refreshToken, 'operator-test-key'], (p) => p.endsWith('.enc'))).toEqual([]);
  });
  it('records every safe-mode start', async () => {
    await cli(['status'], { e: { ...env, SPEC_SAFE_MODE: '1' } });
    await cli(['config', 'check'], { e: { ...env, SPEC_SAFE_MODE: '1' } });
    const lines = logText().trim().split('\n');
    expect(lines.filter((l) => /safe-mode start spec (status|config)/.test(l))).toHaveLength(2);
    expect(lines.every((l) => l.includes(`user=${userInfo().username}`))).toBe(true);
  });
  it('a log that cannot be written never stops the operator path', async () => {
    mkdirSync(join(store.dir, 'connections.log')); // a log that is a folder cannot be appended to
    const r = await cli(['connect', 'reset', 'all']);
    expect(r.code).toBe(0);
    expect(store.exists('linear')).toBe(false);
  });
});

describe('safe mode (FR-960)', () => {
  const BAD = '{ "answer_mode": "agent", "max_cost_usdd": 1, ';
  it('makes every command ignore spec.config.json and use the built-in defaults with a person answering', async () => {
    cfg(BAD);
    const safe = { ...env, SPEC_SAFE_MODE: '1', ANTHROPIC_API_KEY: '' };
    expect((await cli(['status'], { e: env })).code).toBe(2); // without it the broken file stops the command
    const r = await cli(['start', 'Add a refund button to the shop admin so staff can refund an order'], { e: safe });
    expect(r.code).toBe(0);
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    expect(loadState(dir).answerMode).toBe('human');
    const check = await cli(['config', 'check'], { e: safe });
    expect(check.text).toMatch(/SPEC_SAFE_MODE=1: spec\.config\.json is ignored/);
    expect(check.text).toMatch(/answer_mode\s+"human"\s+\[default\]/);
  });
  it('a valid file is ignored too: its agent mode does not apply', async () => {
    cfg({ answer_mode: 'lead', tracker: { kind: 'linear', team: 'x' } });
    const safe = { ...env, SPEC_SAFE_MODE: '1' };
    await cli(['start', 'Add a refund button to the shop admin so staff can refund an order', '--mode', 'agent'], { e: safe });
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    expect(loadState(dir).answerMode).toBe('human');
  });
  it('a spec recorded in agent mode is not answered by an agent in safe mode: the next question waits for a person', async () => {
    cfg({ answer_mode: 'lead' });
    await cli(['start', 'Add a refund button to the shop admin so staff can refund an order'], { forcedBy: 'agent', serverAnswerMode: 'lead' });
    const r = await cli(['next'], { e: { ...env, SPEC_SAFE_MODE: '1', ANTHROPIC_API_KEY: 'would-answer' } });
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Answer with: spec answer/);
  });
});

describe('local work still runs with everything broken (FR-963, done-when 8)', () => {
  it('settings file broken, connection store unreadable and Linear down: a human-answered spec and spec connect reset all both work', async () => {
    cfg('{ broken');
    writeFileSync(join(store.dir, 'linear.enc'), 'garbage', { mode: 0o600 });
    await L.close();
    const safe = { ...env, SPEC_SAFE_MODE: '1', SPEC_CONNECTOR_KEY: 'a-key-that-opens-nothing' };
    const started = await cli(['start', 'Add a refund button to the shop admin so staff can refund an order'], { e: safe, connect: { fetch: dead } });
    expect(started.code).toBe(0);
    expect((await cli(['answer', 'fullScope', 'D: staff refund whole or partial orders from the admin, with an audit trail and customer email'], { e: safe })).code).toBe(0);
    expect((await cli(['status'], { e: safe })).code).toBe(0);
    const reset = await cli(['connect', 'reset', 'all'], { e: safe, connect: { fetch: dead } });
    expect(reset.code).toBe(0);
    L = await startLinear(); // so afterEach has something to close
  });
  it('a broken connection stops only the step that needs it: answering and ticket files work, the push refuses naming the reset command', async () => {
    cfg({ answer_mode: 'human', tracker: { kind: 'linear', team: 'team-1' } });
    writeFileSync(join(store.dir, 'linear.enc'), 'garbage', { mode: 0o600 });
    expect((await cli(['start', 'Add a refund button to the shop admin so staff can refund an order'])).code).toBe(0);
    expect((await cli(['answer', 'fullScope', 'D: staff refund whole or partial orders from the admin, with an audit trail and customer email'])).code).toBe(0);
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ components: [{ id: 'api', name: 'api', tool: 'node' }], connections: [], buildOrder: ['api'], tasks: [{ id: 'T-001', title: 'api', fr: ['FR-001'], component: 'api', test: 'x' }] }));
    const files = await cli(['tickets']);
    expect(files.code).toBe(0);
    expect(existsSync(join(dir, 'report', 'tickets', 'T-001.md'))).toBe(true);
    const push = await cli(['tickets', '--push']);
    expect(push.code).not.toBe(0);
    expect(push.text).toMatch(/spec connect reset linear/);
    expect(existsSync(join(dir, 'report', 'tickets.json'))).toBe(false);
    expect((await cli(['status'])).code).toBe(0);
  });
});

// R: FR-960
// R: FR-961
// R: FR-962
// R: FR-963
