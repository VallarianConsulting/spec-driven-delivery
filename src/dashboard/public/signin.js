// Spec 013: the sign-in page, the one page a person with no session is served. It shows a short code and the address to type it at, waits
// while the person does that, and says plainly what happened: who is not on the list, that GitHub could not be reached, that nobody has been
// set up. Nothing about a session is ever put in the address; the browser gets its cookie from the server and the page just reloads at "/".
(() => {
  'use strict';
  if (location.search && !location.pathname.startsWith('/signin/link/')) history.replaceState(null, '', location.pathname); // nothing of a stray token stays in the address
  const $ = (id) => document.getElementById(id);
  const go = $('go'); const step = $('step'); const msg = $('msg');
  const say = (text, kind = '') => { msg.textContent = text; msg.className = `say ${kind}`; };
  const post = async (path, body) => {
    let r; let j = {};
    try {
      r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
      try { j = await r.json(); } catch { /* not JSON */ }
    } catch { return { status: 'offline', message: 'This page could not reach the dashboard. Check your connection and try again.' }; }
    return { httpStatus: r.status, ...j };
  };
  const done = () => { say('Signed in.', 'ok'); location.replace('/'); };
  const fresh = () => { go.disabled = false; step.hidden = true; $('code').textContent = ''; };

  // ---- a link the operator sent: it shows who it signs in as, and only a press of the button uses it ----
  if (location.pathname.startsWith('/signin/link/')) {
    const code = decodeURIComponent(location.pathname.slice('/signin/link/'.length));
    const who = document.querySelector('meta[name="link-name"]');
    go.hidden = true; $('intro').hidden = true;
    if (!who) { say('This link has expired or was already used. Ask the person who runs this dashboard for a new one.', 'bad'); return; }
    $('link').hidden = false;
    $('linkwho').textContent = `This link signs you in as ${who.content}.`;
    $('linkgo').addEventListener('click', async () => {
      $('linkgo').disabled = true; say('Signing in…');
      const r = await post('/api/signin/link', { code });
      if (r.status === 'ok') return done();
      say(r.message || 'This link has expired or was already used. Ask the person who runs this dashboard for a new one.', 'bad');
      return undefined;
    });
    return;
  }

  // ---- sign in with GitHub, by a code typed at github.com ----
  fetch('/api/signin/status', { credentials: 'same-origin' }).then((r) => r.json()).then((s) => {
    if (s.nobodySetUp) { $('setup').hidden = false; go.disabled = true; }
  }).catch(() => {});

  let waiting = 0;
  const poll = async (signinId, seconds) => {
    waiting = setTimeout(async () => {
      const r = await post('/api/signin/poll', { signinId });
      if (r.status === 'ok') return done();
      if (r.status === 'pending') { say('Waiting for you to finish on github.com…'); return poll(signinId, r.interval || seconds); }
      if (r.status === 'wait') return poll(signinId, r.retryAfter || seconds);
      if (r.status === 'unreachable' || r.status === 'offline') { say(r.message, 'warn'); return poll(signinId, seconds); } // the sign-in stays open
      fresh(); // not on the list, refused, expired, changed id, unknown: say so, and let them start again
      say(r.message || 'The sign-in did not finish. Start again.', 'bad');
      return undefined;
    }, seconds * 1000);
  };

  go.addEventListener('click', async () => {
    clearTimeout(waiting); go.disabled = true; say('Asking GitHub for a code…');
    const r = await post('/api/signin/start');
    if (r.status === 'code') {
      $('code').textContent = r.userCode;
      const a = $('where');
      if (/^https?:\/\//i.test(r.verificationUri || '')) { a.href = r.verificationUri; a.textContent = r.verificationUri.replace(/^https?:\/\//i, ''); }
      step.hidden = false;
      say(`Waiting for you to finish on github.com. The code works for ${Math.max(1, Math.round((r.expiresIn || 900) / 60))} minutes.`);
      return poll(r.signinId, r.interval || 5);
    }
    if (r.status === 'nobody') { $('setup').hidden = false; say(r.message, 'warn'); return undefined; }
    go.disabled = false;
    say(r.message || 'Something went wrong. Try again.', r.status === 'wait' || r.status === 'unreachable' || r.status === 'offline' ? 'warn' : 'bad');
    return undefined;
  });
})();
