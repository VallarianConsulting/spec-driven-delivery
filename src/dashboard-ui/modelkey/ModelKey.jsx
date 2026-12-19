// Spec 014, ported to React (spec 017): the model-key field of the Connections view. It is served to the LOCAL dashboard only (the public
// listener answers 404 to this file), and it is write-only: the page can save, replace and remove a key and is shown only its last four
// characters, never the key. Same requests as the script it replaces: GET /api/model-key, POST /api/model-key, POST /api/model-key/remove.
// The ids and classes are the page's contract with its tests: [data-model-key], .state, .name, [role=status], dl.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Brackets } from '../shared/Brackets.jsx';

const NAME_STYLE = { font: '600 18px var(--sans)', margin: 0 }; // the reference's connection-card title, so .name matches across the view
const DL_STYLE = { margin: '4px 0 0', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 18px', font: 'var(--t-small)' };

const call = async (path, body) => {
  const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch { /* none */ }
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
};

export function ModelKey() {
  const [s, setS] = useState(null); // the saved state from the server: { saved, last4, label, provider, name, unreadable, note }
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState('saved'); // 'saved' | 'form'
  const [provider, setProvider] = useState('openrouter');
  const [prev, setPrev] = useState(null); // the saved provider/name, prefilled when Replace is pressed
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState({ text: '', bad: false });
  const nameRef = useRef(null);
  const keyRef = useRef(null);

  useEffect(() => {
    call('/api/model-key').then((j) => { setS(j); setProvider(j.provider === 'anthropic' ? 'anthropic' : 'openrouter'); }).catch(() => setFailed(true));
  }, []);

  const save = async () => {
    setBusy(true); setSay({ text: 'Saving…', bad: false });
    try {
      const v = keyRef.current.value;
      keyRef.current.value = ''; // the field is cleared after every save, as the page always said it would be
      const next = await call('/api/model-key', { provider, key: v, name: provider === 'openrouter' && nameRef.current ? nameRef.current.value : undefined });
      setS(next); setMode('saved'); setSay({ text: '', bad: false });
    } catch (e) { setSay({ text: e.message, bad: true }); }
    setBusy(false);
  };

  const remove = async () => {
    setBusy(true);
    try { const next = await call('/api/model-key/remove', {}); setS(next); setMode('saved'); setSay({ text: '', bad: false }); } catch (e) { setSay({ text: e.message, bad: true }); }
    setBusy(false);
  };

  if (failed) return (
    <section className="card" data-model-key="">
      <Brackets />
      <div className="hd"><h2 className="name" style={NAME_STYLE}>Model key</h2></div>
      <p className="note">The model key could not be read.</p>
    </section>
  );
  if (!s) return (
    <section className="card" data-model-key="">
      <Brackets />
      <div className="hd"><h2 className="name" style={NAME_STYLE}>Model key</h2></div>
    </section>
  );

  const saved = s.saved && mode === 'saved';
  const stateCls = s.saved ? (saved ? 'st ok' : 'st') : (s.unreadable ? 'st bad' : 'st');
  const stateText = s.saved ? (s.last4 ? `Model key saved (ends …${s.last4})` : 'Model key saved') : (s.unreadable ? 'Saved key cannot be read' : 'No model key saved');

  return (
    <section className="card" data-model-key="">
      <Brackets />
      <div className="hd"><h2 className="name" style={NAME_STYLE}>Model key</h2><span className={`state ${stateCls}`}>{stateText}</span></div>
      {saved ? (
        <>
          <dl style={DL_STYLE}>
            <dt>Provider</dt><dd>{s.label || s.provider}</dd>
            {s.name ? <><dt>Model</dt><dd>{s.name}</dd></> : null}
          </dl>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
            <button type="button" className="btn" onClick={() => { setPrev(s); setProvider(s.provider === 'anthropic' ? 'anthropic' : 'openrouter'); setMode('form'); }}>Replace</button>
            <button type="button" className="btn" disabled={busy} onClick={remove}>Remove</button>
          </div>
          <p className={`say ${say.bad ? 'bad' : ''}`} role="status" aria-live="polite" style={{ marginTop: '12px' }}>{say.text || 'Used by every command and by this dashboard, unless an environment key is set, which wins. The key is never shown again.'}</p>
        </>
      ) : (
        <>
          <div className="field" style={{ marginTop: '12px' }}>
            <label htmlFor="modelkey-provider">Provider</label>
            <select id="modelkey-provider" className="input" aria-label="Provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="openrouter">OpenRouter</option>
              <option value="anthropic">Anthropic</option>
            </select>
          </div>
          <div className="field" style={{ marginTop: '12px' }}>
            <label htmlFor="modelkey-model">Model name, as OpenRouter lists it</label>
            <input id="modelkey-model" ref={nameRef} className="input" type="text" placeholder="Model name, as OpenRouter lists it" autoComplete="off" spellCheck={false} aria-label="Model name" defaultValue={prev?.name || ''} hidden={provider !== 'openrouter'} />
          </div>
          <div className="field" style={{ marginTop: '12px' }}>
            <label htmlFor="modelkey-key">Key (write-only)</label>
            <div className="key">
              <input id="modelkey-key" ref={keyRef} className="input" type="password" placeholder="Paste a key" autoComplete="off" spellCheck={false} aria-label="Key" />
              <button type="button" className="btn primary" disabled={busy} onClick={save}>Save</button>
            </div>
          </div>
          <p className={`say ${say.bad ? 'bad' : ''}`} role="status" aria-live="polite" style={{ marginTop: '12px' }}>{say.text || (s.unreadable ? s.note : 'Paste a key to use a model without setting an environment variable. It is stored encrypted on this machine and never shown again.')}</p>
        </>
      )}
    </section>
  );
}

// The React connections page draws #conn after its first view arrives: wait for it (a few seconds) before mounting, like the bar before the slot.
const waitHost = () => new Promise((ok) => {
  const host = document.getElementById('conn');
  if (host) { ok(host); return; }
  const mo = new MutationObserver(() => { const h = document.getElementById('conn'); if (h) { mo.disconnect(); ok(h); } });
  mo.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => { mo.disconnect(); ok(document.getElementById('conn')); }, 10000);
});

export function mountModelKey() {
  waitHost().then((host) => {
    if (!host) return;
    const wrap = document.createElement('div');
    wrap.style.display = 'contents';
    host.append(wrap);
    createRoot(wrap).render(<ModelKey />);
  });
}