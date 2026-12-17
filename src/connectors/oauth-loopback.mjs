// Spec 009 FR-931: the one-shot listener that catches the OAuth redirect. 127.0.0.1 only, for ten minutes at most, and it
// refuses a callback whose state, host or path does not match. A state is single use: the first valid callback closes the listener.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { STATE_TTL_MS } from './constants.mjs';

const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;max-width:32em;margin:3em auto;padding:0 1em"><h1>${title}</h1><p>${body}</p>`;

export class LoopbackError extends Error {
  constructor(message, code) { super(message); this.name = 'LoopbackError'; this.code = code; }
}

/**
 * @param {{port:number, path:string, state:string, ttlMs?:number, now?:()=>number}} o
 * @returns {Promise<{redirectUri:string, port:number, result:Promise<{code:string}>, close:()=>Promise<void>}>}
 *   `result` resolves with the authorization code from the first valid callback, or rejects on a denied request, a timeout or close().
 */
export async function listenForCallback({ port, path, state, ttlMs = STATE_TTL_MS }) {
  let settle; let fail;
  const result = new Promise((ok, bad) => { settle = ok; fail = bad; });
  result.catch(() => {}); // a caller that never awaits it is not an unhandled rejection
  let done = false;
  let bound = port;
  const server = http.createServer((req, res) => {
    const reply = (status, title, body) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff' }); res.end(PAGE(title, body)); };
    // 1. The host must be this machine on this port (a rebound DNS name is refused).
    const host = String(req.headers.host || '').toLowerCase();
    if (host !== `127.0.0.1:${bound}` && host !== `localhost:${bound}`) return reply(403, 'Refused', 'This request did not come to the local address.');
    if (req.method !== 'GET') return reply(405, 'Refused', 'Only the redirect from the sign-in page is accepted here.');
    const url = new URL(req.url, 'http://x');
    // 2. The path must be exactly the callback path.
    if (url.pathname !== path) return reply(404, 'Not found', 'Nothing is here.');
    if (done) return reply(409, 'Already used', 'This sign-in was already completed. Run the connect command again to start another.');
    // 3. The state must be the one issued for this attempt. A wrong state is refused and does not use the real one up.
    const got = url.searchParams.get('state');
    if (got === null || !same(got, state)) return reply(400, 'Refused', 'The sign-in could not be verified (the state does not match). Run the connect command again.');
    const err = url.searchParams.get('error');
    done = true;
    if (err) {
      reply(200, 'Not connected', 'The sign-in was cancelled or refused. You can close this tab.');
      fail(new LoopbackError(err === 'access_denied' ? 'the authorization was denied in the browser' : `the sign-in page reported "${String(err).slice(0, 60)}"`, 'denied'));
    } else if (!url.searchParams.get('code')) {
      reply(400, 'Refused', 'The sign-in page sent no code.');
      fail(new LoopbackError('the sign-in page sent no authorization code', 'nocode'));
    } else {
      reply(200, 'Connected', 'You can close this tab and go back to the terminal.');
      settle({ code: url.searchParams.get('code') });
    }
    setImmediate(() => server.close());
  });
  await new Promise((ok, bad) => {
    server.once('error', (e) => bad(e.code === 'EADDRINUSE' ? new LoopbackError(`port ${port} is in use on this machine: the connect needs it for ten minutes. Stop whatever holds it and run the command again`, 'busy') : e));
    server.listen(port, '127.0.0.1', ok); // loopback only, never 0.0.0.0
  });
  bound = server.address().port;
  const timer = setTimeout(() => { if (!done) { done = true; fail(new LoopbackError('the sign-in was not completed within ten minutes: run the connect command again', 'timeout')); server.close(); } }, ttlMs);
  timer.unref?.();
  const close = async () => {
    clearTimeout(timer);
    if (!done) { done = true; fail(new LoopbackError('the connect was cancelled', 'closed')); }
    server.closeAllConnections?.();
    await new Promise((r) => server.close(() => r()));
  };
  result.then(() => clearTimeout(timer), () => clearTimeout(timer));
  return { redirectUri: `http://127.0.0.1:${bound}${path}`, host: '127.0.0.1', port: bound, address: server.address(), result, close };
}
