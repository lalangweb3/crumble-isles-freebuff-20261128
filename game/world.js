// Crumble Isles — world generation and rules.
// Pure JavaScript with no DOM access: the browser game and the Node checks share this file.

export const WORLD_SEED = 20261128;
export const ISLAND_RADIUS = 24;
export const SAFE_RADIUS = 2; // the beacon core never crumbles
export const RING_COUNT = 21;
export const ROUND_SECONDS = 300;
export const SECONDS_PER_RING = ROUND_SECONDS / RING_COUNT;
export const SEED_COUNT = 8;
export const FALL_Y = -10;

// Block ids. Every block is breakable; the six in PALETTE can be placed again.
export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const WOOD = 4;
export const LEAVES = 5;
export const SAND = 6;
export const SNOW = 7;
export const CRYSTAL = 8;
export const EMBER = 9;
export const MOSS = 10;
export const SHROOM_STEM = 11;
export const SHROOM_CAP = 12;

export const PALETTE = [GRASS, STONE, WOOD, LEAVES, SAND, CRYSTAL];

export const BLOCK_NAMES = {
  [AIR]: 'Air',
  [GRASS]: 'Meadow Turf',
  [DIRT]: 'Loam',
  [STONE]: 'Rockslate',
  [WOOD]: 'Timber',
  [LEAVES]: 'Frond',
  [SAND]: 'Dunegrain',
  [SNOW]: 'Rime',
  [CRYSTAL]: 'Glowcrystal',
  [EMBER]: 'Cindershell',
  [MOSS]: 'Moss',
  [SHROOM_STEM]: 'Shroom Stem',
  [SHROOM_CAP]: 'Shroom Cap',
};

// Six original biomes around the island, plus the beacon glade at its heart.
export const BIOMES = [
  { id: 'verdant-meadow', name: 'Verdant Meadow', top: GRASS, soil: DIRT },
  { id: 'ember-grove', name: 'Ember Grove', top: EMBER, soil: STONE },
  { id: 'frost-shelf', name: 'Frost Shelf', top: SNOW, soil: STONE },
  { id: 'dune-flats', name: 'Dune Flats', top: SAND, soil: SAND },
  { id: 'mushroom-hollow', name: 'Mushroom Hollow', top: MOSS, soil: DIRT },
  { id: 'crystal-strand', name: 'Crystal Strand', top: STONE, soil: STONE },
];
export const GLADE_INDEX = BIOMES.length;

const MIN_X = -ISLAND_RADIUS - 2;
const MAX_X = ISLAND_RADIUS + 2;
const MIN_Z = MIN_X;
const MAX_Z = MAX_X;
const MAX_Y = 30;
const SX = MAX_X - MIN_X + 1;
const SZ = MAX_Z - MIN_Z + 1;
const SY = MAX_Y + 1;

export const DIMS = { MIN_X, MAX_X, MIN_Z, MAX_Z, MAX_Y, SX, SZ, SY };

// ---------------------------------------------------------------------------
// Deterministic randomness: mulberry32, seeded from the fixed world seed.
// ---------------------------------------------------------------------------

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashInt(x, z, seed) {
  let h = (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

function hash2(x, z, seed) {
  return hashInt(x, z, seed) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x, z, seed) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smoothstep(x - x0);
  const fz = smoothstep(z - z0);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}

function fbm(x, z, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, z * freq, (seed + i * 1013) | 0) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Columns, blocks, biomes
// ---------------------------------------------------------------------------

export function columnIndex(x, z) {
  return (z - MIN_Z) * SX + (x - MIN_X);
}

export function insideBounds(x, y, z) {
  return x >= MIN_X && x <= MAX_X && z >= MIN_Z && z <= MAX_Z && y >= 0 && y <= MAX_Y;
}

export function getBlock(world, x, y, z) {
  if (!insideBounds(x, y, z)) return AIR;
  return world.blocks[(y * SZ + (z - MIN_Z)) * SX + (x - MIN_X)];
}

export function setBlock(world, x, y, z, id) {
  if (!insideBounds(x, y, z)) return false;
  const i = (y * SZ + (z - MIN_Z)) * SX + (x - MIN_X);
  const before = world.blocks[i];
  if (before === id) return false;
  if (before === AIR) world.solidCount++;
  if (id === AIR) world.solidCount--;
  world.blocks[i] = id;
  return true;
}

export function isSolid(world, x, y, z) {
  return getBlock(world, x, y, z) !== AIR;
}

export function surfaceHeight(world, x, z) {
  if (x < MIN_X || x > MAX_X || z < MIN_Z || z > MAX_Z) return -1;
  return world.terrain[columnIndex(x, z)];
}

export function biomeIndexAt(x, z) {
  const d = Math.hypot(x, z);
  if (d <= 5.5) return GLADE_INDEX;
  const angle = Math.atan2(z, x); // -PI..PI
  const sector = Math.floor(((angle + Math.PI) / (Math.PI * 2)) * BIOMES.length) % BIOMES.length;
  return sector;
}

export function biomeAt(world, x, z) {
  if (x < MIN_X || x > MAX_X || z < MIN_Z || z > MAX_Z) return { id: 'the-void', name: 'The Void' };
  const index = world.biomeMap[columnIndex(x, z)];
  return index === GLADE_INDEX ? { id: 'beacon-glade', name: 'Beacon Glade' } : BIOMES[index];
}

function islandEdgeAt(x, z, seed) {
  // Slightly ragged coastline, always inside the crumbling rim.
  return Math.min(ISLAND_RADIUS, 22.9 + valueNoise(x * 0.13, z * 0.13, (seed ^ 0x51ed) | 0) * 1.5);
}

function surfaceFor(x, z, d, seed) {
  const n = fbm(x * 0.075, z * 0.075, seed, 3);
  let h = 7 + Math.round(n * 5);
  if (d > 17) {
    const rim = (d - 17) / 7;
    h -= Math.round(rim * rim * 3);
  }
  if (d <= 6) h = 8 + Math.round(n * 1.2);
  return Math.max(3, h);
}

// ---------------------------------------------------------------------------
// Island generation
// ---------------------------------------------------------------------------

export function createWorld(seed = WORLD_SEED) {
  const world = {
    seed,
    blocks: new Uint8Array(SX * SY * SZ),
    terrain: new Int16Array(SX * SZ),
    biomeMap: new Uint8Array(SX * SZ),
    clearedColumns: new Uint8Array(SX * SZ),
    solidCount: 0,
    seeds: [],
    beacon: { x: 0, y: 0, z: 0, topY: 0, grown: false },
    crumbledRings: 0,
    crumbledColumns: 0,
  };

  // Pass 1: solid columns, surface heights and biome map.
  for (let z = MIN_Z; z <= MAX_Z; z++) {
    for (let x = MIN_X; x <= MAX_X; x++) {
      const d = Math.hypot(x, z);
      const edge = islandEdgeAt(x, z, seed);
      const ci = columnIndex(x, z);
      const biome = biomeIndexAt(x, z);
      world.biomeMap[ci] = biome;
      if (d > edge) {
        world.terrain[ci] = -1;
        continue;
      }
      const h = surfaceFor(x, z, d, seed);
      world.terrain[ci] = h;
      const info = biome === GLADE_INDEX ? { top: MOSS, soil: STONE } : BIOMES[biome];
      const depth = 4 + Math.round((1 - Math.min(1, d / ISLAND_RADIUS)) * 7);
      const bottom = Math.max(1, h - depth);
      for (let y = bottom; y <= h; y++) {
        let id = STONE;
        if (y === h) {
          id = info.top;
          if (biome === 5 && hash2(x, z, seed + 41) < 0.28) id = CRYSTAL;
          if (biome === GLADE_INDEX) id = (x * x + z * z <= 2) ? CRYSTAL : MOSS;
        } else if (y >= h - 2) {
          id = info.soil;
          if (biome === 1 && hash2(x, z, seed + 77) < 0.35) id = EMBER;
        }
        setBlock(world, x, y, z, id);
      }
    }
  }

  // Pass 2: per-biome decorations. Each column seeds its own RNG, so the order
  // of the loop never changes the result.
  const canopy = (cx, cy, cz, id, radius) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy + dz * dz > radius * radius + 0.5) continue;
          const x = cx + dx;
          const y = cy + dy;
          const z = cz + dz;
          if (getBlock(world, x, y, z) === AIR) setBlock(world, x, y, z, id);
        }
      }
    }
  };

  for (let z = MIN_Z; z <= MAX_Z; z++) {
    for (let x = MIN_X; x <= MAX_X; x++) {
      const ci = columnIndex(x, z);
      const h = world.terrain[ci];
      if (h < 0) continue;
      const biome = world.biomeMap[ci];
      if (biome === GLADE_INDEX) continue;
      const d = Math.hypot(x, z);
      if (d < 8.5 || d > 20) continue;
      const rng = mulberry32(hashInt(x, z, seed ^ 0x2f6b));
      const roll = rng();

      if (biome === 0 && roll < 0.045) {
        const trunk = 3 + Math.floor(rng() * 2);
        for (let i = 1; i <= trunk; i++) setBlock(world, x, h + i, z, WOOD);
        canopy(x, h + trunk + 1, z, LEAVES, 2);
      } else if (biome === 1 && roll < 0.035) {
        for (let i = 1; i <= 3; i++) setBlock(world, x, h + i, z, WOOD);
        canopy(x, h + 4, z, EMBER, 1);
        setBlock(world, x, h + 5, z, EMBER);
      } else if (biome === 2 && roll < 0.05) {
        const spike = 1 + Math.floor(rng() * 3);
        for (let i = 1; i <= spike; i++) setBlock(world, x, h + i, z, CRYSTAL);
      } else if (biome === 3 && roll < 0.04) {
        setBlock(world, x, h + 1, z, SAND);
        setBlock(world, x, h + 2, z, SAND);
        setBlock(world, x, h + 3, z, STONE);
      } else if (biome === 4 && roll < 0.05) {
        const stem = 2 + Math.floor(rng() * 2);
        for (let i = 1; i <= stem; i++) setBlock(world, x, h + i, z, SHROOM_STEM);
        const capY = h + stem + 1;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) setBlock(world, x + dx, capY, z + dz, SHROOM_CAP);
        }
        setBlock(world, x, capY + 1, z, SHROOM_CAP);
      } else if (biome === 5 && roll < 0.06) {
        const spike = 1 + Math.floor(rng() * 2);
        for (let i = 1; i <= spike; i++) setBlock(world, x, h + i, z, CRYSTAL);
      }
    }
  }

  // Beacon Tree at the island's heart: a glowing timber spire.
  const cy = world.terrain[columnIndex(0, 0)];
  const trunkHeight = 8;
  for (let i = 1; i <= trunkHeight; i++) setBlock(world, 0, cy + i, 0, WOOD);
  canopy(0, cy + trunkHeight + 1, 0, LEAVES, 3);
  setBlock(world, 0, cy + trunkHeight + 1, 0, CRYSTAL);
  for (const [ax, az] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
    const anchorY = Math.max(surfaceHeight(world, ax, az), cy);
    setBlock(world, ax, anchorY + 1, az, CRYSTAL);
    setBlock(world, ax, anchorY + 2, az, CRYSTAL);
  }
  world.beacon = { x: 0, y: cy, z: 0, topY: cy + trunkHeight + 4, grown: false };

  // Sky Seeds: one in each biome, plus two extra, all inside the safe-to-explore ring.
  const seedRng = mulberry32((seed ^ 0x7ac3) >>> 0);
  const positions = [];
  for (let i = 0; i < BIOMES.length; i++) {
    positions.push({ biome: i, angle: -Math.PI + (i + 0.5) * ((Math.PI * 2) / BIOMES.length), radius: 8.5 + seedRng() * 5 });
  }
  positions.push({ biome: 0, angle: -0.9, radius: 7.5 + seedRng() * 2.5 });
  positions.push({ biome: 3, angle: 2.1, radius: 7.5 + seedRng() * 2.5 });

  world.seeds = positions.map((p, i) => {
    const x = Math.round(Math.cos(p.angle) * p.radius);
    const z = Math.round(Math.sin(p.angle) * p.radius);
    const ground = Math.max(3, surfaceHeight(world, x, z));
    let y = ground + 2;
    // Keep each orb in open air, clear of canopies and mushroom caps.
    while (y < ground + 7 && getBlock(world, x, y, z) !== AIR) y++;
    return { id: i, biome: BIOMES[p.biome].name, x, y, z, collected: false };
  });

  return world;
}

export function findSpawn(world) {
  const y = Math.max(3, surfaceHeight(world, 4, 4));
  return { x: 4.5, y: y + 1, z: 4.5 };
}

// ---------------------------------------------------------------------------
// Break / place
// ---------------------------------------------------------------------------

export function breakBlock(world, x, y, z) {
  const id = getBlock(world, x, y, z);
  if (id === AIR) return false;
  setBlock(world, x, y, z, AIR);
  return true;
}

export function placeBlock(world, block, x, y, z) {
  if (block === AIR || block === undefined) return false;
  if (!insideBounds(x, y, z)) return false;
  if (getBlock(world, x, y, z) !== AIR) return false;
  if (isColumnCleared(world, x, z)) return false; // nothing holds a block up out there
  return setBlock(world, x, y, z, block);
}

// ---------------------------------------------------------------------------
// The twist: the rim crumbles inward, ring by ring.
// ---------------------------------------------------------------------------

export function ringOf(x, z) {
  const d = Math.hypot(x, z);
  if (d <= SAFE_RADIUS) return -1;
  return Math.min(RING_COUNT - 1, Math.max(0, Math.floor(ISLAND_RADIUS - d)));
}

export function clearedRingsAt(elapsedSeconds) {
  if (!(elapsedSeconds > 0)) return 0;
  return Math.min(RING_COUNT, Math.floor(elapsedSeconds / SECONDS_PER_RING));
}

export function playableRadiusAt(elapsedSeconds) {
  return ISLAND_RADIUS - clearedRingsAt(elapsedSeconds);
}

export function isColumnCleared(world, x, z) {
  if (x < MIN_X || x > MAX_X || z < MIN_Z || z > MAX_Z) return true;
  return world.clearedColumns[columnIndex(x, z)] === 1;
}

export function clearColumn(world, x, z) {
  const ci = columnIndex(x, z);
  if (world.clearedColumns[ci]) return 0;
  world.clearedColumns[ci] = 1;
  world.crumbledColumns++;
  let removed = 0;
  for (let y = 0; y <= MAX_Y; y++) {
    if (getBlock(world, x, y, z) !== AIR) {
      setBlock(world, x, y, z, AIR);
      removed++;
    }
  }
  world.terrain[ci] = -1;
  return removed;
}

/**
 * Clears every ring that should have fallen by `elapsedSeconds`.
 * Returns the rings cleared by this call, each with the blocks it took.
 */
export function applyCrumble(world, elapsedSeconds) {
  const target = clearedRingsAt(elapsedSeconds);
  const steps = [];
  while (world.crumbledRings < target) {
    const ring = world.crumbledRings;
    let removed = 0;
    let columns = 0;
    for (let z = MIN_Z; z <= MAX_Z; z++) {
      for (let x = MIN_X; x <= MAX_X; x++) {
        if (ringOf(x, z) !== ring) continue;
        if (isColumnCleared(world, x, z)) continue;
        const took = clearColumn(world, x, z);
        if (took > 0) {
          removed += took;
          columns++;
        }
      }
    }
    world.crumbledRings++;
    steps.push({ ring, columns, removed });
  }
  return steps;
}

export function remainingBlocks(world) {
  return world.solidCount;
}

// ---------------------------------------------------------------------------
// Seeds, score, win and lose
// ---------------------------------------------------------------------------

export function seedsCollected(world) {
  let n = 0;
  for (const seed of world.seeds) if (seed.collected) n++;
  return n;
}

export function tryCollectSeeds(world, px, py, pz, radius = 1.7) {
  const picked = [];
  for (const seed of world.seeds) {
    if (seed.collected) continue;
    const dx = seed.x + 0.5 - px;
    const dy = seed.y + 0.5 - py;
    const dz = seed.z + 0.5 - pz;
    if (dx * dx + dy * dy + dz * dz <= radius * radius) {
      seed.collected = true;
      picked.push(seed);
    }
  }
  return picked;
}

export function scoreFor(collected, secondsRemaining) {
  return collected * 1000 + Math.max(0, Math.ceil(secondsRemaining)) * 10;
}

// ---------------------------------------------------------------------------
// Golden seeds, combo scoring and end-of-run ranks
// ---------------------------------------------------------------------------

export const GOLDEN_BONUS = 2000;
export const COMBO_WINDOW = 18; // seconds between seeds to keep a chain alive
export const GREAT_CRUMBLE_SECONDS = 60;

export function comboBonus(streak) {
  return streak > 1 ? (streak - 1) * 500 : 0;
}

export function scoreBreakdown({ seeds = 0, secondsLeft = 0, golden = 0, combo = 0 }) {
  const base = scoreFor(seeds, secondsLeft);
  return {
    base,
    golden: golden * GOLDEN_BONUS,
    combo,
    total: base + golden * GOLDEN_BONUS + combo,
  };
}

// A meteor-shower drop: rare, worth double, and never required to win.
export function createGoldenSeed(world, index = 0) {
  const rng = mulberry32((world.seed ^ (0x51f1 + index * 7919)) >>> 0);
  const angle = rng() * Math.PI * 2;
  const radius = 6 + rng() * 8;
  let x = Math.round(Math.cos(angle) * radius);
  let z = Math.round(Math.sin(angle) * radius);
  if (isColumnCleared(world, x, z) || surfaceHeight(world, x, z) < 0) {
    x = 3;
    z = 0;
  }
  const ground = Math.max(3, surfaceHeight(world, x, z));
  let y = ground + 2;
  while (y < ground + 7 && getBlock(world, x, y, z) !== AIR) y++;
  return { id: 'golden-' + index, x, y, z, collected: false };
}

export const RANKS = [
  { min: 0, title: 'Sky Wanderer', note: 'Touched the isles, kept the lantern low.' },
  { min: 4, title: 'Rim Runner', note: 'Learned that the edge is a direction, not a wall.' },
  { min: 6, title: 'Seed Seeker', note: 'Half the sky in your pockets.' },
  { min: 7, title: 'Beacon Kin', note: 'The tree leaned toward you.' },
  { min: 8, title: 'Sky Gardener', note: 'Every seed found a hand.' },
];

export function rankFor({ seeds = 0, secondsLeft = 0, golden = 0 } = {}) {
  let rank = RANKS[0];
  for (const r of RANKS) if (seeds >= r.min) rank = r;
  if (seeds === SEED_COUNT && secondsLeft >= 180) {
    return { title: 'Beacon Warden', grade: 'S', note: 'Eight seeds, three minutes to spare. The isles will remember your name.' };
  }
  if (seeds === SEED_COUNT && secondsLeft >= 90) {
    return { title: 'Sky Gardener', grade: 'A', note: 'Every seed found a hand, and the beacon bloomed in time.' };
  }
  if (seeds === SEED_COUNT) {
    return { title: 'Last Light', grade: 'A-', note: 'The beacon woke with seconds to spare.' };
  }
  if (seeds >= 7 && golden > 0) {
    return { title: 'Rim Rider', grade: 'B+', note: 'One seed short, one golden memory long.' };
  }
  return { title: rank.title, grade: seeds >= 6 ? 'B' : seeds >= 4 ? 'C' : 'D', note: rank.note };
}

export function endStory(state, reason) {
  if (state === 'win') {
    return 'The Beacon Tree drinks the last seed and blooms into light. The isles hold, the rim rests, and somewhere below a new edge begins to form. Your name is cut into the beacon bark.';
  }
  if (reason === 'fell-into-the-sky') {
    return 'You step past the last ring and the sky takes you. Far above, the keeper lifts the lantern once, then lets it dim. The seeds will wait for another climber.';
  }
  if (reason === 'crumble-reached-the-beacon') {
    return 'The rim closes on the Beacon Tree. Its light folds inward, the isles curl like a fist around the dark, and the last seed goes out with a sound like a held breath.';
  }
  return 'The clock runs dry. The rim takes the grove, then the hollow, then the glade, and the beacon sinks with the island still whispering your name.';
}

export function growBeacon(world) {
  if (world.beacon.grown) return 0;
  world.beacon.grown = true;
  let added = 0;
  const top = world.beacon.topY;
  for (let i = 1; i <= 4; i++) {
    if (setBlock(world, 0, top + i, 0, CRYSTAL)) added++;
  }
  for (let r = 1; r <= 4; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        if (setBlock(world, dx, top - 1, dz, CRYSTAL)) added++;
      }
    }
  }
  return added;
}

export function isWin(world) {
  return seedsCollected(world) === world.seeds.length;
}

export function hasFallen(playerY) {
  return playerY < FALL_Y;
}

export function isTimeUp(elapsedSeconds) {
  return elapsedSeconds >= ROUND_SECONDS;
}

export function isBeaconOverrun(world, elapsedSeconds) {
  return clearedRingsAt(elapsedSeconds) >= RING_COUNT;
}

export function gameStatus(world, playerY, elapsedSeconds) {
  if (isWin(world)) return { state: 'win', reason: 'beacon-awake' };
  if (hasFallen(playerY)) return { state: 'lose', reason: 'fell-into-the-sky' };
  if (isBeaconOverrun(world, elapsedSeconds)) return { state: 'lose', reason: 'crumble-reached-the-beacon' };
  if (isTimeUp(elapsedSeconds)) return { state: 'lose', reason: 'time-up' };
  return { state: 'playing', reason: '' };
}

// ---------------------------------------------------------------------------
// Voxel raycast (used for breaking, placing and the aim highlight)
// ---------------------------------------------------------------------------

export function raycastBlock(world, origin, dir, maxDistance = 6) {
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;

  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const stepX = dx >= 0 ? 1 : -1;
  const stepY = dy >= 0 ? 1 : -1;
  const stepZ = dz >= 0 ? 1 : -1;

  const tDeltaX = Math.abs(1 / (dx || 1e-9));
  const tDeltaY = Math.abs(1 / (dy || 1e-9));
  const tDeltaZ = Math.abs(1 / (dz || 1e-9));

  let tMaxX = ((dx > 0 ? x + 1 - origin.x : origin.x - x) || 1e-9) * tDeltaX;
  let tMaxY = ((dy > 0 ? y + 1 - origin.y : origin.y - y) || 1e-9) * tDeltaY;
  let tMaxZ = ((dz > 0 ? z + 1 - origin.z : origin.z - z) || 1e-9) * tDeltaZ;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let t = 0;

  for (let i = 0; i < 128; i++) {
    if (t > maxDistance) return null;
    if (isSolid(world, x, y, z)) {
      return { x, y, z, nx, ny, nz, distance: t, block: getBlock(world, x, y, z) };
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }
  }
  return null;
}

// A stable digest of a world's blocks, for the determinism checks.
export function worldDigest(world) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < world.blocks.length; i++) {
    const v = world.blocks[i];
    h1 = Math.imul(h1 ^ v, 16777619) >>> 0;
    h2 = (Math.imul(h2 ^ (v + i), 2246822519) + 3266489917) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function seedSignature(world) {
  return world.seeds.map((s) => `${s.x},${s.y},${s.z}`).join('|');
}
