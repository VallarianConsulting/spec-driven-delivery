// Agent batch mode: several answers in one call. Every item goes through the same applyAnswer as a single
// `spec answer`, in order, on ONE in-memory state that the caller reads once and saves once. A refused item is
// logged and skipped; the rest still land. The caller then runs coverage, the next-question call and the redraw ONCE.
import { applyAnswer, RefusalError } from "./v2.mjs";

export const MAX_BATCH = 25;

// The items out of a batch file: a JSON array, or { "answers": [...] }.
export function parseBatch(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error(`batch file is not valid JSON: ${e.message}`); }
  const items = Array.isArray(data) ? data : data && Array.isArray(data.answers) ? data.answers : null;
  if (!items) throw new Error("batch file must be a JSON array of answers, or an object with an \"answers\" array");
  return items;
}

export function checkBatchSize(items) {
  if (!items.length) return "the batch is empty: give at least one answer";
  if (items.length > MAX_BATCH) return `a batch holds at most ${MAX_BATCH} answers (got ${items.length}): split it and send the rest in another call`;
  return null;
}

// verify(evidence) -> Promise<Map|null>: the remote (GitHub) check a single answer also does.
export async function applyBatch(state, items, { by = "human", root, evidenceRoots, verify = async () => ({ verified: null, notes: [] }) } = {}) {
  let cur = state;
  const accepted = [];
  const refused = [];
  const notes = [];
  for (const [i, it] of items.entries()) {
    const id = it && typeof it.id === "string" ? it.id.trim() : "";
    if (!id || /^-/.test(id)) { refused.push({ id: id || `#${i + 1}`, why: "each answer needs an id (a question id, not starting with \"-\")" }); continue; }
    if (it.answer === undefined || it.answer === null || !String(it.answer).trim()) { refused.push({ id, why: "no answer text" }); continue; }
    const evidence = Array.isArray(it.evidence) ? it.evidence.map(String).map((x) => x.trim()).filter(Boolean)
      : typeof it.evidence === "string" ? it.evidence.split(",").map((x) => x.trim()).filter(Boolean) : [];
    try {
      const rv = await verify(evidence);
      for (const n of rv.notes) notes.push(`${id}: ${n}`);
      cur = applyAnswer(cur, id, String(it.answer), { by, evidence, root, evidenceRoots, rationale: typeof it.reason === "string" && it.reason.trim() ? it.reason : null, remote: rv.verified });
      accepted.push(id);
    } catch (e) {
      if (e instanceof RefusalError) cur = e.state; // the refusal is logged, as for a single answer
      refused.push({ id, why: e.message });
    }
  }
  return { state: cur, accepted, refused, notes };
}
