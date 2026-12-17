// Spec 007: what runs just before approval. Writes the plain requirement sentences and runs the one
// proportionality pass ("is any of this out of proportion for the stakes level?"). Never blocks on a model
// problem; an open cut does block approval (plain.mjs cutBlockers) until the person accepts or rejects it.
import { writeRequirementSentences, runProportionality } from './plain-model.mjs';
import { effectiveStakes, stakesBrief } from './stakes.mjs';
import { readArch } from '../dashboard/arch.mjs';

export async function prepareForApproval(state, { model, budget, dir } = {}) {
  if (!model) return { state, notes: [] };
  const notes = [];
  let cur = state;
  const reqs = await writeRequirementSentences(cur, model, budget);
  cur = reqs.state; if (reqs.note) notes.push(reqs.note);
  const level = effectiveStakes(cur);
  if (!cur.proportionality || cur.proportionality.stakes !== level) {
    const arch = dir ? readArch(dir) : null;
    const graph = arch ? { components: arch.components.map(({ id, label }) => ({ id, label })) } : null;
    const p = await runProportionality(cur, model, budget, { stakes: level, stakesBrief: stakesBrief(cur), graph });
    cur = p.state; if (p.note) notes.push(p.note);
  }
  return { state: cur, notes };
}
