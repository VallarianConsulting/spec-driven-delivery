// Spec 013 FR-1259, FR-1260, FR-1261, FR-1263: sessions. A session is 32 random bytes; the browser holds the value in the cookie
// `__Host-spec_session` and the server keeps ONLY its SHA-256, in `sessions.json` in the state folder, so a stolen file is not a
// credential and a dashboard that stops when idle does not sign anyone out. A session ends after `idle_hours` without a request and after
// `max_days` in any case, and at once when the person signs out or the operator removes or revokes them or resets.
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { JsonStateFile } from './statefile.mjs';

export const COOKIE = '__Host-spec_session';
export const DEFAULT_IDLE_HOURS = 8;
export const DEFAULT_MAX_DAYS = 7;
const REFRESH_EVERY_MS = 60 * 1000; // lastSeen is written at most once a minute, so a busy page is not a disk write per request

const hashOf = (value) => createHash('sha256').update(String(value)).digest('hex');

/**
 * The Set-Cookie value for a session: Secure, HttpOnly, SameSite=Lax, Path=/, and no Domain (which is what `__Host-` demands).
 * Spec 013 FR-1281 (amended 2026-12-19): Lax, not Strict. A browser that arrives from GitHub (or from a link in another app) is a cross-site navigation, and
 * for the whole redirect chain a Strict cookie is withheld, so the person would land on /home with no session. Lax still withholds the cookie on every
 * cross-site POST and sub-request; state-changing requests also need Origin == public origin (FR-1264), so Lax opens no CSRF hole.
 */
export const sessionCookie = (value) => `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax`;
/** The Set-Cookie value that ends it in the browser. */
export const clearedCookie = () => `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
/** The session value out of a Cookie header, or null. Only the `__Host-` name is read. */
export const cookieValue = (header) => {
  const part = String(header || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  const v = part ? part.slice(COOKIE.length + 1) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
};

/** A name safe to print and to record: no control characters, at most 80 characters. */
const cleanName = (x) => String(x ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80);

export class Sessions {
  constructor(dir, { now = () => Date.now(), idleHours = DEFAULT_IDLE_HOURS, maxDays = DEFAULT_MAX_DAYS, ...fileOpts } = {}) {
    this.file = new JsonStateFile(join(dir, 'sessions.json'), { empty: () => ({ sessions: [] }), ...fileOpts });
    Object.assign(this, { now, idleMs: idleHours * 3600 * 1000, maxMs: maxDays * 86400 * 1000 });
  }

  all() { const s = this.file.read(); return Array.isArray(s.sessions) ? s.sessions : []; }

  /** Make a session for a person. `kind` is 'github' or 'link'. Returns the value for the cookie (shown once, never stored) and the public record. */
  async create({ login, id = null, display = null, kind = 'github', client = null }) {
    const value = randomBytes(32).toString('base64url');
    const at = this.now();
    const rec = { hash: hashOf(value), login: cleanName(login), id: id === null ? null : String(id), display: display ? cleanName(display) : null, kind, client: client ? cleanName(client).slice(0, 64) : null, createdAt: at, lastSeen: at };
    await this.file.update((s) => { s.sessions = [...(Array.isArray(s.sessions) ? s.sessions : []), rec]; return s; });
    return { value, session: publicOf(rec) };
  }

  /**
   * The person for a cookie value, or null. A session past its idle or absolute limit is removed from the file and refused. Returns
   * { person } or { expired: 'idle' | 'absolute', login } or null.
   */
  async authenticate(value) {
    if (!value) return null;
    const h = hashOf(value);
    const rec = this.all().find((x) => x.hash === h);
    if (!rec) return null;
    const at = this.now();
    const reason = at - rec.lastSeen > this.idleMs ? 'idle' : at - rec.createdAt > this.maxMs ? 'absolute' : null;
    if (reason) { await this.endHash(h); return { expired: reason, login: rec.login }; }
    if (at - rec.lastSeen >= REFRESH_EVERY_MS) await this.file.update((s) => { const r = (s.sessions || []).find((x) => x.hash === h); if (r) r.lastSeen = at; return s; });
    return { person: personOf(rec) };
  }

  /** Is this cookie still a live session? Reads only: it does not count as use, so an open event stream never keeps a session alive. */
  check(value) {
    if (!value) return null;
    const h = hashOf(value); const rec = this.all().find((x) => x.hash === h);
    if (!rec) return null;
    const at = this.now();
    return at - rec.lastSeen > this.idleMs || at - rec.createdAt > this.maxMs ? null : personOf(rec);
  }

  async endHash(hash) { let n = 0; await this.file.update((s) => { const b = (s.sessions || []).length; s.sessions = (s.sessions || []).filter((x) => x.hash !== hash); n = b - s.sessions.length; return s; }); return n; }
  async end(value) { return value ? this.endHash(hashOf(value)) : 0; }
  /** End every session of a person (a GitHub login, or the name a link was made for). */
  async endFor(login) {
    const l = String(login).toLowerCase(); let n = 0;
    await this.file.update((s) => { const b = (s.sessions || []).length; s.sessions = (s.sessions || []).filter((x) => String(x.login).toLowerCase() !== l); n = b - s.sessions.length; return s; });
    return n;
  }
  async endAll() { let n = 0; await this.file.update((s) => { n = (s.sessions || []).length; s.sessions = []; return s; }); return n; }

  /** For `spec auth sessions`: who, when it began and when it was last used. Never a value and never a hash. */
  list() { return this.all().map(publicOf); }
}

const publicOf = (r) => ({ login: r.login, kind: r.kind, display: r.display, client: r.client || null, createdAt: new Date(r.createdAt).toISOString(), lastSeen: new Date(r.lastSeen).toISOString() });
/** The person a request acts as. A link session carries the name it was made for and is marked as made by link. */
const personOf = (r) => ({ login: r.login, id: r.id, display: r.display, kind: r.kind, name: r.kind === 'link' ? `${r.login} (by link)` : r.login, hash: r.hash });
