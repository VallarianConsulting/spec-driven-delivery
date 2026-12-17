# Connecting GitHub

`spec connect github` connects this install to GitHub as one GitHub App that Vallarian publishes and owns. You register nothing. The tool uses GitHub's device flow, so it holds no client secret and no private key and needs no callback address: it shows a short code, you type it at github.com/login/device, and you are connected. The App's public client id ships in the tool (a team that prefers its own App can set `connectors.github.client_id` in `spec.config.json`).

The connection is read only. It reads a repo's files, pull requests and issues so an agent's answer can cite code that is not on disk, and so `spec tickets --link` can attach pull requests to tickets. It writes nothing to GitHub: no comments, labels, issues or statuses. The CI issue sync in `src/sync` keeps using the Actions `GITHUB_TOKEN` and is not part of this.

## Why a GitHub App and not an OAuth app

- **Per-repository install, chosen by an owner.** An OAuth app asks for a wide scope over everything you can reach. A GitHub App is installed on named repositories by an organization owner, and a token can read only what the person and the installation can both read.
- **Read only permissions.** The App asks for Metadata, Contents, Pull requests and Issues, each read only (see `kit/templates/github-app-manifest.json`; a test fails if it ever asks for a write permission).
- **Tokens that expire.** A user token lasts eight hours and comes with a refresh token that lasts six months. A stolen token is short lived.
- **An install the owner can see and remove.** The installation is listed in the organization's settings, and an owner removes it in one click.

## A private repo

A private repo is read only when the App is installed on it and you can see it. Otherwise the tool refuses, names the repo, and says an organization owner has to add it to the App's installation (organization Settings, GitHub Apps, Installed GitHub Apps, Configure, Repository access). The tool touches no repo that is not listed in `evidence_repos` or `tracker.repo`.

## Seeing and removing the access

- `spec connect status` shows whether it is connected or needs reconnect, which account or organization the App is installed on, who connected and when, the granted permissions and when the access expires. Nothing secret is shown. The dashboard's Connections view shows the same.
- `spec connect revoke github` deletes the stored copy. GitHub only lets the App itself (with a client secret, which this tool never holds) revoke a user token over the API, so the tool says so and tells you where to remove the authorization by hand: github.com, Settings, Applications, Authorized GitHub Apps, Revoke. An organization owner removes the installation under organization Settings, GitHub Apps.
- `spec connect reset github` deletes the stored copy on this machine only. It works with no network and with a broken `spec.config.json`.

## Where the tokens are kept

The same encrypted store as the Linear connection (see CONNECT-LINEAR.md): outside the repo, AES-256-GCM, mode 0600, never in a log, a report, an error or a page.

## Vallarian's one-time setup (not a team's job)

Create the App from `kit/templates/github-app-manifest.json`, then in the App's settings turn on **Enable Device Flow** and opt in to **User-to-server token expiration**. Put the App's client id in `src/connectors/constants.mjs`. The client id is public; there is nothing secret to ship.
