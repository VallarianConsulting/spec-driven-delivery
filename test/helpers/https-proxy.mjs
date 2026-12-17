// A real TLS front for a dashboard, standing in for `tailscale serve` or any https reverse proxy: it terminates TLS with a throwaway
// self-signed certificate (made by openssl) and forwards every request, with the Host header the browser sent, to the dashboard's own
// loopback port. A browser pointed at https://<host>:<port> (with --host-resolver-rules mapping <host> to 127.0.0.1) then reaches the
// dashboard exactly as a person outside would, `__Host-` cookies and all.
import https from 'node:https';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PROXY_HOST = 'box.tailnet.ts.net';

/** Start the TLS server first (so its port is known: it goes into dashboard.public_origin), then `.target(port)` points it at the dashboard. */
export async function startTlsProxy({ host = PROXY_HOST } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tls-proxy-'));
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '2', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`openssl could not make a certificate: ${r.stderr}`);
  const key = readFileSync(join(dir, 'k.pem')); const cert = readFileSync(join(dir, 'c.pem'));
  let targetPort = null;
  const seen = [];
  const server = https.createServer({ key, cert }, (req, res) => {
    seen.push({ method: req.method, url: req.url });
    const up = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: req.headers }, (pr) => { res.writeHead(pr.statusCode, pr.headers); pr.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end('proxy: the dashboard did not answer'); });
    req.pipe(up);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  return {
    host, port, origin: `https://${host}:${port}`, hostHeader: `${host}:${port}`, seen,
    target: (p) => { targetPort = p; },
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => { rmSync(dir, { recursive: true, force: true }); ok(); }); }),
  };
}
