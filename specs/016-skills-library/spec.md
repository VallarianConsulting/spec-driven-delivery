---
paths:
  - kit/skills/
  - kit/install.mjs
  - kit/manifest.mjs
  - kit/checks.mjs
  - src/discover/shapes.json
  - src/discover/tickets.mjs
  - src/discover/spec-cli.mjs
  - kit/templates/spec-model.md
  - docs/GUIDE.md
  - docs/SKILLS.md
---
# Spec: A skills library the spec names and the builder loads

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-18, on Eric's delegation ("Answer your own questions this morning. Up to you.", 12:04Z) after he read the three calls (three levels with Graphical recommended, skills taken from upstream first, a Graphical not 3D dashboard) and named the product Speckter with the Graphite palette (10:42Z, 10:49Z).
Stakes: internal (it ships third-party instructions into every team's repo and into their build agents)
Ticket: child of the 1.0 epic (VAL-1456); follows spec 015 (front-end level)

## Why

Eric, 2026-12-18 03:30: "pre load the agent and repo with libraries of skills. And prompt it to, when inserting agent builds, use those skills in its harness set up. Or, use the skills itself to spec what stack is used. 'User wants spring and physics engine front end work, use [thing from front end libraries we have].'"

Read from main (12202f9): the kit installs one skill, `spec` (kit/templates/SKILL.md), into `.claude/skills/spec/`. A builder agent reading a ticket gets the words of the spec and nothing about how to build a springy drag or a 3D scene well, so every builder re-derives the craft, and quality depends on which model happened to build it.

## Goal

The tool ships a curated library of build skills. A spec names the skill each feature needs, the ticket carries the names, the skills are already in the team's repo, and the build agent loads exactly those before it writes code. A spec cannot name a skill the library does not have.

## Requirements

- **FR-1500**: The kit shall carry a library under `kit/skills/<name>/SKILL.md`, with an index `kit/skills/index.json` listing for each skill: its name, one sentence of what it is for, the front-end levels of spec 015 it serves, the libraries and pinned versions it assumes, its source (our own, or the upstream project and commit it was taken from) and its licence.
- **FR-1501**: The first library shall cover at least: a React + Vite app, motion and transitions, springs and physics, 3D scenes in React Three Fiber, charts and diagrams, forms, accessibility, and a look-and-fix loop (render, look at it, fix, repeat). Each skill shall be taken from a maintained upstream skill where one covers it (at least three candidates compared per skill, recorded in the plan), and written by us only where none does.
- **FR-1502**: Only skills whose licence allows redistribution shall ship. Each shipped skill shall keep its upstream licence file and a `SOURCE` line naming the upstream commit, and the library shall be scanned for secrets and for instructions that reach outside the repo (network calls to unnamed hosts, reading home folders, disabling checks), and a skill that does any of those shall not ship.
- **FR-1503**: `spec-driven-delivery install` shall copy the library into the target repo's `.claude/skills/` (and the same files under the path Cursor reads, when the Cursor connector is installed), never overwriting a skill of the same name the team already has; a clash shall be reported in one line and the team's skill kept.
- **FR-1504**: The answered front-end level of a screen (spec 015) shall add its default skills to that screen (Clean: app, forms, accessibility, look-and-fix; Graphical adds motion and charts; Immersive adds 3D scenes and physics). The spec model shall add a skill to a feature when the feature calls for it ("springy drag" adds springs and physics) and say why in one line; a person may add or remove one on the question for that screen or feature.
- **FR-1505**: A spec shall name only skills in the index; approval shall be refused while any named skill is missing from the index, with a blocker naming it.
- **FR-1506**: Every ticket shall carry a line "Skills: <names>" listing the skills its work needs, and the ticket's build instructions shall tell the build agent to load each one before writing code (for Claude Code, by its skill name; for other agents, by the path of its SKILL.md).
- **FR-1507**: `spec doctor` shall list each skill the approved specs name and say whether it is installed in the repo and whether its file matches the library version; a missing or edited skill is one line each, with the command that restores it.
- **FR-1508**: Updating the library shall be a new version of the kit, never a silent change to installed files; `install` on a repo that has an older library shall show which skills change and update only with the person's yes.
- **FR-1509**: The delivery shall go in the order index, the skills themselves with their sources, install, level defaults, the spec model's picks, approval check, tickets, doctor, documents, each task proven red first, and no file under this spec's paths shall change until the APPROVED line is written.

## Done when (prove each one red first)

- A fresh repo after `install` has every library skill under `.claude/skills/`, each with its licence and SOURCE line; a repo with its own `motion` skill keeps it and gets one clash line (FR-1500, FR-1502, FR-1503).
- A spec with an Immersive screen names the 3D scenes and physics skills; a spec naming a skill not in the index cannot be approved (FR-1504, FR-1505).
- Every ticket of that screen has the "Skills:" line, and a stand-in build agent given the ticket loads those skills before its first edit (FR-1506).
- `spec doctor` reports an edited skill and the command that restores it (FR-1507).
- The library scan fails on a planted skill that fetches from an unnamed host, then passes once it is removed (FR-1502).

## Not in this spec

- Skills for backend, infrastructure or data work: the index allows them; this spec ships the front-end set.
- A marketplace or third-party submissions.
