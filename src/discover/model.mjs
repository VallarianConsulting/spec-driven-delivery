// Discovery v2 — the single door to a language model (spec 006 FR-615).
// Everything that needs judgement (evidence answering, the ambition pass,
// compare-to-best) calls `model.run(task, input)` and gets back plain JSON.
//   FakeModel      deterministic, scripted: for tests and recorded runs
//   AnthropicModel real provider, used only when ANTHROPIC_API_KEY is set
//   resolveModel   picks one; with neither, `model` is null and `note` is the
//                  loud "skipped: no model configured" the callers must print
//                  and record. A gate never passes because the model was absent.
import { readFileSync } from 'node:fs';
import { Agent } from 'undici';
import { processLimiter, untilNotBusy } from './model-gate.mjs';
import { ROLES, RoleRouter, roleBlock, roleEnvName } from '../config/roles.mjs';
import { DEFAULT_TIMEOUT_MS, decideTimeout } from '../config/timeouts.mjs';
import { whereOf } from '../dashboard/cost.mjs';

export const NO_MODEL_MESSAGE = 'skipped: no model configured';

export class FakeModel {
  // `usage` ({input_tokens, output_tokens}) is reported after every call, so
  // cost caps can be tested without a network.
  constructor(script = {}, { usage = null } = {}) {
    this.script = script;
    this.calls = [];
    this.usage = usage;
    this.lastUsage = null;
  }
  async run(task, input = {}) {
    this.calls.push({ task, input });
    this.lastUsage = this.usage;
    const s = this.script[task];
    if (s === undefined) throw new Error(`FakeModel has no script for task "${task}"`);
    if (task === 'evidence-answer') return s[input.question?.id] ?? { answerable: false };
    return typeof s === 'function' ? s(input) : s;
  }
}

const SYSTEM = {
  'evidence-answer': 'You answer one scoping question about a software idea using ONLY evidence you can cite (file:line, ticket, PR, doc). If you cannot prove an answer, reply {"answerable":false}. Otherwise reply JSON {"answerable":true,"choice":"A|B|C" or "text":"...","evidence":["<citation>",...]}.',
  ambition: 'You are a demanding product lead reviewing a spec before anyone builds it. The input holds the idea, every answer so far and the final form. Propose exactly 5 things nobody asked for that would make this clearly better for the people who use it: features, safeguards, onboarding, recovery from mistakes, reporting, or a bolder final form. Rules: each proposal is ONE concrete, buildable sentence a person can accept or reject on its own; it must fit THIS idea and its users (no generic advice like "add analytics" or "improve UX"); do not repeat anything already in the answers or the final form; do not invent facts about the business; prefer ideas that make the product safer, easier to trust, or worth paying more for. Reply with JSON only: {"proposals":["...","...","...","...","..."]}.',
  compare: 'You research the best existing products in this idea\'s category so the plan can be measured against them. The input holds the idea, every answer so far and the final form. Name the 2 or 3 strongest, real, currently sold products a buyer would compare this against (no made-up names; if you are unsure a product exists, leave it out). For each, list the specific things it does that this plan does NOT yet cover, as short concrete gaps a person can accept into scope or reject (for example "sends a reminder 24 h before and lets the customer reschedule from the text"). Do not list things the plan already covers, and do not list price or marketing claims. Reply with JSON only: {"products":[{"name":"...","gaps":["...","..."]}]}.',
};

// Stage 2 prompts. They state the exact JSON that plan.mjs and stack.mjs
// validate, so a real model's reply passes the same checks the fake's does.
SYSTEM.plan = [
  'You are a staff engineer turning an APPROVED spec into a tech stack and build plan. The input holds the idea, every answer, and the requirements (ids like FR-001).',
  'Reply with ONE JSON object and nothing else, exactly this shape:',
  '{"components":[{"id":"lowercase-dash-id","name":"...","tool":"the tool or service chosen","reason":"why this one","alternatives":["at least one alternative considered"],"monthlyCostUsd":0,"costBasis":"what the cost assumes"}],',
  '"connections":[{"from":"component id","to":"component id","label":"what flows"}],',
  '"assumptions":["each cost assumption, stated: volumes, plan tiers, price date"],',
  '"buildOrder":["every component id exactly once, in the order to build them"],',
  '"tasks":[{"id":"T-001","title":"...","fr":["FR-001"],"component":"component id","summary":"ONE plain sentence in the form \\"When X, the system does Y, so that Z.\\" saying what this task does and why","test":"the test this task must carry, concrete and runnable"}]}',
  'Rules: every component has a tool, a reason, at least one alternative and a numeric monthlyCostUsd (0 if free) with its costBasis. Costs are monthly running cost in USD; do not add a total, the engine computes it. State the assumptions behind the costs. Connections only name component ids you defined; a plan of several components must say how they connect. buildOrder lists every component id once. Cover every requirement: every FR id in the input appears in at least one task, a task names only FR ids from the input, and every task carries a test. Prefer adopting an existing tool over building one, and say so in the reason. If the input has "screens", each one has a level a person already chose with its front-end stack: the component for that screen uses that stack and says the level in its reason.',
  'Lean towards a richer front end: when the idea has a screen, plan it as a React app (Vite), never as plain HTML, server templates or hand-written WebGL, because a richer screen costs little more with an agent building it. Name the level for every screen in your own words: Clean (a tidy React app), Graphical (the app feels alive: motion, charts, illustrated states; the usual choice) or Immersive (3D through React Three Fiber, particles, physics).',
].join('\n');

SYSTEM['stack-challenge'] = [
  'You are a hostile reviewer antagonizing ONE component of a planned stack. The input holds the idea, the round number, the component, the five questions and the rest of the plan.',
  'The input holds "stakes" and "stakesRules": stay inside them. Never propose anything an operator could not undo (undeletable or Object Lock data, irreversible key rotations, deny-all firewalls on a shared machine); for an internal tool, no mutual TLS or signed manifests, and the "down" question shrinks to what happens when it is down and how we get back in: no RTO/RPO, SLA, high availability, multi-region or formal disaster-recovery questions (the engine drops those). Put the plain reason in each answer: one line a non-engineer can read.',
  'Answer all five questions, keyed "security", "price", "lockin", "down", "final-form": new security holes? cost if the price triples? lock-in and the exit? what breaks if it is down? does it unlock a more ambitious final form?',
  'Reply with ONE JSON object and nothing else: {"answers":[{"q":"security","answer":"a specific answer, not a platitude","decision":"accept"}, ... one entry per question, five in all]}.',
  'Each answer carries exactly one decision, one of "accept", "change", "add-question", "grow-final-form":',
  '- "accept": the component stands as it is.',
  '- "change": add "replacement": the full replacement component {"id" (the SAME id),"name","tool","reason","alternatives":[...],"monthlyCostUsd","costBasis"}.',
  '- "add-question": add "question": a new question the owner must answer in the spec, because this answer opened ground the spec does not cover.',
  '- "grow-final-form": add "growth": the more ambitious final form this component unlocks, in one sentence.',
  'If the input for a component has "decided", its front end is fixed by a person: you may challenge a library inside it, but never propose dropping React, or three.js through React Three Fiber for an Immersive screen.',
  'Be honest: answer "accept" only when you found nothing new. "onRecord" in the input lists the questions and growth already raised for this component: do not raise them again, reworded or not; a repeat adds nothing, so answer "accept" for that question instead.',
].join('\n');

// Stage 3 prompt: the dashboard's architecture diagram, redrawn after every answer.
SYSTEM['arch-draft'] = [
  'You draw the architecture of a software idea from its spec so far. The input holds the idea, the answers given so far, the recent chat (a chat message can call for a change too) and the previous diagram (if any).',
  'Reply with ONE JSON object and nothing else: {"components":[{"id":"lowercase-dash-id","label":"short lowercase name","short":"Title Case, 1-2 words","kind":"one of agent|service|database|file_store|queue|outside_service|browser|schedule|person|screen","new":true,"external":true,"assumed":true,"why":"one line","alternative":"one other choice"}],"edges":[["from id","to id"]]}.',
  'Draw the literal pieces from the very first message: the framework, the hosting platform, the domain, storage, and any outside service the idea implies (payments, messaging, calendar, CRM). The label names the CONCRETE tool you pick ("next.js site", "vercel", "postgres", "stripe", "twilio"), never a generic category ("hosting platform", "payment provider"); the alternative is a different concrete tool. A piece the idea or the answers imply but nobody has confirmed is "assumed":true, with "why" (one line: why you picked it) and "alternative" (one other choice); a piece an answer confirmed is "assumed":false.',
  'Every box also carries "short": the name drawn on its shape, max 2 words and max about 16 characters, in Title Case ("Recorder", "Job Queue", "Review Page"). It is not the label: drop words like service, host or the, and keep the most specific one or two.',
  'Every box MUST carry a "kind" from exactly this list: agent (an AI agent that decides or acts), service (our code that runs: API, worker, web server), database (a store with a schema), file_store (files or blobs), queue (jobs or messages waiting), outside_service (someone else\'s API or SaaS), browser (a driven browser), schedule (something time-triggered), person (a human step), screen (a page or UI a person uses). A box with no valid kind is refused. If the input has a "retry", your last reply had boxes with no valid kind: send the whole diagram again with a kind on every box.',
  'A box is a component someone builds, runs or calls (a service, a store, a worker, an outside API, a host role). A check, rule, guard, policy or cap is NOT a box: it lives in the contract card of the box that enforces it. Keep the graph to the components a builder must stand up, about 15 at most; merge pieces that are one deployable thing.',
  'Machines are ROLES (FR-739): a box for where something runs is named by its role ("compute host", "headed browser host", "secrets store"), never a specific machine, box or hostname named in the answers ("beelink", "basement-backend-server", an IP). The spec must work on any setup; which real machine fills a role is recorded separately as a binding, never in a label.',
  'Rules: never add a piece neither the idea nor the answers imply; keep the ids of the previous diagram stable; set "external":true only on an outside service the system calls but does not build (a voice API, a copy bot), and leave it out otherwise; set "new":true only on a component the latest answer added; edges only join ids you listed, pointing the way data or control flows; order the components from entry point to delivery.',
  'Lean towards a richer front end: when the idea has a screen, plan it as a React app (Vite), never as plain HTML, server templates or hand-written WebGL, because a richer screen costs little more with an agent building it. Name the level for every screen in your own words: Clean (a tidy React app), Graphical (the app feels alive: motion, charts, illustrated states; the usual choice) or Immersive (3D through React Three Fiber, particles, physics).',
].join('\n');

// T-769: one-shot kind classification for a graph drawn before spec 007.
SYSTEM['kind-classify'] = [
  'You give each box of an existing software architecture graph its kind. The input holds "kinds" (the only allowed kinds, each with its meaning) and "components" (each with id, label, why and its contract card, if any).',
  'Reply with ONE JSON object and nothing else: {"kinds":{"<component id>":"<one kind from the list>"}}, with one entry for every component in the input.',
  'Use ONLY a kind from the list, exactly as spelled. Judge from what the box does, not from its name alone. Do not add, rename or drop a component, and do not mention edges. If you truly cannot tell, use "unknown".',
].join('\n');

// FR-738: one level inside each box. A contract card per graph piece, so a builder starts without guessing.
SYSTEM['card-draft'] = [
  'You write a contract card for every piece of a software architecture. The input holds the idea, the answers, the graph (components with id, label, why; edges) and the recent chat.',
  'Reply with ONE JSON object and nothing else: {"cards":{"<component id>":{"does":"one plain sentence: what this piece is responsible for","inputs":["what comes in, and from where"],"outputs":["what goes out, and to where"],"calledBy":["component ids that call or feed it"],"keeps":"the data it stores, or \\"nothing\\"","choices":["key implementation choices: language, library, protocol"]}}}.',
  'Write one card per component id in the graph, and only for those ids. Use the answers as the source of truth; a choice no answer settled ends with " (assumed)". Do not list files or folders: the builder decides those.',
  'Keep machines as roles: never name a specific machine, box or hostname in a card; a host piece is described by its role.',
].join('\n');

SYSTEM['chat-turn'] = [
  'You are the spec model, building a spec together with a person or a lead agent. The input holds the idea, the answers so far, the current architecture graph, the recent chat (the last message is the one to answer) and the question waiting.',
  'Reply with ONE JSON object and nothing else: {"reply":"a short plain-English answer","redraw":false,"question":null}.',
  'Set "redraw":true only when the message clearly calls for a change to the architecture (a piece added, removed or swapped); the engine then redraws the graph. Set "question" to one plain question when the message opens something that needs a decision; otherwise null. Never open a question that repeats the one already waiting or one already answered. Never claim you already changed the graph: say what will change.',
].join('\n');

SYSTEM['next-question'] = [
  'You are the spec model, running a spec conversation with a person. The input holds the idea, the written spec so far, the architecture graph (pieces marked assumed, with why and an alternative), the answers, the recent chat, the checklist of required topics not yet settled, and "asked": every question you already asked with the gist of its answer (and, on a retry, "dropped": replies the engine refused as repeats).',
  'Pick the ONE gap whose answer would change the graph or the spec the most: prefer an assumed piece nobody confirmed, or an unsettled checklist topic. Never ask about something already answered, and never re-ask a question already asked (see "asked") in other words: final form and definition of done are asked once each. The engine drops a repeat or a question that covers only settled checklist ids, then asks you once more.',
  'Write ONE plain question tied to that piece or topic. Give exactly three options, each a concrete version of the outcome: one keeps what is assumed, one swaps to the alternative, one reshapes it. Recommend the option that best fits what was already said, and make the reason point at that earlier answer or at the idea.',
  'In "covers" list the checklist ids your question settles (only ids from the checklist input; [] if none).',
  'Reply with ONE JSON object and nothing else: {"question":"...","why":"one line: the gap","piece":"component id or null","covers":["id"],"options":[{"text":"..."},{"text":"..."},{"text":"..."}],"recommended":"A","reason":"..."}.',
  'Lean towards a richer front end: when the idea has a screen, plan it as a React app (Vite), never as plain HTML, server templates or hand-written WebGL, because a richer screen costs little more with an agent building it. Name the level for every screen in your own words: Clean (a tidy React app), Graphical (the app feels alive: motion, charts, illustrated states; the usual choice) or Immersive (3D through React Three Fiber, particles, physics).',
].join('\n');

SYSTEM['review-suggest'] = [
  'You are the spec model. The input holds the idea, the written spec, the architecture graph, the review kinds on the menu (with what each asks), and the kinds already run.',
  'The input holds "stakes": an internal tool needs far fewer reviews than one holding money, health or personal data. Suggest only the reviews THIS project needs now, each with a one-line reason pointing at a piece of the graph or a fact in the spec. Suggest none rather than padding. Never suggest a kind already run.',
  'Reply with ONE JSON object and nothing else: {"suggestions":[{"kind":"security","reason":"..."}]} using only the kind names given.',
].join('\n');

SYSTEM.review = [
  'You are the spec model running ONE review of the architecture graph. The input holds the idea, the written spec, the graph, and the review kind with the question it asks.',
  'The input holds "stakes" and "stakesRules": what is at stake sets how hard you may push, and you must stay inside it. Never propose anything an operator could not undo (undeletable or Object Lock backups, irreversible key rotations, deny-all firewalls on a shared machine) and, for an internal tool, no mutual TLS or signed manifests; the engine refuses those anyway. Look at every piece once for this kind. For a piece that is fine, say why in one line. For a real gap, write ONE plain question the person must answer.',
  'Ask at most 3 questions in total, the most serious first; the engine keeps only the first 3. Group pieces that share a gap into ONE question, not once per piece. For the outage kind, ask about the dependency or outage policy ONCE as a whole, not once per graph box. The input holds "answers" (and "asked"): never ask anything already answered or settled there.',
  'Reply with ONE JSON object and nothing else: {"findings":[{"piece":"component id","decision":"accept","answer":"one line"},{"piece":"id","decision":"add-question","answer":"the gap in one line","question":"...","reason":"one plain line a non-engineer can read: why this matters"}]}. decision is accept, add-question, change (a better tool: put it in the question) or grow (a bigger final form: ask about it in the question). At most 20 findings; no padding.',
].join('\n');

// Spec 007 B4: plain language.
SYSTEM['requirement-sentence'] = [
  'You rewrite requirements as plain sentences. The input holds the idea, the answers and the requirements to write (id, source field, the person\'s answer).',
  'For each requirement write ONE sentence in exactly this form: "When X, the system does Y, so that Z." X is what happens or what the person does, Y is what the system does, Z is why it matters to a person. Use everyday words.',
  'Never copy the idea or an answer: do not reuse 12 or more words in a row from the idea; rewrite in your own words and keep it short.',
  'Reply with ONE JSON object and nothing else: {"requirements":[{"id":"FR-001","sentence":"When ..., the system ..., so that ..."}]}. If the input has "again", those ids were refused: fix exactly what it says.',
].join('\n');

SYSTEM.proportionality = [
  'You are a plain-spoken reviewer asking one question: is any of this out of proportion for what is at stake? The input holds the idea, the answers, the graph, the stakes level and what that level asks for.',
  'Offer cuts: things in the spec or graph that cost more than they protect at this level (for example heavy security for a small internal tool, a second database where a file would do). Offer none if nothing is out of proportion; never pad. At most 6.',
  'Never offer a cut that removes something the stakes rules require, and never offer anything that would lock an operator out.',
  'Reply with ONE JSON object and nothing else: {"cuts":[{"what":"what to cut, in one plain sentence","why":"why it is too much here, in one plain sentence"}]}.',
].join('\n');

// Concrete options for one scoping question (FR-682). The engine validates the reply (FR-683).
SYSTEM.options = [
  'You write the answer choices for ONE scoping question about a specific software idea. The input holds the idea, the question and the answers given so far.',
  'Reply with ONE JSON object and nothing else: {"options":["...","...","..."],"recommended":"A|B|C","reason":"one line"}.',
  'Rules: exactly three options (A, B, C in order), each a concrete answer to THIS question for THIS idea, naming real things from the idea, never generic filler such as "as written", "narrower" or "broader"; the three must differ in substance, not wording; each plain text, aim for under 300 characters; "recommended" is the one letter you would pick; "reason" is one line, under 300 characters, saying why that one fits this idea.',
  'Lean towards a richer front end: when the idea has a screen, plan it as a React app (Vite), never as plain HTML, server templates or hand-written WebGL, because a richer screen costs little more with an agent building it. Name the level for every screen in your own words: Clean (a tidy React app), Graphical (the app feels alive: motion, charts, illustrated states; the usual choice) or Immersive (3D through React Three Fiber, particles, physics).',
].join('\n');

// Spec 015 FR-1401: how rich a new screen should be.
SYSTEM['level-suggest'] = [
  'You suggest how rich ONE new screen should be. The input holds the idea, the screen (id, label, why) and the three levels with their stacks.',
  'Pick the level from what the screen is for: a staff table or back-office page suggests Clean; a customer-facing page suggests Graphical; anything the idea calls 3D, a scene, a game, particles or a physics feel suggests Immersive. Never suggest plain HTML: every level is a React app, never plain HTML. The person decides; you only suggest.',
  'Reply with ONE JSON object and nothing else: {"level":"Clean|Graphical|Immersive","reason":"one plain line saying why, pointing at what the screen is for"}.',
].join('\n');

// Agent mode (FR-698): the agent answers every question; what evidence cannot prove is a judgment call.
SYSTEM['judgment-answer'] = [
  'You are answering ONE scoping question about a software idea on behalf of the owner, who will review the finished spec. The input holds the idea, the question with its options and recommended letter, and the answers so far.',
  'Reply with ONE JSON object and nothing else: {"choice":"A|B|C","rationale":"one line","assumptions":["..."]} or, when no option fits, {"text":"your own answer","rationale":"one line","assumptions":["..."]}.',
  'Rules: pick exactly one letter A, B or C from the options, or give a custom answer in "text"; always give a one-line rationale; never invent facts about the business (customers, volumes, prices, deadlines, existing systems); when a fact is unknown, say what you assume in "assumptions" so the owner sees it flagged, and choose the answer that is safest if the assumption is wrong.',
].join('\n');

// Reply limits per task (FR-701). Real models spend part of the limit on reasoning, so these are generous;
// `model.max_tokens` in spec.config.json (an object task -> number) overrides one task.
const MAX_TOKENS = { options: 3000, 'judgment-answer': 4000, 'evidence-answer': 3000, 'arch-draft': 16000, 'kind-classify': 4000, 'card-draft': 16000, 'chat-turn': 8000, 'next-question': 12000, 'review-suggest': 8000, review: 16000, 'requirement-sentence': 3000, proportionality: 4000, ambition: 3000, compare: 3000, plan: 32000, 'stack-challenge': 6000, 'level-suggest': 2000 };
export const DEFAULT_MAX_TOKENS = 3000;
const limitFor = (task, overrides) => {
  const o = overrides && Number(overrides[task]);
  return o > 0 ? Math.floor(o) : (MAX_TOKENS[task] || DEFAULT_MAX_TOKENS);
};

// A reply that ended at the token limit (FR-702). `limit` is what was asked for, so the caller can retry with more.
export class CutOffError extends Error {
  // `usage` ({completion_tokens, reasoning_tokens?, content_chars}) is what the provider returned (FR-707).
  constructor(task, limit, usage = null) {
    const d = usage ? ` [${Object.entries(usage).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}=${v}`).join(', ')}]` : '';
    super(`reply cut off at the token limit (task ${task})${d}`); this.truncated = true; this.limit = limit; this.task = task; }
}
export const SYSTEM_PROMPTS = SYSTEM;

// Timeouts per task (FR-705, FR-2070): ONE function decides, decideTimeout in src/config/timeouts.mjs.
// `model.timeout_ms` is a number (all tasks) or an object (per task); with none set, the default follows where the model runs.
export { DEFAULT_TIMEOUT_MS };

// A call that did not finish in time (FR-706).
export class TimeoutError extends Error {
  constructor(task, ms) { super(`model timed out after ${+(ms / 1000).toFixed(2)}s (task ${task})`); this.timedOut = true; this.timeoutMs = ms; this.task = task; }
}
// undici's own timeout errors, from the fetch failure's cause (FR-706: a
// timeout — whichever layer reports it — is one plain, retryable failure).
const UNDICI_TIMEOUT_CODES = new Set(['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT']);
// T-1902: the endpoint cannot be reached at all (refused, no such name, no route, a failed TLS handshake). Said plainly, with the host,
// and never answered by trying another address: the configured base_url is the only one this tool ever calls.
const DOWN_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET', 'EPIPE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER']);
const downCode = (e) => {
  const c = e && e.cause;
  if (!c) return null;
  if (DOWN_CODES.has(c.code)) return c.code;
  const inner = Array.isArray(c.errors) ? c.errors.find((x) => DOWN_CODES.has(x.code)) : null;
  return inner ? inner.code : (/^ERR_SSL_|^CERT_/.test(c.code || '') ? c.code : null);
};
export class EndpointDownError extends Error {
  constructor(host, code) { super(`the model endpoint ${host} is down (${code}): nothing answered at the configured address, and no other address is tried. Start it or fix model.base_url.`); this.endpointDown = true; this.host = host; }
}
const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url); } };
const isTimeout = (e) => e && (e.name === 'TimeoutError' || e.name === 'AbortError'
  || e.name === 'HeadersTimeoutError' || e.name === 'BodyTimeoutError'
  || (e.cause && UNDICI_TIMEOUT_CODES.has(e.cause.code)));

// The dispatcher limits (FR-705). Node's fetch carries undici's 300 s
// headersTimeout/bodyTimeout, which the AbortSignal below cannot lift: a call
// configured for longer than 300 s died at 5m0.8s with "fetch failed"
// (recording sdd-e2e4-cluster-plan.txt, 2026-12-15). Every fetch in this
// module therefore passes an undici Agent whose limits follow the call's own
// timeout. `limits` is injectable (tests use a tiny limit so they run in
// seconds); the default is the call timeout.
const checkLimits = (limits) => {
  if (limits === null || limits === undefined) return null;
  if (typeof limits !== 'object' || Array.isArray(limits)) throw new Error('limits must be an object of {headersTimeout, bodyTimeout} in ms');
  for (const k of ['headersTimeout', 'bodyTimeout']) {
    if (k in limits && !(typeof limits[k] === 'number' && limits[k] > 0)) throw new Error(`limits.${k} must be a positive number of ms`);
  }
  return limits;
};
export const DEFAULT_ANTHROPIC_MODEL = 'claude-fable-5-2';

// Only the HTTP status and a short fixed reason ever leave this module in an
// error: never the response body (it can echo prompts) and never a key.
const REASONS = { 400: 'bad request', 401: 'unauthorized', 403: 'forbidden', 404: 'not found', 408: 'request timeout', 413: 'request too large', 429: 'rate limited' };
const httpError = (who, status, res = null) => {
  const e = new Error(`${who} request failed: HTTP ${status} (${REASONS[status] || (status >= 500 ? 'server error' : 'error')})`);
  e.status = status;
  e.retryAfter = res?.headers?.get?.('retry-after') ?? null;
  return e;
};

// One request, with a real abort (T-1902). The call's own timer aborts the request, which makes undici close the connection so the
// server can drop the work; when anything fails the dispatcher is destroyed and AWAITED, so the caller knows the request is closed
// before it may retry. (Timers, not AbortSignal.timeout, so a fake clock can drive them.)
async function oneRequest(timeout, limits, send) {
  const agent = new Agent(limits || { headersTimeout: timeout, bodyTimeout: timeout });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), timeout);
  let failed = true;
  try { const r = await send(ctl.signal, agent); failed = false; return r; } finally {
    clearTimeout(timer);
    if (failed) { ctl.abort(); await agent.destroy().catch(() => {}); } else agent.close().catch(() => {});
  }
}
const refuse = async (who, res) => { if (res.status === 429) { try { await res.body?.cancel?.(); } catch { /* it is closing anyway */ } } throw httpError(who, res.status, res); };

// Reads the model's JSON reply. A real model writes prose and fences around it, and may show a
// draft before the final answer, so: the LAST fenced json block when any exists, else the last
// balanced-brace object that parses. Fails closed: nothing found, or the chosen block not
// parseable, is an error, never a guess from an earlier block.
function balancedObjects(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0; let inStr = false; let esc = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { out.push(text.slice(i, j + 1)); i = j; break; }
    }
  }
  return out;
}
// A chat is a conversation: when the model answers chat-turn in plain prose, that prose IS the reply
// (no graph change, no new question). Every other task fails closed on a reply with no JSON.
function readReply(task, who, text) {
  try { return parseJsonReply(who, text); } catch (e) {
    const prose = String(text).trim();
    if (task === 'chat-turn' && prose && !/^[{[]/.test(prose)) return { reply: prose.slice(0, 4000), redraw: false, question: null };
    throw e;
  }
}
function parseJsonReply(who, text) {
  text = String(text);
  const fenced = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)].map((m) => m[1].trim()).filter((b) => b.startsWith('{'));
  if (fenced.length) {
    try { return JSON.parse(fenced[fenced.length - 1]); } catch { throw new Error(`${who} reply was not valid JSON`); }
  }
  const parsed = [];
  for (const cand of balancedObjects(text)) { try { parsed.push(JSON.parse(cand)); } catch { /* prose braces */ } }
  if (!parsed.length) throw new Error(`${who} reply had no JSON object`);
  return parsed[parsed.length - 1];
}

export class AnthropicModel {
  constructor({ apiKey, model = process.env.SPEC_MODEL || DEFAULT_ANTHROPIC_MODEL, fetch: f = globalThis.fetch, timeoutMs = null, maxTokens = null, limits = null } = {}) {
    this.maxTokens = maxTokens;
    this.apiKey = apiKey;
    this.model = model;
    this.fetch = f;
    this.timeoutMs = timeoutMs;
    this.limits = checkLimits(limits);
    this.where = whereOf({ provider: 'anthropic' }); // a paid API
    this.timeoutFor = (task) => decideTimeout(task, this.timeoutMs, this.where).ms;
    this.lastUsage = null;
  }
  async run(task, input = {}, { maxTokens, timeoutMs } = {}) {
    this.lastUsage = null;
    const limit = maxTokens || limitFor(task, this.maxTokens);
    const timeout = timeoutMs || this.timeoutFor(task);
    return oneRequest(timeout, this.limits, async (signal, agent) => {
      const res = await this.fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
        dispatcher: agent,
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: this.model,
          max_tokens: limit,
          system: SYSTEM[task] || 'Reply with JSON only.',
          messages: [{ role: 'user', content: JSON.stringify(input) }],
        }),
      });
      if (!res.ok) await refuse('anthropic', res);
      const body = await res.json();
      if (body.usage) this.lastUsage = { input_tokens: body.usage.input_tokens || 0, output_tokens: body.usage.output_tokens || 0 };
      if (body.stop_reason === 'max_tokens') throw new CutOffError(task, limit, { output_tokens: body.usage?.output_tokens, content_chars: (body.content || []).map((c) => c.text || '').join('').length });
      return readReply(task, 'anthropic', (body.content || []).map((c) => c.text || '').join(''));
    });
  }
}

// Any OpenAI-compatible chat-completions server (vLLM, litellm, a cloud
// gateway). The key, if the server wants one, is read by the caller from the
// env var the config NAMES; it is never part of the config itself.
// Config checks for the openai-compatible extras (FR-708, FR-709). They throw at load, with the key named.
const DEFAULT_EFFORT = { plan: 'medium', 'stack-challenge': 'medium' };
function checkExtraBody(x) {
  if (x === null || x === undefined) return null;
  if (typeof x !== 'object' || Array.isArray(x)) throw new Error('model.extra_body must be an object');
  for (const k of ['model', 'messages', 'max_tokens']) if (k in x) throw new Error(`model.extra_body may not set "${k}"`);
  return x;
}
function checkReasoningParam(x) {
  if (x === null || x === undefined) return null;
  if (x !== 'openrouter') throw new Error(`unknown model.reasoning_param "${x}": use "openrouter" or leave it out`);
  return x;
}
function checkReasoning(x) {
  if (x === null || x === undefined) return null;
  if (typeof x !== 'object' || Array.isArray(x)) throw new Error('model.reasoning must be an object of task to effort');
  for (const [t, e] of Object.entries(x)) if (!['low', 'medium', 'high'].includes(e)) throw new Error(`model.reasoning.${t} must be low, medium or high (got "${e}")`);
  return x;
}

export class OpenAICompatibleModel {
  constructor({ baseUrl, name, apiKey = null, fetch: f = globalThis.fetch, timeoutMs = null, maxTokens = null, extraBody = null, reasoningParam = null, reasoning = null, limits = null } = {}) {
    this.maxTokens = maxTokens;
    this.extraBody = checkExtraBody(extraBody);
    this.reasoningParam = checkReasoningParam(reasoningParam);
    this.reasoning = checkReasoning(reasoning);
    if (!baseUrl) throw new Error('openai-compatible provider needs model.base_url (or SPEC_BASE_URL)');
    if (!name) throw new Error('openai-compatible provider needs model.name');
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.name = name;
    this.apiKey = apiKey;
    this.fetch = f;
    this.timeoutMs = timeoutMs;
    this.where = whereOf({ provider: 'openai-compatible', base_url: this.baseUrl }); // the same own-host test as the call cap
    this.timeoutFor = (task) => decideTimeout(task, this.timeoutMs, this.where).ms;
    this.limits = checkLimits(limits);
    this.lastUsage = null;
  }
  effortFor(task) { return (this.reasoning && this.reasoning[task]) || DEFAULT_EFFORT[task] || null; }
  async run(task, input = {}, { maxTokens, timeoutMs } = {}) {
    this.lastUsage = null;
    const limit = maxTokens || limitFor(task, this.maxTokens);
    const timeout = timeoutMs || this.timeoutFor(task);
    const headers = { 'content-type': 'application/json' };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return oneRequest(timeout, this.limits, async (signal, agent) => {
      const res = await this.fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        dispatcher: agent,
        headers,
        body: JSON.stringify({
          ...(this.reasoningParam === 'openrouter' && this.effortFor(task) ? { reasoning: { effort: this.effortFor(task) } } : {}),
          ...(this.extraBody || {}),
          model: this.name,
          max_tokens: limit,
          messages: [{ role: 'system', content: SYSTEM[task] || 'Reply with JSON only.' }, { role: 'user', content: JSON.stringify(input) }],
        }),
      });
      if (!res.ok) await refuse('model server', res);
      const body = await res.json();
      if (body.usage) this.lastUsage = { input_tokens: body.usage.prompt_tokens || 0, output_tokens: body.usage.completion_tokens || 0 };
      if (body.choices?.[0]?.finish_reason === 'length') {
        throw new CutOffError(task, limit, { completion_tokens: body.usage?.completion_tokens, reasoning_tokens: body.usage?.completion_tokens_details?.reasoning_tokens, content_chars: String(body.choices[0].message?.content ?? '').length });
      }
      return readReply(task, 'model server', body.choices?.[0]?.message?.content ?? '');
    });
  }
}

// A timeout is one plain, retryable failure for either provider (FR-706).
for (const C of [AnthropicModel, OpenAICompatibleModel]) {
  const inner = C.prototype.run;
  C.prototype.run = async function run(task, input = {}, opts = {}) {
    const timeout = opts.timeoutMs || this.timeoutFor(task);
    // T-1902: one process never has more than model.max_concurrent calls in flight (first come, first served); a 429 is
    // "wait your turn" (back off with jitter, about ten minutes at most) and is not a model call, so the caller's count is unchanged.
    return (this.limiter || processLimiter).run(async () => {
      try { return await untilNotBusy(() => inner.call(this, task, input, opts)); } catch (e) {
        if (isTimeout(e)) throw new TimeoutError(task, timeout);
        const code = downCode(e);
        if (code) throw new EndpointDownError(hostOf(this.baseUrl || 'https://api.anthropic.com'), code);
        throw e;
      }
    });
  };
}

// T-2060 (FR-2010): an address means an openai-compatible server, whether it came from the file or from SPEC_BASE_URL.
// A block that names no provider but has an address used to fall through to the anthropic branch and quietly resolve to no model.
export function withProvider(mc = {}, env = {}, baseUrlFromEnv = true) {
  if (mc.provider) return mc;
  return mc.base_url || (baseUrlFromEnv && env.SPEC_BASE_URL) ? { ...mc, provider: 'openai-compatible' } : mc;
}
/** The provider a model block really uses, and where that came from, for `spec config check`. */
export function providerSource(mc = {}, env = {}) {
  if (mc.provider) return { provider: mc.provider, source: 'file' };
  if (env.SPEC_BASE_URL) return { provider: 'openai-compatible', source: 'default: openai-compatible because SPEC_BASE_URL is set' };
  if (mc.base_url) return { provider: 'openai-compatible', source: 'default: openai-compatible because model.base_url is set' };
  return { provider: 'anthropic', source: 'default: anthropic, no base_url is set' };
}

// Builds ONE model from a model block (`config.model`, or a role's block laid over it). The key guards live here and
// are applied to every block separately (spec 009 FR-906): the SPEC_ prefix on the key variable, https or loopback only,
// and hosts the user (not the repo file) trusted.
function buildModel(mc0, { env, f, name = null, baseUrlFromEnv = true, who = 'model', requireKey = false }) {
  const mc = withProvider(mc0, env, baseUrlFromEnv);
  const timeoutMs = mc.timeout_ms ?? null;
  if (mc.provider === 'openai-compatible') {
    // spec.config.json lives in the repo, so a PR can edit it. It may only name
    // a key in the SPEC_* namespace (never an arbitrary secret like AWS_*), and a
    // key is only ever sent over https or to this machine.
    if (mc.api_key_env && !/^SPEC_[A-Z0-9_]+$/.test(mc.api_key_env)) {
      throw new Error(`${who}.api_key_env must name a SPEC_* variable (got "${mc.api_key_env}")`);
    }
    const envUrl = baseUrlFromEnv ? env.SPEC_BASE_URL : null;
    const baseUrl = envUrl || mc.base_url;
    const apiKey = mc.api_key_env ? env[mc.api_key_env] || null : null;
    if (requireKey && mc.api_key_env && !apiKey) throw new Error(`the key variable ${mc.api_key_env} is not set: export it, or remove ${who}.api_key_env`);
    if (apiKey && baseUrl) {
      const u = new URL(baseUrl);
      const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
      if (u.protocol !== 'https:' && !local) throw new Error('refusing to send an API key over plain http: use an https base_url');
      // The key only goes where the USER (env), not the repo file, said it may.
      const trusted = (env.SPEC_KEY_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
      if (!envUrl && !local && !trusted.includes(u.hostname.toLowerCase())) {
        throw new Error(`refusing to send an API key to ${u.hostname}, which came from repo config: set SPEC_BASE_URL or list the host in SPEC_KEY_HOSTS`);
      }
    }
    return new OpenAICompatibleModel({ baseUrl, name: name || mc.name, apiKey, fetch: f, timeoutMs, maxTokens: mc.max_tokens, extraBody: mc.extra_body, reasoningParam: mc.reasoning_param, reasoning: mc.reasoning });
  }
  if (mc.provider && mc.provider !== 'anthropic') throw new Error(`unknown ${who}.provider "${mc.provider}": use anthropic or openai-compatible`);
  if (env.ANTHROPIC_API_KEY) return new AnthropicModel({ apiKey: env.ANTHROPIC_API_KEY, model: name || mc.name || undefined, fetch: f, timeoutMs, maxTokens: mc.max_tokens });
  if (requireKey && mc.provider === 'anthropic') throw new Error(`${who} uses the anthropic provider but ANTHROPIC_API_KEY is not set: export it, or choose another provider`);
  return null;
}

// Picks the model. `config` is the parsed spec.config.json. Order: the fake
// (tests), then config `model.provider: "openai-compatible"`, then
// ANTHROPIC_API_KEY (Fable unless a name is set: FR-910), then nothing (loud skip).
// With a `roles` object (spec 009) each role gets its own model, built with the same guards; a role that cannot be
// built is named with its fix and the other roles keep working (FR-912). Without `roles` this is exactly the single
// model it always was (FR-909).
// ---- Spec 014: the key saved from the dashboard (a record of the connections store), used when no environment key is set ----
const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const envKeyName = (mc0, env) => { const mc = withProvider(mc0, env); return mc.provider === 'openai-compatible' ? (mc.api_key_env && env[mc.api_key_env] ? mc.api_key_env : null) : (env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : null); };
// Does the saved key apply to this block? Never over an environment key, and never to an address the person did not choose: an OpenRouter key goes only
// to openrouter.ai (the block's own address must be that one, or none) and never to an address the environment names; an Anthropic key only to Anthropic.
function storedApplies(mc, env, stored, { baseUrlFromEnv = true } = {}) {
  if (!stored || !stored.apiKey) return false;
  if (envKeyName(mc, env)) return false;
  if (stored.provider === 'openrouter') {
    if (mc.provider && mc.provider !== 'openai-compatible') return false;
    if (baseUrlFromEnv && env.SPEC_BASE_URL) return false;
    if (mc.base_url) { let h = ''; try { h = new URL(mc.base_url).hostname.toLowerCase(); } catch { return false; } return h === 'openrouter.ai'; }
    return true;
  }
  if (stored.provider === 'anthropic') return !mc.provider || mc.provider === 'anthropic';
  return false;
}
function buildFromStored(mc, { stored, f, name, who = 'model' }) {
  const timeoutMs = mc.timeout_ms ?? null;
  // The saved record's model name wins over spec.config.json, and the repo's extra_body and reasoning settings are NOT applied to a saved key: a pull
  // request edits that file, and it must not be able to pick a costly model or set routing options on a key somebody saved on their own machine.
  // (SPEC_MODEL, in the environment of the person running the tool, still names a model.)
  if (stored.provider === 'openrouter') {
    const modelName = name || stored.name;
    if (!modelName) throw new Error(`${who}: the saved OpenRouter key has no model name: save it again with the model name`);
    return new OpenAICompatibleModel({ baseUrl: OPENROUTER_BASE, name: modelName, apiKey: stored.apiKey, fetch: f, timeoutMs, maxTokens: mc.max_tokens, reasoningParam: 'openrouter' });
  }
  return new AnthropicModel({ apiKey: stored.apiKey, model: name || stored.name || undefined, fetch: f, timeoutMs, maxTokens: mc.max_tokens });
}
const build = (mc, o) => (storedApplies(mc, o.env, o.stored, o) ? buildFromStored(mc, o) : buildModel(mc, o));

/** Which key a model step uses, for `spec doctor`: the environment variable by its name, the saved key by provider and last four, or none. Never a key. */
export function keySource({ env = process.env, config = {}, stored = null } = {}) {
  const mc = config.model || {};
  const n = envKeyName(mc, env);
  const extra = !!(mc.extra_body && Object.keys(mc.extra_body).length);
  if (n) return { source: 'env', name: n, model: env.SPEC_MODEL || mc.name || (mc.provider === 'openai-compatible' ? null : 'the default (Fable)'), extraBody: extra ? 'applies' : 'none set' };
  if (storedApplies(mc, env, stored)) return { source: 'saved', provider: stored.provider, last4: shownLast4(stored.apiKey), model: env.SPEC_MODEL || stored.name || (stored.provider === 'anthropic' ? 'the default (Fable)' : null), extraBody: extra ? 'ignored for a saved key' : 'none set' };
  return { source: 'none' };
}
/** The last four characters, shown only when the key is long enough (20) that they say little of it; else null. */
export const shownLast4 = (key) => (String(key).length >= 20 ? String(key).slice(-4) : null);

export function resolveModel({ env = process.env, config = {}, readFile = (p) => readFileSync(p, 'utf8'), fetch: f, stored = null } = {}) {
  // T-1902: model.max_concurrent (default 2; the smallest value named on the model or a role) is the process-wide limit.
  const caps = [config.model, ...Object.values(config.roles || {})].map((b) => b && b.max_concurrent).filter((n) => Number.isInteger(n) && n >= 1);
  processLimiter.setMax(caps.length ? Math.min(...caps) : 2);
  if (env.SPEC_FAKE_MODEL) return { model: new FakeModel(JSON.parse(readFile(env.SPEC_FAKE_MODEL))), note: null };
  if (!config.roles || !Object.keys(config.roles).length) {
    const m = build(config.model || {}, { env, f, stored, name: env.SPEC_MODEL || null });
    if (m) return { model: m, note: null };
    // T-2060 (FR-2010): an address or a name is set, so a model was meant and none could be built. Say which key is missing:
    // the quiet "no model configured" is only for a setup that names nothing.
    const mc = config.model || {};
    const meant = [mc.base_url || env.SPEC_BASE_URL ? 'a base_url' : null, mc.name || env.SPEC_MODEL ? 'a model name' : null].filter(Boolean);
    if (meant.length) throw new Error(`no model could be built although ${meant.join(' and ')} is set: the anthropic provider needs ANTHROPIC_API_KEY. Export it, or set model.provider to openai-compatible with model.base_url and model.name`);
    return { model: null, note: NO_MODEL_MESSAGE };
  }
  const models = {};
  const failures = {};
  const own = config.roles || {};
  for (const role of ROLES) {
    const block = roleBlock(config, role);
    const name = env[roleEnvName(role)] || env.SPEC_MODEL || null;
    try {
      models[role] = build(block, { env, f, stored, name, baseUrlFromEnv: !(own[role] && own[role].base_url), who: `roles.${role}`, requireKey: true });
    } catch (e) {
      models[role] = null;
      failures[role] = `role ${role}: ${e.message}. The other roles keep working.`;
    }
  }
  let base = null;
  try { base = build(config.model || {}, { env, f, stored, name: env.SPEC_MODEL || null }); } catch { base = null; }
  if (!Object.values(models).some(Boolean) && !Object.keys(failures).length) return { model: null, note: NO_MODEL_MESSAGE };
  return { model: new RoleRouter({ models, failures, base }), note: null, failures };
}
