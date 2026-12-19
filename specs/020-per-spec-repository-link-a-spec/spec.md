---
paths: _(repo area not set — correct at approval)_
---

# Per-spec repository: link a spec's Tests and Activity tiles to the repo where its work lands (for example kira-infra), not only this repo

Status: DRAFT — handoff refused until a human writes the APPROVED marker.
Type: build

## Final form
_(not answered yet: the final form comes first)_

## v1 slice
_(not named yet)_

## Requirements
- _(none derived yet — answer the behavior question)_

## Behavior
_(not answered yet)_

## Goal
_(not answered yet)_

## Who it is for
_(not answered yet)_

## Definition of working
_(not answered yet)_

## Constraints
_(not answered yet)_

## Out of scope
_(not answered yet)_

## Surfaces and dependencies
_(not answered yet)_

## Build components
_(not answered yet)_


## Decisions and who made them
- **f-stakes**: Internal: our own tool or team uses it
  - _answered by human_

## What is at stake
- internal

## Size
- floor: paragraph (nothing raises it); chosen: paragraph

## Ambition pass
- _(not run)_

## Compared to the best
- _(not run)_

## Model use
- 3 model call(s), about $0.0628 estimated from returned token usage

## Open questions
- shape:runs-it: Who runs this day to day: a person, an agent, or a schedule?
- fullScope: Describe the final, complete form — including nice-to-haves. Not the minimum, not a "v1".
- v1slice: Name v1 explicitly as a slice of the final form: which parts ship first, and which parts of the final form are left out of it?
- goal: What are you really trying to achieve — the goal behind this idea?
- behavior: When the trigger happens, what does the system do, and who gets what? Describe it as observable behavior, not a feature noun.
- who: Who is this for? Name the roles, not "users" in the abstract.
- f-done: What does "done" look like, and what exact command or observation proves it (including the OFF state)?
- f-env: Which environment(s), store(s) and account(s) does it touch, and does it go to staging first?
- f-exists: Does it already exist, fully or partly (repo, tickets, merged PRs)? Is the request stale?
- f-money: Does it touch money, prices, billing or spend?
- f-eyes: Who must see it before it ships (UI the owner must eyeball, outward-facing text)?
- f-failure: What happens on failure, and how is it undone?
- f-data: What data does it touch (personal, secret, regulated) and where does that data go?
- f-adopt: What existing tool or library covers it (build versus adopt)?
- f-deps: What breaks if a dependency goes down?
- shape:spec-page:screen:users: spec detail page (screen): Who uses it?
- shape:spec-page:screen:actions: spec detail page (screen): What are the main actions on it?
- shape:repo-settings:screen:users: spec repo binding form (screen): Who uses it?
- shape:repo-settings:screen:actions: spec repo binding form (screen): What are the main actions on it?
- shape:spec-api:service:where: spec tracking API (service): Where does it run?
- shape:spec-api:service:supervised: spec tracking API (service): How is it started and supervised?
- shape:spec-api:service:reach: spec tracking API (service): What may it reach?
- shape:spec-api:service:health: spec tracking API (service): How is it health-checked?
- shape:spec-store:database:engine: spec and repo binding store (database): Which database engine?
- shape:spec-store:database:hosting: spec and repo binding store (database): Where is it hosted?
- shape:spec-store:database:access: spec and repo binding store (database): Who reads it and who writes it?
- shape:spec-store:database:migrations: spec and repo binding store (database): How does the schema change?
- shape:spec-store:database:backups: spec and repo binding store (database): How is it backed up, and how do we test a restore?
- shape:spec-store:database:retention: spec and repo binding store (database): How long is the data kept?
- shape:github:outside_service:account: github (outside service): Which account and which key name do we use? (the vault name only, never the key itself)
- shape:github:outside_service:limits: github (outside service): What does it cost, and what are its limits?
- shape:github:outside_service:downtime: github (outside service): What happens when it is down?
- shape:github:outside_service:exit: github (outside service): What is the exit path if we leave it?
- ai-q1: How does a spec get its repository binding set — is it a dedicated form screen for the owner, a config file edited outside the app, or an inline repo picker on the spec detail page right next to the Tests and Activity tiles?

## What we cut and why
- Nothing cut.
