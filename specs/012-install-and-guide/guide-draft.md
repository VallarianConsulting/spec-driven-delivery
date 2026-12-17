# Draft text for docs/GUIDE.md (spec 012, FR-1219 to FR-1222)

This is the starting text for task T-1230, kept beside the spec so a reviewer can judge the tone and length now. It is not the guide: the guide is `docs/GUIDE.md`, written only after the commands it names exist, and the sign-in section depends on spec 013. Everything below the line is the draft.

---

# Spec tool: from install to your first tickets

This takes about 30 minutes. You will install the tool, open it, connect your Linear and GitHub, describe one piece of work, and push its tickets into an epic you already have.

**You need:** Node 20 or newer, git, a Linear workspace where you can add an app, and a GitHub repo you can read.

## 1. Install

In your project folder, run:

    npx --yes github:VallarianConsulting/spec-driven-delivery install

It checks your Node and git, adds the tool to your project, writes a settings file and this guide, and lists what to do next. If something is wrong it says what and gives the one fix, and it changes nothing.

- "Node is too old": install the current long-term release from nodejs.org, then run it again.
- "This folder is not a git repo": run `git init`, then run it again.
- "npm could not reach the network": check your connection or proxy, then run it again.

To check your setup later, run `node scripts/spec.mjs doctor`. To remove everything the install added, run `node scripts/spec.mjs uninstall`. It keeps your specs and anything you changed.

## 2. Sign in

On your own computer there is nothing to sign in to. Run:

    node scripts/spec.mjs dashboard --as "Your Name"

Your browser opens the dashboard. If other people will use it from their own computers, set it up once on the shared machine, and add each person by their GitHub name:

    node scripts/spec.mjs auth allow their-github-name

They open the address, choose "Sign in with GitHub", type the short code GitHub shows them, and they are in. To lock someone out, run `node scripts/spec.mjs auth remove their-github-name`.

## 3. Connect Linear and GitHub

    node scripts/spec.mjs connect linear
    node scripts/spec.mjs connect github

Each one opens a page where you approve a small set of permissions, then comes back here. Linear asks to read your workspace and create tickets as you. GitHub is read only. Then pick your team, and the epic your tickets should go under. Details: docs/CONNECT-LINEAR.md and docs/CONNECT-GITHUB.md. To see or remove what you connected, run `node scripts/spec.mjs connect status` or `connect revoke linear`.

## 4. Run one spec

    node scripts/spec.mjs start "a short description of what you want built"

Open the dashboard and answer the questions one at a time. The written spec grows as you answer. When it reads right, press Done. The tool drafts the plan. Nothing is built from a spec until a person has approved it.

## 5. Push tickets into an epic you already have

Find the epic's ticket id (for example ENG-123). Then:

    node scripts/spec.mjs tickets --push --epic-parent ENG-123

Each task becomes a ticket under that epic, made as you and ending with a line saying the Spec tool made it. Run it again and it creates nothing twice. To use a Linear Project instead of a parent ticket, use `--epic-project` with the project id.

## If you get stuck

Every setting is explained in docs/SETTINGS.md. If something about your connection is wrong, `node scripts/spec.mjs connect reset all` clears it on your machine and works with no network.
