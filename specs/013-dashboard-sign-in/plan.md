# Plan: spec 013 sign-in for people outside our network

Status: DRAFT, written with the spec for review. Nothing here is built.

## What changes, in the real files

| Area | Today (read from main, 2026-12-17) | After this spec |
|---|---|---|
| Door check | In `createServer`'s handler (src/dashboard/server.mjs ~380-421): Host check, Origin check, then the token from `x-spec-token`, the cookie `spec_token_<port>` or `?t=` on page routes; 401 otherwise. `hostsOk` and `originsOk` already add the host and origin of `dashboard.public_origin`. | The same three checks, then a fork on which host the request used. Local host: the token code is untouched. Public host: the token is never read; a session is. The fork is one function, `classify(req)`, returning `'local'` or `'public'`, so the rule has one home. |
| Who acts | `human = as \|\| config.human_name` (line 85), used by about ten routes (answer, approve, Done, new spec, stakes, shapes) | each of those routes asks `actor(req)`, which returns the session's person on a public request and `human` on a local one. The routes themselves do not change shape. |
| Token file | `tokenPath`, `dashboardToken` (lines 603-637): outside the repo, no symlink, owned by the user, mode 0600 | unchanged. New state files sit beside it and reuse the same open-and-check code (lifted into `src/auth/statefile.mjs`, with `dashboardToken` calling it, behaviour identical, proven by the existing tests). |
| GitHub | `src/connectors/github-device.mjs` has `startDevice`, `pollDevice`, `githubIdentity` for spec 009's connect | sign-in calls the same three functions; the only new code is the page and the server-side polling, so there is one device-flow implementation, not two. `githubIdentity` already reads `/user`; sign-in keeps the login and numeric id and drops the token. |
| Operator verbs | `spec connect ... reset` in src/discover/spec-cli.mjs is the model (refuses `forcedBy`, `store.assertOwned()`, appends to `connections.log`) | a `spec auth` verb in the same file with `allow`, `remove`, `list`, `sessions`, `revoke`, `link`, `reset`, `status`, written the same way, logging to `auth.log` in the dashboard's state directory |
| Settings | `dashboard` object in src/config/definition.mjs (`port`, `idle_minutes`, `persist_token`, `public_origin`, `status_timeout_ms`, `spec_roots`) | gains `auth: { idle_hours, max_days }`; the schema file and docs/SETTINGS.md are regenerated and the spec 009 drift tests cover them |
| Pages | public (token-free) routes are `app.js`, `mobile.js`, `library.js`, `closed.js`, `connections.js` and the fonts | adds `signin.html` and `signin.js` as public routes, and nothing else; every other route stays behind the door |

New files: `src/auth/statefile.mjs`, `src/auth/access.mjs` (the list, the id binding), `src/auth/sessions.mjs`, `src/auth/signin-github.mjs`, `src/auth/link.mjs`, `src/auth/log.mjs`, `src/dashboard/public/signin.html`, `src/dashboard/public/signin.js`, `docs/SIGN-IN.md`, `docs/LOGIN-PROOF.md`. State files, all in `$XDG_STATE_HOME/spec-dashboard/<id>/` next to `token`: `access.json`, `sessions.json`, `links.json`, `auth.log`.

## The choice: how does an outside person sign in?

The requirement is a real sign-in for people who cannot be on our private network, with a master path for the operator. Five ways to do it were weighed.

| | A. One-time link by email | B. Sign in with GitHub, device flow (recommended) | C. Sign in with GitHub, web flow with a callback | D. Passwords made by the operator | E. Trust an identity header from a proxy |
|---|---|---|---|---|---|
| How it works | person types an address, the tool mails a single-use link, the link makes a session | page shows a code, person types it at github.com/login/device, the tool learns their GitHub login | person is sent to GitHub and back to the dashboard with a code | `spec auth add` makes a name and password, person types them | a proxy (Tailscale Serve, Cloudflare Access) signs the person in and passes their name in a header; the tool believes the header |
| What the team must set up | outgoing mail (SMTP host, user, password) in the environment, a sending domain, and working delivery | nothing new: the GitHub App from spec 009 is already there and already has device flow on | register the dashboard's address as the App's callback; a team that changes address must re-register | nothing, but they must choose and hand out passwords | a proxy product and its policy |
| New secret the tool holds | SMTP credentials | none (no client secret, no key) | a client secret, or PKCE and a fixed callback | password hashes | none, but it trusts the proxy completely |
| Works for a person with no GitHub account | yes | no (the operator link of FR-1268 covers them) | no | yes | depends on the proxy |
| When the third party is down | mail delays can be hours; the person is locked out | GitHub down means sign-in down, covered by the operator link | same | not affected | proxy down means no access |
| Weak spots | links sit in mailboxes and are fetched by mail scanners and link previews (which burn or use them); delivery and spam are the team's problem; an attacker with the mailbox has the person | depends on one company; a person must have a GitHub account; the code step is slightly unusual, though people who have used `gh auth login` know it | a redirect to handle and state to guard; the callback address must be exact | the most code and the most risk: hashing, reset, strength rules, guessing limits; people reuse passwords | one mistake in the proxy's setup (a path it does not cover, a header an attacker can send) lets anyone in as anyone |
| Build size | medium (mail, templates, delivery tests) | small: three functions already exist | medium | large | small, and risky |
| Fits this tool | the existing `notify` email transport shows the pattern but needs real SMTP, which is the barrier | the team has just connected GitHub in step 3 of the guide, so the account and the App exist | fine, but needs more setup than B for no gain | against the "no secret held" line the whole 1.0 takes | good as an extra for teams that already run such a proxy, bad as the only door |

**Recommendation: B**, with the operator link (a small slice of A, without any mail) as the way past a GitHub outage and for a person with no account. B needs no new secret, no mail, no callback and no new account for a team that has already connected GitHub, it gives a real named person, and it reuses code that exists. A is the better answer only if outside people commonly have no GitHub account; in that case A is added later without changing anything here, because the session and the access list do not care how a person was identified. D is rejected on risk and E on trust. This is Eric's question 1.

What B costs, said plainly: sign-in depends on GitHub being up (so FR-1268 exists), a person needs a GitHub account (so FR-1268 exists), and GitHub's login names can be renamed and reassigned (so FR-1257 binds the number, not the name).

## Where the master path is, and why it cannot be switched off

The operator already owns the machine and its state directory. The rule from spec 009 is reused in full: the path in is the one only that account can use, it needs no network, and a file in a pull request cannot disable it.

1. **A local request with the token** (127.0.0.1) is unaffected by any sign-in state: FR-1251, FR-1267. Nothing here reads the access list on that path. If the access list is empty, GitHub is down and `spec.config.json` is broken, `spec dashboard` still opens, because the settings-loader fallback (spec 009 safe mode) already lets it start.
2. **`spec auth reset`** deletes the access list, sessions and links, offline, so a state file nobody can read is never a reason to be locked out.
3. **`spec auth link <name>`** issues a one-use sign-in for a person without GitHub, or while GitHub is down; it is the operator's, refused to an agent.
4. The settings file can make sign-in stricter and cannot weaken it (FR-1271); the one weaker mode is an environment variable the operator sets, so a pull request cannot flip it.

## How the door works, in order

1. Host and Origin checks, unchanged (a public request must carry the public origin's host and origin).
2. `classify(req)`: the host is the public origin's host -> public; otherwise local.
3. Local: the existing token code, byte for byte.
4. Public: read the cookie `__Host-spec_session`, hash it, look it up in `sessions.json`, check idle and absolute expiry, refresh `lastSeen`. Found: the request continues with `req.person` set. Not found: the sign-in page (page request) or 401 (API). The public routes are `signin.html`, `signin.js`, `/api/signin/start`, `/api/signin/poll`, `/signin/link/<code>` (GET shows, POST uses), and the fonts.
5. Every state-changing public request also needs `Origin` equal to the public origin (the check already exists for all state changes) and the session.
6. `actor(req)`: the person's GitHub login on a public request, `human` on a local one.

`/api/signin/start` asks GitHub for a device code through `startDevice` and returns only the user code and verification address to the browser; the device code stays on the server, keyed by a random sign-in id the browser holds in memory. `/api/signin/poll` calls `pollDevice` for that id, so a browser never sees the device code and cannot be used to poll someone else's. On approval: `githubIdentity` gives login and id, the token is dropped, the access list is checked (FR-1256), the id is bound or compared (FR-1257), the session is made (FR-1259), the cookie is set, and the sign-in id is forgotten.

## Sessions and the state files

All four files use one writer: open with `O_NOFOLLOW`, check regular file, owner, mode 0600, write to a temp file in the same directory, rename. This is the code of `dashboardToken` lifted unchanged, so there is one rule for what a state file may be. A file that fails the check stops public requests (FR-1272); it is not repaired.

Concurrency: the dashboard is one process and the operator's `spec auth` is another. Both read-modify-write, so each takes a lock file (`O_EXCL`, the same approach as spec 009's refresh lock) for the few milliseconds of the write. A process that finds the lock waits briefly and re-reads.

`access.json`: `{ people: [{ login, id|null, kind: "github"|"link", addedAt }] }`. `id` is null until the first sign-in. `sessions.json`: `{ sessions: [{ hash, login, id, kind, createdAt, lastSeen }] }` (the hash, never the value). `links.json`: `{ links: [{ hash, name, expiresAt }] }`.

## Why a link needs a button press

Mail and chat programs fetch a link's address to build a preview. A link that signs in on GET is therefore used up, or used, by the scanner before the person clicks. So GET shows "Sign in as <name>" and only a POST (with the page's own Origin) makes the session, and the link is then marked used.

## Assumptions to prove before relying on them (the first tasks do this)

- A GitHub App user token can read `/user` (login, id, name) with no repository installed and no permission granted, and the device flow can be run twice for two different people at once.
- The App's "Enable Device Flow" setting, already needed by spec 009 FR-950, is enough for sign-in too and needs no new App.
- A `__Host-` cookie works through `tailscale serve` and an ordinary https reverse proxy (it needs `Secure`, `Path=/` and no `Domain`). The existing token cookie could not use the prefix because loopback is plain http; the public origin is https by the existing check in `startDashboard`.
- `Referrer-Policy: no-referrer` and `no-store` do not break the existing pages.

## Tests

Stand-in GitHub (the helper that spec 009's tests already run, extended with `/user`), a fake clock for expiry, and the existing dashboard test harness for the door. A "no secrets anywhere" test runs a full sign-in, answer, sign-out and link use, then searches every file in the state directory, the repo and the captured logs and responses for the GitHub token, the device code, the session value and the link. A dashboard-unchanged test runs the existing dashboard suite files with `public_origin` unset and set, and passes with no edit. Every test file carries its `R: FR-12xx` tags so the trace check can see them.

## Order and risk

State files and the shared writer first (it refactors `dashboardToken`, so it goes in alone and green), then sessions, then the GitHub sign-in, then the operator verbs, then the page, then settings and docs, then the acceptance run. The risk is in the door change in `server.mjs`, a file with seven hundred lines and many routes. It is kept small by making `classify` the only fork and by leaving the local branch untouched, and the existing suite is the guard. The second risk is that the acceptance run needs a real second machine and a real https address; if the team cannot supply one, the run is done through a real reverse proxy on a loopback port with a hosts-file name, and says so in docs/LOGIN-PROOF.md.
