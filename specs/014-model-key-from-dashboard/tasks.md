# Tasks: spec 014 model key from the dashboard

## Lane 0: this spec

- [x] T-1300 (FR-1310) write the spec, plan and tasks and put them up for review; no code under the spec's paths until the APPROVED line is written: specs/014-model-key-from-dashboard/spec.md, specs/014-model-key-from-dashboard/plan.md, specs/014-model-key-from-dashboard/tasks.md; test/pack/hook.test.mjs (the approval hook, spec 004), red first.

## Lane A: the store

- [x] T-1301 (FR-1302, FR-1307) the model record in the encrypted connections store: provider, key and name, the last four, a key too short refused, remove, and `connect reset all`; `connect status` unchanged: src/connectors/store.mjs, src/connectors/model-key.mjs; test/model-key-store.test.mjs, red first.

## Lane B: using the key

- [x] T-1302 (FR-1304, FR-1305, FR-1306) `resolveModel` uses the stored key when no environment key is set, for OpenRouter (the fixed address, the reasoning parameter, only to openrouter.ai) and Anthropic, and an environment key wins: src/discover/model.mjs, src/discover/spec-cli.mjs; test/model-key-resolve.test.mjs, red first.
- [x] T-1303 (FR-1305) `spec doctor` says which key a model step uses without printing it: src/discover/spec-cli.mjs; test/model-key-doctor.test.mjs, red first.

## Lane C: the dashboard

- [x] T-1304 (FR-1300, FR-1301, FR-1303, FR-1309) the routes on the local listener only: status, set, remove; POST with JSON, the token and the local Origin; 404 on the public listener in every mode; no route returns the key: src/dashboard/server.mjs; test/model-key-routes.test.mjs, red first.
- [x] T-1305 (FR-1306) the running dashboard rebuilds its model after a save or a remove: round trip into a stand-in OpenRouter server, then the environment key wins, then remove: src/dashboard/server.mjs; test/model-key-roundtrip.test.mjs, red first.

## Lane D: the page

- [x] T-1306 (FR-1303, FR-1308, FR-1300) the field on the Connections view of the local dashboard: provider, model name, key, Save; "Model key saved (ends ...xxxx)", Replace, Remove; the Connections styles; absent from the public page: src/dashboard/public/modelkey.js, src/dashboard/server.mjs; test/model-key-page.test.mjs, red first.

## Lane E: no secrets, and the documents

- [x] T-1307 (FR-1302, FR-1303) the no-secrets sweep of spec 013 extended to this key: a save, a replace, a use, a remove, then a search of the repo, the state folders, the logs, every response and every message: test/auth-no-secrets.test.mjs, test/model-key-nosecrets.test.mjs, red first.
- [x] T-1308 (FR-1309, FR-1310) the guide and the model page say the field exists, spec 009's credential rule is amended by reference and the connector has no tool for the key, and the order of delivery and the approval gate are tested: docs/GUIDE.md, README.md, specs/014-model-key-from-dashboard/spec.md (read only); test/model-key-docs.test.mjs, test/pack/hook.test.mjs, red first.
