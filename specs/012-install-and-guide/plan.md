# Plan: spec 012 install and guide

Status: DRAFT, written with the spec for review. Nothing here is built.

## What changes, in the real files

| Area | Today (read from main, 2026-12-17) | After this spec |
|---|---|---|
| The command | The `bin` entry `spec-driven-delivery` and `spec-kit` both point at `kit/init.mjs`, which takes only `--force` and writes files. The dependency is installed by hand before and after. | `spec-driven-delivery` points at a new `kit/install.mjs`: checks, `npm install -D`, then the existing `init()` from `kit/init.mjs`, then the manifest, then the next steps. `spec-kit` keeps pointing at `kit/init.mjs` unchanged (FR-1225). |
| Checks | none | `kit/checks.mjs`: one pure function per check (node, git, npm, writable, package.json, links, config JSON). Each returns `{ id, ok, found, fix }`; the installer and `spec doctor` share them. |
| Writes | `init()` returns `{ written, skipped }`; a skipped file gives one reason for three causes (exists, symlink, escapes the folder) | `init()` keeps its signature and result and gains a `reason` per skipped file (additive, so the existing kit tests still pass); the installer prints the right sentence for each |
| Record | none | `.spec-install.json` (`kit/manifest.mjs`): version, `addedDependency`, files with SHA-256. Read by `spec doctor` and `spec uninstall` |
| Uninstall, doctor | none | two verbs in `src/discover/spec-cli.mjs` that call `kit/uninstall.mjs` and `kit/checks.mjs`; added to the USAGE line |
| Guide | docs/QUICKSTART.md, 282 lines, for us | new `docs/GUIDE.md`; `package.json` `files` gains `docs/GUIDE.md`; the installer copies it to the team's `docs/GUIDE.md`; QUICKSTART and README point at it |
| `engines` | absent | `"engines": {"node": ">=20"}` (or 18, Eric's question 2), and the installer reads it from the package it runs from, so the check and the package can never disagree |

New files: `kit/install.mjs`, `kit/checks.mjs`, `kit/manifest.mjs`, `kit/uninstall.mjs`, `docs/GUIDE.md`, `docs/GUIDE-PROOF.md`, and tests under `test/`. The code goes in `kit/` because that is the folder the package already ships and `init.mjs` already lives there; the spec's `paths:` list therefore names `kit/` and not a new `src/install/`.

## The order of an install, and why

1. **Read-only checks** (FR-1201): node, git, npm, writable, package.json, links, config. All run, all are reported, none writes. A failure here ends with exit 2 and an unchanged folder.
2. **`--dry-run` stops here** after printing the file list `init()` would write (init gains a `plan()` that returns the list without writing).
3. **`npm install -D <source>`** through `child_process.execFile('npm', [...])`, never a shell, with the source fixed in code (`github:VallarianConsulting/spec-driven-delivery`, switched to the package name when it is published). If it fails, `package.json` is restored from a copy taken in memory before the call (FR-1206). The kit files have not been written yet, which is why this step is before step 4: the one step that can fail for reasons outside our control goes first and leaves nothing to undo but one file.
4. **`init()`** writes the kit files exactly as today, then the guide.
5. **The manifest**, then the next steps.

Why not write files first and install after: a failed network would leave eight files and no tool, and the repo's own README tells people those files "run only that installed copy".

## Why `npx`, and the one assumption

`npx --yes github:VallarianConsulting/spec-driven-delivery install` fetches the package into npm's cache and runs its bin. With several bins and a scoped name, npm runs the one whose name equals the unscoped package name, and `spec-driven-delivery` is one. The first task proves this on a clean machine before anything else is built on it. If npm picks another bin, the fallback is a `bin` map of one entry, `spec-driven-delivery`, plus the existing `spec` for the CLI, and the rest of the plan is unchanged. The `install` word after the command is a verb the bin ignores if absent, so `npx ... install` and `npx ...` do the same thing; the guide uses the long form because it reads as an instruction.

## Checks, one by one

| Check | How | The fix it prints |
|---|---|---|
| Node | `process.versions.node` against `engines` | the version found and needed, and `nvm install --lts` or nodejs.org |
| git | `git rev-parse --is-inside-work-tree` through `execFile` | `git init` |
| npm | `npm --version` | install Node from nodejs.org, which brings npm |
| writable | open then remove a probe file in the folder | the folder and `chmod` or choose another folder |
| package.json | exists and parses | `npm init -y` |
| links | `lstat` of each target and `escapes()` (already in `kit/init.mjs`, moved to a shared module) | name the file and say to remove the link or choose another folder |
| config | an existing `spec.config.json` parses, with the line and column that spec 009 FR-903 already produces | fix that line, or move the file aside and run again |

The messages are written once in `kit/checks.mjs` as data (`found`, `why`, `fix`), so a test can walk every one and assert FR-1205 (three parts, a fix, no stack).

## Uninstall

`spec uninstall` reads `.spec-install.json`. For each listed file it hashes the current content: equal means remove, different means keep and name it, missing means skip silently. Directories are removed only if the install created them and they are now empty. `npm uninstall` runs only when `addedDependency` is true. `specs/`, `report/`, an edited `spec.config.json`, and anything not in the manifest are never in the removal list at all (the manifest is the allowlist, so a bug cannot widen it). Stored connections live outside the repo under `$XDG_STATE_HOME/spec-connectors/<install id>/` (spec 009); the uninstall lists what `spec connect status` would show and prints the three commands, and calls the local reset only with `--connections`.

A manifest is written by this spec's install; installs made before it have none. FR-1218 covers them: the uninstall compares the current files with the shipped templates by exact content and only lists matches, and removes nothing.

## The guide

`docs/GUIDE.md` is written last, after the commands it describes are real, so it cannot describe a command that does not exist. Limits are tested (words, lines, banned words, every command exists). Shape, about two pages:

1. **Before you start** (3 lines): Node, git, a Linear workspace you can add an app to, a GitHub repo you can read.
2. **Install**: the one command; what you should see; the three common failures and their fix lines (copied from `kit/checks.mjs`, with a test that they match).
3. **Sign in**: `spec dashboard`, and the sign-in page of spec 013 for a shared machine; local use needs none.
4. **Connect Linear and GitHub**: `spec connect linear`, `spec connect github`, and a pointer to the two longer pages.
5. **Run one spec**: `spec start "<idea>"`, answer in the dashboard, approve.
6. **Push tickets into an epic you already have**: `spec tickets --push --epic-parent <the id or key>` (spec 011; `--epic-project` for a Linear Project).

`specs/012-install-and-guide/guide-draft.md` holds a first draft of this text (about 580 words) so the length and tone can be judged now; T-1230 starts from it.

The guide is the single source: `docs/GUIDE.md` in this repo is copied by the installer, so there is no second copy to drift. The word and line limits are measured on that file.

## Tests

Stand-in everything: the checks take their inputs as arguments (a fake `versions`, a fake `exec`), the installer takes an `exec` for `npm` and `git`, so no test touches the network or a real npm. One test runs the real `npm pack` of this repo into a temp folder and asserts `docs/GUIDE.md`, `kit/install.mjs` and the template files are in the tarball (FR-1223). Each test file carries its `R: FR-12xx` tags so the trace check can see them. The acceptance run of FR-1226 is a person, not a test; `test/guide-acceptance.test.mjs` replays the same steps against stand-in servers so the commands in the guide keep working after the human run.

## Assumptions to prove before relying on them (the first tasks do this)

- `npx --yes github:...` runs the `spec-driven-delivery` bin on a clean machine, and does it in under a minute on an ordinary line.
- `npm install -D github:...` leaves `package.json` valid and a rerun of it is harmless.
- The suite passes on the Node minimum chosen in Eric's question 2.
- Git worktree checkouts answer `git rev-parse --is-inside-work-tree` correctly (the reason `--skip-checks` exists is the case that does not).

## Order and risk

Checks first (read-only, no risk), then the installer, then the uninstall, then the guide and its tests, then the human acceptance run. The only change that touches existing behaviour is the `bin` entry for `spec-driven-delivery`; `spec-kit` and `kit/init.mjs` are untouched, which is what FR-1225 guards. The biggest risk is the npx assumption, which is why it is proven first.
