// Spec 013 FR-1256, FR-1257, FR-1265: the access list, the people allowed to sign in. It lives in `access.json` in the state folder
// under the same protections as every sign-in file, and it is changed ONLY by `spec auth allow` and `spec auth remove` (src/discover/
// spec-cli.mjs), which an agent cannot reach and no setting, dashboard route or connector tool can stand in for.
import { join } from 'node:path';
import { JsonStateFile } from './statefile.mjs';

// A GitHub login: letters, digits and single hyphens, no leading hyphen, at most 39 characters.
export const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export class AccessError extends Error { constructor(message) { super(message); this.name = 'AccessError'; this.exit = 2; } }

export const normalizeLogin = (login) => {
  const l = String(login ?? '').trim().replace(/^@/, '');
  if (!LOGIN_RE.test(l) || l.endsWith('-') || l.includes('--')) throw new AccessError(`"${String(login).slice(0, 60)}" is not a GitHub login: use the name as it appears on github.com (letters, digits and single hyphens).`);
  return l.toLowerCase();
};

/** One neutral sentence for a person who is not on the list (FR-1256): it says who to ask, and nothing about what else the list holds. */
export const notListedMessage = (operator) => `You are not on the list of people who may sign in here. Ask ${operator ? operator : 'the person who runs this dashboard'} to add you.`;
export const idChangedMessage = (login) => `The GitHub account "${login}" is not the account that signed in under this name before (the name may have been given to someone else). The person who runs this dashboard has to remove it and add it again: spec auth remove ${login}, then spec auth allow ${login}.`;

export class AccessList {
  constructor(dir, opts = {}) {
    this.file = new JsonStateFile(join(dir, 'access.json'), { empty: () => ({ people: [] }), ...opts });
    this.now = opts.now || (() => Date.now());
  }

  people() { const s = this.file.read(); return Array.isArray(s.people) ? s.people : []; }
  isEmpty() { return this.people().length === 0; }
  find(login) { const l = String(login || '').toLowerCase(); return this.people().find((p) => p.login === l) || null; }

  /** Add a person. Returns { added: false } when they are already on the list. */
  async allow(login) {
    const l = normalizeLogin(login);
    let added = false;
    await this.file.update((s) => {
      s.people = Array.isArray(s.people) ? s.people : [];
      if (s.people.some((p) => p.login === l)) return s;
      added = true;
      s.people.push({ login: l, id: null, kind: 'github', addedAt: new Date(this.now()).toISOString() });
      return s;
    });
    return { login: l, added };
  }

  /** Take a person off the list. Returns { removed: false } when they were not on it. */
  async remove(login) {
    const l = normalizeLogin(login);
    let removed = false;
    await this.file.update((s) => { const before = (s.people || []).length; s.people = (s.people || []).filter((p) => p.login !== l); removed = s.people.length !== before; return s; });
    return { login: l, removed };
  }

  /**
   * The first sign-in records the numeric GitHub id; a later one with the same login and a DIFFERENT id is refused (a login name
   * that has been given to someone else). Returns { ok: true, first } or { ok: false }.
   */
  async bind(login, id) {
    const l = String(login).toLowerCase(); const want = String(id);
    let result = { ok: false };
    await this.file.update((s) => {
      const p = (s.people || []).find((x) => x.login === l);
      if (!p) return s;
      if (p.id === null || p.id === undefined) { p.id = want; p.firstSignIn = new Date(this.now()).toISOString(); result = { ok: true, first: true }; } else result = { ok: String(p.id) === want, first: false };
      return s;
    });
    return result;
  }
}
