// Discovery v2, stage 2 — B6: an approved spec becomes a mapped tech stack and
// build plan (spec 006 FR-620..FR-624). The model drafts the plan from the
// spec; this module validates its shape and refuses a malformed one, computes
// the cost total itself, and generates the diagram and plan.md. Pure: no I/O.
import { approvalBlockers, metered, BudgetError } from './v2.mjs';
import { deriveRequirements } from './engine.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';
import { frontEnds, frontEndNeeds } from './shapes.mjs';

export class PlanRefusal extends Error {
  // `blockers`: approval blockers (unapproved spec). `problems`: shape defects.
  // `state`: the state with the refusal logged and any model spend kept.
  constructor(message, { blockers = [], problems = [], state = null } = {}) {
    super(message);
    this.blockers = blockers;
    this.problems = problems;
    this.state = state;
  }
}

const ID = /^[a-z0-9][a-z0-9-]*$/;
const FR = /^FR-\d+$/;
const TASK = /^T-\d+$/;
const text = (v) => typeof v === 'string' && v.trim().length > 0;
const round2 = (n) => Math.round(n * 100) / 100;
export const totalCost = (components) => round2(components.reduce((a, c) => a + c.monthlyCostUsd, 0));

// Problems with one component, [] when sound. Shared with the stack loop, which
// validates a replacement the same way as a drafted component.
export function componentProblems(c) {
  const p = [];
  const who = `component ${c && c.id ? c.id : '(no id)'}`;
  if (!c || typeof c !== 'object') return [`${who}: not an object`];
  if (!text(c.id) || !ID.test(c.id)) p.push(`${who}: id must be lowercase letters, digits and dashes`);
  if (!text(c.name)) p.push(`${who}: missing name`);
  if (!text(c.tool)) p.push(`${who}: missing tool or service chosen`);
  if (!text(c.reason)) p.push(`${who}: missing reason for the choice`);
  if (!Array.isArray(c.alternatives) || !c.alternatives.filter(text).length) p.push(`${who}: needs at least one alternative considered`);
  if (typeof c.monthlyCostUsd !== 'number' || !Number.isFinite(c.monthlyCostUsd) || c.monthlyCostUsd < 0) p.push(`${who}: monthly cost must be a non-negative number`);
  if (!text(c.costBasis)) p.push(`${who}: missing cost basis`);
  return p;
}

export function validatePlan(plan, state) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return ['the reply is not a plan object'];
  const p = [];
  const comps = Array.isArray(plan.components) ? plan.components : [];
  if (!comps.length) p.push('the plan has no components');
  const ids = new Set();
  for (const c of comps) {
    p.push(...componentProblems(c));
    if (c && c.id) { if (ids.has(c.id)) p.push(`component ${c.id}: duplicate id`); ids.add(c.id); }
  }
  const conns = Array.isArray(plan.connections) ? plan.connections : null;
  if (!conns) p.push('connections must be a list (empty only for a single component)');
  else {
    if (!conns.length && comps.length > 1) p.push('connections: a plan with several components must say how they connect');
    for (const e of conns) {
      for (const end of ['from', 'to']) if (!ids.has(e && e[end])) p.push(`connection ${e && e.from}->${e && e.to}: ${end} "${e && e[end]}" is not a component (ghost ${e && e[end]})`);
    }
  }
  if (!Array.isArray(plan.assumptions) || !plan.assumptions.filter(text).length) p.push('cost assumptions must be stated (assumptions is empty)');
  const order = Array.isArray(plan.buildOrder) ? plan.buildOrder : [];
  if (order.length !== ids.size || new Set(order).size !== order.length || order.some((id) => !ids.has(id))) p.push('build order must list every component exactly once');
  const reqIds = deriveRequirements(state).map((r) => r.id);
  const tasks = Array.isArray(plan.tasks) ? plan.tasks : [];
  if (!tasks.length) p.push('the plan has no tasks');
  const covered = new Set();
  for (const t of tasks) {
    const tid = t && t.id;
    if (!text(tid) || !TASK.test(tid)) p.push(`task ${tid}: id must look like T-001`);
    if (!text(t && t.title)) p.push(`task ${tid}: missing title`);
    if (!text(t && t.test)) p.push(`task ${tid}: needs a test it must carry`);
    const frs = Array.isArray(t && t.fr) ? t.fr : [];
    if (!frs.length) p.push(`task ${tid}: must trace to at least one FR id`);
    for (const f of frs) {
      if (!FR.test(f)) p.push(`task ${tid}: "${f}" is not an FR id`);
      else if (reqIds.length && !reqIds.includes(f)) p.push(`task ${tid}: ${f} is not a requirement of the spec`);
      else covered.add(f);
    }
    if (t && t.component && !ids.has(t.component)) p.push(`task ${tid}: component "${t.component}" does not exist`);
  }
  for (const r of reqIds) if (!covered.has(r)) p.push(`requirement ${r} has no task`);
  if (plan.totalMonthlyUsd !== undefined) {
    const sum = comps.every((c) => c && typeof c.monthlyCostUsd === 'number') ? totalCost(comps) : null;
    if (sum !== null && round2(plan.totalMonthlyUsd) !== sum) p.push(`total ${plan.totalMonthlyUsd} does not equal the sum of the component costs (${sum})`);
  }
  return p;
}

const norm = (c) => ({
  id: c.id, name: c.name, tool: c.tool, reason: c.reason, alternatives: c.alternatives.filter(text),
  monthlyCostUsd: c.monthlyCostUsd, costBasis: c.costBasis,
});
export const normalizeComponent = norm;

export function normalizePlan(plan) {
  const components = plan.components.map(norm);
  return {
    status: 'draft',
    components,
    connections: plan.connections.map((e) => ({ from: e.from, to: e.to, label: String(e.label || '') })),
    assumptions: plan.assumptions.filter(text),
    totalMonthlyUsd: totalCost(components),
    buildOrder: [...plan.buildOrder],
    tasks: plan.tasks.map((t) => ({ id: t.id, title: t.title, fr: [...t.fr], component: t.component || null, test: t.test, ...(typeof t.summary === 'string' && t.summary.trim() ? { summary: t.summary.trim() } : {}) })),
  };
}

// Spec 015 FR-1403: the front end each screen's level fixes is written by the engine, like the cost total, so a model
// that forgets it cannot change what a person picked. The screen's component is the one with the box's id (or its name).
export function withFrontEnd(plan, state) {
  const list = frontEnds(state);
  let components = plan.components;
  const frontEnd = list.map((f) => {
    const label = f.label.toLowerCase();
    const comp = components.find((c) => c.id === f.box) || components.find((c) => c.name.toLowerCase() === label);
    if (comp && !f.keep) {
      const need = frontEndNeeds({ id: f.level });
      if (!need.test(`${comp.tool}`)) components = components.map((c) => (c === comp ? { ...c, tool: `${c.tool}; front end: ${f.stack}` } : c));
    }
    return { ...f, component: comp ? comp.id : null };
  });
  return { ...plan, components, frontEnd };
}

export async function draftPlan(state, model, { budget } = {}) {
  if (!state.approved) {
    const blockers = approvalBlockers(state);
    throw new PlanRefusal(`spec is not APPROVED: ${blockers.length} blocker(s) stand between it and a plan`, { blockers, state: { ...state, log: [...state.log, { ev: 'plan-refused', why: 'not approved' }] } });
  }
  if (!deriveRequirements(state).length) {
    throw new PlanRefusal('no requirements derived from the spec: there is nothing to trace tasks to, so there is nothing to plan', { state: { ...state, log: [...state.log, { ev: 'plan-refused', why: 'no requirements' }] } });
  }
  if (!model) {
    return { state: { ...state, log: [...state.log, { ev: 'plan-skipped', note: NO_MODEL_MESSAGE }] }, skipped: NO_MODEL_MESSAGE };
  }
  let m;
  try {
    const screens = frontEnds(state).filter((f) => !f.keep).map((f) => ({ box: f.box, label: f.label, level: f.levelLabel, stack: f.stack }));
    m = await metered(state, model, 'plan', { idea: state.idea, answers: state.answers, requirements: deriveRequirements(state), ...(screens.length ? { screens } : {}) }, budget);
  } catch (e) {
    if (!(e instanceof BudgetError)) throw e;
    const blocker = { kind: 'budget', message: e.message };
    return { state: { ...state, log: [...state.log, { ev: 'plan-stopped', kind: 'budget', message: e.message }] }, blocker };
  }
  if (m.err) {
    const blocker = { kind: 'model', message: `the model failed while drafting the plan: ${m.err.message}` };
    return { state: { ...m.state, log: [...state.log, { ev: 'plan-stopped', kind: 'model', message: blocker.message }] }, blocker };
  }
  const problems = validatePlan(m.result, state);
  if (problems.length) {
    throw new PlanRefusal(`the model's plan is malformed (${problems.length} defect(s)); nothing was stored`, { problems, state: { ...m.state, log: [...state.log, { ev: 'plan-refused', why: 'malformed', count: problems.length }] } });
  }
  return { state: { ...m.state, plan: withFrontEnd(normalizePlan(m.result), state), stack: null, log: [...state.log, { ev: 'plan-drafted', components: m.result.components.length }] } };
}

// ---- rendering ------------------------------------------------------------
const nodeId = (id) => id.replace(/-/g, '_');
// Model text is data: nothing from it may open a node, close a label, start a line or add a directive.
const clean = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/[<>\[\]{}"`|;#%\\]/g, ' ').replace(/\s+/g, ' ').trim();
// And in markdown: one line, every markup character escaped, so a model cannot forge a heading, a status line, HTML or a link.
const md = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}\[\]#|!~]/g, (m) => `\\${m}`).replace(/\s+/g, ' ').trim();

export function renderDiagram(plan) {
  const L = ['flowchart LR'];
  for (const c of plan.components) L.push(`  ${nodeId(c.id)}["${clean(c.name)}<br/>${clean(c.tool)}"]`);
  for (const e of plan.connections) L.push(`  ${nodeId(e.from)} -->${e.label ? `|${clean(e.label)}|` : ''} ${nodeId(e.to)}`);
  return L.join('\n') + '\n';
}

export function renderPlanMd(state) {
  const plan = state.plan;
  const usd = (n) => `$${n.toFixed(2)}`;
  const L = [`# Plan: ${md(state.idea)}`, '', `Status: ${plan.status === 'final' ? 'FINAL' : 'DRAFT'} (the stack must be challenged to quiescence before a plan is final)`, '', '## Components'];
  for (const c of plan.components) {
    L.push('', `### ${md(c.name)} (${c.id})`, `- Tool or service: ${md(c.tool)}`, `- Why: ${md(c.reason)}`, `- Alternatives considered: ${c.alternatives.map(md).join(', ')}`, `- Monthly cost: ${usd(c.monthlyCostUsd)} (${md(c.costBasis)})`);
  }
  if (plan.frontEnd && plan.frontEnd.length) {
    L.push('', '## Front end');
    for (const f of plan.frontEnd) L.push(f.keep ? `- ${md(f.label)}: keep the existing look` : `- ${md(f.label)}: ${md(f.levelLabel)} (${md(f.stack)})${f.component ? ` \\[${f.component}\\]` : ''}`);
  }
  L.push('', '## Monthly running cost', '', '| Component | Monthly (USD) | Basis |', '|---|---|---|');
  for (const c of plan.components) L.push(`| ${md(c.name)} | ${usd(c.monthlyCostUsd)} | ${md(c.costBasis)} |`);
  L.push('', `Total: ${usd(plan.totalMonthlyUsd)} per month`, '', 'Assumptions:', ...plan.assumptions.map((a) => `- ${md(a)}`));
  L.push('', '## Build order', ...plan.buildOrder.map((id, i) => `${i + 1}. ${id}`));
  L.push('', '## Tasks');
  for (const t of plan.tasks) L.push('', `- ${t.id} (${t.fr.join(', ')}) ${md(t.title)}${t.component ? ` \\[${t.component}\\]` : ''}`, `  - Test: ${md(t.test)}`);
  L.push('', '## Diagram', '', '```mermaid', renderDiagram(plan).trimEnd(), '```');
  const s = state.stack;
  if (s) {
    L.push('', '## Stack challenge', `- rounds: ${s.rounds.length}${s.quiescent ? ' (quiescent)' : ' (NOT quiescent)'}`);
    if (s.blocker) L.push(`- BLOCKER (${s.blocker.kind}): ${md(s.blocker.message)}`);
    for (const c of s.changes) L.push(`- changed ${c.component}: ${md(c.from)} to ${md(c.to)} (round ${c.round})`);
    for (const g of s.growth) L.push(`- final form grew (${g.component}): ${md(g.text)}`);
    for (const q of s.questions) L.push(`- new spec question ${q.id} (${q.component}): ${md(q.prompt)}`);
  }
  return L.join('\n') + '\n';
}
