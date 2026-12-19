# Tasks: spec 013 sign-in

## Lane 0: this spec

- [x] T-1250 (FR-1277) write the spec, plan and tasks and put them up for review; no code under the spec's paths until a person writes the APPROVED line: specs/013-dashboard-sign-in/spec.md, specs/013-dashboard-sign-in/plan.md, specs/013-dashboard-sign-in/tasks.md; test/pack/hook.test.mjs (the approval hook, spec 004), red first.

## Lane A: state files and the door

- [x] T-1251 (FR-1261, FR-1272) the one state-file writer (no symlink, owner, mode 0600, atomic, lock) lifted from `dashboardToken`, which calls it with behaviour unchanged, and the refusal of a damaged file: src/auth/statefile.mjs, src/dashboard/server.mjs; test/auth-statefile.test.mjs, test/dashboard-on-demand.test.mjs (unchanged), red first.
- [x] T-1252 (FR-1250, FR-1251, FR-1252) `classify`: a public request never reads the token and gets the sign-in page or 401, a local request is byte for byte as before, and with no `public_origin` no auth route exists: src/dashboard/server.mjs; test/auth-door.test.mjs, test/dashboard.test.mjs and test/dashboard-public-origin.test.mjs (unchanged), red first.

## Lane B: the list and sessions

- [x] T-1253 (FR-1256, FR-1257, FR-1265) the access list, the id binding on first sign-in, the refusal of a changed id, and no route, setting or tool that edits the list: src/auth/access.mjs; test/auth-access.test.mjs, red first.
- [x] T-1254 (FR-1259, FR-1260, FR-1261, FR-1264) sessions: random value stored as a hash, the cookie flags, idle and absolute expiry on a fake clock, survival of a dashboard restart, and the cache and referrer headers: src/auth/sessions.mjs, src/dashboard/server.mjs; test/auth-sessions.test.mjs, red first.
- [x] T-1255 (FR-1262) the actor: a public request records a person's login in every route that uses `human`, a local request still records `--as`, and the request body cannot set it: src/dashboard/server.mjs; test/auth-actor.test.mjs, red first.

## Lane C: sign in with GitHub

- [x] T-1256 (FR-1253, FR-1254, FR-1255, FR-1258) the device-flow sign-in: start and poll routes with the device code kept on the server, the client id of spec 009's App, no scope, the token dropped after `/user`, and GitHub-unreachable worded as such: src/auth/signin-github.mjs, src/connectors/github-device.mjs (read only), src/dashboard/server.mjs; test/auth-signin-github.test.mjs, red first.
- [x] T-1257 (FR-1274) the throttle on new codes, the polling interval and code lifetime, and the "wait" message: src/auth/signin-github.mjs; test/auth-throttle.test.mjs, red first.
- [x] T-1258 (FR-1263) sign out and the end of a session by `remove`, `revoke` and `reset`, with the next request getting the sign-in page: src/auth/sessions.mjs, src/dashboard/server.mjs; test/auth-signout.test.mjs, red first.

## Lane D: the operator

- [x] T-1259 (FR-1265, FR-1266, FR-1269, FR-1270) the `spec auth` verb: allow, remove, list, sessions, revoke, status, the log line for each, and the refusal to an agent and through the connector: src/discover/spec-cli.mjs, src/auth/log.mjs; test/auth-cli.test.mjs, red first.
- [x] T-1260 (FR-1267, FR-1273) `spec auth reset` offline, a local request that still gets in with broken settings, no network and an empty list, and the empty-list start message: src/discover/spec-cli.mjs, src/dashboard/server.mjs; test/auth-operator.test.mjs, red first.
- [x] T-1261 (FR-1268) the operator link: 15 minutes, single use, stored as a hash, GET shows and POST signs in, a fetch does not use it up, and the session is marked as made by link: src/auth/link.mjs, src/dashboard/server.mjs, src/discover/spec-cli.mjs; test/auth-link.test.mjs, red first.
- [x] T-1262 (FR-1271) the stricter-only rule: no setting weakens the door, and `SPEC_DASHBOARD_PUBLIC_TOKEN=1` is the one weaker mode, with its start warning and log line: src/dashboard/server.mjs, src/auth/log.mjs; test/auth-weaker-mode.test.mjs, red first.

## Lane E: the page, settings, documents, acceptance

- [x] T-1263 (FR-1250, FR-1256, FR-1258, FR-1273) the sign-in page: the code, the address, waiting, not-on-the-list, GitHub-unreachable and nobody-set-up states, no token anywhere in the address: src/dashboard/public/signin.html, src/dashboard/public/signin.js; test/auth-signin-page.test.mjs, red first.
- [x] T-1264 (FR-1275) the settings keys `dashboard.auth.idle_hours` and `max_days` in the one definition, the regenerated schema and SETTINGS.md, and no key that turns sign-in off or adds a person: src/config/definition.mjs, spec.config.schema.json, docs/SETTINGS.md; test/config-schema.test.mjs, test/auth-settings.test.mjs, red first.
- [x] T-1265 (FR-1255, FR-1269) the no-secrets-anywhere test: a full sign-in, answer, sign-out and link use, then a search of the repo, the state directory, the log and every response for the GitHub token, device code, session value and link: src/auth/; test/auth-no-secrets.test.mjs, red first.
- [x] T-1266 (FR-1276) docs/SIGN-IN.md for the operator and the README's "Who is acting" and password-link text: docs/SIGN-IN.md, README.md; test/auth-docs.test.mjs (every command in the page exists), red first.
- [x] T-1267 (FR-1278) the acceptance run from a second machine over https, recorded verbatim, with a stand-in replay of the same steps: docs/LOGIN-PROOF.md; test/auth-acceptance.test.mjs, red first.

## Lane F: sign in by the web redirect (amended 2026-12-19)

- [x] T-1273 (FR-1279, FR-1280, FR-1281, FR-1282, FR-1283, FR-1284, FR-1285) the web-redirect sign-in for the public origin: `/auth/github` and `/auth/github/callback` with a hashed one-use state and PKCE, the session cookie as SameSite=Lax, the secret from `SPEC_GITHUB_CLIENT_SECRET` only, the sign-in button as a plain link, the device flow kept beside it: src/auth/signin-web.mjs, src/auth/door.mjs, src/auth/signin-github.mjs (`admit` shared), src/auth/sessions.mjs, src/dashboard-ui/signin/Signin.jsx, docs/SIGN-IN.md; test/auth-signin-web.test.mjs, test/auth-signin-web-browser.test.mjs, red first.
