---
paths:
  - kit/
  - src/discover/spec-cli.mjs
  - docs/GUIDE.md
  - docs/GUIDE-PROOF.md
  - docs/QUICKSTART.md
  - README.md
  - package.json
---
# Spec: Install in one command, plus a short guide

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-17, on Eric's go for the recommended picks ("Got it. Sounds good.", 22:27Z). Not yet decided by Eric: publishing to npm (012-1) and naming the outside team lead (012-3); both are needed before the acceptance run, not before the build.
Stakes: internal (it writes files into a team's repo and removes them again, and it is the first thing an outside team touches)
Ticket: child of the 1.0 epic (VAL-1456); siblings are spec 009 (connectors), spec 011 (epic attachment) and spec 013 (login)

## Why

The 1.0 epic is done when "a team that isn't us installs it from the guide, signs in, connects their Linear and GitHub, runs one spec end to end, and pushes tickets into an existing epic". The first words of that sentence, "installs it from the guide", have no answer today. Read from the code on main (2026-12-17):

- **There is no one command.** docs/QUICKSTART.md steps 1 and 2 are five separate commands: `git init`, `npm init -y`, `npm i -D github:VallarianConsulting/spec-driven-delivery`, then `node node_modules/@vallarian/spec-driven-delivery/kit/init.mjs`, then (as the init's own last line says) `npm i -D ...` again. The README's only "install" is `node scripts/dashboard/install.mjs`, which is a different thing: it writes the trace-dashboard workflow into a repo that already uses the tool, and does not install the tool.
- **Nothing is checked.** `kit/init.mjs` writes eight template files plus `spec.config.schema.json` and `docs/SETTINGS.md` and checks nothing first. It does not look at the Node version (QUICKSTART says "Node 18 or newer"; `package.json` has no `engines`), at whether the folder is a git repo (the trace workflow and `spec tickets` both need one), or at whether `npm` or the network works. A wrong Node shows up later as a stack trace from inside the tool.
- **Its failures do not say what to do.** A refused write is reported only as "kept ... (exists; use --force to overwrite)"; a symlinked directory is skipped with the same line, which hides a different problem.
- **There is no way back.** Nothing records what the install wrote, so nothing can remove it. A team that tries the tool and decides against it has to delete eight files and two folders by hand and guess which of them they edited.
- **There is no guide for an outsider.** docs/QUICKSTART.md is 282 lines and written for us: it shows scripted-model output, names spec numbers and requirement ids, and stops at "an approved spec". It never reaches signing in, connecting Linear or GitHub (specs 009 and 013), or pushing tickets into an existing epic (spec 011). A team lead who is not us cannot do the done-when from any page we have.

## Goal

A team lead who is not us, on a machine with Node and git, runs one command in their repo and ends with the tool installed, a settings file written and a clear list of what to do next. If anything is wrong, the command says what is wrong and the one command or action that fixes it, and writes nothing. They can remove everything the install added with one more command, without losing their own work. A guide of about two pages, in plain words, takes them from that command to tickets pushed into an epic they already have.

## Words used here

"The install" means the one command of FR-1200. "The kit files" means the files `kit/init.mjs` writes today (its template map plus `spec.config.schema.json` and `docs/SETTINGS.md`) and the new files this spec adds. "The guide" means `docs/GUIDE.md`. "The manifest" means the record of what the install wrote (FR-1209).

## Requirements: the one command

- **FR-1200**: When a person runs the one install command in a folder, the system shall add the tool to that folder's `package.json` as a dev dependency, write the kit files, and print the next steps, in that order, and shall do all of it from that one command with no second command to run first. The command is `npx --yes github:VallarianConsulting/spec-driven-delivery install` until the package is on npm, and `npx @vallarian/spec-driven-delivery install` after; both reach the same code.
- **FR-1201**: Before it writes or installs anything, the system shall run every check of FR-1202 to FR-1204, print the result of each one (ok, or the problem and its fix), and if any check failed shall stop with exit code 2 having changed nothing in the folder, so that a failed install never leaves half of one behind.
- **FR-1202**: The system shall check that the Node version is the minimum the tool needs (the `engines` value added to `package.json`, 18 or newer) and, if it is older, shall say which version it found, which it needs, and one way to get it (the installer for the current long-term release at nodejs.org, or `nvm install --lts`).
- **FR-1203**: The system shall check that the folder is inside a git work tree and, if it is not, shall say so and give `git init` as the fix, and shall refuse to run `git init` itself, because making a repo is the team's choice, not the installer's.
- **FR-1204**: The system shall check that `npm` runs, that the folder is writable, that a `package.json` exists or can be made (and, if none exists, shall say `npm init -y` is the fix, and shall not create one itself), that no kit file it would write is a symbolic link or sits under a linked directory, and that an existing `spec.config.json` is valid JSON; each failure shall name the exact file or program and the one fix.
- **FR-1205**: Every failure message of the install shall have three parts in plain words, on at most three lines: what was found, why that stops the install, and the single command or action that fixes it. A failure shall not print a stack trace, and a test shall fail if any failure path of the install prints one or prints a message without a fix.
- **FR-1206**: If the dependency install step fails after the checks passed (no network, a registry refusal, a full disk), then the system shall say that the network or npm failed and not the tool, name the log line that matters, change no kit file, and leave `package.json` as it found it.
- **FR-1207**: While running, the system shall write nothing outside the folder it was run in, shall make no network call other than the one `npm` makes, shall ask for no key or password, and shall write no secret, so that the install can be read in full before it is run and run again without any account anywhere.
- **FR-1208**: Where the install is run a second time, the system shall keep every file it already wrote that the team has changed, say so one line per file, and finish with exit code 0; `--force` shall overwrite them and `--dry-run` shall print every check result and every file it would write, and write nothing at all.
- **FR-1209**: The system shall write a manifest at `.spec-install.json` in the repo root that lists each file the install wrote, with the SHA-256 of its content at the time, the installed version, and whether the install added the dev dependency (as opposed to finding it already there); it shall contain no secret and no absolute path.
- **FR-1210**: When the install finishes, the system shall print the next steps, in the order of the guide: open `docs/GUIDE.md`; sign in (spec 013); `spec connect linear`; `spec connect github`; `spec start "<your idea>"`; the dashboard; `spec tickets --push` with `--epic-parent`; and shall name the optional trace dashboard installer (`node scripts/dashboard/install.mjs`) as a separate, later step that is not part of this install.
- **FR-1211**: The install shall carry the guide into the repo as `docs/GUIDE.md`, written from the same source file as the repo's own `docs/GUIDE.md`, so the guide a team reads is the guide for the version they installed.

## Requirements: checking again, and the way in when a check is wrong

- **FR-1212**: The command `spec doctor` shall run the checks of FR-1202 to FR-1204 on an installed repo at any time, plus whether each kit file in the manifest is still present and unchanged, and print one line per check with ok or the problem and its fix; it shall change nothing and shall run offline.
- **FR-1213**: Where a check is wrong for a good reason (a Node build the version check does not recognise, a folder that is a git work tree through a worktree link the check cannot see), the system shall accept `--skip-checks` on the install, print each skipped problem as a warning that says what could break, and continue; the flag shall be an argument of the command and never a key in `spec.config.json`, so that no file in a pull request can switch the checks off or force them on. Every check is a gate with this one way past it, because a gate with no way past it locks out the very person who knows better.

## Requirements: the uninstall

- **FR-1214**: The command `spec uninstall` shall read the manifest, print each file it will remove and each it will keep, and ask for a yes before it removes anything; `--yes` shall skip the question, and `--dry-run` shall print the plan and remove nothing.
- **FR-1215**: The uninstall shall remove a manifest file only when its SHA-256 still equals the one the manifest recorded; a kit file the team has edited shall be kept and named in the output, and removing it needs the team to delete it themselves or to run `spec uninstall --discard-edits`.
- **FR-1216**: The uninstall shall never remove or change `specs/`, `report/`, `spec.config.json` once edited, any file not in the manifest, or any git history, and shall remove the dev dependency only when the manifest says the install added it.
- **FR-1217**: The uninstall shall not touch the stored connections, which live outside the repo (spec 009 FR-920); it shall list them and print `spec connect revoke linear`, `spec connect revoke github` and `spec connect reset all` as the way to remove them, and shall run the local `reset all` only when given `--connections`, since a revoke needs the network and the reset is the operator's choice.
- **FR-1218**: Where no manifest exists (an install from before this spec, or a deleted manifest), the uninstall shall say so, list the kit files it recognises by name and by exact equality with the current templates, remove nothing, and print the same list as the plan, so that the team can remove them by hand knowing which they are.

## Requirements: the guide

- **FR-1219**: The guide, `docs/GUIDE.md`, shall be written for a team lead who is not us, shall have exactly these five sections in this order (install; sign in; connect Linear and GitHub; run one spec; push tickets into an existing epic), shall be at most 900 words and 120 lines, and shall give for each section the command to type, what they should see, and what to do if they do not.
- **FR-1220**: The guide shall use plain words: it shall not use the terms FR, EARS, MCP, PKCE, OAuth, loopback, trace, manifest or tailnet, shall not name a spec number or a requirement id, and a test shall fail on any of them.
- **FR-1221**: Every command the guide tells a person to type shall exist: a test shall extract each indented command line from the guide and fail if its verb is not in the CLI's usage line, if a flag it uses is unknown to that verb, or if a file path it names does not exist in the repo or in what the install writes.
- **FR-1222**: The guide shall send the reader to the full pages for the details (docs/CONNECT-LINEAR.md, docs/CONNECT-GITHUB.md, docs/SETTINGS.md) rather than repeat them, and shall state in its first lines what the reader needs (Node, git, a Linear workspace they can add an app to, a GitHub repo they can read) so that a missing prerequisite is found before the first command.
- **FR-1223**: The package shall ship the guide: `package.json` `files` shall include the guide and the install shall copy it (FR-1211); a test shall fail if a packed copy of the package lacks it.

## Requirements: what this replaces

- **FR-1224**: The README's install section and docs/QUICKSTART.md steps 1 and 2 shall name the one command and the guide and shall no longer list the separate commands as the way to install; QUICKSTART keeps its scripted-model walkthrough for those who want to see the interview without a model.
- **FR-1225**: The existing `kit/init.mjs` behaviour (its template map, its refusal to follow symbolic links, its keeping of existing files, its generated schema and settings document) shall keep passing its existing tests unchanged; running `kit/init.mjs` directly shall still work and shall do what it does today.

## Requirements: proof

- **FR-1226**: On a fresh machine account with only Node and git, a person who did not write the tool shall follow only the guide from an empty folder to tickets pushed into an epic that already exists, and the run shall be recorded verbatim, with every place they stopped or asked a question, in `docs/GUIDE-PROOF.md`; each place they stopped shall be fixed in the guide or in a message before the spec is closed.
- **FR-1227**: The delivery shall go in the order checks, install, uninstall, guide, acceptance, each task proven red first, and no file under this spec's paths shall change until a person writes the APPROVED line, which the approval hook (spec 004) enforces.

## Done when (prove each one red first)

- In an empty folder that is not a git repo, the install stops with exit 2, prints the `git init` fix and writes nothing (FR-1201, FR-1203, FR-1205).
- On a Node older than the minimum, it says which version it found and needs and writes nothing (FR-1201, FR-1202).
- With the network down, the install reports that the network failed and leaves `package.json` and the folder as they were (FR-1206).
- In a good folder, one command installs the dependency, writes the kit files and the manifest, and prints the next steps in the guide's order; a second run keeps edited files and exits 0 (FR-1200, FR-1208, FR-1209, FR-1210).
- `--dry-run` prints the checks and the file list and writes nothing (FR-1208).
- `--skip-checks` gets past a failed check with a warning, and no config key does (FR-1213).
- `spec uninstall` removes unchanged kit files and the dependency it added, keeps an edited file and everything of the team's, and does not touch stored connections unless told (FR-1214 to FR-1217).
- The guide is within its limits, has no banned word, and every command in it exists (FR-1219 to FR-1221).
- An outside person follows the guide to pushed tickets and the run is recorded (FR-1226).

## Open questions for Eric

1. **Publish to npm for 1.0?** The one command works from GitHub today (`npx github:...`) but pulls a git clone, is slower and breaks if the repo goes private. Recommendation: publish `@vallarian/spec-driven-delivery` before the 1.0 acceptance run, and keep the GitHub form working. The spec is written so that nothing changes but the printed command. The package is `"private": true` today; flipping that is yours.
2. **Minimum Node.** The code and QUICKSTART say 18; Node 18 is past its end of life and our own workflow runs 20. Recommendation: set `engines` to `>=20` and say so in the guide; if you want 18 kept, the first install task proves the suite on 18 before we promise it.
3. **Who is the outside team lead for FR-1226?** The proof needs a real person who is not us. Recommendation: one friendly team lead you name, run on a call with only the guide in front of them.

## Not in this spec

- Publishing the package, or creating the npm organization (Eric, question 1).
- Installing the trace dashboard workflow (`scripts/dashboard/install.mjs`); it stays a separate later step.
- A global install, an installer for Windows without Node, or a desktop app. The one command is for a repo.
- Sign-in (spec 013), connecting (spec 009) and epic attachment (spec 011) themselves; the guide only calls them.
- Telemetry of any kind. The install reports nothing anywhere.
