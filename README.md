# Crumble Isles

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/lalangweb3/crumble-isles-freebuff-20261128/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/lalangweb3/crumble-isles-freebuff-20261128/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

A first-person voxel sandbox on one floating island that is eating itself. The rim falls away ring by ring; gather all eight Sky Seeds and wake the Beacon Tree before the island reaches its own heart.

Everything — terrain, textures, sky, particles, HUD, even the keeper's portrait — is drawn in code. No libraries, no fonts, no image files, no network requests.

Bounty page: [make.fun/bounty/make-minecraft-01](https://make.fun/bounty/make-minecraft-01)

## Play

Serve the folder and open the game page; any static server will do.

```bash
python3 -m http.server 8080
# open http://localhost:8080/game/
```

Mouse look needs a desktop browser that grants pointer lock.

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

The Beacon Tree keeps a protected core of radius 2. Everything outside it is on a schedule: one ring every 300/21 ≈ 14.29 seconds, so all 21 rings have fallen by the five-minute mark and the playable disc has gone from 24 blocks of radius down to 3. Step past the current edge and you are falling into the sky.

## Rules

- **8 Sky Seeds**, one per biome plus two extras, each worth 1000 points.
- **Score** = seeds × 1000 + whole seconds left × 10, plus **combo** and **Golden Seed** bonuses.
- **Combo**: seeds taken less than 18 seconds apart chain, and every link after the first adds 500 (three in a row is +1000).
- **Meteor showers** at 1:35 and 3:25 bring a **Golden Seed** worth +2000; it is never needed to win.
- **The Great Crumble** starts with a minute left: the sky darkens, the nearest ring erodes in front of you, and Sprig drops the jokes.
- **Ranks** run D Sky Wanderer, C, B Seed Seeker, B+ Rim Rider, A- Last Light, A Sky Gardener, S Beacon Warden, and every way a run can end gets its own short story.
- Gather every seed to wake the beacon; fall, let the crumble reach the beacon, or let the clock expire and the isles take you instead.

## Build and verify

```bash
node test/test-core.js           # 25 world-rule checks, prints ALL CHECKS PASSED
node main.ts                     # runs the checks, builds /output, writes dossier.json
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # same, without /output
```

The build entry runs the headless checks, copies `game/` and `screenshots/` into the output directory, and writes `dossier.json` through the vendored make.fun library. Along the way it enforces the submission limits: at most 4 screenshots of 960×540 and 256 KiB each, at most 993 files and 48 MiB under `game/`, no asset references leaving the folder, and no network calls.

## Screenshots

```bash
node scripts/shot.js
```

The script serves the repo locally, starts the Playwright headless Chrome shell, drives it over the DevTools protocol and waits for `window.__shotReady` in each staged scene (`?mode=title|play|edge|win`) before writing `screenshots/01-title.jpg` through `04-win.jpg`. Point `CHROME_BIN` at a browser if it is installed elsewhere.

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
