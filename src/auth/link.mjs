// Spec 013 FR-1268: the operator's single-use sign-in link, for a person with no GitHub account or while GitHub is down. The link holds a
// 32-byte random code; only its SHA-256 is stored; it works once and for 15 minutes. Opening it (a GET) shows who it signs in as and
// changes nothing, so a mail or chat program that fetches links to preview them cannot use it up; only a POST from the page makes the session.
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { JsonStateFile } from './statefile.mjs';
import { AccessError } from './access.mjs';

export const LINK_MINUTES = 15;
const hashOf = (code) => createHash('sha256').update(String(code)).digest('hex');
export const isCode = (code) => /^[A-Za-z0-9_-]{43}$/.test(String(code));

/** A name for a person with no GitHub account: letters, digits, spaces and . _ - ' only, at most 60 characters. It is shown and recorded, so nothing else is let in. */
export const linkName = (name) => {
  const raw = String(name ?? '');
  const n = raw.replace(/ {2,}/g, ' ').trim();
  if (/[\u0000-\u001f\u007f]/.test(raw) || !/^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,59}$/u.test(n)) throw new AccessError(`"${String(name ?? '').slice(0, 60)}" is not a name for a sign-in link: use up to 60 letters, digits, spaces, dots, dashes or apostrophes.`);
  return n;
};

export class Links {
  constructor(dir, { now = () => Date.now(), ...fileOpts } = {}) {
    this.file = new JsonStateFile(join(dir, 'links.json'), { empty: () => ({ links: [] }), ...fileOpts });
    this.now = now;
  }

  all() { const s = this.file.read(); return Array.isArray(s.links) ? s.links : []; }

  /** Make a link for `name`. The code is returned once and never stored. */
  async create(name) {
    const n = linkName(name);
    const code = randomBytes(32).toString('base64url');
    const at = this.now();
    const rec = { hash: hashOf(code), name: n, createdAt: at, expiresAt: at + LINK_MINUTES * 60 * 1000 };
    await this.file.update((s) => { s.links = [...(Array.isArray(s.links) ? s.links : []).filter((l) => l.expiresAt > at), rec]; return s; });
    return { code, name: n, expiresAt: rec.expiresAt };
  }

  /** Who a code would sign in as, without using it up; null when it is unknown, used or expired. */
  peek(code) {
    if (!isCode(code)) return null;
    const h = hashOf(code); const at = this.now();
    const l = this.all().find((x) => x.hash === h && x.expiresAt > at);
    return l ? { name: l.name, expiresAt: l.expiresAt } : null;
  }

  /** Use it: at most one caller gets the name, however many ask at once (the check and the removal are one locked write). */
  async consume(code) {
    if (!isCode(code)) return null;
    const h = hashOf(code); const at = this.now();
    let got = null;
    await this.file.update((s) => {
      const links = Array.isArray(s.links) ? s.links : [];
      const l = links.find((x) => x.hash === h);
      if (l && l.expiresAt > at) got = { name: l.name };
      s.links = links.filter((x) => x.hash !== h && x.expiresAt > at); // used and expired links are removed, not kept
      return s;
    });
    return got;
  }
}
