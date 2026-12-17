import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AccessList, AccessError, normalizeLogin, notListedMessage, idChangedMessage } from '../src/auth/access.mjs';
import { createServer } from '../src/connector/server.mjs';
import { jsonSchema } from '../src/config/definition.mjs';
import { validateConfig } from '../src/config/validate.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'auth-access-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the access list (spec 013 FR-1256, FR-1257)', () => {
  // R: FR-1256
  it('holds people by GitHub login, case-insensitively, once each, and starts empty', async () => {
    const a = new AccessList(dir);
    expect(a.isEmpty()).toBe(true);
    expect(await a.allow('Ada-Lovelace')).toMatchObject({ login: 'ada-lovelace', added: true });
    expect(await a.allow('@ada-lovelace')).toMatchObject({ added: false });
    expect(a.people()).toHaveLength(1);
    expect(a.find('ADA-LOVELACE')).toMatchObject({ login: 'ada-lovelace', id: null, kind: 'github' });
    expect(a.find('ada')).toBeNull();
    expect(a.isEmpty()).toBe(false);
  });
  // R: FR-1256
  it('refuses a name that is not a GitHub login, so a list entry can never be an address, a path or a flag', async () => {
    for (const bad of ['', ' ', 'a b', 'ada/lovelace', '--force', '-ada', 'ada-', 'a--b', 'x'.repeat(40), 'https://github.com/ada', 'ada@example.com', '../x', 'ada\nroot']) {
      expect(() => normalizeLogin(bad), JSON.stringify(bad)).toThrow(AccessError);
    }
    expect(new AccessList(dir).isEmpty()).toBe(true);
  });
  // R: FR-1256
  it('the sentence for a person who is not on the list is one neutral sentence that says who to ask and says nothing about the list', () => {
    const m = notListedMessage('Ada');
    expect(m).toMatch(/not on the list/);
    expect(m).toContain('Ask Ada');
    expect(m.split(/[.!?]\s/).length).toBeLessThanOrEqual(2);
    expect(notListedMessage(null)).toContain('the person who runs this dashboard');
    expect(m).not.toMatch(/exist|account|found|similar|did you mean/i);
    expect(notListedMessage('Ada')).toBe(m); // the same for everyone: it takes no login
  });
  // R: FR-1257
  it('records the numeric id at the first sign-in, accepts the same id again, and refuses a different id for the same login', async () => {
    const a = new AccessList(dir);
    await a.allow('ada');
    expect(await a.bind('ada', 1815)).toEqual({ ok: true, first: true });
    expect(a.find('ada').id).toBe('1815');
    expect(await a.bind('ada', '1815')).toEqual({ ok: true, first: false });
    expect(await a.bind('ada', 9999)).toMatchObject({ ok: false });
    expect(a.find('ada').id).toBe('1815'); // the refused sign-in changed nothing
    expect(idChangedMessage('ada')).toMatch(/remove it and add it again/);
    expect(idChangedMessage('ada')).toContain('spec auth remove ada');
  });
  // R: FR-1257
  it('removing and adding the person again lets the new account bind', async () => {
    const a = new AccessList(dir);
    await a.allow('ada'); await a.bind('ada', 1);
    expect(await a.remove('ada')).toMatchObject({ removed: true });
    expect(await a.remove('ada')).toMatchObject({ removed: false });
    await a.allow('ada');
    expect(a.find('ada').id).toBeNull();
    expect(await a.bind('ada', 2)).toEqual({ ok: true, first: true });
  });
  // R: FR-1257
  it('an id of someone who is not on the list binds nothing', async () => {
    const a = new AccessList(dir);
    expect(await a.bind('nobody', 5)).toEqual({ ok: false });
    expect(a.isEmpty()).toBe(true);
  });
});

describe('nothing but `spec auth` can change or read the list (spec 013 FR-1265)', () => {
  // R: FR-1265
  it('no key of spec.config.json adds a person: the settings definition has no such key and the validator refuses one', () => {
    const schema = jsonSchema();
    expect(schema).not.toMatch(/"(allow|allowed|access|people|users|members|login|logins|admins?)[a-z_]*"/i);
    for (const bad of [{ dashboard: { auth: { allow: ['ada'] } } }, { dashboard: { allow: ['ada'] } }, { auth: { people: ['ada'] } }, { dashboard: { auth: { enabled: false } } }, { dashboard: { auth: { off: true } } }]) {
      expect(validateConfig(bad).length, JSON.stringify(bad)).toBeGreaterThan(0);
    }
  });
  // R: FR-1265
  it('no dashboard request adds, removes or returns an entry: there is no route for it, with the token on the local address or without a session on the public one', async () => {
    const a = await startAuth();
    try {
      await new AccessList(a.dir).allow('ada');
      const before = readFileSync(join(a.dir, 'access.json'), 'utf8');
      for (const path of ['/api/auth/allow', '/api/auth/remove', '/api/auth/list', '/api/access', '/api/allow', '/api/people', '/api/signin/allow']) {
        for (const method of ['GET', 'POST']) {
          const body = method === 'GET' ? null : { login: 'mallory' };
          const local = await a.local(path, { method, body });
          expect([404, 405], `local ${method} ${path}`).toContain(local.status);
          expect(local.text).not.toMatch(/ada|mallory/);
          const pub = await a.pub(path, { method, body });
          expect([200, 401], `public ${method} ${path}`).toContain(pub.status);
          expect(pub.text).not.toMatch(/"ada"|ada\b.*login/);
        }
      }
      expect(readFileSync(join(a.dir, 'access.json'), 'utf8')).toBe(before);
    } finally { await a.close(); }
  });
  // R: FR-1265
  it('the connector offers no tool for it, and `spec auth` through the connector or as an agent changes nothing', async () => {
    const a = await startAuth();
    try {
      const server = createServer({ cwd: a.repo.root, env: a.env });
      const [x, y] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'test', version: '0' });
      await Promise.all([server.connect(y), client.connect(x)]);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).filter((n) => /auth|access|login|session|sign_?in|people/i.test(n))).toEqual([]);
      await client.close();
      const lines = [];
      const codes = [];
      for (const args of [['auth', 'allow', 'mallory'], ['auth', 'list'], ['auth', 'remove', 'ada'], ['auth', 'reset']]) {
        codes.push(await main(['--root', a.repo.root, ...args], { cwd: a.repo.root, env: a.env, forcedBy: 'agent', out: (s) => lines.push(s), err: (s) => lines.push(s) }));
        codes.push(await main(['--root', a.repo.root, ...args, '--by', 'agent'], { cwd: a.repo.root, env: a.env, out: (s) => lines.push(s), err: (s) => lines.push(s) }));
      }
      expect(codes.every((c) => c !== 0)).toBe(true);
      expect(existsSync(join(a.dir, 'access.json'))).toBe(false);
    } finally { await a.close(); }
  });
});
