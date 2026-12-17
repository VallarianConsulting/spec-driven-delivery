// R: FR-647
// R: FR-648
// Notify wired into the spec lifecycle, with an injected transport (no network).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { saveState } from '../src/discover/store.mjs';
import { IDEA, completeSpec } from './fixtures/v2-scenario.mjs';

let root, fetched, logged;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'spec-notify-'));
  fetched = []; logged = [];
  writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'human', notify: [{ type: 'webhook', url: 'https://example.invalid/hook' }] }));
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const okFetch = async (url, init) => { fetched.push(JSON.parse(init.body)); return { ok: true, status: 200 }; };
const badFetch = async () => { throw new Error('network down'); };
async function spec(args, fetch = okFetch) {
  const out = [];
  const code = await main(['--root', root, ...args], {
    cwd: root, env: {}, out: (s) => out.push(s), err: (s) => out.push(s),
    notifyTransports: { fetch, log: { error: (m) => logged.push(m) } },
  });
  return { code, text: out.join('\n') };
}
const events = () => fetched.map((b) => b.event);

describe('events (FR-647)', () => {
  it('a question needing a human emits "question" with its id', async () => {
    const r = await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human']);
    expect(r.code).toBe(0);
    const q = fetched.find((b) => b.event === 'question');
    expect(q).toBeTruthy();
    expect(JSON.stringify(q)).toMatch(/fullScope/);
  });

  it('a refused approval emits approval-refused carrying the blockers', async () => {
    await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human']);
    fetched.length = 0;
    const r = await spec(['approve', '--by', 'Someone']);
    expect(r.code).toBe(1);
    const e = fetched.find((b) => b.event === 'approval-refused');
    expect(e.payload.blockers.length).toBeGreaterThan(0);
  });

  it('an approval emits spec-approved', async () => {
    await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human']);
    const d = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    saveState(d, await completeSpec());
    fetched.length = 0;
    const r = await spec(['approve', '--by', 'Eric Newbury']);
    expect(r.code).toBe(0);
    expect(events()).toEqual(['spec-approved']);
  });

  it('with no notify config nothing is sent', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{}');
    const r = await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human']);
    expect(r.code).toBe(0);
    expect(fetched).toEqual([]);
  });
});

describe('failure never blocks (FR-648)', () => {
  // OFF state: a failing plug-in changes neither output nor exit code.
  it('a failing transport leaves output and exit code unchanged', async () => {
    const good = await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human']);
    rmSync(join(root, 'specs'), { recursive: true });
    const bad = await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human'], badFetch);
    expect(bad.code).toBe(good.code);
    expect(bad.text).toBe(good.text);
    expect(logged.join('\n')).toMatch(/failed/);
    expect(logged.join('\n')).not.toMatch(/network down/);
    const a = await spec(['approve', '--by', 'X'], badFetch);
    expect(a.code).toBe(1);
  });

  it('a notifier that throws outright does not fail the op', async () => {
    const out = [];
    const code = await main(['--root', root, 'start', IDEA, '--mode', 'human'], {
      cwd: root, env: {}, out: (s) => out.push(s), err: (s) => out.push(s),
      notifier: { notify: () => { throw new Error('boom'); } },
    });
    expect(code).toBe(0);
  });
});
