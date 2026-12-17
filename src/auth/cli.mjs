// Spec 013 FR-1265..FR-1270: `spec auth`, the operator's controls. It is the ONLY way to change or read the access list, to end a session
// by hand or to reset sign-in, and it is for a person at a terminal: an agent, and the MCP connector, are refused every verb of it.
// Everything here works offline and needs no valid spec.config.json (src/discover/spec-cli.mjs lets this verb through the settings gate).
import { realpathSync, readdirSync, rmSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir, ensureDir, StateFileError, JsonStateFile } from './statefile.mjs';
import { AccessList, AccessError } from './access.mjs';
import { Sessions } from './sessions.mjs';
import { Links, linkName, LINK_MINUTES } from './link.mjs';
import { AuthLog } from './log.mjs';

export const AUTH_USAGE = 'usage: spec auth allow <github-login> | remove <github-login> | list | sessions | revoke <login> | link <name> | reset | status';
const when = (iso) => String(iso).replace('T', ' ').slice(0, 16) + ' UTC';

/**
 * @returns {Promise<number>} the exit code
 */
export async function runAuth({ rest, root, env, loaded, forcedBy, byAgent, out, err, now = () => Date.now(), uid, link = null }) {
  // FR-1270: nothing of this verb is for an agent, not even a read: the list names the people allowed in.
  if (forcedBy || byAgent) { err('spec auth: sign-in is managed by a person at a terminal, not through the connector or as an agent'); return 1; }
  const [sub, arg] = rest;
  const dir = stateDir(realpathSync(root), env);
  const cfg = loaded && loaded.ok ? loaded.config : {};
  const authCfg = (cfg.dashboard && cfg.dashboard.auth) || {};
  const log = new AuthLog(dir, { now });
  const mk = () => ({ access: new AccessList(dir, { now, uid }), sessions: new Sessions(dir, { now, uid, idleHours: authCfg.idle_hours, maxDays: authCfg.max_days }) });
  try {
    if (!['allow', 'remove', 'list', 'sessions', 'revoke', 'link', 'reset', 'status'].includes(sub)) { err(AUTH_USAGE); return 2; }
    // The operator is whoever owns the state folder (FR spec "Words used here"): another account is refused before anything is read or changed.
    ensureDir(dir, { uid });
    const { access, sessions } = mk();

    if (sub === 'allow') {
      if (!arg) { err('usage: spec auth allow <github-login>'); return 2; }
      const r = await access.allow(arg);
      if (!r.added) { out(`${r.login} is already on the list.`); return 0; }
      log.append('allow', r.login, { os: true });
      const origin = cfg.dashboard && cfg.dashboard.public_origin;
      out(`Added ${r.login} to the list. They sign in with their GitHub account${origin ? ` at ${origin}` : ''}.`);
      if (!origin) out('dashboard.public_origin is not set in spec.config.json, so nobody can reach the dashboard from outside yet (see docs/SIGN-IN.md).');
      return 0;
    }
    if (sub === 'remove') {
      if (!arg) { err('usage: spec auth remove <github-login>'); return 2; }
      const r = await access.remove(arg);
      const ended = await sessions.endFor(r.login);
      log.append('remove', `${r.login} (${ended} session${ended === 1 ? '' : 's'} ended)`, { os: true });
      if (!r.removed && !ended) { err(`${r.login} is not on the list.`); return 1; }
      out(`Removed ${r.login} from the list${ended ? ` and ended ${ended} open session${ended === 1 ? '' : 's'}: they are signed out on their next request` : ''}.`);
      return 0;
    }
    if (sub === 'revoke') {
      if (!arg) { err('usage: spec auth revoke <login>'); return 2; }
      const ended = await sessions.endFor(arg);
      log.append('revoke', `${String(arg).toLowerCase()} (${ended} session${ended === 1 ? '' : 's'} ended)`, { os: true });
      out(ended ? `Ended ${ended} open session${ended === 1 ? '' : 's'} of ${arg}. They stay on the list and can sign in again.` : `${arg} has no open session.`);
      return 0;
    }
    if (sub === 'list') {
      const people = access.people();
      if (!people.length) { out('Nobody is on the list. Add the first person with: spec auth allow <github-login>'); return 0; }
      for (const p of people) out(`${p.login}  (${p.id ? `signed in before as GitHub id ${p.id}` : 'has not signed in yet'}; added ${String(p.addedAt).slice(0, 10)})`);
      return 0;
    }
    if (sub === 'sessions') {
      const list = sessions.list();
      if (!list.length) { out('No open sessions.'); return 0; }
      for (const s of list) out(`${s.login}${s.display ? ` (${s.display})` : ''}  [${s.kind === 'link' ? 'via link' : 'via GitHub'}]  from ${s.client || 'unknown'}  began ${when(s.createdAt)}, last used ${when(s.lastSeen)}`);
      return 0;
    }
    if (sub === 'status') {
      const origin = loaded && loaded.ok ? (cfg.dashboard && cfg.dashboard.public_origin) : null;
      out(`public origin: ${!loaded || loaded.ok ? origin || 'not set (sign-in is off: the dashboard is for this machine only)' : 'unknown (spec.config.json has a problem; run spec config check)'}`);
      out(`people on the list: ${access.people().length}`);
      out(`sessions open: ${sessions.list().length}`);
      if (env.SPEC_DASHBOARD_PUBLIC_TOKEN === '1') out('WARNING: SPEC_DASHBOARD_PUBLIC_TOKEN=1 is set: the token opens the public address without a session. That is for a private network only.');
      return 0;
    }
    if (sub === 'reset') {
      // FR-1267: offline, and it needs nothing to be valid: it deletes the three files whatever state they are in (a link is removed, never followed), with their locks and temp files.
      const found = [];
      for (const [name, key, one, many] of [['access.json', 'people', 'the access list', null], ['sessions.json', 'sessions', 'session', 'sessions'], ['links.json', 'links', 'pending link', 'pending links']]) {
        let there = false; try { lstatSync(join(dir, name)); there = true; } catch { /* none */ }
        if (!there) continue;
        let n = null; try { const v = new JsonStateFile(join(dir, name), { empty: () => ({}), uid }).read()[key]; n = Array.isArray(v) ? v.length : 0; } catch { n = null; }
        found.push(many === null ? one : n === null ? `a damaged ${name.replace('.json', '')} file` : `${n} ${n === 1 ? one : many}`);
      }
      for (const f of readdirSync(dir)) if (/^(access|sessions|links)\.json(\.lock|\.[^/]*\.tmp)?$/.test(f)) rmSync(join(dir, f), { recursive: true, force: true });
      log.append('reset', '', { os: true });
      const list = found.length ? found.length === 1 ? found[0] : `${found.slice(0, -1).join(', ')} and ${found[found.length - 1]}` : '';
      out(found.length ? `Deleted ${list} on this machine.` : 'Nothing to delete: there was no access list, no session and no pending link.');
      out('Nobody can sign in now. Add the first person with: spec auth allow <github-login>');
      return 0;
    }
    if (sub === 'link') {
      // FR-1268: a single-use sign-in link for a person with no GitHub account, or while GitHub is down. Printed here and nowhere else.
      if (!arg) { err('usage: spec auth link <name>'); return 2; }
      const name = linkName(arg);
      const origin = loaded && loaded.ok && cfg.dashboard && cfg.dashboard.public_origin;
      if (!origin) { err('spec auth link: dashboard.public_origin is not set (or spec.config.json has a problem), so there is no public address to make a link for. Set it, then run this again.'); return 2; }
      const made = await new Links(dir, { now, uid }).create(name);
      log.append('link', name, { os: true });
      out(`Sign-in link for ${name} (it works once and for ${LINK_MINUTES} minutes):`);
      out(`${new URL(origin).origin}/signin/link/${made.code}`);
      out('Send it to them yourself. Opening it shows their name and a button; nothing happens until they press the button, so a chat or mail program that previews the link does not use it up.');
      return 0;
    }
    return 2;
  } catch (e) {
    if (e instanceof AccessError || e instanceof StateFileError) { err(`spec auth ${sub || ''}: ${e.message}`.replace('  ', ' ')); return e.exit || 2; }
    throw e;
  }
}
