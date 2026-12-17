// Shared by the connector tests: looks for secret values in every file under some folders, and in some text.
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

export function filesUnder(dir, skip = () => false) {
  const out = [];
  const walk = (d) => {
    let names = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = join(d, n);
      if (skip(p)) continue;
      let st; try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory()) { if (n === '.git' || n === 'node_modules') continue; walk(p); } else if (st.isFile()) out.push(p);
    }
  };
  walk(dir);
  return out;
}

/** Every file under `dirs` (except the ones `skip` names) that holds any of the secret values, as plain text or base64. */
export function findSecrets(dirs, secrets, skip = () => false) {
  const hits = [];
  const needles = secrets.flatMap((s) => [Buffer.from(s), Buffer.from(Buffer.from(s).toString('base64'))]);
  for (const d of dirs) for (const f of filesUnder(d, skip)) {
    const buf = readFileSync(f);
    if (needles.some((n) => buf.includes(n))) hits.push(f);
  }
  return hits;
}
export const textHasSecret = (text, secrets) => secrets.some((s) => String(text).includes(s));
