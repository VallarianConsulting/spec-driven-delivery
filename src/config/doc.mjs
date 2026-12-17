// Spec 009 FR-901: docs/SETTINGS.md, rendered from the one definition (definition.mjs) and from nothing else.
import { flatten, ROLE_NAMES } from './definition.mjs';

const show = (v) => (v === undefined ? '(none)' : JSON.stringify(v));
function nestExample(path, value) {
  const m = /^(.*?)\[\]\.(.+)$/.exec(path);
  if (m) return nestExample(m[1], [nestExample(m[2], value)]);
  return path.split('.').reduceRight((acc, k) => ({ [k]: acc }), value);
}

export function settingsDoc() {
  const rows = flatten();
  const L = [];
  L.push('# Settings: spec.config.json', '');
  L.push('This file is generated from the one definition in `src/config/definition.mjs` by `spec config doc`; do not edit it by hand (a test fails when it is out of date).', '');
  L.push('`spec.config.json` sits at the root of your repo. Every key is optional. The whole file is checked each time the CLI, the dashboard or the MCP connector starts: one wrong key stops the command with exit code 2 and one message that lists every problem. A key the tool does not know is refused and the closest known key is suggested.', '');
  L.push('Run `spec config check` to see every setting with its value and where the value came from (default, file or environment). It works offline and on a broken file.', '');
  L.push('## Secrets never go in this file', '');
  L.push('The file lives in the repo, so a pull request can edit it. A key whose name holds `api_key`, `token`, `secret` or `password`, or a value shaped like a token, is refused and never printed. Name an environment variable instead (it must start with `SPEC_`). Connections to Linear and GitHub keep their tokens outside the repo (see CONNECT-LINEAR.md and CONNECT-GITHUB.md).', '');
  L.push('## Roles', '');
  L.push(`Models are chosen per role. The \`roles\` object has the keys ${ROLE_NAMES.map((r) => `\`${r}\``).join(', ')}; each holds any key a \`model\` block holds. A role key that is not set inherits from \`model\`, and a model task that no role owns uses \`model\`. A file with only \`model\` behaves as it always did.`, '');
  L.push('| Role | Model tasks |', '|---|---|');
  L.push('| interviewer | options, judgment-answer, evidence-answer, next-question, chat-turn, kind-classify |');
  L.push('| writer | arch-draft, card-draft, requirement-sentence, plan |');
  L.push('| reviewer | review-suggest, review, ambition, compare, proportionality, stack-challenge |', '');
  L.push('## Environment variables', '');
  L.push('- `SPEC_MODEL`: the model name for every role that has no `SPEC_MODEL_<ROLE>`.', '- `SPEC_MODEL_INTERVIEWER`, `SPEC_MODEL_WRITER`, `SPEC_MODEL_REVIEWER`: the model name for that role.', '- `SPEC_BASE_URL`, `SPEC_KEY_HOSTS`: where a key may be sent (a key goes only to https hosts you name here, or to this machine).', '- `SPEC_FAKE_MODEL`: a script file that replaces every model (tests and recorded runs).', '- `SPEC_SAFE_MODE=1`: ignore this file and use the built-in defaults with a person answering.', '- `SPEC_CONNECTOR_KEY`: the key that encrypts stored Linear and GitHub connections.', '');
  L.push('## Keys', '');
  for (const r of rows) {
    L.push(`### \`${r.path}\``, '', r.description, '');
    L.push(`- Type: ${r.type}`, `- Default: ${r.hasDefault ? `\`${show(r.default)}\`` : 'none'}`, `- Allowed: ${r.allowed}`);
    L.push(`- Example: \`${JSON.stringify(nestExample(r.path, r.example))}\``, '');
  }
  return L.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
}
