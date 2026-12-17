import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { trackerClient } from '../src/discover/tickets.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// VAL-1464: `tickets --push` always creates a NEW epic, so an iteration of work
// already in the tracker gets a second epic beside the first and neither describes
// what is actually being built. Eric decided 2026-12-17 that tickets should be able
// to attach to something that already exists: under a parent ticket (the default
// attachment) or under a Linear Project.
//
// The test that matters most here is the first one in each block: NO EPIC IS
// CREATED. That is the bug. Everything else is about the target being honoured
// rather than merely accepted.
let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'epic-'));
  writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker: { kind: 'github', repo: 'acme/app' } }));
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const run = async (args, extra = {}) => {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model: new FakeModel({ ...SCRIPT }), out: (s) => out.push(s), err: (s) => out.push(s), forcedBy: 'agent', serverAnswerMode: 'lead', ...extra });
  return { code, text: out.join('\n') };
};
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const PLAN = {
  components: [{ id: 'api', name: 'jobs api', tool: 'node' }, { id: 'web', name: 'review page', tool: 'html' }],
  connections: [{ from: 'web', to: 'api' }],
  buildOrder: ['api', 'web'],
  tasks: [
    { id: 'T-001', title: 'jobs api with schema check', fr: ['FR-001'], component: 'api', test: 'POST a bad job -> 422' },
    { id: 'T-002', title: 'review page', fr: ['FR-001'], component: 'web', test: 'unauthenticated GET -> 401' },
  ],
};
const seed = async () => { await run(['start', IDEA]); writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN)); };

// A client that RECORDS every call, so "createEpic was not called" is a measurement
// rather than an assertion about intent.
const recordingClient = (over = {}) => {
  const made = [];
  return {
    made,
    createEpic: async (e) => { made.push(['epic', e.title]); return over.epicId ?? 'E-NEW'; },
    createChild: async (t, epic) => { made.push([t.id, epic]); return `I-${t.id}`; },
    ...(over.extra || {}),
  };
};

describe('attaching to an existing epic (VAL-1464)', () => {
  // R: FR-1100
  it('--epic-parent creates NO epic and puts every child under the named parent', async () => {
    await seed();
    const client = recordingClient();
    const r = await run(['tickets', '--push', '--epic-parent', 'P-42'], { trackerClient: client });
    expect(r.code).toBe(0);
    // THE BUG: no epic is created at all.
    expect(client.made.filter((m) => m[0] === 'epic')).toEqual([]);
    expect(client.made).toEqual([['T-001', 'P-42'], ['T-002', 'P-42']]);
  });

  // R: FR-1100
  it('--epic-project creates NO epic and passes the project to every child', async () => {
    await seed();
    const made = [];
    const client = {
      createEpic: async (e) => { made.push(['epic', e.title]); return 'E-NEW'; },
      createChild: async (t, epic) => { made.push([t.id, epic]); return `I-${t.id}`; },
      attachToProject: async (id, projectId) => { made.push(['project', id, projectId]); return id; },
    };
    const r = await run(['tickets', '--push', '--epic-project', 'PROJ-7'], { trackerClient: client });
    expect(r.code).toBe(0);
    expect(made.filter((m) => m[0] === 'epic')).toEqual([]);
    // A project is not a parent: the children are created, then attached to the
    // project. Passing one where the other belongs is accepted silently by the
    // tracker, which is exactly why it has to be a separate kind.
    expect(made.filter((m) => m[0] === 'project')).toEqual([['project', 'I-T-001', 'PROJ-7'], ['project', 'I-T-002', 'PROJ-7']]);
  });

  // R: FR-1100
  it('with NO target the behaviour is unchanged: an epic IS created', async () => {
    await seed();
    const client = recordingClient();
    const r = await run(['tickets', '--push'], { trackerClient: client });
    expect(r.code).toBe(0);
    expect(client.made).toEqual([['epic', expect.any(String)], ['T-001', 'E-NEW'], ['T-002', 'E-NEW']]);
  });

  // R: FR-1101
  it('BOTH flags at once is refused, not a silent preference for one', async () => {
    await seed();
    const client = recordingClient();
    const r = await run(['tickets', '--push', '--epic-parent', 'P-42', '--epic-project', 'PROJ-7'], { trackerClient: client });
    // EXIT 2 specifically, not merely "non-zero". main has a global catch that
    // returns 1, so a bad target that escapes as an unhandled error still looks
    // like a refusal — and the operator gets a different message with no hint of
    // which command or which flag.
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/spec tickets --push:/);
    expect(r.text).toMatch(/both|one of two/i);
    // Refused means NOTHING was created — not a half-attached set.
    expect(client.made).toEqual([]);
  });

  // R: FR-1101
  it('a flag with no value is refused rather than treated as "no target"', async () => {
    await seed();
    const client = recordingClient();
    const r = await run(['tickets', '--push', '--epic-parent', ''], { trackerClient: client });
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/spec tickets --push:/);
    expect(client.made).toEqual([]);
  });

  // R: FR-1101
  it('an unknown tracker kind for the target is named, and the two real kinds are offered', async () => {
    await seed();
    const client = recordingClient();
    const r = await run(['tickets', '--push', '--epic-something', 'X'], { trackerClient: client });
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/--epic-parent|--epic-project/);
  });

  // R: FR-1102
  it('the recorded EPIC id is the TARGET, so a rerun attaches instead of creating', async () => {
    await seed();
    const client = recordingClient();
    await run(['tickets', '--push', '--epic-parent', 'P-42'], { trackerClient: client });
    const rec = JSON.parse(readFileSync(join(dir(), 'report', 'tickets.json'), 'utf8'));
    // Recording the target's id is what makes a rerun idempotent. Recording a
    // freshly-created epic would recreate the bug on the second run.
    expect(rec.created.EPIC).toBe('P-42');

    const before = client.made.length;
    await run(['tickets', '--push', '--epic-parent', 'P-42'], { trackerClient: client });
    // No new epic, and the children already recorded are not recreated.
    expect(client.made.filter((m) => m[0] === 'epic')).toEqual([]);
    expect(client.made.length).toBe(before);
  });

  // R: FR-1102
  it('a rerun with no target still creates nothing twice (the existing rule holds)', async () => {
    await seed();
    const client = recordingClient();
    await run(['tickets', '--push'], { trackerClient: client });
    const before = client.made.length;
    await run(['tickets', '--push'], { trackerClient: client });
    expect(client.made.length).toBe(before);
    expect(client.made.filter((m) => m[0] === 'epic')).toHaveLength(1);
  });

  // R: FR-1103
  it('the LINEAR client sets parentId for a parent and projectId for a project, and never both by accident', async () => {
    const calls = [];
    const c = trackerClient(
      { kind: 'linear', team: 'TEAM' },
      {
        env: { LINEAR_API_KEY: 'k' },
        fetch: async (_url, init) => {
          calls.push(JSON.parse(init.body).variables);
          return { json: async () => ({ data: { issueCreate: { issue: { id: 'L1', identifier: 'X-1' } } } }) };
        },
      },
    );
    await c.createChild({ id: 'T-001', title: 'x', body: 'y' }, 'PARENT-1');
    expect(calls[0].i.parentId).toBe('PARENT-1');
    expect(calls[0].i.projectId).toBeUndefined();

    await c.attachToProject('ISSUE-1', 'PROJ-9');
    expect(calls[1].i.projectId).toBe('PROJ-9');
    expect(calls[1].i.parentId).toBeUndefined();
  });

  // R: FR-1100
  it('the usage line names the two new flags', async () => {
    await run(['start', IDEA]);
    writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN));
    const r = await run(['tickets', '--nonsense-flag']);
    expect(r.text).toMatch(/--epic-parent/);
    expect(r.text).toMatch(/--epic-project/);
  });
});
