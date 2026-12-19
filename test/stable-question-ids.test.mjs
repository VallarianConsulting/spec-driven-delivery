// R: FR-752
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeModel } from "../src/discover/model.mjs";
import { startSpec, applyAnswer, v2Questions, findQuestion } from "../src/discover/v2.mjs";
import { syncShapes } from "../src/discover/shapes.mjs";
import { draftArch } from "../src/dashboard/arch.mjs";

// T-2040: a question that was shown can still be answered after the model redraws the graph.
const C = (id, label, kind) => ({ id, label, kind, new: true, external: false });
const first = [C("api", "refund api", "service"), C("db", "orders db", "database"), C("bot", "triage agent", "agent")];
const shapeQs = (st) => v2Questions(st).filter((q) => q.group === "shape" && q.box);
const base = () => syncShapes(startSpec({ idea: "refund tool" }), first);

describe("stable question ids across graph redraws", () => {
  it("accepts an answer to a box question after a redraw with the same boxes reordered and renamed ids", () => {
    const st = base();
    const x = shapeQs(st).find((q) => q.boxKind === "database");
    const redrawn = syncShapes(st, [C("n3", "triage agent", "agent"), C("n1", "orders db", "database"), C("n2", "refund api", "service")]);
    const after = applyAnswer(redrawn, x.id, "A");
    expect(after.answers[x.id]).toBeTruthy();
    expect(after.orphans?.[x.id]).toBeUndefined();
    expect(findQuestion(redrawn, x.id)).toBeTruthy();
  });

  it("keeps an answer already given when the graph is redrawn with new ids", () => {
    let st = base();
    const x = shapeQs(st).find((q) => q.boxKind === "database");
    st = applyAnswer(st, x.id, "A");
    const redrawn = syncShapes(st, [C("zz", "orders db", "database"), C("api2", "refund api", "service"), C("bot2", "triage agent", "agent")]);
    expect(shapeQs(redrawn).map((q) => q.id)).toContain(x.id);
    expect(x.id in redrawn.answers).toBe(true);
  });

  it("records an answer as an orphan, not a refusal, when the box is gone", () => {
    const st = base();
    const x = shapeQs(st).find((q) => q.boxKind === "database");
    const redrawn = syncShapes(st, [C("api", "refund api", "service"), C("bot", "triage agent", "agent")]);
    expect(findQuestion(redrawn, x.id)).toBeNull();
    const after = applyAnswer(redrawn, x.id, "A");
    expect(after.answers[x.id]).toBeTruthy();
    expect(after.orphans[x.id].label).toBe("orders db");
    expect(after.orphans[x.id].note).toMatch(/no longer in the graph/);
    expect(after.log.some((e) => e.ev === "orphan-answer" && e.qid === x.id)).toBe(true);
  });

  it("a box that returns after being dropped finds its answer again", () => {
    const st = base();
    const x = shapeQs(st).find((q) => q.boxKind === "database");
    let cur = syncShapes(st, [C("api", "refund api", "service")]);
    cur = applyAnswer(cur, x.id, "A");
    cur = syncShapes(cur, [C("api", "refund api", "service"), C("d9", "orders db", "database")]);
    expect(shapeQs(cur).map((q) => q.id)).toContain(x.id);
  });

  it("still refuses an id that was never shown", () => {
    const st = syncShapes(base(), first);
    expect(() => applyAnswer(st, "shape:nope:service:auth", "A")).toThrow(/unknown question/);
    expect(() => applyAnswer(st, "probe:FR-009:failure", "A")).toThrow(/unknown question/);
  });

  it("replays the spec-022 pattern: 10 answers with a redraw between each, 0 refusals", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sqi-"));
    try {
      const names = [["refund api", "service"], ["orders db", "database"], ["triage agent", "agent"], ["mail out", "outside_service"]];
      let n = 0;
      const model = new FakeModel({ "arch-draft": () => {
        n += 1;
        const rot = [...names.slice(n % names.length), ...names.slice(0, n % names.length)];
        return { components: rot.map(([label, kind], i) => ({ id: `b${n}-${i}`, label, kind })), edges: [] };
      } });
      let st = startSpec({ idea: "refund tool" });
      let refused = 0, ok = 0;
      for (let i = 0; i < 10; i++) {
        const d = await draftArch({ state: st, dir, model, budget: { maxCalls: 100, maxCostUsd: 100 }, qid: `a${i}` });
        st = d.state;
        const open = shapeQs(st).filter((q) => !(q.id in st.answers));
        const q = open[0];
        const d2 = await draftArch({ state: st, dir, model, budget: { maxCalls: 100, maxCostUsd: 100 }, qid: `a${i}` }); // redraw between show and answer
        st = d2.state;
        try { st = applyAnswer(st, q.id, "A"); ok += 1; } catch (e) { if (/unknown question/.test(e.message)) refused += 1; else throw e; }
      }
      expect(refused).toBe(0);
      expect(ok).toBe(10);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("a state saved before keys existed keeps its ids and its answers", () => {
    let st = { ...startSpec({ idea: "refund tool" }), shapes: { boxes: { api: { label: "refund api", kind: "service", new: true } } } };
    const x = shapeQs(st)[0];
    expect(x.id.startsWith("shape:api:")).toBe(true);
    st = applyAnswer(st, x.id, "A");
    const redrawn = syncShapes(st, [C("api", "refund api", "service")]);
    expect(shapeQs(redrawn)[0].id).toBe(x.id);
    expect(x.id in redrawn.answers).toBe(true);
  });
});
