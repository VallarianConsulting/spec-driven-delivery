// The session chat (spec 006 FR-719..722, graph-first design 2026-12-16).
// The person (dashboard/CLI) or the lead agent (connector) says something; the spec model replies,
// says whether the message clearly calls for a graph change (the caller then redraws), and may open
// one question, which goes to the front of the queue. Messages live in state.chat, so every
// version holds them and undo covers a chat turn.
import { metered, BudgetError, nextItem } from './v2.mjs';
import { readArch } from '../dashboard/arch.mjs';
import { assertOpen } from './lock.mjs';
import { answersForPrompt, chatForPrompt } from './prompt-context.mjs';

const MAX_TEXT = 4000;
const RECENT = 20;

function withdrawApproval(state, why) {
  if (!state.approved) return state;
  return { ...state, approved: false, approvedBy: null, approvedOn: null, log: [...state.log, { ev: 'approval-withdrawn', why }] };
}

export function recentChat(state, n = RECENT) {
  return (state.chat || []).slice(-n).map(({ from, who, text }) => ({ from, who, text }));
}

// Returns { state, reply, redraw, questionId, note }. Never throws for a model problem.
export async function chatTurn(state, { text, from, who = null, model, budget, dir }) {
  assertOpen(state, 'take a chat message');
  const said = String(text || '').trim().slice(0, MAX_TEXT);
  if (!said) throw new Error('say something: the message is empty');
  const at = new Date().toISOString();
  let cur = { ...state, chat: [...(state.chat || []), { from, who, text: said, at }] };
  if (!model) return { state: cur, reply: null, redraw: false, questionId: null, note: 'no model: the message is saved, nobody replied' };
  const item = nextItem(cur);
  const arch = dir ? readArch(dir) : null;
  const input = {
    idea: cur.idea,
    answers: answersForPrompt(cur.answers),
    graph: arch ? { components: arch.components.map(({ id, label, assumed }) => ({ id, label, assumed: !!assumed })), edges: arch.edges } : null,
    chat: chatForPrompt(recentChat(cur)),
    waiting: item.kind === 'question' ? { id: item.q.id, ask: item.q.ask || item.q.prompt || item.q.id } : null,
  };
  let m;
  try { m = await metered(cur, model, 'chat-turn', input, budget); } catch (e) {
    if (e instanceof BudgetError) return { state: cur, reply: null, redraw: false, questionId: null, note: `no reply: ${e.message}` };
    throw e;
  }
  cur = m.state;
  const r = m.result;
  if (m.err || !r || typeof r.reply !== 'string' || !r.reply.trim()) {
    return { state: cur, reply: null, redraw: false, questionId: null, note: m.err ? `no reply: the model failed (${m.err.message})` : 'no reply: the model reply was malformed' };
  }
  const reply = r.reply.trim().slice(0, MAX_TEXT);
  cur = { ...cur, chat: [...cur.chat, { from: 'spec-model', text: reply, at: new Date().toISOString() }] };
  let questionId = null;
  if (typeof r.question === 'string' && r.question.trim()) {
    const q = r.question.trim().slice(0, 500);
    const n = Object.values(cur.followUpMeta || {}).filter((v) => v === 'chat').length + 1;
    questionId = `chat-q${n}`;
    cur = {
      ...cur,
      pendingFollowUps: [...cur.pendingFollowUps, { id: questionId, prompt: q }],
      followUpMeta: { ...cur.followUpMeta, [questionId]: 'chat' },
    };
    cur = withdrawApproval(cur, `chat opened ${questionId}`);
  }
  cur = { ...cur, log: [...cur.log, { ev: 'chat', from, ...(who ? { who } : {}), redraw: r.redraw === true, ...(questionId ? { opened: questionId } : {}) }] };
  return { state: cur, reply, redraw: r.redraw === true, questionId, note: null };
}

export function latestText(state) {
  const L = [];
  const last = [...(state.chat || [])].reverse().find((c) => c.from === 'spec-model');
  L.push(last ? `Spec model: ${last.text}` : 'Spec model: (nothing said yet)');
  const item = nextItem(state);
  if (item.kind === 'question') L.push(`Waiting on: [${item.q.id}] ${item.q.ask || item.q.prompt || item.q.id}`);
  else L.push('Waiting on: nothing; every question is answered');
  return L.join('\n');
}
