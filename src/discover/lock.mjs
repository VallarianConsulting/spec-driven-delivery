// Spec 008 (FR-781): a closed spec is locked. This is a leaf module so every engine entry that changes a spec
// can call assertOpen without an import cycle. The message says that it is closed, by whom, when, and how to reopen it.

export class LockedError extends Error {
  constructor(state, what = 'be changed') {
    const c = state.closed || {};
    const who = c.by === 'agent' ? 'the agent' : (c.name || 'a person');
    super(`This spec was closed by ${who} on ${String(c.at || '').slice(0, 10)}, so its answers are locked and it cannot ${what}. Reopen it as a new version (spec reopen) to change the plan; this one stays as the record.`);
    this.code = 'LOCKED';
    this.status = 409;
  }
}

export const isClosed = (state) => !!(state && state.closed);

export function assertOpen(state, what) {
  if (isClosed(state)) throw new LockedError(state, what);
  return state;
}
