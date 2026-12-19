# Tasks: spec 019 tile home

## Lane B: the server routes

- [x] T-1810 (FR-1802, FR-1803, FR-1807, FR-1808, FR-1809) GET /api/tests, GET /api/activity, GET and PUT /api/layout behind the sign-in, red first: src/dashboard/tiles.mjs, src/dashboard/server.mjs; test/tile-home-server.test.mjs.

## Lane A: the page and its tiles

- [x] T-1820 (FR-1800, FR-1801, FR-1804, FR-1805, FR-1806, FR-1807) the tile home as a page of the React app, red first: src/dashboard-ui/home/ (Home, tiles, art, layout, data), src/dashboard-ui/styles/home.css, src/dashboard-ui/build.mjs, src/dashboard/server.mjs (/ after sign-in, /home, /home.js), src/dashboard/tiles.mjs (a skipped check run is its own conclusion); test/tile-home-ui.test.mjs, test/tile-home-server.test.mjs.

