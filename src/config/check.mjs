// Spec 009 FR-913: `spec config check`. Every setting with its value and where the value came from (default, file or
// environment). Offline: it reads the file and the environment and nothing else. A secret is shown as the NAME of its
// variable, never its value.
import { flatten, ROLE_NAMES } from './definition.mjs';
import { roleEnvName } from './roles.mjs';
import { effectiveCalls } from './calls.mjs';
import { priceRow } from './price.mjs';

const lookup = (obj, path) => path.split('.').reduce((o, k) => (o !== null && typeof o === 'object' && k in o ? o[k] : undefined), obj);
const show = (v) => (v === undefined ? '(not set)' : typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v));

// Environment variables that replace a file setting, by key path.
const ENV_OF = { answer_mode: ['SPEC_ANSWER_MODE'], 'model.name': ['SPEC_MODEL'], 'model.base_url': ['SPEC_BASE_URL'], ...Object.fromEntries(ROLE_NAMES.map((r) => [`roles.${r}.name`, [roleEnvName(r), 'SPEC_MODEL']])) };

export function resolvedSettings(config, env = process.env) {
  const rows = [];
  for (const r of flatten()) {
    if (r.path.includes('[]') || r.type === 'object' && !/^(model\.extra_body|model\.reasoning)$/.test(r.path)) continue;
    const fromEnv = (ENV_OF[r.path] || []).find((n) => env[n]);
    const own = lookup(config, r.path);
    let value; let source;
    if (fromEnv) { value = env[fromEnv]; source = `environment (${fromEnv})`; }
    else if (own !== undefined) { value = own; source = 'file'; }
    else {
      // a role key not set inherits from model
      const m = /^roles\.[a-z]+\.(.+)$/.exec(r.path);
      const inherited = m ? lookup(config, `model.${m[1]}`) : undefined;
      if (inherited !== undefined) { value = inherited; source = 'file (inherited from model)'; } else { value = r.default; source = 'default'; }
    }
    if (r.path === 'max_model_calls' && source === 'default') { const c = effectiveCalls(config, env); value = c.value; source = c.why; }
    if (source === 'default') { const pr = priceRow(config, r.path, env); if (pr) { value = pr.value; source = pr.source; } } // T-1902: a self-hosted model charges 0
    // Secrets are named, never shown: a key variable prints as its name, and whether it is set says nothing of its value.
    let text = show(value);
    if (/\.api_key_env$|(^|\.)(host|port|user|pass)Env$/.test(r.path) && typeof value === 'string') text = `variable ${value} (${env[value] ? 'set' : 'not set'})`;
    rows.push({ path: r.path, value: text, source });
  }
  const notify = Array.isArray(config.notify) ? config.notify : null;
  if (notify) rows.push({ path: 'notify (entries)', value: `${notify.length} plug-in(s): ${notify.map((n) => n.type).join(', ') || 'none'}`, source: 'file' });
  return rows;
}

export function configCheckText(loaded, env = process.env) {
  const rows = resolvedSettings(loaded.config, env);
  const w = Math.max(...rows.map((r) => r.path.length));
  const head = loaded.safeMode ? 'SPEC_SAFE_MODE=1: spec.config.json is ignored; these are the built-in defaults.' : loaded.exists ? `Settings from ${loaded.path} (checked: no problems).` : `No spec.config.json at ${loaded.path}: every setting is a default.`;
  const extra = [];
  if (env.SPEC_FAKE_MODEL) extra.push('SPEC_FAKE_MODEL is set: a scripted model replaces every model.');
  return [head, ...extra, '', ...rows.map((r) => `${r.path.padEnd(w)}  ${r.value}  [${r.source}]`)].join('\n');
}
