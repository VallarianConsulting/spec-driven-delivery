# Login proof

Spec 013, FR-1278: from a second machine outside the dashboard's own network, over its https address, a person who did not write the tool signs in as a person on the list, answers a question and sees it recorded under that person, is refused as a person not on the list, signs out, is signed in by a link while GitHub is unreachable, and loses access when the operator removes the person; and the operator gets in locally throughout. The run is recorded here verbatim.

The steps, in order: the person (1) signs in as a person on the list; (2) answers a question and sees it recorded under that person; (3) is refused as a person not on the list; (4) signs out; (5) is signed in by a link while GitHub is unreachable; (6) loses access when the operator removes the person. Throughout, the operator gets in locally.

## Real run: pending

The real run has not been done. It needs:

- a second machine on another network than the one the dashboard runs on, with an ordinary browser;
- an https address for the dashboard with a real certificate (for example `tailscale serve`, or a reverse proxy that passes the original `Host` header through), set as `dashboard.public_origin`;
- the real GitHub App with "Enable Device Flow" turned on, and its client id in the tool (the shipped one is Vallarian's App, registered 2026-12-19, no longer a placeholder, and a team can use its own through `connectors.github.client_id`);
- two real GitHub accounts, one on the list and one not, and a third person with no GitHub account for the link;
- a person who did not write the tool, on that second machine, with the operator watching `auth.log`.

When it is done, record here, verbatim and in order: each `spec auth` command and its exact output, what the person saw at each step, the cookie as the browser shows it, the lines `auth.log` gained, and every place they stopped or asked a question. Each place they stopped is fixed in the page or in docs/SIGN-IN.md before the spec is closed.

### Assumptions the real run must settle

- A GitHub App user token can read `/user` with no repository installed and no permission granted, and the device flow can run for two different people at once (the stand-in allows both; GitHub has not been asked).
- The App's "Enable Device Flow" setting, already needed by `spec connect github`, is enough for sign-in too and needs no new App.
- The `__Host-` cookie works through the proxy the team really uses. The stand-in run below proves it in a real browser through a real TLS front on a loopback port; a real proxy (`tailscale serve`) is the part still to prove. A proxy that rewrites the `Host` header would make every request look local: docs/SIGN-IN.md says so.
- A real mail or chat program that previews links does not use up a link (the page only shows the name until the button is pressed; the stand-in tries a link preview user agent, not a real program).

## Stand-in run (not the acceptance)

The same steps against a stand-in GitHub, in a real Chromium, over https through a real TLS front on a loopback port (a self-signed certificate made by openssl, the address `box.tailnet.ts.net` mapped to the loopback address for the browser): `test/auth-acceptance.test.mjs`. It proves the tool's side of the flow: the page, the cookie as a browser stores it, who the answer is recorded under, the refusal, the sign-out, the link with GitHub down, the end of access at once, and that the operator's local door works throughout. It does not prove that real GitHub, a real certificate, a real proxy or a second machine behave the same; that is what the real run is for.

```
$ spec auth allow ada
Added ada to the list. They sign in with their GitHub account at https://box.tailnet.ts.net:<port>.
[exit 0]
$ spec auth allow bob
Added bob to the list. They sign in with their GitHub account at https://box.tailnet.ts.net:<port>.
[exit 0]
operator, on this machine, with two people on the list: GET /api/view with the token -> 200
ada, in a browser on another machine: opens https://box.tailnet.ts.net:<port>/ -> the page "Sign in" with the button "Sign in with GitHub", address https://box.tailnet.ts.net:<port>/
ada, in a browser on another machine: presses it -> the code WDJB-MJHT and the address <github>/login/device
(at github.com, ada types the code and approves)
ada, in a browser on another machine: the page carries on by itself -> "Speckter · Home", "Signed in as Ada Lovelace (ada)", address https://box.tailnet.ts.net:<port>/
ada, in a browser on another machine: cookie __Host-spec_session: Secure=true HttpOnly=true SameSite=Strict Path=/, script can read it: false
operator, on this machine, while ada is signed in: GET /api/view with the token -> 200
ada, in a browser on another machine: answers the first question -> 200; the spec records: by human, name ada, display Ada Lovelace
mallory, in a browser on another machine: signs in with GitHub as mallory -> "You are not on the list of people who may sign in here. Ask Erin to add you."; cookie: none
operator, on this machine, after a stranger was refused: GET /api/view with the token -> 200
ada, in a browser on another machine: presses Sign out -> "Sign in"; cookie: none
visitor, in a browser on another machine: presses Sign in with GitHub while GitHub is unreachable -> "GitHub could not be reached just now, so you were not signed in. Try again in a moment."
$ spec auth link Visitor Vi
Sign-in link for Visitor Vi (it works once and for 15 minutes):
https://box.tailnet.ts.net:<port>/signin/link/<43 characters>
Send it to them yourself. Opening it shows their name and a button; nothing happens until they press the button, so a chat or mail program that previews the link does not use it up.
[exit 0]
visitor, in a browser on another machine: opens the link (it only looks) -> "This link signs you in as Visitor Vi."; cookie: none
visitor, in a browser on another machine: presses the button -> "Signed in as Visitor Vi (by link)"
operator, on this machine, while GitHub is unreachable: GET /api/view with the token -> 200
ada, in a browser on another machine: signs in again
$ spec auth remove ada
Removed ada from the list and ended 1 open session: they are signed out on their next request.
[exit 0]
ada, in a browser on another machine: next request after the operator removed her -> /api/view 401; the page now is "Sign in"
operator, on this machine, at the end: GET /api/view with the token -> 200
$ spec auth list
bob  (has not signed in yet; added <date>)
[exit 0]
```
