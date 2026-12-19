---
paths:
  - src/dashboard/
  - src/auth/
  - src/config/
  - src/discover/spec-cli.mjs
  - spec.config.schema.json
  - docs/SETTINGS.md
  - docs/SIGN-IN.md
  - docs/LOGIN-PROOF.md
  - README.md
---
# Spec: Sign-in for people outside our network, replacing the token in the URL

Status: APPROVED
Amended 2026-12-19 (Kira-prime): the hosted (public-origin) dashboard signs in with GitHub through the standard web redirect (FR-1279 to FR-1285), not the device flow. Reason, measured by Eric on his phone: the device flow sent him to github.com in the browser instead of the GitHub app, and after "you're all set" the dashboard asked him to sign in again. FR-1253 (one method, no client secret, no callback) and FR-1259 (SameSite=Strict) are superseded for the public origin and left below, struck through, so the change is visible. The device flow stays for the local CLI (spec 009 `spec connect github`) and as a secondary "Use a code instead" button on the sign-in page. Ticket T-1273.
APPROVED: Kira-prime (product owner) 2026-12-17, on Eric's go for the recommended picks ("Got it. Sounds good.", 22:27Z). Not yet decided by Eric: publishing to npm (012-1) and naming the outside team lead (012-3); both are needed before the acceptance run, not before the build.
Stakes: internal (it decides who can answer questions and approve a spec on a team's tool, and who can reach it from outside)
Ticket: child of the 1.0 epic (VAL-1456); siblings are spec 009 (connectors), spec 011 (epic attachment) and spec 012 (install and guide)

## Why

The 1.0 epic is done when "a team that isn't us installs it from the guide, signs in, ...". "Signs in" has no meaning today. Read from the code on main (2026-12-17):

- **The only credential is a token in the address.** `startDashboard` (src/dashboard/server.mjs) makes one random token per start, or keeps one in `$XDG_STATE_HOME/spec-dashboard/<id>/token` when `dashboard.persist_token` is set (`tokenPath`, `dashboardToken`). A page is opened with `?t=<token>`, which the server swaps for a cookie (`spec_token_<port>`); the API takes the header `x-spec-token` or that cookie. The printed URL is `http://127.0.0.1:<port>/?t=<token>`. The README says "Treat the URL like a password and do not paste it where an agent can read it."
- **A password in an address leaks.** It lands in browser history, in the proxy's access log, in a chat message when one person sends the link to another, and in a screenshot. Nothing expires it except a restart or `--rotate-token`.
- **There is one secret for everyone and no identity.** Anyone holding the link is the same person: the dashboard answers as whoever started it (`human = as || config.human_name`, line 85; "identity comes from the server, never from the request", line 5). Two people on a team who both open the link are recorded as one name. Letting one person go means rotating the token for everybody.
- **Reaching it from outside is a workaround.** For a phone or a colleague, the README sends you to a private https proxy such as `tailscale serve` and `dashboard.public_origin`. That works for us because our people are on our tailnet; a team that is not us has no tailnet of ours, and putting a long-lived password link on a public address is exactly what the sign-in is for.
- **The operator story must stay.** Spec 009 set the house rule: every lock keeps a master path that needs no network, no working connection and no valid settings file (its FR-960 to FR-962). A sign-in that locks the person who runs the machine out of their own tool would break that rule.

## Goal

A person outside our network opens a team's dashboard at its https address, signs in as themselves, and is recorded as themselves for what they answer. The operator decides who may sign in, can end any session at once, and can always get in from the machine itself, whatever state sign-in, GitHub or the settings file is in. A person using the tool alone on their own computer sees no change at all.

## Words used here

"Local request" means a request that arrives on the dashboard's own address (`127.0.0.1` or `localhost`, on its port), the way a person launching `spec dashboard` reaches it. "Public request" means one that arrives with the Host and Origin of `dashboard.public_origin`. "The operator" means whoever owns the operating-system account that owns the dashboard's state directory, `$XDG_STATE_HOME/spec-dashboard/<id>/` (the same directory the persisted token already uses). "The access list" means the people allowed to sign in. "A session" means one signed-in browser.

## What stays the same (local, single-user use)

These are requirements in their own right (FR-1251, FR-1252) and are stated here so a reader can see the cost of this spec to a person who never leaves their laptop: it is none.

- `spec dashboard --as "<name>"` opens `http://127.0.0.1:<port>/?t=<token>` and works with no sign-in, no GitHub, no access list and no setting.
- `dashboard.persist_token`, `--rotate-token`, systemd socket activation (spec 005, FR-735), `idle_minutes` and a fixed `port` behave as they do.
- On a local request the cookie, the `?t=` swap, the Host and Origin checks and `x-spec-token` behave exactly as they do.
- Answers made on a local request are recorded under `--as` or `human_name`, as now.

## Requirements: who gets in and how

- **FR-1250**: When a request reaches the dashboard as a public request, the system shall require a valid session and shall not accept the token on it, in the address, in `x-spec-token` or in the cookie; a page request without a session shall get the sign-in page and an API request without one shall get 401, and neither shall reveal whether a path exists.
- **FR-1251**: The system shall leave local requests exactly as they are: the token in `?t=`, the header, the cookie, `dashboard.persist_token`, `--rotate-token`, socket activation and the Host and Origin checks, and the existing dashboard tests shall pass unchanged.
- **FR-1252**: Where `dashboard.public_origin` is not set, the system shall behave exactly as it does today, with no sign-in page, no auth routes and no access list read.
- **FR-1253**: ~~The system shall offer one sign-in method on the public origin: "Sign in with GitHub" using GitHub's device flow, in which the page shows a short code and the address `github.com/login/device`, the person types the code there, and the page then continues; the dashboard holds no client secret, needs no callback address and sends the person nowhere.~~ **Superseded 2026-12-19 (Kira-prime) by FR-1279 to FR-1285 for the public origin.** The device flow remains the way `spec connect github` signs in (spec 009) and a secondary button on the page.
- **FR-1254**: The system shall use the public client id of the one GitHub App that spec 009 FR-950 already ships (or `connectors.github.client_id` where a team has its own), shall ask for no permission beyond reading who the person is, and a test shall fail if the sign-in request names any scope or permission.
- **FR-1255**: When GitHub says the person has approved, the system shall read their GitHub login and numeric id once, build a session from them, and discard the GitHub token at once: it shall never be stored, logged, put in a cookie, sent to the browser or placed in an error.
- **FR-1256**: The system shall let a person sign in only if their GitHub login is on the access list; for anyone else it shall create no session and say, in one neutral sentence, that they are not on the list and who to ask (the operator's `human_name` when set), without saying whether the account exists on the list under another form.
- **FR-1257**: The system shall record a person's numeric GitHub id the first time they sign in and refuse a later sign-in in which the login is the same but the id is different (a GitHub account name that has been given to someone else), saying that the operator must remove and add the person again.
- **FR-1258**: If GitHub cannot be reached or answers an error during sign-in, then the system shall say that GitHub could not be reached, shall not describe it as "not allowed", shall keep the sign-in page working for a second try, and shall not create a session.

## Requirements: sessions and who is acting

- **FR-1259**: ~~The system shall make a session from 32 random bytes, keep only its SHA-256 on the server, and set it as the cookie `__Host-spec_session` with `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/`, and shall put no session value in any address.~~ **Superseded 2026-12-19 (Kira-prime) by FR-1281**: the rest of this requirement (32 random bytes, only the SHA-256 kept, `__Host-spec_session`, `Secure`, `HttpOnly`, `Path=/`, no session value in any address) stands; only `SameSite=Strict` changes.
- **FR-1260**: A session shall end after `dashboard.auth.idle_hours` (default 8) without a request, and after `dashboard.auth.max_days` (default 7) in any case; an ended session shall be removed from the server and its cookie refused.
- **FR-1261**: The system shall keep sessions in a file in the state directory with the protections the persisted token already has (opened without following symlinks, a regular file owned by the current user, mode exactly 0600, written atomically), so that the dashboard stopping when idle (`idle_minutes`) does not sign people out, and a file that fails those checks shall be refused and never repaired silently.
- **FR-1262**: On a public request, the system shall record every answer, approval, Done press and new spec as the signed-in person (`by: human`, under their GitHub login, with their display name when GitHub gave one), never as `--as` or `human_name`, and the identity shall come from the session and never from the request body, as it does today.
- **FR-1263**: The system shall end a session at once when the person presses Sign out (`POST /api/signout`), when the operator runs `spec auth revoke <login>` or `spec auth remove <login>`, or when the operator runs `spec auth reset`; a request made with that session after that shall get the sign-in page.
- **FR-1264**: On a public request, every response that carries or follows a session shall send `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and every request that changes state shall need the session cookie and an `Origin` equal to the public origin, in addition to the existing Host and Origin checks.

## Requirements: the operator's controls, and the way in that is never locked

- **FR-1265**: The system shall keep the access list in a file in the state directory under the same protections as FR-1261, and the commands `spec auth allow <github-login>`, `spec auth remove <github-login>` and `spec auth list` shall be the only way to change or read it; no setting in `spec.config.json`, no dashboard request and no MCP tool shall add, remove or return an entry, because a pull request can edit the settings file and a connected agent can call the connector.
- **FR-1266**: The command `spec auth sessions` shall list each session's person, when it began and when it was last used, and never a session value; `spec auth status` shall say whether a public origin is set, how many people are on the list and how many sessions are open.
- **FR-1267**: The system shall give the operator a path in that needs no network, no GitHub, no access list and no valid `spec.config.json`: a local request with the token, as in FR-1251, shall always work and shall not be switchable off by any setting; and `spec auth reset` shall delete the access list, every session and every pending link on this machine, run offline, and tell the operator the next command (`spec auth allow`).
- **FR-1268**: The command `spec auth link <name>` shall print a single-use sign-in link for a named person who has no GitHub account or while GitHub is down; the link shall expire after 15 minutes, shall be stored only as a SHA-256, and when opened shall show a page that says who it signs in as and needs a button press (a POST) to create the session, so that a mail or chat program that fetches links to preview them cannot use it up or sign anyone in; the session it makes shall carry the given name and be marked as made by link.
- **FR-1269**: Each of `spec auth allow`, `remove`, `reset`, `link` and each sign-in, refusal, sign-out, link use and session expiry shall append one line to `auth.log` in the state directory with the time and, for operator commands, the operating-system user, never a session value, code, link or token.
- **FR-1270**: The system shall refuse every `spec auth` verb that changes anything when it is reached through the MCP connector or as an agent (`forcedBy`), shall refuse `spec dashboard` to an agent as it does today, and shall make sign-in impossible without a person typing a code at GitHub or pressing a button on a link the operator issued.
- **FR-1271**: The repo may make the dashboard stricter and never looser: no key of `spec.config.json` shall let a public request in without a session. The one weaker mode, for a private network where the token is already the control (our tailnet), shall be switched on only by the environment variable `SPEC_DASHBOARD_PUBLIC_TOKEN=1` set by the operator, shall print a warning at start naming what it allows, and shall be logged to `auth.log`.
- **FR-1272**: If a file of the sign-in state (access list, sessions, links) fails the protections of FR-1261, then the system shall serve no public request, say which file and which fix (`spec auth reset`), keep local requests working, and shall never fall back to the token on the public origin.
- **FR-1273**: While `dashboard.public_origin` is set and the access list is empty, the system shall print at start how to add the first person (`spec auth allow <github-login>`), serve the sign-in page with a line saying nobody has been set up, and let no one in.
- **FR-1274**: The system shall throttle the sign-in page: at most five new codes a minute for the whole dashboard, GitHub's polling interval respected, and a code shall be usable for the time GitHub gives and no longer; a throttled request shall say to wait, not fail silently.

## Requirements: sign in by the web redirect (amended 2026-12-19, Kira-prime)

- **FR-1279**: Where `dashboard.public_origin` is set, `GET /auth/github` on the public listener shall make a random `state` (32 bytes) and a PKCE verifier (32 bytes), keep only the SHA-256 of each on the server for ten minutes, bind them to the browser with the cookie `__Host-spec_oauth` (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=600`), and answer 302 to `https://github.com/login/oauth/authorize` with `client_id`, the exact `redirect_uri` `<public_origin>/auth/github/callback`, `state`, `code_challenge` and `code_challenge_method=S256`, and no `scope`. The route shall not exist on the local listener.
- **FR-1280**: `GET /auth/github/callback` shall require that `state` equals the one in this browser's `__Host-spec_oauth` cookie and is one the server issued, unexpired and unused; the state shall be spent by the first try, so a reuse is refused, as are a wrong, missing or expired state and a cookie from another start. It shall then exchange the code on the server (with the client secret and the PKCE verifier), read the person's login and numeric id from `/user`, apply FR-1256 and FR-1257 with the same sentences, discard the GitHub token at once (FR-1255), create the session and answer 302 to `/home`. On an error or a refusal at GitHub (`error=access_denied`), on an invalid state, or when GitHub cannot be reached, it shall show the sign-in page with one plain sentence (FR-1258 for unreachable) and never a raw error, a GitHub error body or an address with the code in it.
- **FR-1281**: The session cookie shall keep `__Host-`, `Secure`, `HttpOnly` and `Path=/` and shall be `SameSite=Lax`. Lax is needed because the browser returns from GitHub (or from a link in another app) by a cross-site navigation, and a browser withholds a Strict cookie for the whole redirect chain of such a navigation, so the person would reach `/home` with no session. Lax adds no request-forgery hole: a browser still withholds it on every cross-site POST and sub-request, and FR-1264's rule that a state-changing request needs an `Origin` equal to the public origin stays; a test shall show a cross-site POST that carries the cookie is refused.
- **FR-1282**: The web sign-in shall let a person in only by the access list and the id pin of FR-1256 and FR-1257, through the same code as the device flow, and shall start nothing while the list is empty (FR-1273).
- **FR-1283**: The client secret shall be read only from the environment variable `SPEC_GITHUB_CLIENT_SECRET` (never from `spec.config.json`, FR-904) and shall appear in no response, log line, error, page, cookie, state file or MCP result; a test shall plant a value and search for it everywhere. If the variable is missing, or the client id is still the shipped placeholder, `/auth/github` shall say that sign-in is not set up on this dashboard and shall never redirect.
- **FR-1284**: Local requests, the token (FR-1251, FR-1267) and the device flow of `spec connect github` shall be unchanged; the web sign-in routes shall answer a local request as any unknown path.
- **FR-1285**: On the public origin the sign-in page's main button shall be a plain link to `/auth/github`, so it works with script off and lets a phone hand over to the GitHub app, at least 44 px tall on a 390 px wide screen; the device flow stays beside it as a secondary button, "Use a code instead".

## Requirements: settings, documents and proof

- **FR-1275**: The new keys `dashboard.auth.idle_hours` (default 8, at least 1, at most 24) and `dashboard.auth.max_days` (default 7, at least 1, at most 30) shall be added to the one settings definition so that `spec.config.schema.json` and `docs/SETTINGS.md` are regenerated and the spec 009 drift tests pass, and no key shall exist for turning sign-in off or for adding a person.
- **FR-1276**: The system shall ship `docs/SIGN-IN.md`, an operator's page in plain words: how to turn it on (`dashboard.public_origin`, `spec auth allow`), how to add and remove a person, how to end a session, what to do when GitHub is down (`spec auth link`), what to do when locked out (a local request, then `spec auth reset`), and what the three states of an unsigned person look like; and the README's "Who is acting" and "Treat the URL like a password" text shall say that a public address needs sign-in and a local address is unchanged.
- **FR-1277**: The delivery shall go in the order state files, sessions, GitHub sign-in, the operator's commands, the page, acceptance, each task proven red first, and no file under this spec's paths shall change until a person writes the APPROVED line, which the approval hook (spec 004) enforces.
- **FR-1278**: From a second machine outside the dashboard's own network, over the https address, the run shall sign in as a person on the list, answer a question and see it recorded under that person, be refused as a person not on the list, sign out, be signed in by a link while GitHub is unreachable, and lose access when the operator removes the person; and the operator shall get in locally throughout. The run shall be recorded verbatim in `docs/LOGIN-PROOF.md`.

## Done when (prove each one red first)

- Amended 2026-12-19: one redirect to GitHub and back lands on /home signed in and a reload stays signed in; a bad, missing, reused, expired or foreign state is refused; a refusal at GitHub shows a plain sentence; the secret is found nowhere; a cross-site POST with the cookie is refused; the local listener is unchanged (FR-1279 to FR-1285).

- A public request with a valid token and no session gets the sign-in page, and an API call gets 401 (FR-1250).
- Every local-request behaviour is unchanged and the existing dashboard tests pass without edits (FR-1251, FR-1252).
- A listed person signs in through a stand-in GitHub, gets the `__Host-spec_session` cookie with the flags of FR-1259, and an answer is recorded under their login, not `--as` (FR-1255, FR-1259, FR-1262).
- A person not on the list gets no session and a neutral message; a changed numeric id is refused (FR-1256, FR-1257).
- GitHub unreachable says so and does not say "not allowed" (FR-1258).
- Idle and absolute expiry end a session; a dashboard restart does not (FR-1260, FR-1261).
- Sign out, `spec auth remove` and `spec auth reset` each end the session at once (FR-1263, FR-1267).
- No token, GitHub token, code, session value or link appears in any file, log, response or error after a full sign-in and sign-out; a search for each finds none (FR-1255, FR-1269).
- The access list cannot be changed by settings, by the dashboard or by the connector (FR-1265, FR-1270).
- A link cannot be used up by a GET, expires in 15 minutes and is single use (FR-1268).
- With broken settings, no network and an empty list, a local request still gets in (FR-1267).
- A damaged state file closes the public side and leaves the local side working (FR-1272).

## Open questions for Eric

1. **Which sign-in method?** The plan compares five and recommends sign-in with GitHub through the device flow, with an operator-issued link as the break-glass path (this spec's FR-1253 and FR-1268). Reasons in short: the team has already connected GitHub for spec 009, so no new account, no new secret and no mail server; the identity is a real person the team already knows by name; and it needs no callback address. Sign-in by emailed link is the runner-up and would be the answer if you expect users with no GitHub account; it is left out because it makes every team run an outgoing mail service. Please confirm or change before approval, because FR-1253 to FR-1258 follow from it.
2. **One role or more?** As written, everyone on the list can do what the local person can, including pressing Done and approving. Recommendation: one role for 1.0, with the operator choosing the list carefully, and a viewer/answerer/approver split in a later spec once a real team asks for it.
3. **Do we keep our own tailnet on the token?** FR-1271 keeps `SPEC_DASHBOARD_PUBLIC_TOKEN=1` so our own phones keep working unchanged. Recommendation: keep it for 1.0, then remove it once we sign in ourselves and the acceptance run is in; the removal is one task.
4. **Session lifetimes.** 8 hours idle and 7 days at most are my choices. Recommendation: keep them; they are settings, so a team can change them without a new spec.

## Not in this spec

- Email or password sign-in, other identity providers, single sign-on and two-factor (the plan explains why each is left out).
- Roles beyond one (question 2).
- Changing what a local request does, including taking the token out of the local address after it is swapped for the cookie. It would change the behaviour that FR-1251 pins, so it belongs in its own spec.
- Hosting the dashboard for a team. The tool still runs on a machine the team owns; this spec only decides who may reach it.
- Anything under spec 009: how GitHub and Linear connect, and where connection tokens live, are unchanged.
