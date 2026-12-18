# Plan: spec 014 model key from the dashboard

## What changes, in the real files

| Area | Today (fa62e66) | After this spec |
|---|---|---|
| Store | `ConnectionStore` writes only `linear` and `github`; `SERVICES` also drives status, reset and remove | a third stored record, `model`, written by the same `write` (same cipher, files, key); `SERVICES` is left as it is so `connect status` and the Connections rows are unchanged; `remove`, `exists` and `removeAll` know the record |
| Resolving the model | `resolveModel` reads the key from the environment only | takes an optional `stored` record; with no environment key it builds the OpenRouter or Anthropic model from it; an environment key wins |
| Dashboard | no route writes a credential; one model value fixed at start | `GET /api/model-key` (status only), `POST /api/model-key`, `POST /api/model-key/remove`, and the script `/modelkey.js`, all on the local listener only; the model is rebuilt after a save or a remove |
| Page | Connections view: read only | the same view gets one more card from `modelkey.js`, injected into the page only on the local listener |
| `spec doctor` | seven checks and the record | one more line: which key a model step uses |

New files: `src/connectors/model-key.mjs` (the record, the last four, the provider table), `src/dashboard/public/modelkey.js`, `test/model-key-*.test.mjs`.

## Decisions

- **The record lives in the connections store, not a new file.** It already has the encryption, the modes, the symlink refusal and the "lost key" message; a second implementation would be a second thing to audit. It is not in `SERVICES` because that list means "a connection to a service with a workspace" and drives the status text.
- **Two listeners decide who can reach it.** Spec 013 gave the dashboard a loopback-only listener for the token; the routes are added there and the public handler answers 404 before the door, so no mode reaches them.
- **Write-only by construction.** The only read route returns `{ saved, provider, last4, name }`; there is no route that can return the value, and a test lists every route.
- **An environment key wins** because it is the stricter, explicit choice of the person who started the process and it was the only way before; the stored key is the convenience.
- **The running dashboard rebuilds its model** with the same `resolveModel` after a save or remove, so there is one rule for what a model step uses.

## Order and risk

Store, then resolution, then routes, then the page, then the sweep, then the documents. The risk is the amendment of FR-924: the existing test that pins the Connections page ("no form, no POST") stays true of `connections.html` and `connections.js`, which are not changed; the new field is a separate script on the local listener. The second risk is a key in a log or an error: every message the new code makes is built from the provider and the last four only, and the sweep test of spec 013 is extended to search for this key.
