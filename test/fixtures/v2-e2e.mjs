// A scripted "real" model: an Anthropic-shaped HTTP reply per task, with prose
// and code fences around the JSON like a real model writes, and token usage.
import { SYSTEM_PROMPTS } from '../../src/discover/model.mjs';
import { SCRIPT } from './v2-scenario.mjs';
import { PLAN } from './v2-plan.mjs';

const wrap = (task, obj) => ({
  ok: true,
  json: async () => ({ usage: { input_tokens: 1200, output_tokens: 800 }, content: [{ type: 'text', text: `Here is the ${task} result.\n\n\`\`\`json\n${JSON.stringify(obj, null, 2)}\n\`\`\`\n\nLet me know if you want changes.` }] }),
});

const SES = { id: 'mailer', name: 'Receipt email', tool: 'Amazon SES', reason: 'cheaper and already in our AWS account', alternatives: ['Postmark'], monthlyCostUsd: 2, costBasis: '10k emails at SES prices' };

// Returns a fetch that answers by the system prompt it receives, and a log.
export function realShapedFetch() {
  const log = [];
  const challengeRounds = {};
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    const task = Object.entries(SYSTEM_PROMPTS).find(([, v]) => v === body.system)?.[0];
    const input = JSON.parse(body.messages[0].content);
    log.push({ task, component: input.component?.id, round: input.round });
    if (task === 'plan') return wrap(task, PLAN);
    if (task === 'ambition') return wrap(task, SCRIPT.ambition);
    if (task === 'compare') return wrap(task, SCRIPT.compare);
    if (task === 'stack-challenge') {
      const answers = ['security', 'price', 'lockin', 'down', 'final-form'].map((q) => ({ q, answer: `${input.component.tool}: acceptable on ${q}`, decision: 'accept' }));
      if (input.component.id === 'mailer' && input.round === 1) answers[2] = { q: 'lockin', answer: 'Postmark has no clean export of templates', decision: 'change', replacement: SES };
      challengeRounds[input.round] = true;
      return wrap(task, { answers });
    }
    throw new Error(`unexpected prompt for task ${task}`);
  };
  return { fetch, log };
}
