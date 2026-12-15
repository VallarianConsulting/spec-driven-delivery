# Tasks: discovery agent (VAL-1419, Principle III)

- [ ] T-101 (FR-101, FR-102, FR-103, FR-104) discovery engine — src/discover/engine.mjs + test/discover.test.mjs, test-first (red proven on the missing-module import, then green)
- [ ] T-102 (FR-105, FR-106) three-layer question design — question packs (src/discover/packs/) + project-context skip, test/discover-layers.test.mjs
- [ ] T-103 (FR-107, FR-108, FR-109) approval block + size gate + bugfix path — [NEEDS CLARIFICATION] blocks approval, tiny routes to bugfix, test/discover-layers.test.mjs
- [ ] T-104 (FR-110, FR-111, FR-112, FR-113) locked id format emission — FR-### EARS derivation, stable numbering, frontmatter paths:, test/discover-format.test.mjs