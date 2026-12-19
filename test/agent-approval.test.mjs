// R: FR-2090
// R: FR-2100
// R: FR-2110
// Lead mode: a named agent on the approvers list may approve a spec for a named human. The line names both.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/discover/spec-cli.mjs";
import { saveState, loadState } from "../src/discover/store.mjs";
import { completeSpec } from "./fixtures/v2-scenario.mjs";
import { checkTraceability } from "../src/trace/check.mjs";
import { settingsDoc } from "../src/config/doc.mjs";
import { buildView } from "../src/dashboard/view.mjs";
import { TOOLS } from "../src/connector/server.mjs";

const TODAY = new Date().toISOString().slice(0, 10);
const LINE = `Kira-prime for Eric Newbury (agent approval, lead mode)`;
const LIST = [{ agent: "Kira-prime", for: "Eric Newbury" }];
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "agent-approve-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const cfg = (c) => writeFileSync(join(root, "spec.config.json"), JSON.stringify(c));
async function spec(args, extra = {}) {
  const out = [];
  const code = await main(["--root", root, ...args], { cwd: root, env: {}, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), ...extra });
  return { code, text: out.join("\n") };
}
const dir = () => join(root, "specs", readdirSync(join(root, "specs"))[0]);
async function ready(mode) {
  await spec(["start", "Add a refund button to the shop admin so staff can refund an order", "--stakes", "customer", "--mode", mode]);
  saveState(dir(), await completeSpec({ mode }));
}
const specMd = () => readFileSync(join(dir(), "spec.md"), "utf8");

describe("agent approval in lead mode (FR-2090)", () => {
  it("an agent on the list approves in lead mode; the line names the agent and the human", async () => {
    cfg({ answer_mode: "lead", approvers: LIST });
    await ready("lead");
    const r = await spec(["approve", "--as", "Kira-prime"]);
    expect(r.code).toBe(0);
    expect(r.text).toContain(LINE);
    expect(specMd()).toContain(`APPROVED: ${LINE} ${TODAY}`);
    expect(loadState(dir()).approved).toBe(true);
  });

  it("an agent NOT on the list is refused with a plain reason", async () => {
    cfg({ answer_mode: "lead", approvers: LIST });
    await ready("lead");
    const r = await spec(["approve", "--as", "Mallory"]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/Mallory is not on the approvers list/);
    expect(loadState(dir()).approved).toBe(false);
  });

  it("with no list, an agent is refused", async () => {
    cfg({ answer_mode: "lead" });
    await ready("lead");
    const r = await spec(["approve", "--as", "Kira-prime"]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/no approvers list/);
    expect(loadState(dir()).approved).toBe(false);
  });

  it("in human mode an agent is refused even when on the list", async () => {
    cfg({ answer_mode: "human", approvers: LIST });
    await ready("human");
    const r = await spec(["approve", "--as", "Kira-prime"]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/only in lead mode/);
    expect(loadState(dir()).approved).toBe(false);
  });

  it("a human approval is unchanged", async () => {
    cfg({ answer_mode: "human", approvers: LIST });
    await ready("human");
    const r = await spec(["approve", "--by", "Eric Newbury"]);
    expect(r.code).toBe(0);
    expect(specMd()).toMatch(new RegExp(`^APPROVED: Eric Newbury ${TODAY}$`, "m"));
  });

  it("an agent approval still runs the blockers check", async () => {
    cfg({ answer_mode: "lead", approvers: LIST });
    await spec(["start", "Add a refund button to the shop admin so staff can refund an order", "--stakes", "customer", "--mode", "lead"]);
    const r = await spec(["approve", "--as", "Kira-prime"]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/Approval refused/);
    expect(loadState(dir()).approved).toBe(false);
  });

  it("the MCP approve tool takes the agent name", () => {
    expect(Object.keys(TOOLS.spec_approve[1])).toContain("as");
    expect(TOOLS.spec_approve[2]({ as: "Kira-prime" })[1]).toEqual(["--as", "Kira-prime"]);
  });

  it("a human name cannot imitate an agent approval", async () => {
    cfg({ answer_mode: "lead" });
    await ready("lead");
    const r = await spec(["approve", "--by", LINE]);
    expect(r.code).toBe(1);
  });

  it("config doc documents approvers, and the config accepts the list", async () => {
    expect(settingsDoc()).toMatch(/### `approvers`/);
    expect(settingsDoc()).toMatch(/approvers\[\]\.agent/);
    cfg({ answer_mode: "lead", approvers: LIST });
    expect((await spec(["config", "check"])).code).toBe(0);
    cfg({ answer_mode: "lead", approvers: [{ agent: "" , for: "x" }] });
    expect((await spec(["config", "check"])).code).toBe(2);
  });
});

describe("the approver is visible (FR-2100)", () => {
  it("spec status and the dashboard view show the agent and the human", async () => {
    cfg({ answer_mode: "lead", approvers: LIST });
    await ready("lead");
    await spec(["approve", "--as", "Kira-prime"]);
    expect((await spec(["status"])).text).toContain(`APPROVED by ${LINE}`);
    const v = buildView({ root, dir: dir(), state: loadState(dir()), config: {}, human: null, arch: {}, rows: [] });
    expect(v.header.approvedBy).toBe(LINE);
    expect(v.header.approvedAgent).toEqual({ agent: "Kira-prime", for: "Eric Newbury" });
  });

  it("a human approval shows no agent approver", async () => {
    cfg({ answer_mode: "human" });
    await ready("human");
    await spec(["approve", "--by", "Eric Newbury"]);
    const v = buildView({ root, dir: dir(), state: loadState(dir()), config: {}, human: null, arch: {}, rows: [] });
    expect(v.header.approvedAgent).toBe(null);
    expect((await spec(["status"])).text).toContain("APPROVED by Eric Newbury");
  });
});

const body = (line) => ["---", "paths:", "  - src/demo/", "---", "# System specification", "", line, "", "## Requirements", "- **FR-001**: the discovery agent produces a spec"].join("\n");
const run = (line) => checkTraceability({
  specs: [{ specText: body(line), tasksText: "- [ ] T-001 (FR-001) engine", decisionsText: "", areas: ["src/demo/"], specFile: "specs/001-demo/spec.md", name: "specs/001-demo/spec.md" }],
  commits: [{ sha: "a1", taskTrailer: "T-001" }], testTags: ["FR-001"], changedFiles: ["src/demo/x.mjs", "specs/001-demo/spec.md"],
});

describe("trace tells an agent approval from a human one (FR-2110)", () => {
  it("accepts the agent APPROVED line", () => {
    const r = run(`Status: APPROVED\nAPPROVED: ${LINE} 2026-12-19`);
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
  });
  it("accepts the agent line alone", () => {
    expect(run(`APPROVED: ${LINE} 2026-12-19`).ok).toBe(true);
  });
  it("still refuses a prose mention of APPROVED", () => {
    const r = run("The spec must be APPROVED: Kira-prime for Eric Newbury (agent approval, lead mode) 2026-12-19 before it ships.");
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === "unapproved-spec")).toBe(true);
  });
  it("the report line names the agent and the human; a human approval stays plain", () => {
    expect(run(`Status: APPROVED\nAPPROVED: ${LINE} 2026-12-19`).report).toContain("specs/001-demo/spec.md [APPROVED by agent: Kira-prime for Eric Newbury (lead mode)]");
    expect(run("Status: APPROVED\nAPPROVED: Eric Newbury 2026-12-19").report).toContain("specs/001-demo/spec.md [APPROVED]");
    expect(run("Status: APPROVED").report).toContain("specs/001-demo/spec.md [APPROVED]");
  });
});
