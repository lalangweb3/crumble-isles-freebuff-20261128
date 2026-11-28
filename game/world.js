// Crumble Isles — island generation, crumble rules and scoring.
// No DOM in here: both the browser game and the Node checks import this module.

export const WORLD_SEED = 20261128;
export const ISLAND_RADIUS = 24;
export const SAFE_RADIUS = 2;
export const RING_COUNT = 21;
export const ROUND_SECONDS = 300;
export const SECONDS_PER_RING = ROUND_SECONDS / RING_COUNT;
export const SEED_COUNT = 8;
export const FALL_Y = -10;

// Block ids. The six palette blocks can be placed; anything solid can be broken.
export const AIR = 0;
export const TURF = 1;
export const LOAM = 2;
export const SLATE = 3;
export const TIMBER = 4;
export const FROND = 5;
export const DUNE = 6;
export const RIME = 7;
export const GLOW = 8;
export const CINDER = 9;
export const MOSS = 10;
export const SHROOM_STEM = 11;
export const SHROOM_CAP = 12;

export const PALETTE = [TURF, SLATE, TIMBER, FROND, DUNE, GLOW];

export const BLOCK_NAMES = {
  [AIR]: 'Sky',
  [TURF]: 'Meadow Turf',
  [LOAM]: 'Loam',
  [SLATE]: 'Rockslate',
  [TIMBER]: 'Timber',
  [FROND]: 'Frond',
  [DUNE]: 'Dunegrain',
  [RIME]: 'Rime',
  [GLOW]: 'Glowcrystal',
  [CINDER]: 'Cindershell',
  [MOSS]: 'Moss',
  [SHROOM_STEM]: 'Shroom Stem',
  [SHROOM_CAP]: 'Shroom Cap',
};

// Six wedge biomes around the island plus the glade at its centre.
export const BIOMES = [
  { id: 'verdant-meadow', name: 'Verdant Meadow', top: TURF, soil: LOAM },
  { id: 'ember-grove', name: 'Ember Grove', top: CINDER, soil: SLATE },
  { id: 'frost-shelf', name: 'Frost Shelf', top: RIME, soil: SLATE },
  { id: 'dune-flats', name: 'Dune Flats', top: DUNE, soil: DUNE },
  { id: 'mushroom-hollow', name: 'Mushroom Hollow', top: MOSS, soil: LOAM },
  { id: 'crystal-strand', name: 'Crystal Strand', top: SLATE, soil: SLATE },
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
// Noise. Everything below is seeded and integer-stable on purpose.
// ---------------------------------------------------------------------------

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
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

function hash01(x, z, seed) {
  return hashInt(x, z, seed) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function noise2(x, z, seed) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smooth(x - x0);
  const fz = smooth(z - z0);
  const a = hash01(x0, z0, seed);
  const b = hash01(x0 + 1, z0, seed);
  const c = hash01(x0, z0 + 1, seed);
  const d = hash01(x0 + 1, z0 + 1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fz;
}

function fbm(x, z, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, z * freq, (seed + i * 1013) | 0) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Voxel storage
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
  const previous = world.blocks[i];
  if (previous === id) return false;
  if (previous === AIR) world.solidCount++;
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
  if (Math.hypot(x, z) <= 5.5) return GLADE_INDEX;
  const turn = Math.atan2(z, x);
  return Math.floor(((turn + Math.PI) / (Math.PI * 2)) * BIOMES.length) % BIOMES.length;
}

export function biomeAt(world, x, z) {
  if (x < MIN_X || x > MAX_X || z < MIN_Z || z > MAX_Z) return { id: 'the-void', name: 'The Void' };
  const i = world.biomeMap[columnIndex(x, z)];
  return i === GLADE_INDEX ? { id: 'beacon-glade', name: 'Beacon Glade' } : BIOMES[i];
}

function coastline(x, z, seed) {
  const wobble = noise2(x * 0.13, z * 0.13, (seed ^ 0x51ed) | 0);
  return Math.min(ISLAND_RADIUS, 22.9 + wobble * 1.5);
}

function heightFor(x, z, distance, seed) {
  const n = fbm(x * 0.075, z * 0.075, seed, 3);
  let h = 7 + Math.round(n * 5);
  if (distance > 17) {
    const rim = (distance - 17) / 7;
    h -= Math.round(rim * rim * 3);
  }
  if (distance <= 6) h = 8 + Math.round(n * 1.2);
  return Math.max(3, h);
}

// ---------------------------------------------------------------------------
// Generation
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

  // 1. Columns, surface heights and the biome wedge map.
  for (let z = MIN_Z; z <= MAX_Z; z++) {
    for (let x = MIN_X; x <= MAX_X; x++) {
      const d = Math.hypot(x, z);
      const ci = columnIndex(x, z);
      const biome = biomeIndexAt(x, z);
      world.biomeMap[ci] = biome;
      if (d > coastline(x, z, seed)) {
        world.terrain[ci] = -1;
        continue;
      }
      const h = heightFor(x, z, d, seed);
      world.terrain[ci] = h;
      const info = biome === GLADE_INDEX ? { top: MOSS, soil: SLATE } : BIOMES[biome];
      const depth = 4 + Math.round((1 - Math.min(1, d / ISLAND_RADIUS)) * 7);
      const bottom = Math.max(1, h - depth);
      for (let y = bottom; y <= h; y++) {
        let id = SLATE;
        if (y === h) {
          id = info.top;
          if (biome === 5 && hash01(x, z, seed + 41) < 0.28) id = GLOW;
          if (biome === GLADE_INDEX) id = x * x + z * z <= 2 ? GLOW : MOSS;
        } else if (y >= h - 2) {
          id = info.soil;
          if (biome === 1 && hash01(x, z, seed + 77) < 0.35) id = CINDER;
        }
        setBlock(world, x, y, z, id);
      }
    }
  }

  const blob = (cx, cy, cz, id, radius) => {
    const r2 = radius * radius + 0.5;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy + dz * dz > r2) continue;
          if (getBlock(world, cx + dx, cy + dy, cz + dz) === AIR) {
            setBlock(world, cx + dx, cy + dy, cz + dz, id);
          }
        }
      }
    }
  };

  // 2. Decoration. Each column rolls its own stream, so scan order never matters.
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
        for (let i = 1; i <= trunk; i++) setBlock(world, x, h + i, z, TIMBER);
        blob(x, h + trunk + 1, z, FROND, 2);
      } else if (biome === 1 && roll < 0.035) {
        for (let i = 1; i <= 3; i++) setBlock(world, x, h + i, z, TIMBER);
        blob(x, h + 4, z, CINDER, 1);
        setBlock(world, x, h + 5, z, CINDER);
      } else if (biome === 2 && roll < 0.05) {
        const spike = 1 + Math.floor(rng() * 3);
        for (let i = 1; i <= spike; i++) setBlock(world, x, h + i, z, GLOW);
      } else if (biome === 3 && roll < 0.04) {
        setBlock(world, x, h + 1, z, DUNE);
        setBlock(world, x, h + 2, z, DUNE);
        setBlock(world, x, h + 3, z, SLATE);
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
        for (let i = 1; i <= spike; i++) setBlock(world, x, h + i, z, GLOW);
      }
    }
  }

  // 3. Beacon Tree: timber spire in the glade, crowned and ringed with glowcrystal.
  const baseY = world.terrain[columnIndex(0, 0)];
  for (let i = 1; i <= 8; i++) setBlock(world, 0, baseY + i, 0, TIMBER);
  blob(0, baseY + 9, 0, FROND, 3);
  setBlock(world, 0, baseY + 9, 0, GLOW);
  for (const [ax, az] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
    const anchorY = Math.max(surfaceHeight(world, ax, az), baseY);
    setBlock(world, ax, anchorY + 1, az, GLOW);
    setBlock(world, ax, anchorY + 2, az, GLOW);
  }
  world.beacon = { x: 0, y: baseY, z: 0, topY: baseY + 12, grown: false };

  // 4. Eight Sky Seeds: one per biome plus two extras, all inside the rim.
  const rng = mulberry32((seed ^ 0x7ac3) >>> 0);
  const spots = [];
  for (let i = 0; i < BIOMES.length; i++) {
    const angle = -Math.PI + (i + 0.5) * ((Math.PI * 2) / BIOMES.length);
    spots.push({ biome: i, angle, radius: 8.5 + rng() * 5 });
  }
  spots.push({ biome: 0, angle: -0.9, radius: 7.5 + rng() * 2.5 });
  spots.push({ biome: 3, angle: 2.1, radius: 7.5 + rng() * 2.5 });

  world.seeds = spots.map((spot, i) => {
    const x = Math.round(Math.cos(spot.angle) * spot.radius);
    const z = Math.round(Math.sin(spot.angle) * spot.radius);
    const ground = Math.max(3, surfaceHeight(world, x, z));
    let y = ground + 2;
    while (y < ground + 7 && getBlock(world, x, y, z) !== AIR) y++;
    return { id: i, biome: BIOMES[spot.biome].name, x, y, z, collected: false };
  });

  return world;
}

export function findSpawn(world) {
  const y = Math.max(3, surfaceHeight(world, 4, 4));
  return { x: 4.5, y: y + 1, z: 4.5 };
}

// ---------------------------------------------------------------------------
// Editing the island
// ---------------------------------------------------------------------------

export function breakBlock(world, x, y, z) {
  if (getBlock(world, x, y, z) === AIR) return false;
  setBlock(world, x, y, z, AIR);
  return true;
}

export function placeBlock(world, block, x, y, z) {
  if (block === AIR || block === undefined) return false;
  if (!insideBounds(x, y, z)) return false;
  if (getBlock(world, x, y, z) !== AIR) return false;
  if (isColumnCleared(world, x, z)) return false;
  return setBlock(world, x, y, z, block);
}

// ---------------------------------------------------------------------------
// The crumble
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
// Seeds, scoring and run states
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

export const GOLDEN_BONUS = 2000;
export const COMBO_WINDOW = 18;
export const GREAT_CRUMBLE_SECONDS = 60;

export function comboBonus(streak) {
  return streak > 1 ? (streak - 1) * 500 : 0;
}

export function scoreBreakdown({ seeds = 0, secondsLeft = 0, golden = 0, combo = 0 } = {}) {
  const base = scoreFor(seeds, secondsLeft);
  return {
    base,
    golden: golden * GOLDEN_BONUS,
    combo,
    total: base + golden * GOLDEN_BONUS + combo,
  };
}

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
  const fallback = RANKS.reduce((best, r) => (seeds >= r.min ? r : best), RANKS[0]);
  if (seeds === SEED_COUNT && secondsLeft >= 180) {
    return { title: 'Beacon Warden', grade: 'S', note: 'Eight seeds, three minutes spare. The isles will remember your name.' };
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
  return { title: fallback.title, grade: seeds >= 6 ? 'B' : seeds >= 4 ? 'C' : 'D', note: fallback.note };
}

export function endStory(state, reason) {
  if (state === 'win') {
    return 'The Beacon Tree takes the last seed and opens like a lantern. The isles hold, the rim rests, and somewhere below a fresh edge begins to form. Your name is cut into the bark in a hand that is not yours.';
  }
  if (reason === 'fell-into-the-sky') {
    return 'You step past the final ring and the sky accepts you. Far above, the keeper raises the lantern once, then lets it dim. The seeds will wait for another climber with steadier feet.';
  }
  if (reason === 'crumble-reached-the-beacon') {
    return 'The rim closes around the Beacon Tree. Its light folds inward, the isles curl like a fist around the dark, and the last seed goes out with the sound of a held breath released.';
  }
  return 'The clock runs dry. The rim takes the grove, then the hollow, then the glade, and the beacon sinks with the island still whispering your name into the cloud sea.';
}

export function growBeacon(world) {
  if (world.beacon.grown) return 0;
  world.beacon.grown = true;
  let added = 0;
  const top = world.beacon.topY;
  for (let i = 1; i <= 4; i++) if (setBlock(world, 0, top + i, 0, GLOW)) added++;
  for (let r = 1; r <= 4; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        if (setBlock(world, dx, top - 1, dz, GLOW)) added++;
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
// Voxel raycast, used for aiming, breaking and placing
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

export function worldDigest(world) {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < world.blocks.length; i++) {
    const v = world.blocks[i];
    a = Math.imul(a ^ v, 16777619) >>> 0;
    b = (Math.imul(b ^ (v + i), 2246822519) + 3266489917) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

export function seedSignature(world) {
  return world.seeds.map((s) => `${s.x},${s.y},${s.z}`).join('|');
}
