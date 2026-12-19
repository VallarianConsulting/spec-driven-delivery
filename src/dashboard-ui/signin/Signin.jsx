// Spec 013 + spec 017: the sign-in page, the one page a person with no session is served. It shows a short code and the address to type it at,
// waits while the person does that, and says plainly what happened. Nothing about a session is ever put in the address; the browser gets its
// cookie from the server and the page just reloads at "/". Same requests as the page it replaces: GET /api/signin/status, POST /api/signin/start,
// POST /api/signin/poll, POST /api/signin/link. The ids (go, step, code, where, msg, setup, link, linkwho, linkgo) are the page's contract with its tests.
import { useEffect, useRef, useState } from 'react';
import { Brackets, Brand } from '../shared/Brackets.jsx';

const post = async (path, body) => {
  let r; let j = {};
  try {
    r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    try { j = await r.json(); } catch { /* not JSON */ }
  } catch { return { status: 'offline', message: 'This page could not reach the dashboard. Check your connection and try again.' }; }
  return { httpStatus: r.status, ...j };
};

const LINK_PREFIX = '/signin/link/';
const linkMode = () => typeof location !== 'undefined' && location.pathname.startsWith(LINK_PREFIX);

export function Signin({ link = false }) {
  const [say, setSay] = useState({ text: '', kind: '' });
  const [goDisabled, setGoDisabled] = useState(false);
  const [setup, setSetup] = useState(false);
  const [step, setStep] = useState(null); // { userCode, href, label }
  const [linkWho, setLinkWho] = useState(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const waiting = useRef(0);
  const isLink = link;
  // T-1612: the signed-out confirmation is a state of this page. The sign-out bar lands here at /?signedout=1; the query is the trigger and
  // stays in the address, and "Sign in again" is the same #go control, in the shape the reference signed-out page gives it: a link back to the door.
  const [signedOut] = useState(() => typeof location !== 'undefined' && new URLSearchParams(location.search).get('signedout') === '1');

  const msg = (text, kind = '') => setSay({ text, kind });
  const done = () => { msg('Signed in.', 'ok'); location.replace('/'); };

  useEffect(() => {
    // nothing of a stray token (or of a GitHub callback's code and state) stays in the address, and a reload of an /auth/ page starts at the page itself; the signed-out state keeps its own query
    if ((location.search || location.pathname.startsWith('/auth/')) && !isLink && !signedOut) history.replaceState(null, '', location.pathname.startsWith('/auth/') ? '/' : location.pathname);
    const said = document.querySelector('meta[name="signin-message"]');
    if (said && !isLink) msg(said.content, 'bad');
    if (isLink) {
      const who = document.querySelector('meta[name="link-name"]');
      if (!who) msg('This link has expired or was already used. Ask the person who runs this dashboard for a new one.', 'bad');
      else setLinkWho(who.content);
      return undefined;
    }
    fetch('/api/signin/status', { credentials: 'same-origin' }).then((r) => r.json()).then((s) => {
      if (s.nobodySetUp) { setSetup(true); setGoDisabled(true); }
    }).catch(() => {});
    return () => clearTimeout(waiting.current);
  }, [isLink]);

  const fresh = () => { setGoDisabled(false); setStep(null); };

  const poll = (signinId, seconds) => {
    waiting.current = setTimeout(async () => {
      const r = await post('/api/signin/poll', { signinId });
      if (r.status === 'ok') return done();
      if (r.status === 'pending') { msg('Waiting for you to finish on github.com…'); return poll(signinId, r.interval || seconds); }
      if (r.status === 'wait') return poll(signinId, r.retryAfter || seconds);
      if (r.status === 'unreachable' || r.status === 'offline') { msg(r.message, 'warn'); return poll(signinId, seconds); } // the sign-in stays open
      fresh(); // not on the list, refused, expired, changed id, unknown: say so, and let them start again
      msg(r.message || 'The sign-in did not finish. Start again.', 'bad');
      return undefined;
    }, seconds * 1000);
  };

  const start = async () => {
    clearTimeout(waiting.current); setGoDisabled(true); msg('Asking GitHub for a code…');
    const r = await post('/api/signin/start');
    if (r.status === 'code') {
      const ok = /^https?:\/\//i.test(r.verificationUri || '');
      setStep({ userCode: r.userCode, href: ok ? r.verificationUri : 'https://github.com/login/device', label: ok ? r.verificationUri.replace(/^https?:\/\//i, '') : 'github.com/login/device' });
      msg(`Waiting for you to finish on github.com. The code works for ${Math.max(1, Math.round((r.expiresIn || 900) / 60))} minutes.`);
      return poll(r.signinId, r.interval || 5);
    }
    if (r.status === 'nobody') { setSetup(true); msg(r.message, 'warn'); return undefined; }
    setGoDisabled(false);
    msg(r.message || 'Something went wrong. Try again.', r.status === 'wait' || r.status === 'unreachable' || r.status === 'offline' ? 'warn' : 'bad');
    return undefined;
  };

  const useLink = async () => {
    const code = decodeURIComponent(location.pathname.slice(LINK_PREFIX.length));
    setLinkBusy(true); msg('Signing in…');
    const r = await post('/api/signin/link', { code });
    if (r.status === 'ok') return done();
    msg(r.message || 'This link has expired or was already used. Ask the person who runs this dashboard for a new one.', 'bad');
    return undefined;
  };

  const state = step ? 'waiting' : (say.kind === 'bad' ? 'error' : 'idle');
  if (signedOut) return (
    <div className="center" data-testid="page-signed-out" data-state="success">
      <svg className="orbit" viewBox="0 0 400 400" aria-hidden="true">
        <circle cx="200" cy="200" r="90" /><circle cx="200" cy="200" r="140" /><circle cx="200" cy="200" r="190" />
        <g><circle className="pt" cx="200" cy="10" r="3" /></g>
        <g className="b"><circle className="pt" cx="60" cy="200" r="2.5" /></g>
      </svg>
      <section className="card authcard" style={{ textAlign: 'center', alignItems: 'center' }}>
        <Brackets />
        <Brand size={14} />
        <span className="st ok" data-testid="signed-out-state" data-state="success">Signed out</span>
        <h1>You are signed out</h1>
        <p className="sub" style={{ font: 'var(--t-body)' }}>This browser no longer holds a session. Your specs and answers are saved; nothing was removed. Sign in again to continue where you left off.</p>
        <a id="go" className="btn primary wide" href="/" data-testid="signed-out-signin" aria-disabled={goDisabled ? 'true' : undefined} onClick={(e) => { if (goDisabled) e.preventDefault(); }}>Sign in again</a>
        <p className="say">Shared computer? Close this tab as well.</p>
      </section>
    </div>
  );
  return (
    <div className="center" data-testid="page-signin" data-state={state}>
      <svg className="orbit" viewBox="0 0 400 400" aria-hidden="true">
        <circle cx="200" cy="200" r="90" /><circle cx="200" cy="200" r="140" /><circle cx="200" cy="200" r="190" />
        <g><circle className="pt" cx="200" cy="10" r="3" /></g>
        <g className="b"><circle className="pt" cx="60" cy="200" r="2.5" /></g>
      </svg>
      <section className="card authcard" aria-labelledby="h">
        <Brackets />
        <Brand size={14} />
        <h1 id="h">Sign in</h1>
        <p id="intro" className="sub" data-testid="signin-intro" hidden={isLink}>This dashboard is for people its owner has added. Sign in with your GitHub account: you go to GitHub (the GitHub app, if you have it) and come straight back. Nothing about your repositories is read.</p>
        <p id="setup" className="note" role="status" data-testid="signin-setup" hidden={!setup}>Nobody has been set up to sign in yet. The person who runs this dashboard has to add people first.</p>
        {/* Spec 013 FR-1285: a plain link, so it works with script off and hands over to the GitHub app on a phone. */}
        <a id="go" className="btn primary wide" href="/auth/github" data-testid="signin-go" aria-disabled={goDisabled ? 'true' : undefined} hidden={isLink} onClick={(e) => { if (goDisabled) e.preventDefault(); }}>Sign in with GitHub</a>
        {/* The device flow stays, for a person who cannot be sent to GitHub from this browser: they type a short code on github.com instead. */}
        <button id="go-code" className="btn wide" type="button" data-testid="signin-go-code" disabled={goDisabled} hidden={isLink} onClick={start}>Use a code instead</button>
        <p id="msg" className={`say ${say.kind}`} role="status" aria-live="polite" data-testid="signin-msg" data-state={say.kind || 'idle'}>{say.text || '\u00a0'}</p>
        <div id="step" className="step" data-testid="signin-step" data-state="code" hidden={!step}>
          <p className="eyebrow">Step 2, after you press the button</p>
          <p className="sub">On github.com, enter this code:</p>
          <div id="code" className="codebox" aria-live="polite" data-testid="signin-code">{step ? step.userCode : ''}</div>
          <div className="note" data-testid="signin-warning">Only enter a code you started here yourself. Never enter a code someone sent you.</div>
          <a id="where" className="btn" href={step ? step.href : 'https://github.com/login/device'} target="_blank" rel="noopener noreferrer" data-testid="signin-where">{step ? step.label : 'github.com/login/device'}</a>
          <p className="say" data-testid="signin-wait" data-state="waiting"><span className="st live">Waiting for GitHub</span></p>
        </div>
        <div id="link" hidden={!(isLink && linkWho)}>
          <p id="linkwho" className="say">{linkWho ? `This link signs you in as ${linkWho}.` : ''}</p>
          <button id="linkgo" className="btn primary wide" type="button" data-testid="signin-link-go" disabled={linkBusy} onClick={useLink}>Sign in</button>
        </div>
      </section>
    </div>
  );
}

export { linkMode };
