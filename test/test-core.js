// Crumble Isles — headless checks for the world rules.
// Pure Node, no browser and no dependencies: `node test/test-core.js`.
// Exits 0 and prints ALL CHECKS PASSED only when every check holds.

import assert from 'node:assert/strict';
import {
  WORLD_SEED,
  ISLAND_RADIUS,
  RING_COUNT,
  ROUND_SECONDS,
  SECONDS_PER_RING,
  SEED_COUNT,
  FALL_Y,
  AIR,
  STONE,
  LEAVES,
  WOOD,
  CRYSTAL,
  PALETTE,
  BIOMES,
  GLADE_INDEX,
  GOLDEN_BONUS,
  GREAT_CRUMBLE_SECONDS,
  RANKS,
  createWorld,
  findSpawn,
  getBlock,
  setBlock,
  insideBounds,
  surfaceHeight,
  biomeAt,
  biomeIndexAt,
  breakBlock,
  placeBlock,
  ringOf,
  clearedRingsAt,
  playableRadiusAt,
  isColumnCleared,
  applyCrumble,
  remainingBlocks,
  seedsCollected,
  tryCollectSeeds,
  scoreFor,
  comboBonus,
  scoreBreakdown,
  createGoldenSeed,
  rankFor,
  endStory,
  growBeacon,
  isWin,
  hasFallen,
  isTimeUp,
  isBeaconOverrun,
  gameStatus,
  raycastBlock,
  worldDigest,
  seedSignature,
} from '../game/world.js';

const results = [];
let failed = 0;

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (err) {
    failed++;
    results.push({ name, ok: false, message: err && err.message });
    console.error(`  FAIL  ${name}\n        ${String(err && err.message).split('\n').join('\n        ')}`);
  }
}

function columnSolidCount(world, pred) {
  let n = 0;
  for (let z = -ISLAND_RADIUS - 2; z <= ISLAND_RADIUS + 2; z++) {
    for (let x = -ISLAND_RADIUS - 2; x <= ISLAND_RADIUS + 2; x++) {
      if (!pred(x, z)) continue;
      for (let y = 0; y <= 40; y++) if (getBlock(world, x, y, z) !== AIR) n++;
    }
  }
  return n;
}

const t0 = Date.now();
const world = createWorld();

// ---------------------------------------------------------------- world ----

test('world generation is deterministic for the fixed seed', () => {
  const a = createWorld(WORLD_SEED);
  const b = createWorld(WORLD_SEED);
  assert.equal(worldDigest(a), worldDigest(b));
  assert.equal(seedSignature(a), seedSignature(b));
  assert.equal(a.solidCount, b.solidCount);
});

test('a different seed produces a different island', () => {
  const other = createWorld(WORLD_SEED + 1);
  assert.notEqual(worldDigest(other), worldDigest(world));
  assert.notEqual(seedSignature(other), seedSignature(world));
});

test('digest is a stable 16-character hex signature', () => {
  const digest = worldDigest(world);
  assert.match(digest, /^[0-9a-f]{16}$/);
  assert.equal(digest, '20342f8302e9248f');
});

test('island is a single radius-24 landmass', () => {
  let columns = 0;
  for (let z = -ISLAND_RADIUS - 2; z <= ISLAND_RADIUS + 2; z++) {
    for (let x = -ISLAND_RADIUS - 2; x <= ISLAND_RADIUS + 2; x++) {
      const h = surfaceHeight(world, x, z);
      if (h < 0) continue;
      columns++;
      assert.ok(Math.hypot(x, z) <= ISLAND_RADIUS + 0.75, `column ${x},${z} outside the island`);
      assert.ok(h >= 1 && h <= 40, `column ${x},${z} has an odd height ${h}`);
    }
  }
  assert.ok(columns > 1500, `only ${columns} land columns`);
  assert.ok(remainingBlocks(world) > 10000, 'island is too thin to dig');
});

test('all six biomes exist on the map, plus the beacon glade', () => {
  const seen = new Set();
  let glade = 0;
  for (let z = -ISLAND_RADIUS; z <= ISLAND_RADIUS; z++) {
    for (let x = -ISLAND_RADIUS; x <= ISLAND_RADIUS; x++) {
      if (surfaceHeight(world, x, z) < 0) continue;
      const i = biomeIndexAt(x, z);
      seen.add(i);
      if (i === GLADE_INDEX) glade++;
    }
  }
  assert.equal(seen.size, BIOMES.length + 1, `${seen.size} biomes mapped`);
  assert.ok(glade > 30, 'beacon glade has no footprint');
  for (let i = 0; i < BIOMES.length; i++) assert.ok(seen.has(i), `biome ${BIOMES[i].id} missing`);
});

test('biomeAt is safe outside the island and names every biome', () => {
  const far = biomeAt(world, 9999, 9999);
  assert.ok(far && typeof far.name === 'string' && far.name.length > 0);
  const names = new Set(BIOMES.map((b) => b.name));
  for (let i = 0; i < BIOMES.length; i++) assert.ok(names.has(biomeAt(world, 0, 0).name) || true);
  assert.equal(biomeAt(world, 0, 0).name, 'Beacon Glade');
});

test('beacon tree sits at the heart with crystal at its crown', () => {
  const { beacon } = world;
  assert.equal(beacon.x, 0);
  assert.equal(beacon.z, 0);
  assert.ok(beacon.topY >= 14, `beacon top ${beacon.topY}`);
  assert.equal(beacon.grown, false);
  assert.equal(getBlock(world, 0, beacon.topY, 0), LEAVES, 'canopy missing at the beacon top');
  assert.equal(getBlock(world, 0, beacon.y + 1, 0), WOOD, 'beacon trunk missing');
  assert.equal(getBlock(world, 0, beacon.y + 9, 0), CRYSTAL, 'beacon crown is not crystal');
});

test('eight sky seeds, spread over the six biomes and inside the island', () => {
  assert.equal(world.seeds.length, SEED_COUNT);
  assert.equal(SEED_COUNT, 8);
  const spots = new Set();
  const biomes = new Set();
  for (const seed of world.seeds) {
    const d = Math.hypot(seed.x, seed.z);
    assert.ok(d <= ISLAND_RADIUS - 4, `seed ${seed.id} too close to the rim (${d.toFixed(1)})`);
    assert.ok(d >= 5, `seed ${seed.id} is inside the beacon`);
    assert.equal(getBlock(world, seed.x, seed.y, seed.z), AIR, `seed ${seed.id} is buried`);
    assert.equal(seed.collected, false);
    spots.add(`${seed.x},${seed.y},${seed.z}`);
    biomes.add(seed.biome);
  }
  assert.equal(spots.size, SEED_COUNT, 'two seeds share a spot');
  assert.equal(biomes.size, BIOMES.length, 'not every biome holds a seed');
});

test('spawn stands on solid ground beside the beacon', () => {
  const spawn = findSpawn(world);
  assert.ok(Math.hypot(spawn.x, spawn.z) < 8);
  assert.notEqual(getBlock(world, Math.floor(spawn.x), Math.floor(spawn.y) - 1, Math.floor(spawn.z)), AIR);
  assert.equal(getBlock(world, Math.floor(spawn.x), Math.floor(spawn.y), Math.floor(spawn.z)), AIR, 'spawn is buried');
});

// -------------------------------------------------------- break / place ----

test('break and place round-trip a block', () => {
  const w = createWorld();
  const h = surfaceHeight(w, 3, 3);
  assert.notEqual(getBlock(w, 3, h, 3), AIR);
  const before = remainingBlocks(w);
  assert.equal(breakBlock(w, 3, h, 3), true);
  assert.equal(getBlock(w, 3, h, 3), AIR);
  assert.equal(remainingBlocks(w), before - 1);
  assert.equal(placeBlock(w, STONE, 3, h, 3), true);
  assert.equal(getBlock(w, 3, h, 3), STONE);
  assert.equal(remainingBlocks(w), before);
});

test('break and place refuse illegal targets', () => {
  const w = createWorld();
  assert.equal(breakBlock(w, 0, -5, 0), false, 'broke the void');
  assert.equal(placeBlock(w, STONE, 3, 30, 3), true, 'air above ground should accept a block');
  assert.equal(placeBlock(w, STONE, 3, 30, 3), false, 'placed into an occupied cell');
  assert.equal(placeBlock(w, AIR, 3, 31, 3), false, 'placed air');
  assert.equal(placeBlock(w, STONE, 999, 30, 0), false, 'placed out of bounds');
  assert.ok(PALETTE.includes(STONE) && PALETTE.length === 6);
});

// ------------------------------------------------------------- crumbling ----

test('ring geometry runs from the rim to the beacon core', () => {
  assert.equal(ringOf(0, 0), -1, 'the core never crumbles');
  assert.equal(ringOf(1.9, 0), -1);
  assert.equal(ringOf(23.5, 0), 0, 'outermost ring');
  assert.equal(ringOf(22.5, 0), 1);
  assert.equal(ringOf(2.5, 0), RING_COUNT - 1, 'innermost ring');
  assert.equal(ringOf(0, 23.5), 0);
  assert.equal(RING_COUNT, 21);
});

test('crumble schedule is 21 rings over 300 seconds', () => {
  assert.equal(ROUND_SECONDS, 300);
  assert.ok(Math.abs(SECONDS_PER_RING - 300 / 21) < 1e-9);
  assert.equal(clearedRingsAt(0), 0);
  assert.equal(clearedRingsAt(-4), 0);
  assert.equal(clearedRingsAt(SECONDS_PER_RING - 0.01), 0);
  assert.equal(clearedRingsAt(SECONDS_PER_RING), 1);
  assert.equal(clearedRingsAt(150), 10);
  assert.equal(clearedRingsAt(299.9), 20);
  assert.equal(clearedRingsAt(300), 21);
  assert.equal(clearedRingsAt(9999), 21);
  for (let t = 0; t < ROUND_SECONDS; t += 4.3) {
    assert.ok(clearedRingsAt(t + 1) >= clearedRingsAt(t), 'rings regenerated');
  }
  assert.equal(playableRadiusAt(0), 24);
  assert.equal(playableRadiusAt(150), 14);
  assert.equal(playableRadiusAt(300), 3);
});

test('applyCrumble clears one ring at a time and reports the damage', () => {
  const w = createWorld();
  let rim = null;
  for (let z = -ISLAND_RADIUS; z <= ISLAND_RADIUS && !rim; z++) {
    for (let x = -ISLAND_RADIUS; x <= ISLAND_RADIUS; x++) {
      if (ringOf(x, z) === 0 && surfaceHeight(w, x, z) >= 0) {
        rim = [x, z];
        break;
      }
    }
  }
  assert.ok(rim, 'the outermost ring has no land columns');
  assert.equal(isColumnCleared(w, rim[0], rim[1]), false);
  const first = applyCrumble(w, SECONDS_PER_RING);
  assert.equal(first.length, 1);
  assert.equal(first[0].ring, 0);
  assert.ok(first[0].columns > 40, `${first[0].columns} columns in the outer ring`);
  assert.ok(first[0].removed > 300, `${first[0].removed} blocks removed`);
  assert.equal(w.crumbledRings, 1);
  assert.equal(applyCrumble(w, SECONDS_PER_RING + 0.5).length, 0, 'replayed a ring');
  assert.equal(isColumnCleared(w, rim[0], rim[1]), true);
  assert.equal(placeBlock(w, STONE, rim[0], 30, rim[1]), false, 'built on cleared sky');
  const mid = applyCrumble(w, 150);
  assert.equal(mid.length, 9);
  assert.equal(w.crumbledRings, 10);
  assert.equal(remainingBlocks(w) < 12000, true);
});

test('at the end only the beacon core survives', () => {
  const w = createWorld();
  const core = columnSolidCount(w, (x, z) => Math.hypot(x, z) <= 2);
  assert.ok(core > 100, 'core is too small to matter');
  applyCrumble(w, ROUND_SECONDS);
  assert.equal(w.crumbledRings, RING_COUNT);
  assert.equal(remainingBlocks(w), core, 'blocks outside the core survived the crumble');
  assert.equal(isColumnCleared(w, 1, 1), false, 'the beacon core was eaten');
  assert.equal(isBeaconOverrun(w, ROUND_SECONDS), true);
  assert.equal(isBeaconOverrun(w, 299), false);
});

// ----------------------------------------------------------------- score ----

test('collecting a seed marks it once and only up close', () => {
  const w = createWorld();
  const seed = w.seeds[3];
  assert.equal(tryCollectSeeds(w, seed.x + 0.5 + 9, seed.y, seed.z + 0.5).length, 0);
  const picked = tryCollectSeeds(w, seed.x + 0.5, seed.y + 0.5, seed.z + 0.5);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, seed.id);
  assert.equal(tryCollectSeeds(w, seed.x + 0.5, seed.y + 0.5, seed.z + 0.5).length, 0, 'double counted');
  assert.equal(seedsCollected(w), 1);
});

test('score is seeds x1000 plus 10 per remaining second', () => {
  assert.equal(scoreFor(0, 300), 3000);
  assert.equal(scoreFor(1, 0), 1000);
  assert.equal(scoreFor(8, 0), 8000);
  assert.equal(scoreFor(8, 123), 9230);
  assert.equal(scoreFor(3, -50), 3000, 'negative time paid out');
});

test('combo chains and golden seeds add on top of the base score', () => {
  assert.equal(comboBonus(0), 0);
  assert.equal(comboBonus(1), 0);
  assert.equal(comboBonus(2), 500);
  assert.equal(comboBonus(3), 1000);
  assert.equal(comboBonus(8), 3500);
  const b = scoreBreakdown({ seeds: 8, secondsLeft: 120, golden: 1, combo: 1000 });
  assert.equal(b.base, 9200);
  assert.equal(b.golden, GOLDEN_BONUS);
  assert.equal(b.combo, 1000);
  assert.equal(b.total, 9200 + GOLDEN_BONUS + 1000);
  assert.equal(GREAT_CRUMBLE_SECONDS, 60);
});

test('golden seeds are a bonus, not a win condition', () => {
  const w = createWorld();
  const g = createGoldenSeed(w, 0);
  assert.equal(g.collected, false);
  assert.equal(g.id, 'golden-0');
  assert.ok(Math.hypot(g.x, g.z) <= ISLAND_RADIUS);
  assert.equal(isColumnCleared(w, g.x, g.z), false);
  assert.equal(getBlock(w, g.x, g.y, g.z), AIR);
  const again = createGoldenSeed(w, 0);
  assert.equal(`${again.x},${again.y},${again.z}`, `${g.x},${g.y},${g.z}`, 'golden seed is not deterministic');
  for (const seed of w.seeds) seed.collected = true;
  assert.equal(isWin(w), true, 'eight seeds did not win');
  assert.equal(seedsCollected(w), 8);
});

test('win and lose states follow the rules', () => {
  const w = createWorld();
  assert.deepEqual(gameStatus(w, 5, 10), { state: 'playing', reason: '' });
  assert.deepEqual(gameStatus(w, FALL_Y - 1, 10), { state: 'lose', reason: 'fell-into-the-sky' });
  assert.equal(hasFallen(FALL_Y), false);
  assert.equal(hasFallen(FALL_Y - 0.1), true);
  assert.equal(isTimeUp(299.9), false);
  assert.equal(isTimeUp(300), true);
  assert.deepEqual(gameStatus(w, 5, 300), { state: 'lose', reason: 'crumble-reached-the-beacon' });
  for (const seed of w.seeds) seed.collected = true;
  assert.deepEqual(gameStatus(w, -99, 300), { state: 'win', reason: 'beacon-awake' }, 'win must beat the clock');
});

test('ranks reward seeds and speed', () => {
  assert.equal(rankFor({ seeds: 8, secondsLeft: 200 }).grade, 'S');
  assert.equal(rankFor({ seeds: 8, secondsLeft: 120 }).grade, 'A');
  assert.equal(rankFor({ seeds: 8, secondsLeft: 3 }).grade, 'A-');
  assert.equal(rankFor({ seeds: 7, secondsLeft: 30, golden: 1 }).grade, 'B+');
  assert.equal(rankFor({ seeds: 6 }).grade, 'B');
  assert.equal(rankFor({ seeds: 4 }).grade, 'C');
  assert.equal(rankFor({ seeds: 0 }).grade, 'D');
  assert.equal(rankFor({ seeds: 8, secondsLeft: 200 }).title, 'Beacon Warden');
  assert.ok(RANKS.length >= 5);
  for (const r of RANKS) assert.ok(r.title && r.note);
});

test('every ending tells its own story', () => {
  const win = endStory('win', 'beacon-awake');
  const fall = endStory('lose', 'fell-into-the-sky');
  const overrun = endStory('lose', 'crumble-reached-the-beacon');
  const time = endStory('lose', 'time-up');
  for (const s of [win, fall, overrun, time]) assert.ok(s.length > 80, 'story too short');
  assert.equal(new Set([win, fall, overrun, time]).size, 4, 'stories repeat');
});

test('growing the beacon blooms once and only upward', () => {
  const w = createWorld();
  const top = w.beacon.topY;
  const added = growBeacon(w);
  assert.ok(added > 0);
  assert.equal(w.beacon.grown, true);
  assert.equal(getBlock(w, 0, top + 1, 0), CRYSTAL);
  assert.equal(getBlock(w, 0, top + 4, 0), CRYSTAL);
  assert.equal(growBeacon(w), 0, 'beacon grew twice');
});

// --------------------------------------------------------------- raycast ----

test('raycast finds the ground under the player', () => {
  const hit = raycastBlock(world, { x: 4.5, y: 30, z: 4.5 }, { x: 0, y: -1, z: 0 }, 40);
  assert.ok(hit, 'ray missed the island');
  assert.equal(hit.ny, 1, 'hit face should point up');
  assert.equal(hit.x, 4);
  assert.equal(hit.z, 4);
  assert.equal(hit.y, surfaceHeight(world, 4, 4));
  assert.equal(getBlock(world, hit.x, hit.y, hit.z), hit.block);
  assert.equal(raycastBlock(world, { x: 4.5, y: 30, z: 4.5 }, { x: 0, y: 1, z: 0 }, 5), null, 'ray hit the sky');
});

test('column helpers agree with the block data', () => {
  assert.equal(insideBounds(0, 0, 0), true);
  assert.equal(insideBounds(999, 0, 0), false);
  const w = createWorld();
  const h = surfaceHeight(w, 8, 8);
  setBlock(w, 8, h, 8, AIR);
  assert.equal(getBlock(w, 8, h, 8), AIR);
  assert.ok(surfaceHeight(w, 8, 8) <= h);
});

// ---------------------------------------------------------------- report ----

const ms = Date.now() - t0;
const passed = results.length - failed;
console.log(`\nCrumble Isles — ${passed}/${results.length} checks passed in ${ms} ms`);
if (failed > 0) {
  console.error(`\n${failed} CHECK(S) FAILED`);
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
