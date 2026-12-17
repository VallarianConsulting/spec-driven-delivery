// Spec 009 FR-925: what a connection looks like to a person. Connected or needs reconnect, the workspace or org, who connected
// it and when, the granted scopes or permissions and when the access expires, and NOTHING secret: each field is copied by name,
// so a token can never ride along by accident.
import { SERVICES, StoreError } from './store.mjs';

const iso = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const LABEL = { linear: 'Linear', github: 'GitHub' };

export function publicInfo(service, rec) {
  return {
    service,
    label: LABEL[service] || service,
    state: rec.needsReconnect ? 'needs reconnect' : 'connected',
    workspace: (rec.workspace && rec.workspace.name) || null,
    connectedBy: (rec.connectedBy && rec.connectedBy.name) || null,
    connectedAt: rec.connectedAt ? iso(rec.connectedAt) : null,
    scopes: Array.isArray(rec.scopes) ? rec.scopes.map(String) : [],
    accessExpiresAt: rec.expiresAt ? iso(rec.expiresAt) : null,
    note: rec.needsReconnect ? (rec.reconnectReason ? String(rec.reconnectReason) : `connect again with \`spec connect ${service}\``) : null,
  };
}

/** Both connections, read from the store. An unreadable one is shown as such with the reset command; this never throws. */
export function connectionStatuses(store) {
  return SERVICES.map((service) => {
    try {
      const rec = store.read(service);
      if (!rec) return { service, label: LABEL[service], state: 'not connected', workspace: null, connectedBy: null, connectedAt: null, scopes: [], accessExpiresAt: null, note: `connect with \`spec connect ${service}\`` };
      return publicInfo(service, rec);
    } catch (e) {
      const msg = e instanceof StoreError ? e.message : `cannot be read: ${e.message}`;
      return { service, label: LABEL[service], state: 'cannot be read', workspace: null, connectedBy: null, connectedAt: null, scopes: [], accessExpiresAt: null, note: msg };
    }
  });
}

const day = (s) => (s ? s.slice(0, 10) : 'unknown');
export function statusText(rows) {
  return rows.map((r) => {
    if (r.state === 'not connected') return `${r.service}: not connected (${r.note})`;
    if (r.state === 'cannot be read') return `${r.service}: cannot be read. ${r.note}`;
    const L = [`${r.service}: ${r.state}${r.workspace ? ` to ${r.workspace}` : ''}`];
    L.push(`  connected by ${r.connectedBy || 'unknown'} on ${day(r.connectedAt)}`);
    L.push(`  granted: ${r.scopes.length ? r.scopes.join(', ') : '(none recorded)'}`);
    L.push(`  access expires ${r.accessExpiresAt ? r.accessExpiresAt.replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown'}`);
    if (r.note) L.push(`  ${r.note}`);
    return L.join('\n');
  }).join('\n');
}
