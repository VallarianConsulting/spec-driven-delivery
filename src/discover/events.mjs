// Notify call sites for the spec lifecycle (spec 006 FR-647, FR-648).
// The CLI calls emit() at three moments: a question needs a human, a spec is
// approved, approval is refused. emit() never throws and never changes what
// the operation prints or returns.
import { join } from 'node:path';
import { loadNotifyConfig, buildPlugins, createNotifier } from '../notify/index.mjs';

export function makeNotifier({ root, transports = {}, notifier = null }) {
  if (notifier) return notifier;
  try {
    const plugins = buildPlugins(loadNotifyConfig(join(root, 'spec.config.json')), transports);
    return createNotifier({ plugins, log: transports.log ?? console });
  } catch {
    return { notify: async () => ({ sent: 0, failed: 0, errors: [] }) };
  }
}

export async function emit(notifier, event, payload) {
  try {
    await notifier.notify(event, payload);
  } catch {
    // FR-648: a failing notifier is swallowed; the spec operation goes on.
  }
}
