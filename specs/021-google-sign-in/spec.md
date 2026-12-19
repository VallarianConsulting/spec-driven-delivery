---
paths:
  - src/auth/
  - src/connectors/constants.mjs
  - src/dashboard/server.mjs
  - src/dashboard-ui/signin/
  - src/discover/spec-cli.mjs
  - test/
  - docs/
---
# Spec: Sign in with Google, alongside GitHub

Status: DRAFT (not approved; nothing under these paths changes for this spec until an APPROVED line is written)
Stakes: sensitive (it adds a second way into the public dashboard)
Ticket: child of the 1.0 epic (VAL-1456); after spec 013 (sign-in) and spec 017 (React pages)

## Why

Kira-prime, 2026-12-19 (Eric told): Speckter's next connectors are Google sign-in, then Linear, then Slack notifications. Many teams that would use Speckter have Google accounts and not every person has GitHub. Today the public dashboard offers exactly one way in (spec 013 FR-1253: GitHub's device flow).

## What is true today (read from spec/015-017-front-end, 2026-12-19)

- `src/auth/signin-github.mjs` runs GitHub's device flow: the page shows a code and github.com/login/device, the server polls, reads the login and numeric id once, makes a session and discards the token. The poll is bound to the browser that started it by a `__Host-spec_signin` cookie (audit M2).
- `src/auth/access.mjs` holds the access list: entries `{ login, id, kind: 'github' }`, changed only by `spec auth allow|remove|list` (FR-1265).
- Google supports the same device flow for sign-in: `POST https://oauth2.googleapis.com/device/code` with `scope=openid email profile`, then poll `https://oauth2.googleapis.com/token` with `grant_type=urn:ietf:params:oauth:grant-type:device_code`. Unlike GitHub, the token poll needs the client's secret (Google's "TV and limited input" client type) [developers.google.com/identity/protocols/oauth2/limited-input-device, developers.google.com/identity/gsi/web/guides/devices]. The answer carries an ID token whose `email`, `email_verified` and `sub` (stable account id) say who signed in.

## Goal

The public sign-in page offers "Sign in with GitHub" and "Sign in with Google" side by side. A person on the access list as a Google address signs in with a short code at google.com/device exactly as GitHub people do today. Nothing about GitHub sign-in, the local token path or the operator's way in changes.

## Requirements

- **FR-2100**: Where a Google client is configured (FR-2102), the public sign-in page shall offer "Sign in with Google" beside "Sign in with GitHub", in the approved sign-in look (spec 017), using the device flow: the page shows Google's code and verification address, the person enters it there, and the page continues. Where no Google client is configured, the page shall look and behave exactly as today.
- **FR-2101**: The system shall ask Google for exactly the scopes `openid email` and no others, and a test shall fail if the requested scope list changes.
- **FR-2102**: The Google client id is public and shall be read from `connectors.google.client_id`; the client secret shall be read only from the environment variable `SPEC_GOOGLE_CLIENT_SECRET` on the server, shall never be accepted in `spec.config.json` (FR-904 already refuses secret-shaped keys), and shall never reach the browser, a log, an error, a cookie or an MCP result.
- **FR-2103**: When Google says the person approved, the system shall read the ID token once, verify its signature against Google's published keys and its `iss`, `aud` (our client id) and `exp`, require `email_verified` to be true, build a session from the verified email and `sub`, and discard every Google token at once.
- **FR-2104**: The access list shall accept Google entries: `spec auth allow google:<email>` adds `{ kind: 'google', email, sub: null }`; `spec auth remove google:<email>` and `spec auth list` work the same way as for GitHub. A plain login with no prefix stays a GitHub login, so every existing command and test is unchanged.
- **FR-2105**: The system shall let a person in through Google only if their verified email is on the list as a Google entry (case-insensitive), shall record the `sub` the first time and refuse a later sign-in with the same email and a different `sub`, with the same operator message as FR-1257, and for anyone else shall create no session and show the one neutral sentence of FR-1256.
- **FR-2106**: A Google sign-in shall be bound to the browser that started it with the same short-lived `__Host-` cookie and hash as the GitHub device flow (audit M2), and its device code shall stay on the server.
- **FR-2107**: If Google cannot be reached, is rate-limiting, or the code expired or was denied, the system shall say which in plain words, keep the page working for a second try, create no session, and never call it "not allowed".
- **FR-2108**: Sessions from Google shall follow FR-1259 to FR-1264 unchanged, and the person's actions shall be recorded under their Google email and display name.
- **FR-2109**: The delivery shall be proven red first: the scope pin, a forged or expired ID token refused, `email_verified=false` refused, an address not on the list refused, a changed `sub` refused, the secret absent from every response and log line (planted-value search, as FR-922), no Google button when no client is configured, and the GitHub sign-in tests passing unchanged.

## Done when

- On the demo (speckter.vallarianai.com), a Google address on the list signs in with a code at google.com/device and lands on the home; one not on the list is refused with the neutral sentence; GitHub sign-in still works.
- Every FR-2109 test was red before the build and is green after; the full suite passes.

## Open question (for Kira-prime, product owner)

1. **Device flow with a server-held secret (recommended) or a redirect web flow?** The device flow keeps the exact GitHub experience and needs no callback address, but Google requires the client secret on the server (FR-2102). A redirect flow ("Sign in" sends the person to Google and back to `/auth/google/callback`) also needs the secret and adds a callback route to the public listener. Recommended: device flow.

## Needs a person (outside login, through Kira-prime)

- Create a Google Cloud OAuth client of type "TVs and Limited Input devices" named "Speckter by Vallarian", consent screen scopes `openid` and `email`. Done = the client id (public, goes in config) and the secret (vault, then the demo's environment).

## Not in this spec

- Microsoft, Jira, GitLab (later, per Kira-prime).
- Google Workspace domain-wide allow ("everyone @company.com"); each person is listed one by one, as for GitHub.
