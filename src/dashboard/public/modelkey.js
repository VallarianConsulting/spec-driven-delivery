// Spec 014: the model-key field of the Connections view. It is served to the LOCAL dashboard only (the public listener answers 404 to this file), and it is
// write-only: the page can save, replace and remove a key and is shown only its last four characters, never the key.
(() => {
  'use strict';
  const host = document.getElementById('conn');
  if (!host) return;
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k)); return e; };
  const call = async (path, body) => {
    const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch { /* none */ }
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  const card = el('section', 'card'); card.setAttribute('data-model-key', '');
  host.append(card);
  const ctl = 'min-height:44px;border-radius:10px;border:1px solid var(--bd);background:var(--bg);color:var(--tx);font:500 14px Inter,system-ui,sans-serif;padding:0 12px;max-width:100%';
  const btn = (label, onclick, primary) => { const b = el('button', '', label); b.type = 'button'; b.style.cssText = `${ctl};cursor:pointer;${primary ? 'background:var(--ok);color:#0b1a10;border-color:var(--ok);font-weight:600' : ''}`; b.addEventListener('click', onclick); return b; };
  const note = el('div', 'note'); note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
  const say = (t, bad) => { note.textContent = t; note.style.color = bad ? 'var(--amb)' : ''; };

  function form(prev) {
    const provider = el('select'); provider.style.cssText = ctl; provider.setAttribute('aria-label', 'Provider');
    for (const [v, l] of [['openrouter', 'OpenRouter'], ['anthropic', 'Anthropic']]) { const o = el('option', '', l); o.value = v; provider.append(o); }
    if (prev && prev.provider) provider.value = prev.provider;
    const name = el('input'); name.type = 'text'; name.placeholder = 'Model name, as OpenRouter lists it'; name.autocomplete = 'off'; name.spellcheck = false; name.style.cssText = ctl; name.setAttribute('aria-label', 'Model name');
    if (prev && prev.name) name.value = prev.name;
    const key = el('input'); key.type = 'password'; key.placeholder = 'Paste the key'; key.autocomplete = 'off'; key.spellcheck = false; key.style.cssText = ctl; key.setAttribute('aria-label', 'Key');
    const sync = () => { name.hidden = provider.value !== 'openrouter'; name.placeholder = 'Model name, as OpenRouter lists it'; };
    provider.addEventListener('change', sync); sync();
    const save = btn('Save', async () => {
      save.disabled = true; say('Saving…');
      try { const v = key.value; key.value = ''; show(await call('/api/model-key', { provider: provider.value, key: v, name: provider.value === 'openrouter' ? name.value : undefined })); } catch (e) { say(e.message, true); save.disabled = false; }
    }, true);
    const row = el('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center';
    row.append(provider, name, key, save);
    return row;
  }

  function show(s) {
    card.replaceChildren(el('div', 'name', 'Model key'));
    if (s.saved) {
      const state = el('div', 'state connected', (s.last4 ? `Model key saved (ends …${s.last4})` : 'Model key saved'));
      const rep = btn('Replace', () => { body.replaceChildren(form(s)); rep.hidden = true; });
      const rem = btn('Remove', async () => { rem.disabled = true; try { show(await call('/api/model-key/remove', {})); } catch (e) { say(e.message, true); rem.disabled = false; } });
      const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:8px';
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'; row.append(rep, rem);
      card.append(state, el('dl', '', el('dt', '', 'Provider'), el('dd', '', s.label || s.provider), s.name ? el('dt', '', 'Model') : null, s.name ? el('dd', '', s.name) : null), row, body, note);
      say('Used by every command and by this dashboard, unless an environment key is set, which wins. The key is never shown again.');
    } else {
      card.append(el('div', 'state', s.unreadable ? 'Saved key cannot be read' : 'No model key saved'), form(null), note);
      say(s.unreadable ? `${s.note}` : 'Paste a key to use a model without setting an environment variable. It is stored encrypted on this machine and never shown again.', !!s.unreadable);
    }
  }
  call('/api/model-key').then(show).catch(() => { card.replaceChildren(el('div', 'name', 'Model key'), el('div', 'note', 'The model key could not be read.')); });
})();
