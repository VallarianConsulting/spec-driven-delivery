# Connecting Linear

`spec connect linear` connects this install to your Linear workspace through the one OAuth application Vallarian publishes and owns. You register nothing and you paste no key. The tool holds only the application's public client id (PKCE, no client secret is used or shipped); a team that prefers its own application can set `connectors.linear.client_id` in `spec.config.json`.

## What it asks for

Exactly two permissions, and no others:

- `read`: read the workspace, its teams, projects and issues, so you can pick where tickets go and the tool can check an epic exists.
- `issues:create`: create and update issues and their attachments. Nothing wider: no `write`, no `admin`, no label or comment scope.

Tickets are created as you (the person who connected), never as a separate bot, and every ticket ends with the visible line "via Spec tool" and the spec's name so a reader can tell the tool made it.

## How to connect

1. Run `spec connect linear` in the repo. It prints an address and opens it.
2. Linear shows its authorize page. Approve both permissions.
3. The browser is sent back to a page on this machine (127.0.0.1, one fixed port, open for ten minutes at most, closed after the first valid answer). The tool refuses an answer whose state, host or path does not match.
4. The tool shows the workspace name and lets you pick a team, then optionally a project of that team, then optionally an existing epic. It saves your choice in `spec.config.json` under `tracker`.

If the port is busy the connect says so; stop what holds it and run the command again.

## Workspace admin approval

Linear decides who may approve a published application for a workspace. Where a workspace limits who can add applications, a workspace admin has to approve the application once; the person connecting sees Linear's own message and nothing here can skip it. Plain members can usually authorize an application for themselves. (Vallarian confirms the exact rule against its published application; see docs/CONNECTORS-PROOF.md.)

## Seeing and removing the access

- `spec connect status` shows, for each connection: connected or needs reconnect, the workspace, who connected it and when, the granted permissions and when the access expires. It shows nothing secret. The dashboard's Connections view shows the same.
- `spec connect revoke linear` tells Linear to revoke the tokens and deletes the stored copy, even when Linear cannot be reached.
- By hand in Linear: **Settings, Account, Authorized applications** (or **Settings, Security & access**), find the application, and choose Revoke.
- `spec connect reset linear` deletes only the stored copy on this machine. It works with no network and with a broken `spec.config.json`.

## Where the tokens are kept

Outside the repo, under `$XDG_STATE_HOME/spec-connectors/<install id>/` (`~/.local/state/...` by default), encrypted with AES-256-GCM, written atomically with mode 0600 in a folder of mode 0700. The key is `SPEC_CONNECTOR_KEY` when you set it, otherwise a key file next to the ciphertext made at first connect. The key file protects against the repo, logs, backups and other accounts; it does not protect against a program running as you. For more, set `SPEC_CONNECTOR_KEY` from a secret manager. A token is never written to the repo, `state.json`, a report, a ticket file, a log, an error message, a dashboard page or an MCP result.

Linear refresh tokens last 30 days from each refresh, so an install unused for a month needs `spec connect linear` again.
