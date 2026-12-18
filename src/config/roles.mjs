// Spec 009 FR-905, FR-906, FR-908: roles. The seventeen model tasks are grouped into three roles, and each role may name its
// own model. The map is fixed here, one line per task; a test checks that every task in SYSTEM_PROMPTS has exactly one role,
// so a task cannot be added without choosing its role.
export const ROLES = ['interviewer', 'writer', 'reviewer'];

export const ROLE_OF = {
  options: 'interviewer', 'judgment-answer': 'interviewer', 'evidence-answer': 'interviewer', 'next-question': 'interviewer', 'chat-turn': 'interviewer', 'kind-classify': 'interviewer', 'level-suggest': 'interviewer',
  'arch-draft': 'writer', 'card-draft': 'writer', 'requirement-sentence': 'writer', plan: 'writer',
  'review-suggest': 'reviewer', review: 'reviewer', ambition: 'reviewer', compare: 'reviewer', proportionality: 'reviewer', 'stack-challenge': 'reviewer',
};
export const roleOf = (task) => ROLE_OF[task] || null;

/** The environment variable that renames one role's model (FR-908). */
export const roleEnvName = (role) => `SPEC_MODEL_${String(role).toUpperCase()}`;

/** A role's settings: the `model` block with the role's own keys laid over it, key by key (FR-905). */
export function roleBlock(config, role) {
  return { ...(config.model || {}), ...((config.roles && config.roles[role]) || {}) };
}

/** What each role charges (FR-907): its own price, else model's, else the file's top-level price, else the built-in one. */
export function rolePricing(config, dflt) {
  const out = {};
  for (const role of ROLES) {
    const b = roleBlock(config, role);
    out[role] = { in: b.price_in_per_mtok ?? config.price_in_per_mtok ?? dflt.in, out: b.price_out_per_mtok ?? config.price_out_per_mtok ?? dflt.out };
  }
  return out;
}

/** Sends each task to the model of the role that owns it. It has the same run(task, input, opts) the callers already use. */
export class RoleRouter {
  // models: role -> model | null; failures: role -> the one message naming the role and the fix; base: the model for a
  // task no role owns (the `model` block).
  constructor({ models, failures = {}, base = null }) {
    this.models = models;
    this.failures = failures;
    this.base = base;
    this.lastUsage = null;
    this.lastRole = null;
  }
  modelFor(task) {
    const role = roleOf(task);
    if (!role) {
      if (!this.base) throw new Error(`task "${task}" has no role and there is no \`model\` block to fall back to: add one to spec.config.json`);
      return { role: null, model: this.base };
    }
    if (this.failures[role]) throw new Error(this.failures[role]);
    const model = this.models[role];
    if (!model) throw new Error(`role ${role} has no model: set roles.${role} or model in spec.config.json, or set ANTHROPIC_API_KEY`);
    return { role, model };
  }
  async run(task, input = {}, opts = {}) {
    const { role, model } = this.modelFor(task);
    this.lastUsage = null;
    this.lastRole = role;
    try { return await model.run(task, input, opts); } finally { this.lastUsage = model.lastUsage ?? null; }
  }
}
