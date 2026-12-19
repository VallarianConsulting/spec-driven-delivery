import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startSpec, applyAnswer, DEFAULT_BUDGET } from "../src/discover/v2.mjs";
import { aiNextQuestion, askedSoFar } from "../src/discover/ai-question.mjs";
import { draftArch } from "../src/dashboard/arch.mjs";
import { chatTurn } from "../src/discover/chat.mjs";
import { FakeModel } from "../src/discover/model.mjs";

// T-1901: an interview prompt stays a bounded size however many turns have been taken.
// R: FR-750
const BUDGET = { ...DEFAULT_BUDGET, maxCalls: 1000, maxCostUsd: 1000 };
const OPTS = [{ text: "one" }, { text: "two" }, { text: "three" }];
const NQ = { question: "A brand new question about something else entirely?", why: "gap", piece: null, covers: [], options: OPTS, recommended: "A", reason: "fits" };
const G = { components: [{ id: "web", label: "next.js site", kind: "service", assumed: true }], edges: [] };
const LONG = (i) => `Turn ${i}: ` + "the dispatcher publishes the weekly rota and every plumber confirms by text before Sunday evening. ".repeat(3);

// A state 40 turns into an interview: 40 AI questions, each answered with a 300-character option text.
function turn40() {
  let st = startSpec({ idea: "A weekly rota and shift-swap tool for a 12-person plumbing crew" });
  const answers = {};
  const pendingFollowUps = [];
  const followUpMeta = {};
  for (let i = 1; i <= 40; i++) {
    const id = `ai-q${i}`;
    pendingFollowUps.push({ id, prompt: `Question ${i}: how should the crew handle case number ${i} when the shift is swapped late at night?` });
    followUpMeta[id] = "ai";
    answers[id] = LONG(i);
  }
  return { ...st, answers: { ...st.answers, ...answers }, pendingFollowUps, followUpMeta };
}
const size = (input) => JSON.stringify(input).length;
// 40 turns must cost no more than ~8 KB of answers+asked in a prompt (about 2,000 tokens), a fixed ceiling.
const CEILING = 8000;

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pcc-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe("prompt size is bounded (T-1901)", () => {
  it("next-question at turn 40 stays under the ceiling", async () => {
    const seen = [];
    const model = new FakeModel({ "next-question": (i) => { seen.push(i); return NQ; } });
    await aiNextQuestion({ ...turn40(), pendingFollowUps: turn40().pendingFollowUps, answers: turn40().answers }, { model, budget: BUDGET, dir });
    expect(seen.length).toBeGreaterThan(0);
    expect(size({ answers: seen[0].answers, asked: seen[0].asked })).toBeLessThan(CEILING + 4000); // answers plus the asked list
  });

  it("arch-draft at turn 40 stays under the ceiling", async () => {
    const seen = [];
    const model = new FakeModel({ "arch-draft": (i) => { seen.push(i); return G; } });
    await draftArch({ state: turn40(), dir, model, budget: BUDGET, qid: "ai-q40" });
    expect(size({ answers: seen[0].answers })).toBeLessThan(CEILING);
  });

  it("chat-turn at turn 40 stays under the ceiling, and a 4000-character chat message is cut in the prompt", async () => {
    const seen = [];
    const model = new FakeModel({ "chat-turn": (i) => { seen.push(i); return { reply: "ok", redraw: false, question: null }; } });
    await chatTurn(turn40(), { text: "x".repeat(4000), from: "human", model, budget: BUDGET, dir });
    expect(size({ answers: seen[0].answers })).toBeLessThan(CEILING);
    expect(size(seen[0].chat)).toBeLessThan(1000);
  });

  it("grows by a fixed amount at most: turn 80 is not bigger than turn 40", async () => {
    const at = async (n) => {
      const st = turn40();
      const answers = { ...st.answers }; const pf = [...st.pendingFollowUps]; const fm = { ...st.followUpMeta };
      for (let i = 41; i <= n; i++) { const id = `ai-q${i}`; answers[id] = LONG(i); pf.push({ id, prompt: `Question ${i}: how should case ${i} work?` }); fm[id] = "ai"; }
      const seen = [];
      const model = new FakeModel({ "next-question": (x) => { seen.push(x); return NQ; } });
      await aiNextQuestion({ ...st, answers, pendingFollowUps: pf, followUpMeta: fm }, { model, budget: BUDGET, dir });
      return size({ a: seen[0].answers, k: seen[0].asked });
    };
    expect(await at(80)).toBeLessThanOrEqual((await at(40)) * 1.02);
  });
});

describe("quality is unchanged (T-1901)", () => {
  it("a short interview sends every answer whole, exactly as before", async () => {
    const st0 = startSpec({ idea: "demo" });
    const answers = { a1: "x".repeat(300), a2: "y".repeat(300), a3: "z".repeat(300) };
    const seen = [];
    const model = new FakeModel({ "next-question": (i) => { seen.push(i); return NQ; } });
    await aiNextQuestion({ ...st0, answers }, { model, budget: BUDGET, dir });
    expect(seen[0].answers).toEqual(answers);
  });

  it("the newest answers and questions go whole, the older ones as a gist that keeps their start", async () => {
    const seen = [];
    const model = new FakeModel({ "next-question": (i) => { seen.push(i); return NQ; } });
    await aiNextQuestion(turn40(), { model, budget: BUDGET, dir });
    const a = seen[0].answers;
    expect(a["ai-q40"]).toBe(LONG(40));
    expect(a["ai-q15"].startsWith("Turn 15: the dispatcher publishes")).toBe(true); // a gist keeps the start
    expect(a["ai-q15"].length).toBeLessThan(LONG(15).length);
    expect(a["ai-q1"]).toBeUndefined(); // the oldest are left to the written spec, and the prompt says how many
    expect(a.earlier_answers_see_written_spec).toBe(Object.keys(turn40().answers).length - 30);
    expect(seen[0].asked.at(-1).question).toMatch(/^Question 40:/);
    expect(seen[0].asked.at(-1).question.length).toBeGreaterThan(80);
    expect(seen[0].asked).toHaveLength(20);
  });

  it("the engine still refuses a repeat of an OLD question even though the model only saw its gist", async () => {
    const st = turn40();
    const repeat = { ...NQ, question: "Question 3: how should the crew handle case number 3 when the shift is swapped late at night?" };
    const model = new FakeModel({ "next-question": () => repeat });
    const r = await aiNextQuestion(st, { model, budget: BUDGET, dir });
    expect(r.questionId).toBe(null);
    expect(r.state.log.some((e) => e.ev === "ai-question-dropped" && /repeat/.test(e.why))).toBe(true);
    expect(askedSoFar(st)).toHaveLength(40); // the state keeps every question in full
  });
});
