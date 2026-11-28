// Crumble Isles — main loop, input, physics, events, HUD and screens.
// The rules live in world.js; this module only drives them and touches the DOM.

import * as W from './world.js';
import { createRenderer } from './render.js';

const canvas = document.getElementById('game');
const minimap = document.getElementById('minimap');
const renderer = createRenderer(canvas, minimap);

const el = {
  hud: document.getElementById('hud'),
  seeds: document.getElementById('seedCount'),
  golden: document.getElementById('goldenCount'),
  time: document.getElementById('timeLeft'),
  timeStat: document.getElementById('timeStat'),
  score: document.getElementById('score'),
  combo: document.getElementById('comboBadge'),
  biome: document.getElementById('biomeTag'),
  ringWarn: document.getElementById('ringWarn'),
  ringIn: document.getElementById('ringIn'),
  toast: document.getElementById('toast'),
  banner: document.getElementById('banner'),
  bannerTitle: document.getElementById('bannerTitle'),
  bannerSub: document.getElementById('bannerSub'),
  keeper: document.getElementById('keeper'),
  keeperLine: document.getElementById('keeperLine'),
  blockBar: document.getElementById('blockBar'),
  title: document.getElementById('title'),
  pause: document.getElementById('pause'),
  end: document.getElementById('end'),
  endKicker: document.getElementById('endKicker'),
  endTitle: document.getElementById('endTitle'),
  endReason: document.getElementById('endReason'),
  endSeeds: document.getElementById('endSeeds'),
  endTime: document.getElementById('endTime'),
  endScore: document.getElementById('endScore'),
  endRank: document.getElementById('endRank'),
  endNote: document.getElementById('endNote'),
  endStory: document.getElementById('endStory'),
};

// The screenshot script drives the game through these staged scenes.
const query = new URLSearchParams(location.search);
const shotMode = query.get('mode');
const isShot = ['title', 'play', 'edge', 'win'].includes(shotMode);

const BLOCK_SWATCH = {
  [W.TURF]: '#80b252',
  [W.LOAM]: '#866444',
  [W.SLATE]: '#888e98',
  [W.TIMBER]: '#9a7446',
  [W.FROND]: '#4c8e56',
  [W.DUNE]: '#dec88c',
  [W.RIME]: '#eef5fa',
  [W.GLOW]: '#70e4ee',
  [W.CINDER]: '#d86236',
  [W.MOSS]: '#58864a',
  [W.SHROOM_STEM]: '#e2d4bc',
  [W.SHROOM_CAP]: '#d0564c',
};

const BODY = {
  radius: 0.3,
  height: 1.75,
  eye: 1.62,
  walk: 5,
  sprint: 7.6,
  jump: 8.7,
  gravity: 25,
};

const KEEPER_START =
  'Eight Sky Seeds, and the rim is already hungry. Run the ring, not the middle — and come back before the beacon goes dark.';
const KEEPER_SEEDS = [
  'One down. The rim notices every seed you take.',
  'Two. You move like someone who wants to be remembered.',
  'Three. The beacon is listening now.',
  'Four. Half the sky. Chain them quickly — seeds taken close together sing louder.',
  'Five. The rim is thinning behind you.',
  'Six. Two left. Do not stop to admire the view.',
  'Seven. One more, and the tree wakes.',
  'Eight! The Beacon Tree has been waiting for a hand like yours.',
];
const KEEPER_GOLD = 'A Golden Seed! Worth double, and it hums like a struck bell.';
const KEEPER_GREAT = 'The Great Crumble! Nothing holds now — run for the beacon!';
const RING_LINES = [
  'The rim is closing. Keep your feet on the inside.',
  'Every ring takes a little more of the island with it.',
  'Do not build where the ring has already gone.',
];

const state = {
  world: null,
  player: null,
  mode: 'title',
  elapsed: 0,
  selected: 0,
  combo: 0,
  comboTally: 0,
  lastSeedAt: -99,
  goldenSeeds: [],
  goldenCount: 0,
  showers: 0,
  great: false,
  keeperLine: '',
  keeperUntil: 0,
  aim: null,
  final: null,
  shake: 0,
  flash: 0,
  frozen: false,
  erodeAt: 0,
  erodeRng: null,
  keeper: { x: 2.5, y: 9, z: 2.5 },
  scoreShown: 0,
};

const keys = new Set();
let locked = false;
let audio = null;

// ---------------------------------------------------------------------------
// Sound: short WebAudio blips, quietly skipped in screenshot mode
// ---------------------------------------------------------------------------

function ensureAudio() {
  if (audio) return audio;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audio = Ctx ? new Ctx() : null;
  } catch {
    audio = null;
  }
  return audio;
}

function blip(freq, duration, type = 'sine', volume = 0.05, slide = 0) {
  if (isShot || !audio) return;
  try {
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + duration);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  } catch {
    /* a silent game is still a working game */
  }
}

const sfx = {
  seed() {
    blip(880, 0.12, 'triangle', 0.06, 440);
    setTimeout(() => blip(1320, 0.18, 'triangle', 0.05, 220), 90);
  },
  golden() {
    blip(660, 0.14, 'square', 0.04, 660);
    setTimeout(() => blip(990, 0.2, 'square', 0.04, 440), 110);
    setTimeout(() => blip(1480, 0.3, 'triangle', 0.04, 220), 220);
  },
  breakBlock() {
    blip(150, 0.08, 'square', 0.03, -60);
  },
  place() {
    blip(320, 0.06, 'triangle', 0.04, 80);
  },
  ring() {
    blip(90, 0.5, 'sawtooth', 0.05, -40);
  },
  great() {
    blip(70, 1.2, 'sawtooth', 0.07, -20);
    setTimeout(() => blip(110, 0.9, 'sawtooth', 0.05, -50), 220);
  },
  win() {
    [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => blip(f, 0.5, 'triangle', 0.06), i * 140));
  },
};

// ---------------------------------------------------------------------------
// Setup and small UI helpers
// ---------------------------------------------------------------------------

function makePlayer(world) {
  const spawn = W.findSpawn(world);
  return { x: spawn.x, y: spawn.y, z: spawn.z, vx: 0, vy: 0, vz: 0, yaw: -2.45, pitch: -0.1, onGround: false };
}

function reset() {
  state.world = W.createWorld(W.WORLD_SEED);
  state.player = makePlayer(state.world);
  state.mode = 'title';
  state.elapsed = 0;
  state.selected = 0;
  state.combo = 0;
  state.comboTally = 0;
  state.lastSeedAt = -99;
  state.goldenSeeds = [];
  state.goldenCount = 0;
  state.showers = 0;
  state.great = false;
  state.keeperLine = '';
  state.keeperUntil = 0;
  state.aim = null;
  state.final = null;
  state.shake = 0;
  state.flash = 0;
  state.frozen = false;
  state.erodeAt = 0;
  state.erodeRng = W.mulberry32((W.WORLD_SEED ^ 0x9a55) >>> 0);
  state.scoreShown = 0;

  const ky = Math.max(3, W.surfaceHeight(state.world, 2, 2));
  state.keeper = { x: 2.5, y: ky + 1, z: 2.5 };

  renderer.clearParticles();
  el.title.classList.remove('hidden');
  el.pause.classList.add('hidden');
  el.end.classList.add('hidden');
  el.hud.classList.add('hidden');
  el.banner.classList.remove('show');
  el.keeper.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  updateBlockBar();
}

function keeperSay(line, seconds = 7) {
  state.keeperLine = line;
  state.keeperUntil = state.elapsed + seconds;
}

let toastTimer = 0;
function toast(message, seconds = 3) {
  el.toast.textContent = message;
  el.toast.classList.remove('show');
  void el.toast.offsetWidth;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), seconds * 1000);
}

let bannerTimer = 0;
function banner(title, sub) {
  el.bannerTitle.textContent = title;
  el.bannerSub.textContent = sub;
  el.banner.classList.remove('show');
  void el.banner.offsetWidth;
  el.banner.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.banner.classList.remove('show'), 2600);
}

function buildBlockBar() {
  el.blockBar.innerHTML = '';
  W.PALETTE.forEach((id, i) => {
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.className = 'slot';
    slot.title = `${i + 1}: ${W.BLOCK_NAMES[id]}`;
    slot.innerHTML = `<span class="swatch" style="background:${BLOCK_SWATCH[id]}"></span><span class="num">${i + 1}</span>`;
    slot.addEventListener('click', () => {
      state.selected = i;
      updateBlockBar();
    });
    el.blockBar.appendChild(slot);
  });
  updateBlockBar();
}

function updateBlockBar() {
  [...el.blockBar.children].forEach((node, i) => node.classList.toggle('active', i === state.selected));
}

// ---------------------------------------------------------------------------
// Movement and collision
// ---------------------------------------------------------------------------

function collides(world, x, y, z) {
  const r = BODY.radius;
  const y0 = Math.floor(y + 0.001);
  const y1 = Math.floor(y + BODY.height - 0.001);
  const x0 = Math.floor(x - r);
  const x1 = Math.floor(x + r);
  const z0 = Math.floor(z - r);
  const z1 = Math.floor(z + r);
  for (let by = y0; by <= y1; by++) {
    for (let bz = z0; bz <= z1; bz++) {
      for (let bx = x0; bx <= x1; bx++) {
        if (W.getBlock(world, bx, by, bz) !== W.AIR) return true;
      }
    }
  }
  return false;
}

function lookDir(p) {
  const cp = Math.cos(p.pitch);
  return { x: Math.sin(p.yaw) * cp, y: Math.sin(p.pitch), z: Math.cos(p.yaw) * cp };
}

function updatePlayer(dt) {
  const p = state.player;
  const world = state.world;
  const forward = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) };
  const right = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw) };

  let ix = 0;
  let iz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) { ix += forward.x; iz += forward.z; }
  if (keys.has('KeyS') || keys.has('ArrowDown')) { ix -= forward.x; iz -= forward.z; }
  if (keys.has('KeyD') || keys.has('ArrowRight')) { ix += right.x; iz += right.z; }
  if (keys.has('KeyA') || keys.has('ArrowLeft')) { ix -= right.x; iz -= right.z; }

  const len = Math.hypot(ix, iz);
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? BODY.sprint : BODY.walk;
  const tx = len > 0 ? (ix / len) * speed : 0;
  const tz = len > 0 ? (iz / len) * speed : 0;
  const accel = p.onGround ? 16 : 6;
  p.vx += (tx - p.vx) * Math.min(1, accel * dt);
  p.vz += (tz - p.vz) * Math.min(1, accel * dt);

  const nx = p.x + p.vx * dt;
  if (!collides(world, nx, p.y, p.z)) p.x = nx;
  else p.vx = 0;

  const nz = p.z + p.vz * dt;
  if (!collides(world, p.x, p.y, nz)) p.z = nz;
  else p.vz = 0;

  if (keys.has('Space') && p.onGround) {
    p.vy = BODY.jump;
    p.onGround = false;
    blip(220, 0.1, 'triangle', 0.03, 120);
  }

  p.vy -= BODY.gravity * dt;
  if (p.vy < -40) p.vy = -40;
  const ny = p.y + p.vy * dt;
  if (!collides(world, p.x, ny, p.z)) {
    p.y = ny;
    p.onGround = false;
  } else {
    if (p.vy < 0) {
      p.onGround = true;
      const snapped = Math.ceil(ny);
      p.y = collides(world, p.x, snapped, p.z) ? ny : snapped;
    }
    p.vy = 0;
  }
  if (p.y > W.DIMS.MAX_Y + 6) p.y = W.DIMS.MAX_Y + 6;
}

// ---------------------------------------------------------------------------
// Score, seeds and meteors
// ---------------------------------------------------------------------------

function seedCount() {
  return W.seedsCollected(state.world);
}

function timeLeft() {
  return Math.max(0, W.ROUND_SECONDS - state.elapsed);
}

function totalScore() {
  return W.scoreBreakdown({
    seeds: seedCount(),
    secondsLeft: timeLeft(),
    golden: state.goldenCount,
    combo: state.comboTally,
  }).total;
}

function awardSeed(seed) {
  const chained = state.elapsed - state.lastSeedAt <= W.COMBO_WINDOW;
  state.combo = chained ? state.combo + 1 : 1;
  state.lastSeedAt = state.elapsed;
  const gain = W.comboBonus(state.combo);
  state.comboTally += gain;

  renderer.addDebris(seed.x + 0.5, seed.y + 0.5, seed.z + 0.5, 26, '#ffe98a', 0.4);
  state.flash = Math.max(state.flash, 0.35);
  sfx.seed();

  const n = seedCount();
  toast(state.combo > 1 ? `SKY SEED ${n}/8 · COMBO ×${state.combo} +${gain}` : `SKY SEED ${n}/8 · ${seed.biome}`, 2.6);
  keeperSay(KEEPER_SEEDS[Math.min(n - 1, KEEPER_SEEDS.length - 1)], 7);
  if (state.combo >= 3) banner(`COMBO ×${state.combo}`, `CHAIN BONUS +${gain}`);
}

function collectNearby() {
  const p = state.player;
  for (const seed of W.tryCollectSeeds(state.world, p.x, p.y + 0.9, p.z, 1.75)) awardSeed(seed);

  for (let i = state.goldenSeeds.length - 1; i >= 0; i--) {
    const g = state.goldenSeeds[i];
    const dx = g.x + 0.5 - p.x;
    const dy = g.y + 0.5 - (p.y + 0.9);
    const dz = g.z + 0.5 - p.z;
    if (dx * dx + dy * dy + dz * dz <= 2.1 * 2.1) {
      state.goldenCount++;
      renderer.addDebris(g.x + 0.5, g.y + 0.5, g.z + 0.5, 40, '#ffcf4a', 0.5);
      state.flash = 0.55;
      state.goldenSeeds.splice(i, 1);
      sfx.golden();
      toast(`GOLDEN SEED +${W.GOLDEN_BONUS}`, 3);
      keeperSay(KEEPER_GOLD, 7);
      banner('GOLDEN SEED', `+${W.GOLDEN_BONUS} BONUS`);
    } else if (state.elapsed > g.expiresAt) {
      state.goldenSeeds.splice(i, 1);
      toast('The Golden Seed dimmed away', 2.5);
    }
  }
}

function startShower() {
  const index = state.showers++;
  const golden = W.createGoldenSeed(state.world, index);
  golden.expiresAt = state.elapsed + 45;
  state.goldenSeeds.push(golden);
  renderer.launchMeteor(golden.x + 0.5, golden.y + 0.5, golden.z + 0.5);
  state.shake = Math.max(state.shake, 0.7);
  state.flash = 0.4;
  sfx.ring();
  banner('METEOR SHOWER', 'A GOLDEN SEED FALLS');
  toast(`Golden Seed incoming in ${W.biomeAt(state.world, golden.x, golden.z).name}`, 3.5);
  keeperSay('Meteors again. One carries gold — chase it if you can spare the time.', 8);
}

// During the Great Crumble the rim keeps chipping away between whole rings.
function erodeNextRing(dt) {
  state.erodeAt -= dt;
  if (state.erodeAt > 0) return;
  state.erodeAt = 0.28;
  const target = state.world.crumbledRings;
  const rng = state.erodeRng;
  for (let attempt = 0; attempt < 60; attempt++) {
    const x = Math.floor(rng() * 49) - 24;
    const z = Math.floor(rng() * 49) - 24;
    if (W.ringOf(x, z) !== target) continue;
    if (W.isColumnCleared(state.world, x, z)) continue;
    const h = W.surfaceHeight(state.world, x, z);
    if (h < 0) continue;
    for (let y = h; y >= h - 1; y--) {
      if (W.getBlock(state.world, x, y, z) === W.AIR) continue;
      if (W.breakBlock(state.world, x, y, z)) {
        renderer.addDebris(x + 0.5, y + 0.5, z + 0.5, 5, '#c8b598', 0.7);
      }
    }
    break;
  }
}

function updateEvents(dt) {
  const steps = W.applyCrumble(state.world, state.elapsed);
  if (steps.length) {
    for (const step of steps) {
      const radius = W.ISLAND_RADIUS - step.ring - 1;
      const rng = W.mulberry32((W.WORLD_SEED ^ (step.ring * 977)) >>> 0);
      for (let i = 0; i < 26; i++) {
        const a = rng() * Math.PI * 2;
        const d = Math.max(3, radius + 0.5);
        renderer.addDebris(
          Math.cos(a) * d,
          7 + rng() * 4,
          Math.sin(a) * d,
          2,
          rng() < 0.5 ? '#c8b598' : '#8f9aa4',
          1.2
        );
      }
    }
    state.shake = Math.max(state.shake, state.great ? 0.9 : 0.45);
    sfx.ring();
    banner(`RING ${state.world.crumbledRings} OF ${W.RING_COUNT} FELL`, `${W.playableRadiusAt(state.elapsed)} BLOCKS OF ISLAND LEFT`);
    keeperSay(RING_LINES[state.world.crumbledRings % RING_LINES.length], 6);
  }

  if (state.showers === 0 && state.elapsed >= 95) startShower();
  if (state.showers === 1 && state.elapsed >= 205) startShower();

  if (!state.great && state.elapsed >= W.ROUND_SECONDS - W.GREAT_CRUMBLE_SECONDS) {
    state.great = true;
    banner('THE GREAT CRUMBLE', 'THE LAST MINUTE — THE RIM RUNS');
    keeperSay(KEEPER_GREAT, 9);
    sfx.great();
    state.shake = 1;
  }
  if (state.great) erodeNextRing(dt);
}

// ---------------------------------------------------------------------------
// Aiming, breaking and building
// ---------------------------------------------------------------------------

function updateAim() {
  const p = state.player;
  state.aim = W.raycastBlock(state.world, { x: p.x, y: p.y + BODY.eye, z: p.z }, lookDir(p), 6.5);
}

function breakAim() {
  if (!state.aim) {
    toast('Nothing in reach', 1.4);
    return;
  }
  const { x, y, z, block } = state.aim;
  if (W.breakBlock(state.world, x, y, z)) {
    renderer.addDebris(x + 0.5, y + 0.5, z + 0.5, 12, BLOCK_SWATCH[block] || '#999', 0.7);
    state.shake = Math.max(state.shake, 0.12);
    sfx.breakBlock();
    toast(`${W.BLOCK_NAMES[block]} broken`, 1.2);
  }
}

function placeAim() {
  if (!state.aim) {
    toast('Aim at a block face to build', 1.6);
    return;
  }
  const id = W.PALETTE[state.selected];
  const { x, y, z, nx, ny, nz } = state.aim;
  const tx = x + nx;
  const ty = y + ny;
  const tz = z + nz;
  const p = state.player;
  const overlaps =
    tx + 1 > p.x - BODY.radius &&
    tx < p.x + BODY.radius &&
    ty + 1 > p.y &&
    ty < p.y + BODY.height &&
    tz + 1 > p.z - BODY.radius &&
    tz < p.z + BODY.radius;
  if (overlaps) {
    toast('No room for that block', 1.4);
    return;
  }
  if (W.isColumnCleared(state.world, tx, tz)) {
    toast('The rim will not hold a block', 1.8);
    return;
  }
  if (W.placeBlock(state.world, id, tx, ty, tz)) {
    sfx.place();
    renderer.addDebris(tx + 0.5, ty + 0.5, tz + 0.5, 3, BLOCK_SWATCH[id], 0.4);
  }
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function requestLock() {
  if (isShot) return;
  try {
    const request = canvas.requestPointerLock();
    if (request && typeof request.catch === 'function') request.catch(() => {});
  } catch {
    /* keyboard play still works if the browser refuses the lock */
  }
}

function startPlay() {
  ensureAudio();
  if (audio && audio.state === 'suspended') audio.resume();
  state.mode = 'playing';
  state.frozen = false;
  el.title.classList.add('hidden');
  el.hud.classList.remove('hidden');
  el.pause.classList.add('hidden');
  el.end.classList.add('hidden');
  keeperSay(KEEPER_START, 10);
  toast('Collect 8 Sky Seeds, then wake the Beacon Tree', 4);
  requestLock();
}

function pauseGame() {
  if (state.mode !== 'playing' || state.frozen) return;
  state.mode = 'paused';
  el.pause.classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}

function resumeGame() {
  if (state.mode !== 'paused') return;
  state.mode = 'playing';
  el.pause.classList.add('hidden');
  requestLock();
}

function showEnd(outcome, reason) {
  const seeds = seedCount();
  const left = timeLeft();
  const breakdown = W.scoreBreakdown({
    seeds,
    secondsLeft: left,
    golden: state.goldenCount,
    combo: state.comboTally,
  });
  const rank = W.rankFor({ seeds, secondsLeft: left, golden: state.goldenCount });
  state.final = { outcome, reason, seeds, left: Math.round(left), breakdown, rank };
  state.scoreShown = breakdown.total;

  const win = outcome === 'win';
  el.endKicker.textContent = win ? 'THE BEACON WAKES' : 'THE ISLES CLOSE';
  el.endTitle.textContent = win ? 'CRUMBLE ISLES CLEARED' : 'THE SKY TAKES YOU';
  el.endReason.textContent =
    reason === 'fell-into-the-sky'
      ? 'You fell past the edge of the island.'
      : reason === 'crumble-reached-the-beacon'
        ? 'The rim reached the Beacon Tree.'
        : reason === 'time-up'
          ? 'The 300 second clock ran out.'
          : 'All eight Sky Seeds are gathered.';
  el.endSeeds.textContent = `${seeds}/8` + (state.goldenCount ? `  (+${state.goldenCount} golden)` : '');
  el.endTime.textContent = `${Math.round(left)}s`;
  el.endScore.textContent = breakdown.total.toLocaleString('en-US');
  el.endRank.textContent = `${rank.grade} · ${rank.title}`;
  el.endNote.textContent = rank.note;
  el.endStory.textContent = W.endStory(win ? 'win' : 'lose', win ? '' : reason);
  el.end.classList.remove('hidden');
  el.hud.classList.add('hidden');
  el.banner.classList.remove('show');

  if (win) {
    W.growBeacon(state.world);
    keeperSay('The tree is awake. Look at it. Look what you did.', 20);
    sfx.win();
    state.shake = 0;
  } else {
    sfx.ring();
  }
  if (document.pointerLockElement) document.exitPointerLock();
}

function checkEnd() {
  if (W.isWin(state.world)) {
    state.mode = 'win';
    showEnd('win', 'beacon-awake');
    return;
  }
  if (W.hasFallen(state.player.y)) {
    state.mode = 'lose';
    showEnd('lose', 'fell-into-the-sky');
    return;
  }
  if (W.isBeaconOverrun(state.world, state.elapsed)) {
    state.mode = 'lose';
    showEnd('lose', 'crumble-reached-the-beacon');
    return;
  }
  if (W.isTimeUp(state.elapsed)) {
    state.mode = 'lose';
    showEnd('lose', 'time-up');
  }
}

// ---------------------------------------------------------------------------
// Per-frame update and HUD refresh
// ---------------------------------------------------------------------------

function update(dt) {
  state.elapsed += dt;
  state.shake = Math.max(0, state.shake - dt * 1.8);
  state.flash = Math.max(0, state.flash - dt * 2.5);
  updateEvents(dt);
  updatePlayer(dt);
  collectNearby();
  updateAim();
  checkEnd();
}

function updateHud() {
  const seeds = seedCount();
  const left = timeLeft();
  const mm = Math.floor(left / 60);
  const ss = Math.floor(left % 60);
  el.seeds.textContent = String(seeds);
  el.golden.textContent = state.goldenCount ? `+${state.goldenCount} golden` : '';
  el.time.textContent = `${mm}:${String(ss).padStart(2, '0')}`;
  el.score.textContent = totalScore().toLocaleString('en-US');
  el.combo.textContent = state.combo > 1 ? `COMBO ×${state.combo}` : '';
  el.combo.classList.toggle('on', state.combo > 1);

  const untilRing = W.SECONDS_PER_RING - (state.elapsed % W.SECONDS_PER_RING);
  el.ringIn.textContent = `${untilRing.toFixed(1)}s`;
  el.ringWarn.classList.toggle('urgent', untilRing < 4 || state.great);
  el.timeStat.classList.toggle('danger', left <= W.GREAT_CRUMBLE_SECONDS);

  const bx = Math.round(state.player.x);
  const bz = Math.round(state.player.z);
  const biome = W.biomeAt(state.world, bx, bz);
  const overSky = W.isColumnCleared(state.world, bx, bz) || W.surfaceHeight(state.world, bx, bz) < 0;
  el.biome.textContent = state.great ? 'THE GREAT CRUMBLE' : overSky ? 'Open Sky' : biome.name;
  el.biome.classList.toggle('great', state.great);

  const line = state.keeperLine && state.elapsed < state.keeperUntil ? state.keeperLine : '';
  el.keeper.classList.toggle('hidden', !line);
  if (line) el.keeperLine.textContent = line;
}

function frameCamera() {
  const p = state.player;
  // Title and end screens orbit the island; play uses the player's eyes.
  if (state.mode === 'title' || state.mode === 'win' || state.mode === 'lose') {
    const title = state.mode === 'title';
    const angle = title ? 0.85 + (isShot ? 0 : Math.sin(performance.now() * 0.00012) * 0.5) : 2.3;
    const radius = title ? 34 : 20;
    const camY = title ? 25 : 15;
    return {
      x: Math.cos(angle) * radius,
      y: camY,
      z: Math.sin(angle) * radius,
      yaw: Math.atan2(-Math.cos(angle) * radius, -Math.sin(angle) * radius),
      pitch: title ? -0.38 : -0.22,
    };
  }
  const t = performance.now() * 0.045;
  return {
    x: p.x,
    y: p.y + BODY.eye,
    z: p.z,
    yaw: p.yaw + Math.sin(t) * state.shake * 0.02,
    pitch: p.pitch + Math.cos(t * 1.3) * state.shake * 0.014,
  };
}

// ---------------------------------------------------------------------------
// Staged scenes for the screenshot script: ?mode=title|play|edge|win
// ---------------------------------------------------------------------------

function stage(mode) {
  state.mode = 'playing';
  state.frozen = true;
  el.title.classList.add('hidden');
  el.hud.classList.remove('hidden');

  if (mode === 'play') {
    state.elapsed = 78;
    W.applyCrumble(state.world, state.elapsed);
    for (const i of [0, 4, 6]) state.world.seeds[i].collected = true;
    state.combo = 3;
    state.comboTally = W.comboBonus(2) + W.comboBonus(3);
    state.goldenCount = 1;
    const p = state.player;
    p.x = 13.5;
    p.z = 3.5;
    p.y = Math.max(4, W.surfaceHeight(state.world, 13, 3)) + 3.4;
    p.yaw = Math.atan2(-p.x, -p.z);
    p.pitch = -0.3;
    keeperSay(KEEPER_SEEDS[2], 30);
    toast('SKY SEED 3/8 · COMBO ×3 +1000', 8);
  } else if (mode === 'edge') {
    state.elapsed = 248;
    W.applyCrumble(state.world, state.elapsed);
    for (const i of [0, 2, 5]) state.world.seeds[i].collected = true;
    state.goldenCount = 1;
    state.combo = 2;
    state.comboTally = W.comboBonus(2);
    const p = state.player;
    p.x = 24;
    p.z = 19;
    p.y = 24;
    p.yaw = Math.atan2(-p.x, -p.z);
    p.pitch = -0.33;
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      renderer.addDebris(Math.cos(a) * 7.6, 6 + Math.random() * 6, Math.sin(a) * 7.6, 1, '#c8b598', 1.2);
    }
    keeperSay('The edge is here. One more ring and the glade is next.', 30);
    banner('RING 17 OF 21 FELL', '7 BLOCKS OF ISLAND LEFT');
  } else if (mode === 'win') {
    state.elapsed = 168;
    W.applyCrumble(state.world, state.elapsed);
    for (const seed of state.world.seeds) seed.collected = true;
    state.goldenCount = 1;
    state.combo = 8;
    state.comboTally = W.comboBonus(8);
    showEnd('win', 'beacon-awake');
    state.final.left = Math.round(timeLeft());
    el.endTime.textContent = `${state.final.left}s`;
    el.endScore.textContent = state.final.breakdown.total.toLocaleString('en-US');
  } else {
    state.mode = 'title';
    el.hud.classList.add('hidden');
    el.title.classList.remove('hidden');
    state.elapsed = 36;
    W.applyCrumble(state.world, state.elapsed);
    const p = state.player;
    p.yaw = -2.4;
    p.pitch = -0.1;
    keeperSay(KEEPER_START, 40);
  }

  updateAim();
  if (mode !== 'win') el.hud.classList.toggle('hidden', state.mode !== 'playing');
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  if (isShot) return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;

  if (e.code === 'KeyR') {
    if (['win', 'lose', 'paused', 'title'].includes(state.mode)) {
      reset();
      startPlay();
    }
    return;
  }
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (state.mode === 'playing') pauseGame();
    else if (state.mode === 'paused') resumeGame();
    return;
  }
  if (e.code >= 'Digit1' && e.code <= 'Digit6') {
    state.selected = Number(e.code.slice(5)) - 1;
    updateBlockBar();
    return;
  }
  keys.add(e.code);
});

window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  if (state.mode === 'playing') pauseGame();
});

canvas.addEventListener('mousedown', (e) => {
  if (isShot || state.mode !== 'playing') return;
  if (!locked) {
    requestLock();
    return;
  }
  e.preventDefault();
  if (e.button === 0) breakAim();
  else if (e.button === 2) placeAim();
});

canvas.addEventListener('wheel', (e) => {
  if (isShot || state.mode !== 'playing') return;
  e.preventDefault();
  const step = e.deltaY > 0 ? 1 : -1;
  state.selected = (state.selected + step + W.PALETTE.length) % W.PALETTE.length;
  updateBlockBar();
}, { passive: false });

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('mousemove', (e) => {
  if (isShot || state.mode !== 'playing' || !locked) return;
  const p = state.player;
  p.yaw += e.movementX * 0.0023;
  p.pitch -= e.movementY * 0.0023;
  const limit = Math.PI / 2 - 0.05;
  p.pitch = Math.max(-limit, Math.min(limit, p.pitch));
});

document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked && state.mode === 'playing' && !isShot) pauseGame();
});

document.getElementById('startBtn').addEventListener('click', startPlay);
document.getElementById('resumeBtn').addEventListener('click', resumeGame);
document.getElementById('restartBtn').addEventListener('click', () => {
  reset();
  startPlay();
});
document.getElementById('pauseRestartBtn').addEventListener('click', () => {
  reset();
  startPlay();
});
window.addEventListener('resize', () => renderer.resize());

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------

let last = performance.now();
let shotFrames = 0;

function loop(now) {
  const raw = (now - last) / 1000;
  last = now;
  const dt = Math.min(Math.max(raw, 0), 0.05);

  if (state.mode === 'playing' && !state.frozen) update(dt);

  const camera = frameCamera();
  renderer.draw({
    world: state.world,
    camera,
    elapsed: state.elapsed,
    selected: W.PALETTE[state.selected],
    aim: state.mode === 'playing' ? state.aim : null,
    grown: state.world.beacon.grown,
    dt: state.frozen ? 0 : dt,
    dtRaw: dt,
    biome: W.biomeIndexAt(Math.round(state.player.x), Math.round(state.player.z)),
    greatCrumble: state.great,
    goldenSeeds: state.goldenSeeds,
    keeper: state.keeper,
    keeperActive: state.elapsed < state.keeperUntil,
    flash: state.flash,
  });

  updateHud();

  if (isShot) {
    shotFrames++;
    if (shotFrames >= 4) window.__shotReady = true;
  }
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

window.__shotReady = false;
reset();
buildBlockBar();
if (isShot) stage(shotMode);
requestAnimationFrame(loop);

window.CrumbleIsles = {
  get state() {
    return state;
  },
  get score() {
    return totalScore();
  },
  version: 1,
};
