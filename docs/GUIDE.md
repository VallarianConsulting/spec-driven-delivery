# From install to your first tickets

This takes about 30 minutes. You will install the tool, connect your Linear and GitHub, describe one piece of work, and push its tickets into an epic you already have.

**You need:** Node 20 or newer, git, a Linear workspace where you can add an app, and a GitHub repo you can read.

## 1. Install

In your project folder (it must be a git repo with a package.json), run:

    npx --yes github:VallarianConsulting/spec-driven-delivery install

You should see a line starting `ok` for each check, then the files it wrote, then a list of next steps. It adds the tool to your project, writes a settings file and this guide, and changes nothing outside the folder.

If something is wrong it says what, why, and the one fix, and it changes nothing. The three common ones:

- Node is too old: install the current long-term release from nodejs.org, then run it again.
- This folder is not inside a git repository: run `git init`, then run it again.
- npm could not reach the network: check your connection or proxy, then run it again.

To check your setup later, run:

    node scripts/spec.mjs doctor

To take everything the install added back out, run the line below. It keeps your specs and every file you changed.

    node scripts/spec.mjs uninstall

## 2. Sign in

On your own computer there is nothing to sign in to: step 4 opens the dashboard for you.

If other people will use it from their own computers, put it behind an https address (docs/SIGN-IN.md explains how), then add each person by their GitHub name:

    node scripts/spec.mjs auth allow their-github-name

They open the address, choose "Sign in with GitHub", type the short code GitHub shows them, and they are in. You should see their name beside what they answer. If they are not let in, check the spelling of their GitHub name with `node scripts/spec.mjs auth list`. To lock someone out, run `node scripts/spec.mjs auth remove their-github-name`.

## 3. Connect Linear and GitHub

    node scripts/spec.mjs connect linear
    node scripts/spec.mjs connect github

Each one opens a page where you approve a small set of permissions, then comes back here. Linear asks to read your workspace and create tickets as you. GitHub is read only. After Linear, pick your team and the epic your tickets should go under.

You should see "Connected" and the name of your workspace or account. Check any time with:

    node scripts/spec.mjs connect status

If a page does not open, copy the address the command printed into your browser. If it says the connection needs renewing, run the same command again. The details are in docs/CONNECT-LINEAR.md and docs/CONNECT-GITHUB.md. To remove a connection, run `node scripts/spec.mjs connect revoke linear` (or `github`); if that cannot reach the network, `node scripts/spec.mjs connect reset all` clears it on your machine.

## 4. Run one spec

**Use your own model key (OpenRouter or Anthropic).** The tool works with no model, but a model writes the questions and the diagram for you. The easy way: open the dashboard's Connections page on your own computer, choose the provider, paste the key and press Save (it is kept encrypted on this machine and never shown again). Or from your shell, for OpenRouter, put this in `spec.config.json` (use the model's name as OpenRouter lists it), then set the key and the one host it may go to in your shell:

    {"model":{"provider":"openai-compatible","base_url":"https://openrouter.ai/api/v1","name":"<model>","api_key_env":"SPEC_OPENROUTER_KEY","reasoning_param":"openrouter"}}
    export SPEC_OPENROUTER_KEY=your-key
    export SPEC_KEY_HOSTS=openrouter.ai

The key variable's name must start with `SPEC_`, and the key only goes to a host you list yourself. For Anthropic, leave `model` out and run `export ANTHROPIC_API_KEY=your-key`. Keys never go in `spec.config.json`.

    node scripts/spec.mjs start "a short description of what you want built"
    node scripts/spec.mjs dashboard --as "Your Name"

You should see a line saying the spec started, and your browser should open the dashboard. If no browser opens, use the address the second command printed. Answer the questions one at a time. The written spec grows as you answer. When it reads right, press Done. The tool drafts the plan. Nothing is built from a spec until a person has approved it.

If the idea has a new screen, you are asked how rich it should be: Clean, Graphical (the usual choice) or Immersive. Your pick sets the front end in the plan and in every ticket of that screen.

If it says a model step was skipped because no model is configured, that is fine: you can still answer every question by hand. Every setting is explained in docs/SETTINGS.md.

## 5. Push tickets into an epic you already have

Find the epic's ticket id (for example ENG-123). Then:

    node scripts/spec.mjs tickets --push --epic-parent ENG-123

You should see a line saying how many tickets were attached to that epic, and no new epic. Each task becomes a ticket under it, made as you and ending with a line saying the Spec tool made it. Run it again and it creates nothing twice. To use a Linear Project instead of a parent ticket, use `--epic-project` with the project id.

If it stops partway, it says how many were made. Run the same command again: it makes only the rest.
