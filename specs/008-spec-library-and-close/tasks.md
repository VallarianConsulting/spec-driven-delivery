# Tasks: spec 008 spec library and close

- [x] T-770 (FR-780, FR-781, FR-782, FR-783, FR-784) the engine: close, reopen, archive, unarchive and the lock, with who did each: src/discover/lifecycle.mjs, src/discover/v2.mjs, src/discover/shapes.mjs, src/discover/plain.mjs, src/discover/chat.mjs, src/discover/stakes.mjs, src/discover/versions.mjs; test/spec-close.test.mjs, red first.
- [x] T-771 (FR-780, FR-782, FR-783, FR-784) the CLI verbs spec close, reopen, archive and unarchive, the closed-spec guard on every changing verb, and the shared start path: src/discover/spec-cli.mjs, src/discover/store.mjs; test/spec-close-cli.test.mjs, red first.
- [x] T-772 (FR-780, FR-782, FR-783, FR-784) the connector tools spec_close, spec_reopen and spec_archive, always as the agent: src/connector/server.mjs; test/spec-close-cli.test.mjs, red first.
- [x] T-773 (FR-787, FR-788) the library listing across roots and the status order: src/discover/library.mjs; test/spec-library.test.mjs, red first.
- [x] T-774 (FR-785, FR-786) ticket status from the tracker, cached, never blocking, with the local fallback: src/discover/ticket-status.mjs, src/discover/tickets.mjs; test/spec-ticket-status.test.mjs, red first.
- [x] T-775 (FR-780, FR-782, FR-783, FR-789, FR-790, FR-791) the dashboard server: spec ids, /s/<id>, /api/specs, new spec, close, reopen, archive, and the closed lock: src/dashboard/server.mjs, src/dashboard/closeout.mjs; test/spec-library-server.test.mjs, red first.
- [x] T-776 (FR-789, FR-792) the All specs page: src/dashboard/public/library.html, src/dashboard/public/library.js; test/spec-library-ui.test.mjs, red first.
- [x] T-777 (FR-785, FR-792) the close-out screen and the Close this spec button: src/dashboard/public/closed.js, src/dashboard/public/index.html, src/dashboard/public/app.js, src/dashboard/public/mobile.js; test/spec-library-ui.test.mjs, red first.
- [x] T-778 (FR-790) the page carries its spec id (api, events and report links): src/dashboard/public/app.js, src/dashboard/public/mobile.js; test/spec-library-server.test.mjs, red first.
