# Tasks: spec 012 install and guide

## Lane 0: this spec

- [ ] T-1200 (FR-1227) write the spec, plan and tasks and put them up for review; no code under the spec's paths until a person writes the APPROVED line: specs/012-install-and-guide/spec.md, specs/012-install-and-guide/plan.md, specs/012-install-and-guide/tasks.md; test/pack/hook.test.mjs (the approval hook, spec 004), red first.

## Lane A: the checks

- [x] T-1201 (FR-1200, FR-1225) prove `npx` runs the `spec-driven-delivery` bin from a clean cache and point the bin at `kit/install.mjs`, with `spec-kit` and `kit/init.mjs` unchanged: package.json, kit/install.mjs; test/install-bin.test.mjs, test/kit.test.mjs (unchanged), red first.
- [ ] T-1202 (FR-1202, FR-1203, FR-1204, FR-1205) the checks as data and functions, each with found, why and fix, and the "no stack, always a fix" walk over every message: kit/checks.mjs, package.json (`engines`); test/install-checks.test.mjs, red first.
- [ ] T-1203 (FR-1201, FR-1207) all checks run and are reported before any write, a failure exits 2 with the folder unchanged, and nothing is written outside the folder: kit/install.mjs; test/install-no-partial.test.mjs, red first.

## Lane B: the install

- [ ] T-1210 (FR-1200, FR-1206) the dependency step through `execFile`, the `package.json` restore on failure, and the network-failed message: kit/install.mjs; test/install-npm-failure.test.mjs, red first.
- [ ] T-1211 (FR-1208, FR-1225) a second run keeps edited files with the right reason, `--force` overwrites, `--dry-run` writes nothing, and `init()` keeps its signature and result: kit/init.mjs, kit/install.mjs; test/install-rerun.test.mjs, test/kit.test.mjs, red first.
- [ ] T-1212 (FR-1209) the manifest: files with SHA-256, version, `addedDependency`, no secret and no absolute path: kit/manifest.mjs, kit/install.mjs; test/install-manifest.test.mjs, red first.
- [ ] T-1213 (FR-1210, FR-1211) the printed next steps in the guide's order and the guide copied into the repo from the one source: kit/install.mjs, kit/init.mjs; test/install-next-steps.test.mjs, red first.
- [ ] T-1214 (FR-1213) `--skip-checks` as an argument only: it warns for each skipped problem and no `spec.config.json` key can switch the checks on or off: kit/install.mjs, kit/checks.mjs; test/install-skip-checks.test.mjs, red first.

## Lane C: doctor and uninstall

- [ ] T-1220 (FR-1212) `spec doctor`: the checks plus manifest file presence and change, read only and offline: src/discover/spec-cli.mjs, kit/checks.mjs; test/install-doctor.test.mjs, red first.
- [ ] T-1221 (FR-1214, FR-1215, FR-1216) `spec uninstall`: plan, ask, remove only unchanged manifest files, keep edits, never touch specs, report or anything unlisted, remove the dependency only if the install added it: kit/uninstall.mjs, src/discover/spec-cli.mjs; test/uninstall.test.mjs, red first.
- [ ] T-1222 (FR-1217, FR-1218) stored connections are listed and left alone unless `--connections`, and an install with no manifest lists what it recognises and removes nothing: kit/uninstall.mjs; test/uninstall-connections.test.mjs, test/uninstall-no-manifest.test.mjs, red first.

## Lane D: the guide

- [ ] T-1230 (FR-1219, FR-1220, FR-1222) the guide itself and the limits test: five sections in order, at most 900 words and 120 lines, no banned word, the prerequisites first, pointers to the long pages: docs/GUIDE.md (starting from specs/012-install-and-guide/guide-draft.md); test/guide-limits.test.mjs, red first.
- [ ] T-1231 (FR-1221) every command, flag and path in the guide exists: docs/GUIDE.md, src/discover/spec-cli.mjs (read only); test/guide-commands.test.mjs, red first.
- [ ] T-1232 (FR-1223) the package ships the guide: package.json (`files`); test/guide-packed.test.mjs (runs `npm pack` into a temp folder), red first.
- [ ] T-1233 (FR-1224) the README install section and QUICKSTART steps 1 and 2 name the one command and the guide: README.md, docs/QUICKSTART.md; test/guide-readme.test.mjs, red first.

## Lane E: acceptance

- [ ] T-1240 (FR-1226) the acceptance run by a person who did not write the tool, from an empty folder to tickets pushed into an existing epic, recorded verbatim with every stop, and a stand-in replay of the same steps: docs/GUIDE-PROOF.md; test/guide-acceptance.test.mjs, red first.
