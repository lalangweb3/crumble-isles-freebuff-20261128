# Crumble Isles — design dossier

> A floating voxel island is eating itself. The rim falls away ring by ring while you run the shrinking disc for eight Sky Seeds, then wake the Beacon Tree before the island reaches its own heart.

## The pitch

Most voxel sandboxes hand you a world and ask what you want to build. Crumble Isles hands you a world with a countdown written into its geometry: the ground under your feet is also the clock. The island is 24 blocks in radius; every 14.29 seconds the outermost remaining ring is deleted, all the way in. There is no safe place to camp, no resource to hoard and no way to stop it — only a route to run, blocks to break, and a beacon at the centre that will be the last thing left.

The twist is legible from the first frame: you can *see* the sky through the island where you stood a minute ago.

## The island

One hand-built island, generated deterministically from seed `20261128`: a height-mapped mossy disc with a ragged coastline, a central beacon glade, and six original biomes arranged around it.

| Biome | Character | Signature blocks |
| --- | --- | --- |
| Verdant Meadow | soft rolling turf, broad-leaf trees | Meadow Turf, Timber, Frond |
| Ember Grove | scorched red soil, ember canopies | Cindershell, Cinder |
| Frost Shelf | pale rime and crystal spikes | Rime, Glowcrystal |
| Dune Flats | sand shelves and stone stacks | Dunegrain, Rockslate |
| Mushroom Hollow | mossy floor, red-capped shrooms | Moss, Shroom Stem, Shroom Cap |
| Crystal Strand | stone flats threaded with cyan spires | Glowcrystal, Rockslate |
| Beacon Glade | the heart: a crystal-crowned timber spire | Glowcrystal, Moss |

Eight Sky Seeds float one per biome plus two extras, all inside radius 13.5 so they are reachable before the rim gets tight. The sky gradient, cloud drift, fog and light shift with the biome you are standing in, so running the ring reads as travel rather than a reskin.

## Systems

### The crumble
`clearedRingsAt(t) = floor(t / (300/21))`, capped at 21. Each ring is a set of columns by distance from the centre; clearing a column removes every block in it and marks it unbuildable, so the edge is real, not a texture swap. The core within radius 2 is exempt: the Beacon Tree must be the last thing standing. All 21 rings are gone at exactly 300 seconds, at which point the run is lost anyway — the crumble reaching the beacon is the fail state, not a stalemate.

### Scoring that rewards nerve
- Each seed: **1000**.
- Each whole second left when the run ends: **10**.
- **Combo:** seeds taken within 18 seconds chain; every link after the first is **+500**. The HUD shows the live multiplier, so the greedy line — sprint across the disc for a second seed before the chain dies — is visible and risky.
- **Golden Seed:** meteor showers at 1:35 and 3:25 drop one; worth **+2000** and never required to win, so it is pure upside for players already running the rim.
- **The Great Crumble** at 60 seconds left: the palette shifts, the warning turns red, the next ring visibly erodes before it falls, and Sprig stops joking. It does not change the ring schedule — the drama is honest.

### Ranks and endings
The end screen grades the run: D Sky Wanderer, C, B Seed Seeker, B+ Rim Rider, A- Last Light, A Sky Gardener, S Beacon Warden. Grade depends on seeds and time left, with a golden-seed nod at 7/8. Each of the four endings — beacon awake, fell into the sky, crumble reached the beacon, time up — gets its own short story, so failure has a voice instead of a buzzer.

### Sprig, the Rim-Keeper
A named guide who comments on each seed, the golden drop, the Great Crumble and the final ring. Sprig is drawn entirely in CSS (layered radial gradients and a clipped leafy hood), appears in a dialogue card with a portrait, and never blocks play. The keeper is the game's warmth: the island is hostile, the character is not.

### Feel
- Block break/place with a raycast aim cage and a held-block preview.
- Seed orbs that bob and pulse; ring fall events spawn debris particles; meteor showers draw streaks and a screen flash.
- A software-rendered minimap shows the shrinking rim, the beacon, the seeds and your facing.
- Synthesized WebAudio blips for pickups, breaks and warnings — no audio files.

## Look

The renderer is a software voxel rasteriser on a 2D canvas: projected cube faces, back-face and neighbour culling, near clipping, depth sorting by face, and cached fog. The sky is a per-biome gradient with a cloud sea, drifting sun and clouds, a volumetric-looking beacon beam, billboard orbs, and a vignette. Type is system fonts; every icon, swatch and portrait is CSS or canvas. No CDN, no assets, no network at runtime.

Palette: deep ink navy, bone white, amber and ember for the island's warmth, teal for seeds and the keeper, violet only at the edges of the end screen. The title screen is deliberately quiet — the island is visible behind it, so the first click feels like stepping through glass.

## Controls

WASD move, mouse look, Space jump, Shift sprint, LMB break, RMB place, 1–6 or wheel palette, Esc pause, R restart.

## Verification

- `node test/test-core.js` — 25 checks, all passing: deterministic generation (digest `20342f8302e9248f`), single radius-24 landmass, six biomes plus glade, beacon shape, eight seed placement rules, break/place round-trips and refusals, ring geometry and the 21/300 schedule, incremental crumble, end-state core survival, collection radius, score/combo/golden arithmetic, ranks, endings, beacon growth, raycast and column helpers.
- `node main.ts` — runs those checks, then verifies the shipped bundle: required files, ≤ 993 game files and 48 MiB, no path over 1000 bytes, every local `src`/`href`/`import` resolves inside `game/`, no `http(s)` references, `fetch`/`XHR`/`WebSocket`, `@font-face` or `url(...)`; four 960×540 screenshots each under 256 KiB; a valid, non-trivial `dossier.json`.
- `node scripts/shot.js` — drives headless Chrome over CDP, waits on `window.__shotReady`, captures `01-title`, `02-midplay`, `03-edge`, `04-win`, fails on wrong dimensions, oversize files or any page exception.

## Files

```
game/world.js    rules and generation (shared by the browser and the tests)
game/render.js   software renderer, sky, particles, minimap
game/game.js     loop, input, physics, events, HUD, staging for screenshots
game/style.css   HUD, screens, code-drawn keeper portrait
game/index.html  canvas, HUD and screen markup
test/test-core.js 25 headless checks
main.ts          checks + output bundle + dossier.json
scripts/shot.js  screenshot capture
```

## Choices and trade-offs

- **No libraries.** The software renderer is slower than WebGL but fully deterministic, works in any headless browser, and keeps the bundle at five files and roughly 100 KiB.
- **Golden Seed is additive.** Making it required would turn an optional risk into a chore and break the "eight seeds" clarity of the pitch.
- **The Great Crumble is cosmetic.** Changing the ring schedule late would feel arbitrary; the tension comes from the light, the particles and the keeper, while the rules stay honest.
- **Staged screenshot scenes** (`?mode=…`) are part of the game's boot path, not separate mock-ups: they use the real world, HUD and camera, frozen after four frames.
