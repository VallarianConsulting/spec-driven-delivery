// Spec 013 FR-1263: on the public address only, a small bar that says who is signed in and offers Sign out. The server adds this script to a page
// only when the request came by the public origin, so a local page is exactly what it was.
(() => {
  'use strict';
  // the React page draws its top bar after its first view arrives: wait (a few seconds) for the slot in it before falling back to the fixed bar
  const slotReady = () => new Promise((ok) => {
    if (document.documentElement.dataset.ui !== 'react' || document.getElementById('signout-slot')) { ok(); return; }
    const mo = new MutationObserver(() => { if (document.getElementById('signout-slot')) { mo.disconnect(); ok(); } });
    mo.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => { mo.disconnect(); ok(); }, 8000);
  });
  fetch('/api/whoami', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then(async (j) => {
    if (!j || !j.signedIn) return;
    await slotReady();
    // the React spec page leaves a slot in its top bar (spec 017); every other page gets the small fixed bar
    const slot = document.getElementById('signout-slot');
    const bar = document.createElement(slot ? 'span' : 'div');
    bar.setAttribute('data-signed-in', '');
    if (slot) bar.style.cssText = 'display:inline-flex;gap:10px;align-items:center;font:500 13px Inter,system-ui,sans-serif;color:var(--dim2)';
    else bar.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:50;display:flex;gap:10px;align-items:center;background:#171a21;border:1px solid #343a45;border-radius:10px;padding:6px 6px 6px 12px;font:500 13px Inter,system-ui,sans-serif;color:#e6e8ec';
    const who = document.createElement('span');
    who.textContent = `Signed in as ${j.signedIn.display ? `${j.signedIn.display} (${j.signedIn.name})` : j.signedIn.name}`;
    const out = document.createElement('button');
    out.type = 'button'; out.textContent = 'Sign out';
    if (slot) out.className = 'btn sm'; else out.style.cssText = 'min-height:36px;padding:0 12px;border-radius:8px;border:1px solid #343a45;background:#0f1115;color:#e6e8ec;font:600 13px Inter,system-ui,sans-serif;cursor:pointer';
    out.addEventListener('click', async () => { out.disabled = true; try { await fetch('/api/signout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch { /* the page reloads either way */ } location.replace('/'); });
    bar.append(who, out);
    (slot || document.body).append(bar);
  }).catch(() => {});
})();
