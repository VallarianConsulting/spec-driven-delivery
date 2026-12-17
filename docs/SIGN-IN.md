# Signing in to the dashboard from outside

The dashboard has two kinds of address.

- **The local address**, `http://127.0.0.1:<port>`, is what `spec dashboard` opens on your own machine. It is the address with the secret in it (`?t=...`), and it works exactly as it always did. Nothing on this page changes it, and nothing here can turn it off.
- **A public address**, the https address you put in front of the dashboard so other people can reach it from their own computers. That address never accepts the secret in the link. People **sign in** as themselves, and what they answer is recorded under their own name.

If you use the tool alone on your own computer, you can stop reading: there is nothing to set up.

## Turn it on

1. Put an https front on the dashboard (for example `tailscale serve`, or any reverse proxy) that passes the original `Host` header through to the dashboard. This is the one thing the dashboard cannot check for you: a proxy that rewrites the `Host` header makes every request look local.
2. Tell the dashboard its public address, `dashboard.public_origin`, in `spec.config.json`:

        { "dashboard": { "public_origin": "https://spec.example.com" } }

3. Add the people who may sign in, by their GitHub name:

        spec auth allow their-github-name

4. Start the dashboard as usual (`spec dashboard --as "Your Name"`). If nobody is on the list yet, it says so and tells you the command above.

Signing in uses the GitHub App you connected for `spec connect github` (it must have "Enable Device Flow" turned on; see docs/CONNECT-GITHUB.md). It asks GitHub for nothing but who the person is.

## What a person sees

They open your public address and choose **Sign in with GitHub**. The page shows a short code and the address `github.com/login/device`. They type the code there and the page carries on by itself. The dashboard keeps no GitHub secret, and the person is sent nowhere.

The sign-in is tied to the browser that started it. When a person presses the button, the dashboard also sets a short-lived cookie in that browser (a binding cookie, good for 15 minutes), and only that browser can finish the sign-in. So a code that was sent to someone else cannot be used by whoever sent it: they would have to be in the same browser. The page says so in one line, and you should tell people the same: only enter a code you started here yourself, and never one that someone sent you.

An unsigned person sees one of three things:

- **The sign-in page**, when they have no session. That is the normal first sight.
- **"You are not on the list of people who may sign in here. Ask ... to add you."**, when GitHub says who they are and they are not on your list. They get no session. The sentence says who to ask (your `human_name` if you set one) and nothing more.
- **"Nobody has been set up to sign in yet."**, when your list is empty. Nobody can sign in until you add someone.

If GitHub cannot be reached the page says exactly that, and the person can try again. It never says "not allowed" for that.

The first time a person signs in, the dashboard remembers their GitHub number as well as their name. If the same name later comes from a different GitHub account (a name that has been given to someone else), the sign-in is refused and the page says you must remove the person and add them again.

## Add and remove people

    spec auth allow their-github-name
    spec auth remove their-github-name
    spec auth list

`remove` also signs the person out everywhere, at once. Only these commands change the list: no setting, no page of the dashboard and no connected agent can add or remove a person, because a pull request can edit the settings file and an agent can call the connector. An agent is refused every `spec auth` command.

## End a session

    spec auth sessions
    spec auth revoke their-github-name

`sessions` shows each person, when they signed in and when they were last active; it never shows a session itself. `revoke` signs a person out everywhere but keeps them on the list. A person can also press **Sign out** on the dashboard.

A session ends by itself after 8 hours without use, and after 7 days whatever happens. You can change both in `spec.config.json`:

    { "dashboard": { "auth": { "idle_hours": 8, "max_days": 7 } } }

`idle_hours` is 1 to 24, `max_days` is 1 to 30. Stopping the dashboard when it is idle does not sign anyone out. There is one kind of person: everyone on the list can do what you can do in the dashboard, including approving. Choose the list with that in mind.

## When GitHub is down, or someone has no GitHub account

    spec auth link "Their Name"

This prints a link that works once and for 15 minutes. Send it to them yourself. Opening the link shows who it signs in as and a button; nothing happens until they press the button, so a chat or mail program that previews links cannot use it up. The session it makes carries the name you gave, marked "(by link)".

## When you are locked out

You are never locked out of your own machine.

1. **Open the dashboard on this machine** with `spec dashboard`. The local address works whatever the state of sign-in, GitHub or the list. If your settings file is broken, `SPEC_SAFE_MODE=1 spec dashboard` starts it anyway.
2. **If the sign-in files themselves are damaged** (the dashboard says a file is wrong and the public side is closed), run:

        spec auth reset

   It deletes the list, every session and every pending link on this machine, works offline, and tells you the next command (`spec auth allow ...`). Local requests keep working while a file is damaged, and the dashboard never falls back to the secret in the link on the public address.

`spec auth status` says whether a public address is set, how many people are on the list and how many sessions are open.

## Where the records are

The sign-in files sit next to the dashboard's token, outside your repository: `$XDG_STATE_HOME/spec-dashboard/<id>/` (`~/.local/state` if unset), readable by you alone. They hold the list (`access.json`), the sessions as hashes (`sessions.json`) and the pending links as hashes (`links.json`). `auth.log` in the same folder gets one line for each sign-in, refusal, sign-out, link used, session that ended, and each `spec auth` command you ran (with your operating-system user). It never holds a code, a link, a token or a session.

## One setting that is weaker, and why it exists

On a private network where the dashboard link is already the control (a tailnet of your own people), set `SPEC_DASHBOARD_PUBLIC_TOKEN=1` in the environment of the dashboard. Then the secret link is accepted on the public address as before. It prints a warning when it starts and writes a line to `auth.log`. It is an environment variable and not a setting on purpose: a pull request can change a settings file, and nothing in a settings file can make the dashboard less strict.
