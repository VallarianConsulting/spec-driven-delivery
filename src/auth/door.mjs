// Spec 013 FR-1250, FR-1264: the door of the PUBLIC address. A request that arrives with the Host of dashboard.public_origin needs a
// session; the dashboard token is never read on it. The door answers every public request itself or lets it through with `person` set.
// A local request never reaches this file (src/dashboard/server.mjs forks on the host before calling it), so the local code is untouched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function createDoor({ publicDir, pub }) {
  const html = () => readFileSync(join(publicDir, 'signin.html'));
  const js = () => readFileSync(join(publicDir, 'signin.js'));

  /**
   * @returns {Promise<{handled: true} | {handled: false, person: object}>}
   */
  async function gate({ req, res, url, method, send, fail, serveFont }) {
    const p = url.pathname;
    // Every request that changes anything must come from the public address itself, and no other (FR-1264).
    if (method !== 'GET' && method !== 'HEAD' && req.headers.origin !== pub.origin) { fail(res, 403, 'bad Origin'); return { handled: true }; }
    if (method === 'GET' && (p === '/signin.html')) { send(res, 200, html(), 'text/html; charset=utf-8'); return { handled: true }; }
    if (method === 'GET' && p === '/signin.js') { send(res, 200, js(), 'text/javascript; charset=utf-8'); return { handled: true }; }
    if (method === 'GET' && serveFont(res, p)) return { handled: true };
    // Everything else needs a session. Without one: the sign-in page for a page, 401 for the API, the same whether or not the path exists.
    if (p.startsWith('/api/') || (method !== 'GET' && method !== 'HEAD')) { fail(res, 401, 'sign in required'); return { handled: true }; }
    send(res, 200, html(), 'text/html; charset=utf-8');
    return { handled: true };
  }
  return { gate };
}
