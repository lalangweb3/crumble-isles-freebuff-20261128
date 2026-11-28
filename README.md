# Crumble Isles

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/lalangweb3/crumble-isles-freebuff-20261128/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/lalangweb3/crumble-isles-freebuff-20261128/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

A first-person voxel sandbox on one floating island that is eating itself. The rim falls away ring by ring; gather all eight Sky Seeds and wake the Beacon Tree before the island reaches its own heart.

Everything — terrain, textures, sky, particles, HUD, even the keeper's portrait — is drawn in code. No libraries, no fonts, no image files, no network requests.

Bounty page: [make.fun/bounty/make-minecraft-01](https://make.fun/bounty/make-minecraft-01)

## Play

```bash
python3 -m http.server 8080
# open http://localhost:8080/game/
```

A desktop browser with pointer lock is required for mouse look.

| Input | Action |
| --- | --- |
| WASD | Move |
| Mouse | Look |
| Space | Jump |
| Shift | Sprint |
| Left mouse | Break block |
| Right mouse | Place block |
| 1–6 / wheel | Pick palette block |
| Esc / P | Pause |
| R | Restart (from pause or the end screen) |

The island starts with a safe core of radius 2 around the Beacon Tree. One ring crumbles every 300/21 ≈ 14.29 seconds, all 21 rings by the five-minute mark, so the playable disc shrinks from 24 blocks to 3. Standing past the current edge means falling into the sky.

## Rules

- **8 Sky Seeds**, one per biome plus two extras, each worth 1000 points.
- **Score** = seeds × 1000 + whole seconds left × 10, plus **combo** and **Golden Seed** bonuses.
- **Combo**: seeds collected within 18 seconds of each other chain; each link past the first adds 500 (a ×3 chain is +1000).
- **Meteor showers** at 1:35 and 3:25 drop a **Golden Seed** worth +2000 — never required to win.
- **The Great Crumble** begins with 60 seconds left: the sky turns, the next ring erodes visibly, and the keeper stops joking.
- **Ranks**: D Sky Wanderer → C → B Seed Seeker → B+ Rim Rider → A- Last Light → A Sky Gardener → S Beacon Warden, with a short ending story for each way the run ends.
- Win by gathering every seed (the beacon blooms); lose by falling, by the crumble reaching the beacon, or by running out of time.

## Build and verify

```bash
node test/test-core.js           # 25 world-rule checks, prints ALL CHECKS PASSED
node main.ts                     # runs the checks, builds /output, writes dossier.json
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # same, without /output
```

`main.ts` copies `game/` and `screenshots/` into the output directory and writes `dossier.json` with the vendored make.fun library. It also enforces the grader's limits: ≤ 4 screenshots at ≤ 256 KiB and 960×540, ≤ 993 files and 48 MiB under `game/`, no external asset references, no network calls.

## Screenshots

```bash
node scripts/shot.js
```

Starts a local static server, drives the Playwright headless Chrome shell over the DevTools protocol, waits for the game's `window.__shotReady` flag in each staged scene (`?mode=title|play|edge|win`) and writes `screenshots/01-title.jpg` … `04-win.jpg` at 960×540. Set `CHROME_BIN` if the browser lives somewhere else.

## Layout

```
main.ts              build entry: checks, output bundle, dossier.json
game/index.html      markup for the canvas, HUD and screens
game/style.css       all UI styling and the code-drawn keeper portrait
game/world.js        generation, break/place, crumble rings, seeds, score, ranks
game/render.js       software voxel renderer, sky, particles, minimap
game/game.js         loop, input, physics, events, HUD, scene staging
test/test-core.js    25 headless world-rule checks
scripts/shot.js      CDP screenshot capture
screenshots/         four 960×540 captures
DOSSIER.md           design dossier
```
