// Spec 014: the model key, kept as one more record of the encrypted connections store. WRITE-ONLY by construction: the only thing that ever leaves
// this file is a status (saved, the provider, the last four characters, the model name); there is no function that returns the key to a caller
// that is not building a model. The key never goes to spec.config.json, a log, a response or an error message.
import { StoreError } from './store.mjs';

export const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
export const PROVIDERS = {
  openrouter: { label: 'OpenRouter', baseUrl: OPENROUTER_BASE, needsName: true },
  anthropic: { label: 'Anthropic', baseUrl: null, needsName: false },
};
export const MIN_KEY = 12;
const MAX_KEY = 512;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,99}$/;

export class ModelKeyError extends Error { constructor(message) { super(message); this.name = 'ModelKeyError'; this.status = 400; } }

/** Check and store. Every message here is built from words, never from the key. */
export function saveModelKey(store, { provider, key, name } = {}) {
  if (!Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) throw new ModelKeyError(`choose a provider: ${Object.keys(PROVIDERS).join(' or ')}`);
  if (typeof key !== 'string') throw new ModelKeyError('the key must be text');
  const k = key.trim();
  if (k.length < MIN_KEY) throw new ModelKeyError(`that does not look like a key: it must be at least ${MIN_KEY} characters`);
  if (k.length > MAX_KEY) throw new ModelKeyError(`that does not look like a key: it is longer than ${MAX_KEY} characters`);
  if (!/^[\x21-\x7e]+$/.test(k)) throw new ModelKeyError('that does not look like a key: a key is printable ASCII characters only, with no spaces or line breaks');
  let n = null;
  if (name !== undefined && name !== null && String(name).trim() !== '') {
    n = String(name).trim();
    if (!NAME_RE.test(n)) throw new ModelKeyError('the model name may hold letters, digits and . _ : / + - only (as the provider lists it)');
  }
  if (PROVIDERS[provider].needsName && !n) throw new ModelKeyError(`${PROVIDERS[provider].label} needs the model name, as ${PROVIDERS[provider].label} lists it`);
  store.write('model', { service: 'model', provider, apiKey: k, name: n, savedAt: new Date().toISOString() });
  return modelKeyStatus(store);
}

/** What may be shown: never the key, only its last four. */
export function modelKeyStatus(store) {
  let rec;
  try { rec = store.read('model'); } catch (e) {
    if (e instanceof StoreError) return { saved: false, unreadable: true, note: e.message };
    throw e;
  }
  if (!rec) return { saved: false };
  return { saved: true, provider: rec.provider, label: (PROVIDERS[rec.provider] || {}).label || rec.provider, last4: String(rec.apiKey).length >= 20 ? String(rec.apiKey).slice(-4) : null, name: rec.name || null, savedAt: rec.savedAt || null };
}

/** For building a model only (src/discover/model.mjs): the record, or null. A damaged record is null here and shows in the status. */
export function readModelKey(store) {
  try { return store.read('model'); } catch { return null; }
}

export function removeModelKey(store) { store.remove('model'); }
