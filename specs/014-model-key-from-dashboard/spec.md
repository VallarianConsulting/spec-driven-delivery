---
paths:
  - src/dashboard/
  - src/connectors/
  - src/discover/model.mjs
  - src/discover/spec-cli.mjs
  - docs/GUIDE.md
  - docs/SETTINGS.md
  - README.md
---
# Spec: Model key from the dashboard

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-17 on Eric's request 00:05Z
Stakes: internal (it stores a credential for a paid service on the machine that runs the tool, and adds the first request of the dashboard that writes one)
Ticket: child of the 1.0 epic (VAL-1456); follows spec 013 (sign-in) and the guide's model-key step (spec 012)

## Why

A team that wants the tool's model steps has to put a key in the environment before the dashboard starts: `export SPEC_OPENROUTER_KEY=...` and `export SPEC_KEY_HOSTS=openrouter.ai`, then edit `spec.config.json` (docs/GUIDE.md, section 4). Eric's request (00:05Z): "You could also just add a field in the dash to add the key and save it." Read from the code on main (fa62e66):

- `resolveModel` (src/discover/model.mjs) takes a key only from the environment: the variable `api_key_env` names (it must start with `SPEC_`), or `ANTHROPIC_API_KEY`. Nothing is read from the connections store.
- The connections store (src/connectors/store.mjs) already keeps credentials the right way: one AES-256-GCM file per connection, a key file, mode 0600 in a 0700 folder outside the repo, no symlinks, a lost key is one message naming the reset command. It knows two services, `linear` and `github`.
- The dashboard has no route that writes a credential, on purpose: spec 009 FR-924 says the dashboard "shall have no request or tool that returns, exports, connects, revokes or resets a credential", and its Connections view is read only.

## Goal

A person at the dashboard on their own machine picks OpenRouter or Anthropic, pastes a key, and saves it. From then on every command and the running dashboard use it, with no environment variable and no edit of `spec.config.json`. The key can be replaced or removed from the same place. It is never shown again, never written to a settings file, a log, a response or an error.

## Words used here

"The local dashboard" means the loopback-only listener of the dashboard (spec 013 FR-1250: with a public origin set the dashboard has a second, public-facing listener; without one there is one listener, which is the local one). "The public listener" means the other one. "The model key" means the one stored record of FR-1302. "The environment key" means the key a variable gives: the one `model.api_key_env` names, or `ANTHROPIC_API_KEY`.

## Requirements

- **FR-1300**: The field, and every request behind it, shall exist only on the local dashboard. The public listener shall never serve the page script, answer a request for the key, or accept one, in any mode (signed in, no session, or the operator's weaker token mode), and shall answer every such request with 404; the local dashboard's Connections view shall be the only place the field appears.
- **FR-1301**: Setting and removing the model key shall be POST requests only, with `content-type: application/json`, the dashboard token (header or cookie, as every request of the local dashboard), and an `Origin` equal to the local dashboard's own origin; a GET, a request without the token, or a request from another origin shall change nothing.
- **FR-1302**: The system shall store the model key in the existing encrypted connections store as one record holding the provider and the key (and the model name, when the person gave one), under the same protections as the other connections (AES-256-GCM, mode 0600 in a 0700 folder, no symlinks, atomic write); it shall never write the key to `spec.config.json`, a log, a response, an error message, the repo or the state folder of the dashboard's sign-in.
- **FR-1303**: The field shall be write-only. Once a key is saved the page shall show "Model key saved (ends ...xxxx)" with only its last four characters, the provider, and the buttons Replace and Remove; no request shall return the key or any other part of it, and a key shorter than twelve characters shall be refused rather than shown by its last four.
- **FR-1304**: The system shall support two providers, `openrouter` and `anthropic`. Choosing OpenRouter shall fill, without any setting in `spec.config.json`, the `openai-compatible` provider, the base address `https://openrouter.ai/api/v1` and the OpenRouter reasoning parameter, and the page shall ask for the model name as OpenRouter lists it; choosing Anthropic shall use the Anthropic provider with Fable unless a model name is given. A key stored for OpenRouter shall be sent only to `openrouter.ai`, over https, and a key for Anthropic only to the Anthropic API.
- **FR-1305**: Where an environment key is set for the model in use, the system shall use it and not the stored key, and `spec doctor` shall say in one line which key a model step uses (the environment variable, by its name; the saved key, by its provider and last four; or none) and shall never print a key.
- **FR-1306**: Every command that uses a model, and the dashboard, shall use the stored key when no environment key is set, and a key saved or removed from the dashboard shall take effect in the running dashboard at once, without a restart.
- **FR-1307**: The Remove button shall delete the stored record and nothing else; `spec connect reset all` shall delete it with the other connections (it lives under the same key); `spec connect status` shall not list it and the Connections view shall list it only as the model key's own line.
- **FR-1308**: The field shall look like the rest of the Connections view: its cards, tokens and fonts, with no new design language, and shall be usable on a phone-width screen (a control at least 44 px tall).
- **FR-1309**: This spec amends spec 009 FR-924 by reference and nothing else of it: the dashboard may have the requests of FR-1301 for the model key on the local dashboard. FR-924 otherwise stands in full: no request or tool of the dashboard or the MCP connector returns, exports, connects, revokes or resets a Linear or GitHub credential, and the MCP connector has no tool for the model key at all.
- **FR-1310**: The delivery shall go in the order the store, the use of the key, the dashboard requests, the page, the sweep for secrets, the documents, each task proven red first, and no file under this spec's paths shall change until the APPROVED line is written, which the approval hook (spec 004) enforces.

## Done when (prove each one red first)

- On the public listener every request for the key, signed in or not and in the weaker mode too, is a 404; on the local one a set, a replace and a remove work with the token and the right Origin and do nothing without them (FR-1300, FR-1301).
- A key saved from the page is in the encrypted store and nowhere else, and a search of the repo, the state folders, the logs, every response and every message finds none of it (FR-1302, FR-1303).
- With the key saved and no environment key, a model step of the running dashboard reaches the stand-in OpenRouter server at `/api/v1/chat/completions` with that key as the bearer, and with the environment variable set the environment key is the one sent (FR-1304 to FR-1306).
- After Remove the next model step has no key, and `spec doctor` says so (FR-1305, FR-1307).

## Not in this spec

- Other providers, a key per role, or a key for Linear or GitHub (those stay as spec 009 made them).
- Showing, copying or exporting a saved key.
- Putting the field on the public address, however signed in: a person on the public address does not set the machine's paid key.
