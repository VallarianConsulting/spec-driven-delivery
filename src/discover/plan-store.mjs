// Stage 2 file output (spec 006 FR-624): plan.md, plan.json, stack.json and
// diagram.mmd under the spec folder. Plain files, diffable; state.json stays
// the source the CLI reloads.
import { safeWrite } from './safe-write.mjs';
import { renderPlanMd, renderDiagram } from './plan.mjs';

export function writePlanFiles(dir, state) {
  if (!state.plan) return false;
  safeWrite(dir, 'plan.md', renderPlanMd(state));
  safeWrite(dir, 'plan.json', JSON.stringify(state.plan, null, 2) + '\n');
  safeWrite(dir, 'stack.json', JSON.stringify({ components: state.plan.components, challenge: state.stack || null }, null, 2) + '\n');
  safeWrite(dir, 'diagram.mmd', renderDiagram(state.plan));
  return true;
}
// plan.md is rewritten from state on every write, so it never drifts from state.json.
