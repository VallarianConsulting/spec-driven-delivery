# Speckter dashboard: look reference (spec 017, phase 1)

Status: DRAFT for Eric's approval. No React is written until this is approved (spec 017, process P1). The builder reproduces these pages and makes no design choices.

Open any `<page>.html` here in a browser (they need only `tokens.css` and the Inter / JetBrains Mono web fonts, with system fallbacks). Screenshots are in `shots/<page>-1440.png` (desktop) and `shots/<page>-390.png` (phone).

## Pages

| Page | File | What it shows |
|---|---|---|
| Sign in | `signin.html` | Device-code sign-in: button, then the code, the warning, the wait state |
| Signed out | `signed-out.html` | Confirmation, way back in |
| Main view | `main.html` | Question and answer, written spec, architecture graph (spec 010) |
| Spec library | `library.html` | All specs, Open / Closed / Archived filter, New spec |
| Connections | `connections.html` | Linear, GitHub, sign-in, model key status. No credential form |
| Model key | `model-key.html` | Local only, write-only field, never a value shown |
| Closed spec | `closed.html` | Locked answers, reopen as new version, archive |
| Tile home | `home.html` | NEW: build-your-own dashboard of 8 tiles |
| Tile home, editing | `home-edit.html` | NEW: edit-layout state: drag handles, remove, drop slot, add-tile picker |
| (extra) Light look | `home-light.html` | The optional light look (#EDEDED paper) on the tile home |

## Colour (Graphite: pure black, neutral grays, white, no hue)

Values are verbatim from vallaryn-site `laureline-v2b-cards`, `vallarian/tour/tour.css` lines 2-25. None is invented. Hue is for state only.

| Role | Token | Dark | Light |
|---|---|---|---|
| Page | `--bg` | #000 | #EDEDED |
| Card fill | `--panel` | #0E0E0E | #F7F7F7 |
| Text | `--fg` / `--fg2` / `--fg3` | #fff / #E6E6E6 / #D6D6D6 | #101010 / #222222 / #292929 |
| Secondary text | `--dim` | #8D8D8D | #6E6E6E |
| Placeholder | `--ph` | #9D9D9D | #606060 |
| Border | `--rule` / `--rule2` / `--rule3` / `--rule4` | #2D2D2D / #3E3E3E / #4E4E4E / #6F6F6F | #C2C2C2 / #B5B5B5 / #A4A4A4 / #808080 |
| Track (bars, rings) | `--track` | #373737 | #C4C4C4 |
| Glow, hover wash | `--cy-a05` `--cy-a06` `--cy-a07` | white at 5 / 6 / 7% | black at 6 / 7 / 7% |
| Input border | `--input-line` | #3D3D3D | #A4A4A4 |
| Wrong / error (state only) | `--red2`, text `--red-soft` | #ff5a52, #FFC9C5 | #B3372A, #8E2A20 |
| Done / pass (state only) | `--grn`, text `--grn-soft`, border `--grn-dim`, fill `--grn-a18` | #34D399, #A7F3D0, #1E6B50, 18% | #17694A, #17694A, #8DBFA6, 14% |
| Sheet (picker) | `--vm-sheet-solid` | #111111 | #111111 |

Primary button is white on black (inverted in light). Nothing else carries a hue. Red and green always come with a word ("Needs setup", "Connected"), never alone (colour is not the only signal).

## Contrast (WCAG AA, 4.5:1 for all text)

Computed from the verbatim token hex against each surface the text sits on. Text that a person must read (eyebrows, dates, meta, ids, captions, graph tags, placeholders) uses `--dim2`, never `--dim`; `--dim` is kept for non-text marks only.

| Text token | Dark: #000 / #0E0E0E / #111 sheet | Light: #EDEDED / #F7F7F7 |
|---|---|---|
| `--fg` | 21.00 / 19.30 / 18.88 | 16.25 / 17.76 |
| `--fg2` | 16.83 / 15.47 / 15.13 | 13.59 / 14.85 |
| `--fg3` | 14.45 / 13.28 / 12.99 | 12.43 / 13.58 |
| `--dim2` (secondary text) | 6.75 / 6.20 / 6.07 | 5.37 / 5.87 |
| `--ph` (placeholder) | 7.74 / 7.12 / 6.96 | 5.37 / 5.87 |
| `--grn-soft` (done text) | 16.37 / 15.05 / 14.72 | 5.68 / 6.21 |
| `--red-soft` (error text) | 14.41 / 13.25 / 12.96 | 7.17 / 7.83 |
| `--dim` (NOT for text) | 6.33 / 5.82 / 5.69 | 4.36 / 4.76 (fails on the light page) |

Worst ratio for any text in use: 5.37:1 (`--dim2` on #EDEDED, light look). Dark worst: 6.07:1. Failure found and fixed: `--dim` on #EDEDED (4.36). Borders and diagram lines (`--rule*`) are non-text and are not held to 4.5.

### Home page: every text element (computed in the browser, dark look)

Foreground (token) on its real background, including SVG text. Worst ratio: **6.20:1**. Light look worst: 5.37:1 (`--dim2` on #EDEDED); its inverse tooltip and avatar text is #EDEDED on #222222 = 13.59:1.

| Kind | Colour on background | Ratio | Count | Example |
|---|---|---|---|---|
| html | #929292 on #0E0E0E | 6.20 | 21 | "Spec progress" |
| html | #929292 on #000000 | 6.75 | 7 | "Spec" |
| svg | #CCCCCC on #0E0E0E | 12.02 | 2 | "SPECKTER" |
| svg | #FFC9C5 on #0E0E0E | 13.25 | 2 | "19" |
| html | #FFC9C5 on #0E0E0E | 13.25 | 1 | "Model key" |
| html | #D6D6D6 on #0E0E0E | 13.28 | 8 | "Now" |
| svg | #D6D6D6 on #0E0E0E | 13.28 | 26 | "14" |
| html | #A7F3D0 on #0E0E0E | 15.05 | 4 | "Done" |
| html | #E6E6E6 on #0E0E0E | 15.47 | 1 | "EN" |
| svg | #E6E6E6 on #0E0E0E | 15.47 | 5 | "ui" |
| svg | #000000 on #E6E6E6 | 16.83 | 21 | "pred +213%" |
| html | #E6E6E6 on #000000 | 16.83 | 5 | "Home" |
| html | #FFFFFF on #121212 | 18.76 | 1 | "Home" |
| html | #FFFFFF on #0E0E0E | 19.30 | 27 | "Spec progress" |
| svg | #FFFFFF on #0E0E0E | 19.30 | 1 | "6/9" |
| html | #FFFFFF on #000000 | 21.00 | 4 | "Speckter" |

## Type

Inter (400, 500, 600, 700) for text, JetBrains Mono (400, 500, 700) for ids, codes, keys and labels.

| Token | Size / line | Use |
|---|---|---|
| `--t-display` | 600 28/1.15 (24 on phone) | reserved for the home greeting if enlarged |
| `--t-h1` | 600 22/1.2 | page title |
| `--t-h2` | 600 15/1.3 | card title |
| `--t-body` | 400 14/1.5 | body |
| `--t-small` | 400 13/1.45 | meta, hints |
| `--t-micro` | 500 11/1.2 mono, caps, +.14em | eyebrows, state chips |
| `--t-code` | 500 13/1.4 mono | codes, commands |
| `--t-num` | 600 30/1 | tile numbers |

## Font-size floor

Floor: 11px at desktop (1440), 12px at phone (390), for every label, SVG text and pill text included. SVG text is measured as rendered size (font-size times the diagram's scale; a small inline script raises any SVG label that would render under the floor, and words are shortened rather than shrunk). Smallest rendered text per page, measured in the browser:

| Page | 1440 | 390 |
|---|---|---|
| signin | 11.0px | 12.0px |
| signed-out | 11.0px | 12.0px |
| main | 11.0px | 12.0px |
| library | 11.0px | 12.0px |
| connections | 11.0px | 12.0px |
| model-key | 11.0px | 12.0px |
| closed | 11.0px | 12.0px |
| home | 11.0px | 12.0px |
| home-edit | 11.0px | 12.0px |
| home-light | 11.0px | 12.0px |

## Spacing, radii, borders

Spacing scale 4, 8, 12, 16, 24, 32, 48 (`--s1`..`--s7`). Page gutter 24 (16 on phone), content max-width 1280. Grid: 12 columns, 16 gap; tiles span 4, cards span 5/7/8/12; one column on phone.
Radii: card 2 (the component's near-square cards), control 10, pill 999, chip 6. Borders: always 1px (`--rule`; `--rule2` on hover; dashed `--rule3` in edit mode).

## Card anatomy (taken from the real component, `ink-orbit-features.tsx` from the 21st registry, recoloured to Graphite)

1. 1px `--rule` border, 16px radius, `--panel` fill, 24px padding (16 on phone).
2. Inner glow: 1px top inset highlight (`--cy-a07`) plus a radial wash from the top edge (`--cy-a06`).
3. Header row: mono caps eyebrow on the left, state chip or edit controls on the right.
4. Body: title, content, and where it helps a small diagram (graph, sparkline, bars, ring) drawn in `--fg`/`--fg4` lines on the card, never filled shapes.
5. Footer (optional): 1px top rule, a link or one meta line.
6. Hover: border to `--rule2` over 240ms.

### Ink Orbit mapping (from ink-orbit-features.tsx)

The page background is the component's hatch: `repeating-linear-gradient(135deg, var(--cy-a05) 0 1px, transparent 1px 10px)` on `--bg`. Cards are near-square (`--r-card` 2px), 1px border, `--panel` fill. Four corner brackets (12px, 1.5px, offset -6px) sit on every card; on hover they turn `--fg2` and move out 3px (300ms colour, 350ms cubic-bezier(.2,.8,.2,1)). Its greys map to existing tokens, no new hex: page #0b0b0b to `--bg`; hatch to `--cy-a05`; paper/card/raise (#121212, #181818, #1e1e1e) to `--panel`; ink #eee to `--fg2`; soft #c9c9c9 to `--fg4`; muted #8d8d8d and faint #5d5d5d to `--dim2` (the faint grey fails AA for text, so text never uses it); line #262626 to `--rule`; line-strong #363636 to `--track`; bracket #444 to `--rule3`; inverse tooltip to `--fg2` on `--bg`; presence green #22c55e to `--grn`. The drawn portraits (their own colours) became 22px initials discs.

| Tile / page | Component part used |
|---|---|
| Activity (home) | Flow card: team cluster, hub chip, report stack (viewBox 640x178, paths L1 M117,67 C196,67 210,100 262,100, L2, R1, R2 as written) |
| Mini graph (home), main graph | Dashed connectors with packets |
| Tickets (home) | Dashed connector spine with a packet |
| Connections (home and page) | Integrations hub: viewBox 300x150, tiles at (66,34) (66,116) (234,34) (234,116), hub 34x34, one tool at a time |
| Cost (home) | Insights chart: viewBox 300x136, pad 14, smooth cubic line, three grid lines, dashed forecast marker, scrub tooltip; the forecast part of the line is dashed 3 4 |
| Tests (home) | bars, one per check run on the spec’s PRs |

### Motion from the component (also in the table below)

| What | Value | Source |
|---|---|---|
| Card brackets on hover | colour .3s, move 3px .35s cubic-bezier(.2,.8,.2,1) | from ink-orbit-features.tsx |
| Dashed connector | stroke-dasharray 3 4, dashoffset to -14, 1.2s linear infinite, stroke 1.2 | from ink-orbit-features.tsx |
| Packet | r 2.2, animateMotion dur 2.2s + (i mod 2) x .6s, begin i x .35s, repeat indefinite | from ink-orbit-features.tsx |
| Hub chip halo and live dot | opacity 1 to .45, scale 1 to 1.35, 2s (dot 2.2s) ease-in-out infinite | from ink-orbit-features.tsx |
| New report sheet | from translate(14px,-10px) rotate(4deg), opacity 0, .7s cubic-bezier(.2,.8,.2,1); repeats every 2.8s (the component adds a report every 2800ms) | from ink-orbit-features.tsx |
| Avatar hover | scale 1.18, .35s cubic-bezier(.2,.8,.2,1); tooltip opacity .2s | from ink-orbit-features.tsx |
| Sync hub | one tool at a time, 1.7s each (6.8s cycle for four); active tool rises 2px; packet dur 1.1s | from ink-orbit-features.tsx |
| Cost line | draws in 1.8s cubic-bezier(.4,.1,.2,1) (pathLength 1); scrub on pointer move; end dot pulses | from ink-orbit-features.tsx |
| Page reveal | opacity and 18px rise, .8s cubic-bezier(.2,.7,.2,1) (the mocks use 240ms rise 8px) | from ink-orbit-features.tsx (shortened) |

Reduce motion: connector dashes, packets (removed, as the component does), pulses, sheet printing, hub cycling and the line draw all stop; the hub shows "3 of 4 connected" instead of the cycling label.

## States

Every control carries a `data-testid`; every region that loads, empties, errors or succeeds carries a `data-state` (spec 018). One pill style everywhere (tickets, connections, tests, state chips): outlined, 26px tall, mono caps; state is the border and text colour only, never a fill. Chip kinds: neutral (gray), ok (green, "done/pass"), bad (red, "wrong/error"), live (pulsing dot, "needs you / waiting"). Empty states are one sentence and a next step. Loading shows the card with `data-state="loading"` and a single gray bar shimmer (not drawn in these static mocks); error shows a red chip and the one-line cause.

## Motion

Nothing animates except what is listed. Everything below stops under `prefers-reduced-motion: reduce` (the mocks include that rule; the React build uses Motion's reduced-motion setting). No three.js.

| What | Effect | Duration | Easing |
|---|---|---|---|
| Page and card enter | fade + rise 8px | 240ms | cubic-bezier(.2,.7,.2,1) |
| Hover on buttons, nav, cards | background / border colour | 160ms / 240ms | same |
| Press on buttons | scale .98 | 160ms | same |
| Graph box added by an answer | scale .9 to 1 + fade | 600ms | same |
| Graph lines | dashes flow toward the target | 1.6s loop | linear |
| Sparkline | draws left to right once | 1.4s | same |
| Progress bar, ring | grow from the start once | 600ms / 1.2s | same |
| "Needs you" / waiting dot | opacity pulse | 2s loop | ease-in-out |
| Sign-in orbit rings | slow rotation | 60s and 90s loops | linear |
| Edit layout: tiles | tiny wiggle (+/-.25deg) | 2.4s loop | ease-in-out |
| Edit layout: lifted tile | rise 4px, solid border, deeper shadow | 160ms | same |
| Tab, spec and answer change (phase 3) | cross-fade + 8px slide | 240ms | same |
| Approval moment (phase 3) | the graph calms (lines stop), the Approve chip turns green and a ring completes | 1.2s | same |

## Phone rules (390 x 844)

Same components, reflowed. Top bar keeps the brand and Sign out; the page nav moves to a bottom tab bar (5 items, 52px tall). Grids become one column; the graph is the same graph laid out top to bottom (elkjs direction DOWN) so labels stay 12px. The add-tile picker becomes a bottom sheet over a scrim. Every button, link, input, tab, filter and radio is at least 44px tall (checked in the DOM at both widths; only the static diagram art is smaller). No horizontal scroll at 390.

## Tile home

Tiles (each is a card, 4 columns wide on desktop; rows are as tall as their tallest tile's content, 380px at most at 1440, with tiles in a row kept within about 45px of each other; Activity is 8 wide): Spec progress (ring), Open questions (list), Mini graph, Tickets, Tests (bars, failing in red), Cost (sparkline), Activity, Connections. Edit layout turns on drag handles and a remove cross on every tile; Add tile opens the picker (Closed specs, Model key, Library, Approvals); a removed tile returns to the picker. Changes save as made; Reset layout restores the default set (spec 019 FR-1802 decides which; this mock shows all eight). Data: Cost reads `GET /api/view` (`usage.usd` against `maxUsd`, calls against `maxCalls`), as today's spend meter does. Tests and Activity have NO data source today (`/api/events` only signals a change and keeps no history); spec 019 carries both as open questions for Eric.

## Security properties shown

Connections has no form for Linear or GitHub credentials, only the terminal commands. The model key page exists on the local listener only, its field is write-only and is cleared after saving; the public listener answers 404 (shown as a state).

## Not in these mocks

The 21st.dev "Ink Orbit" source could not be read (see PR description); the language is taken from its name. The loading shimmer, toasts and the approval moment are described above, not drawn.
