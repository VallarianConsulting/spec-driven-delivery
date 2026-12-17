import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLinear } from './helpers/linear-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { LinearClient, connectionClient, checkTarget, TargetError } from '../src/connectors/linear.mjs';
import { pickLinearTarget } from '../src/connectors/pick.mjs';
import { editConfig, ConfigEditError, setLinearTracker } from '../src/config/edit.mjs';
import { main } from '../src/discover/spec-cli.mjs';

let S; let root; let state; let env; let store;
beforeEach(async () => {
  S = await startLinear();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lp-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'lp-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'pick-test-key' };
  store = new ConnectionStore({ root, env });
  await connectLinear({ store, config: {}, env, endpoints: S.endpoints, port: 0, openUrl: async (u) => { await fetch(S.authorize(u)); } });
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const cfgPath = () => join(root, 'spec.config.json');
const readCfg = () => JSON.parse(readFileSync(cfgPath(), 'utf8'));
const client = () => connectionClient(store, { endpoints: S.endpoints });
const scripted = (...answers) => { const q = []; const ask = async (p) => { q.push(p); return answers.shift() ?? ''; }; ask.asked = q; return ask; };

describe('the pickers (FR-933)', () => {
  it('shows the workspace name, then lets the person pick a team, a project of that team, and an existing epic', async () => {
    writeFileSync(cfgPath(), JSON.stringify({ answer_mode: 'agent', max_cost_usd: 1.5, model: { name: 'keep-me' } }, null, 2));
    const out = []; const ask = scripted('1', '1', 'n', 'ENG-12');
    const r = await pickLinearTarget({ client: client(), ask, out: (s) => out.push(s), root, env });
    const text = out.join('\n');
    expect(text).toContain('Linear workspace: Acme Inc');
    expect(text).toContain('ENG  Engineering');
    expect(text).toContain('OPS  Operations');
    expect(text).not.toContain('Other team'); // a team of another workspace is not offered
    expect(text).toContain('Launch');
    expect(text).not.toContain('Elsewhere');
    expect(r).toMatchObject({ team: 'team-1', project: 'proj-1', epic: 'ENG-12' });
    const c = readCfg();
    expect(c.tracker).toEqual({ kind: 'linear', team: 'team-1', project: 'proj-1', epic: 'ENG-12' });
  });

  it('keeps every other key and their order when it saves', async () => {
    writeFileSync(cfgPath(), `{\n  "$schema": "./spec.config.schema.json",\n  "answer_mode": "agent",\n  "notify": [{"type":"stdout"}],\n  "tracker": {"repo": "acme/app", "kind": "github"},\n  "max_cost_usd": 1.5\n}\n`);
    await pickLinearTarget({ client: client(), ask: scripted('ENG', '', ''), out: () => {}, root, env });
    const c = readCfg();
    expect(Object.keys(c)).toEqual(['$schema', 'answer_mode', 'notify', 'tracker', 'max_cost_usd']);
    expect(c).toMatchObject({ $schema: './spec.config.schema.json', answer_mode: 'agent', notify: [{ type: 'stdout' }], max_cost_usd: 1.5 });
    expect(c.tracker).toEqual({ kind: 'linear', team: 'team-1', repo: 'acme/app' }); // the repo stays: spec tickets --link reads its pull requests
    expect(readdirSync(root).filter((n) => n.includes('.tmp'))).toEqual([]);
  });

  it('with the project chosen as the epic it saves epic_kind project', async () => {
    await pickLinearTarget({ client: client(), ask: scripted('1', '1', 'y'), out: () => {}, root, env });
    expect(readCfg().tracker).toEqual({ kind: 'linear', team: 'team-1', project: 'proj-1', epic_kind: 'project' });
  });

  it('does not offer a finished project, and refuses an epic that is archived or in another team (nothing wrong is saved)', async () => {
    const out = [];
    await pickLinearTarget({ client: client(), ask: scripted('1', '', 'ENG-13'), out: (s) => out.push(s), root, env });
    expect(out.join('\n')).not.toContain('Old');
    expect(out.join('\n')).toMatch(/ENG-13 is archived; no epic saved/);
    expect(readCfg().tracker.epic).toBeUndefined();
    await pickLinearTarget({ client: client(), ask: scripted('1', '', 'OPS-3'), out: (s) => out.push(s), root, env });
    expect(out.join('\n')).toMatch(/OPS-3 is not in team ENG; no epic saved/);
  });

  it('a team that is not one of the listed ones saves nothing', async () => {
    await expect(pickLinearTarget({ client: client(), ask: scripted('9'), out: () => {}, root, env })).rejects.toThrow(/no team chosen/);
    expect(() => readFileSync(cfgPath())).toThrow();
  });

  it('works through spec connect pick with the stored connection', async () => {
    const out = [];
    const code = await main(['--root', root, 'connect', 'pick'], { cwd: root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), connect: { endpoints: S.endpoints, ask: scripted('2', '', '') } });
    expect(code).toBe(0);
    expect(readCfg().tracker).toEqual({ kind: 'linear', team: 'team-2' });
  });
});

describe('the validated edit (FR-933)', () => {
  it('is refused when spec.config.json is not valid JSON, and the file is left exactly as it was', () => {
    const broken = '{ "answer_mode": "agent", oops }';
    writeFileSync(cfgPath(), broken);
    expect(() => setLinearTracker(root, { team: 'team-1' }, { env })).toThrow(ConfigEditError);
    expect(() => setLinearTracker(root, { team: 'team-1' }, { env })).toThrow(/not valid JSON: line 1, column/);
    expect(readFileSync(cfgPath(), 'utf8')).toBe(broken);
  });
  it('is refused when the result would not be valid, and the file is left as it was', () => {
    const before = JSON.stringify({ max_cost_usdd: 1 });
    writeFileSync(cfgPath(), before);
    expect(() => setLinearTracker(root, { team: 'team-1' }, { env })).toThrow(/would not be valid[\s\S]*max_cost_usdd/);
    expect(readFileSync(cfgPath(), 'utf8')).toBe(before);
    expect(() => editConfig(root, (c) => ({ ...c, tracker: { kind: 'jira' } }), { env })).toThrow(ConfigEditError);
  });
  it('creates the file when there is none', () => {
    setLinearTracker(root, { team: 'team-1' }, { env });
    expect(readCfg()).toEqual({ tracker: { kind: 'linear', team: 'team-1' } });
  });
});

describe('push only into the workspace the connection was made for (FR-934)', () => {
  const check = (tracker, over) => checkTarget(client(), tracker, over);

  it('accepts a team, project and epic of the connected workspace, by id or by key', async () => {
    const r = await check({ kind: 'linear', team: 'ENG', project: 'proj-1', epic: 'ENG-12' });
    expect(r.team.id).toBe('team-1');
    expect(r.project.id).toBe('proj-1');
    expect(r.epic.identifier).toBe('ENG-12');
  });
  it('refuses a team of another workspace, naming the team and the workspace, before anything is created', async () => {
    const before = S.createdCount;
    await expect(check({ kind: 'linear', team: 'team-9' })).rejects.toThrow(/tracker\.team "team-9" is not in the Linear workspace "Acme Inc".*connection is to workspace "Acme Inc".*nothing was created/s);
    expect(S.createdCount).toBe(before);
    expect(S.requests.some((r) => r.op === 'IssueCreate')).toBe(false);
  });
  it('refuses a project of another workspace', async () => {
    await expect(check({ kind: 'linear', team: 'team-1', project: 'proj-x' })).rejects.toThrow(/project "proj-x" is not a project of team ENG in the Linear workspace "Acme Inc"/);
  });
  it('refuses a project that is not of the chosen team', async () => {
    S.projects.push({ id: 'proj-ops', name: 'Ops stuff', state: 'started', team: 'team-2' });
    await expect(check({ kind: 'linear', team: 'team-1', project: 'proj-ops' })).rejects.toThrow(TargetError);
  });
  it('refuses an epic that is not in this workspace', async () => {
    await expect(check({ kind: 'linear', team: 'team-1', epic: 'NOPE-1' })).rejects.toThrow(/epic "NOPE-1" is not in the Linear workspace "Acme Inc"/);
  });
});

// R: FR-933
// R: FR-934
