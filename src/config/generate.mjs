// Writes the two generated files from the one definition: spec.config.schema.json and docs/SETTINGS.md (FR-900, FR-901).
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonSchema } from './definition.mjs';
import { settingsDoc } from './doc.mjs';

export const generated = () => ({ 'spec.config.schema.json': jsonSchema(), 'docs/SETTINGS.md': settingsDoc() });

export function writeGenerated(root) {
  const g = generated();
  for (const [rel, text] of Object.entries(g)) {
    const f = join(root, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  }
  return Object.keys(g);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const f of writeGenerated(process.argv[2] || process.cwd())) console.log(`wrote ${f}`);
}
