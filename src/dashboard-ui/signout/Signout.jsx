// Spec 013 FR-1263, ported to React (spec 017): the small bar on the public address that says who is signed in and offers Sign out.
// The server adds this script to a page only when the request came by the public origin, so a local page is exactly what it was.
// Same requests as the script it replaces: GET /api/whoami and POST /api/signout. The ids and attributes are the page's contract with its tests:
// the bar carries data-signed-in, and pressing Sign out ends the session and lands on the sign-in app's signed-out state (/?signedout=1).
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

// The React page draws its top bar after its first view arrives: wait (a few seconds) for the slot in it before falling back to the fixed bar.
const slotReady = () => new Promise((ok) => {
  if (typeof document === 'undefined' || document.documentElement.dataset.ui !== 'react' || document.getElementById('signout-slot')) { ok(); return; }
  const mo = new MutationObserver(() => { if (document.getElementById('signout-slot')) { mo.disconnect(); ok(); } });
  mo.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => { mo.disconnect(); ok(); }, 8000);
});

export function SignoutBar({ who }) {
  const [busy, setBusy] = useState(false);
  const out = async () => {
    setBusy(true);
    try { await fetch('/api/signout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch { /* the page reloads either way */ }
    location.replace('/?signedout=1'); // the signed-out confirmation is a state of the sign-in app (T-1612), not a bare sign-in page
  };
  return (
    <>
      <span>Signed in as {who}</span>
      <button type="button" className="btn sm" disabled={busy} onClick={out}>Sign out</button>
    </>
  );
}

export function mountSignout() {
  fetch('/api/whoami', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then(async (j) => {
    if (!j || !j.signedIn) return;
    await slotReady();
    // the React pages leave a slot in their top bar (spec 017); every other page gets the small fixed bar
    const slot = document.getElementById('signout-slot');
    const host = document.createElement(slot ? 'span' : 'div');
    host.setAttribute('data-signed-in', '');
    if (slot) host.className = 'signed-in-slot'; else host.className = 'signout-bar';
    (slot || document.body).append(host);
    const who = j.signedIn.display ? `${j.signedIn.display} (${j.signedIn.name})` : j.signedIn.name;
    // a second, asynchronous root: the bar mounts into a page that is already drawn
    createRoot(host).render(<SignoutBar who={who} />);
  }).catch(() => {});
}