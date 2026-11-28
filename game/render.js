// Crumble Isles — software renderer.
// Each voxel face is transformed, clipped, depth-sorted and filled on a single
// 2D canvas. Sky, clouds, glow sprites, debris, meteors and the minimap are
// drawn in code as well; nothing is loaded from disk.

import {
  AIR,
  DIMS,
  TURF,
  LOAM,
  SLATE,
  TIMBER,
  FROND,
  DUNE,
  RIME,
  GLOW,
  CINDER,
  MOSS,
  SHROOM_STEM,
  SHROOM_CAP,
  GLADE_INDEX,
  RING_COUNT,
  ISLAND_RADIUS,
  columnIndex,
  getBlock,
} from './world.js';

const COLORS = {
  [TURF]: { top: [126, 178, 82], side: [120, 150, 76] },
  [LOAM]: { top: [136, 102, 68], side: [116, 84, 58] },
  [SLATE]: { top: [138, 145, 155], side: [112, 119, 130] },
  [TIMBER]: { top: [158, 118, 70], side: [124, 90, 54] },
  [FROND]: { top: [78, 144, 86], side: [60, 116, 70] },
  [DUNE]: { top: [224, 202, 142], side: [202, 178, 120] },
  [RIME]: { top: [240, 247, 252], side: [208, 223, 236] },
  [GLOW]: { top: [108, 228, 238], side: [84, 190, 212] },
  [CINDER]: { top: [218, 98, 54], side: [172, 64, 44] },
  [MOSS]: { top: [88, 136, 74], side: [70, 108, 60] },
  [SHROOM_STEM]: { top: [228, 214, 190], side: [200, 184, 160] },
  [SHROOM_CAP]: { top: [210, 84, 74], side: [178, 62, 60] },
};

// Face table in the order top, bottom, +x, -x, +z, -z.
const FACES = [
  { n: [0, 1, 0], light: 1.0, corners: [[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  { n: [0, -1, 0], light: 0.52, corners: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5]] },
  { n: [1, 0, 0], light: 0.84, corners: [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]] },
  { n: [-1, 0, 0], light: 0.68, corners: [[-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5]] },
  { n: [0, 0, 1], light: 0.92, corners: [[0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, -0.5, 0.5]] },
  { n: [0, 0, -1], light: 0.6, corners: [[-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5]] },
];

const FOG = [214, 231, 238];
const FOG_LEVELS = 10;
const FAR = 118;
const NEAR = 0.12;
const BF = 0.505;

const MIN_X = DIMS.MIN_X;
const MAX_X = DIMS.MAX_X;
const MIN_Z = DIMS.MIN_Z;
const MAX_Z = DIMS.MAX_Z;
const MAX_Y = DIMS.MAX_Y;
const SX = DIMS.SX;
const SZ = DIMS.SZ;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Pre-rendered radial glow, reused for seeds, the keeper's lantern and meteors.
function sprite(size, inner, outer) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.45, outer);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

// One gradient per biome, plus index 6 for the glade sky.
const SKY = [
  [[84, 148, 190], [150, 204, 224], [220, 238, 234], [236, 246, 232]],
  [[120, 72, 94], [198, 122, 94], [246, 210, 170], [251, 232, 196]],
  [[94, 142, 192], [168, 208, 230], [238, 247, 251], [244, 251, 255]],
  [[90, 154, 192], [186, 216, 205], [243, 236, 205], [248, 240, 216]],
  [[72, 110, 168], [142, 132, 200], [216, 200, 232], [239, 227, 242]],
  [[62, 136, 168], [126, 208, 210], [223, 247, 242], [234, 252, 246]],
  [[78, 146, 196], [158, 208, 224], [224, 241, 236], [238, 247, 232]],
];

export function createRenderer(canvas, minimap) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const mapCtx = minimap ? minimap.getContext('2d') : null;

  let W = 960;
  let H = 540;
  let vignette = null;
  let vignetteKey = '';
  let facesDrawn = 0;
  let frameMs = 0;

  const mix = SKY[6].map((c) => c.slice());
  const colorCache = new Map();
  const glow = sprite(128, 'rgba(255,252,214,0.95)', 'rgba(150,244,255,0.35)');
  const cloud = sprite(96, 'rgba(255,255,255,0.92)', 'rgba(255,255,255,0.36)');
  const sun = sprite(256, 'rgba(255,251,226,0.92)', 'rgba(255,238,186,0.22)');
  const dust = [];
  const meteors = [];

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const box = canvas.getBoundingClientRect();
    W = Math.max(320, Math.round((box.width || 960) * dpr));
    H = Math.max(180, Math.round((box.height || 540) * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
  }

  // Shade a face once per (block, face, fog) combination, then reuse the string.
  function colorOf(id, face, fog) {
    const key = (id << 8) | (face << 4) | fog;
    const cached = colorCache.get(key);
    if (cached) return cached;
    const pal = COLORS[id] || COLORS[SLATE];
    const base = face === 0 ? pal.top : pal.side;
    const light = FACES[face].light * (face === 1 ? 0.9 : 1);
    const f = fog / (FOG_LEVELS - 1);
    const r = Math.round(base[0] * light * (1 - f) + FOG[0] * f);
    const g = Math.round(base[1] * light * (1 - f) + FOG[1] * f);
    const b = Math.round(base[2] * light * (1 - f) + FOG[2] * f);
    const out = `rgb(${r},${g},${b})`;
    colorCache.set(key, out);
    return out;
  }

  function drawSky(frame, dt) {
    const target = SKY[clamp(frame.biome ?? 6, 0, 6)];
    const blend = Math.min(1, Math.max(0.02, dt * 1.1));
    for (let i = 0; i < 4; i++) {
      for (let ch = 0; ch < 3; ch++) mix[i][ch] += (target[i][ch] - mix[i][ch]) * blend;
    }
    const css = (c) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, css(mix[0]));
    grad.addColorStop(0.42, css(mix[1]));
    grad.addColorStop(0.63, css(mix[2]));
    grad.addColorStop(1, css(mix[3]));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (frame.greatCrumble) {
      ctx.fillStyle = 'rgba(128,38,22,0.25)';
      ctx.fillRect(0, 0, W, H);
    }

    const time = frame.elapsed || 0;
    for (let i = 0; i < 26; i++) {
      const y = H * (0.68 + (i % 9) * 0.033);
      const x = ((i * 379 + time * 3 * (3 + (i % 4))) % (W + 300)) - 150;
      ctx.fillStyle = `rgba(255,255,255,${(0.05 + (i % 4) * 0.025).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(x, y, W * (0.07 + (i % 3) * 0.03), H * (0.012 + (i % 3) * 0.006), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawAtmosphere(frame) {
    const sunX = W * 0.74 - ((frame.camera.yaw * 120) % (W * 2));
    ctx.globalAlpha = 0.85;
    ctx.drawImage(sun, sunX - H * 0.4, H * 0.04, H * 0.8, H * 0.8);
    ctx.globalAlpha = 1;

    const drift = (frame.elapsed || 0) * 9;
    for (let i = 0; i < 7; i++) {
      const bx = ((i * 271 + drift * (0.5 + (i % 3) * 0.3)) % (W + 520)) - 260;
      const by = H * (0.07 + (i % 4) * 0.075);
      const cw = H * (0.5 + (i % 3) * 0.22);
      ctx.globalAlpha = 0.5;
      ctx.drawImage(cloud, bx, by, cw, cw * 0.38);
      ctx.drawImage(cloud, bx + cw * 0.4, by + cw * 0.06, cw * 0.7, cw * 0.3);
    }
    ctx.globalAlpha = 1;
  }

  function buildVignette() {
    const key = `${W}x${H}`;
    if (vignette && vignetteKey === key) return;
    vignette = document.createElement('canvas');
    vignette.width = W;
    vignette.height = H;
    const g = vignette.getContext('2d');
    const grad = g.createRadialGradient(W / 2, H * 0.48, H * 0.35, W / 2, H * 0.52, Math.max(W, H) * 0.78);
    grad.addColorStop(0, 'rgba(8,20,26,0)');
    grad.addColorStop(1, 'rgba(6,16,24,0.44)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    vignetteKey = key;
  }

  function project(camera, focal, wx, wy, wz) {
    const dx = wx - camera.x;
    const dy = wy - camera.y;
    const dz = wz - camera.z;
    const cy = Math.cos(camera.yaw);
    const sy = Math.sin(camera.yaw);
    const cp = Math.cos(camera.pitch);
    const sp = Math.sin(camera.pitch);
    const rx = dx * cy - dz * sy;
    const fz = dx * sy + dz * cy;
    const ry = dy * cp - fz * sp;
    const rz = dy * sp + fz * cp;
    if (rz <= NEAR) return null;
    return { x: W / 2 + (rx / rz) * focal, y: H / 2 - (ry / rz) * focal, z: rz };
  }

  // Clip a camera-space polygon against the near plane, then flatten to screen.
  function clipAndProject(poly, focal, camera, out) {
    let src = poly;
    if (src.some((p) => p.z < NEAR)) {
      const clipped = [];
      for (let i = 0; i < src.length; i++) {
        const a = src[i];
        const b = src[(i + 1) % src.length];
        const aIn = a.z >= NEAR;
        const bIn = b.z >= NEAR;
        if (aIn) clipped.push(a);
        if (aIn !== bIn) {
          const t = (NEAR - a.z) / (b.z - a.z);
          clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: NEAR });
        }
      }
      src = clipped;
      if (src.length < 3) return false;
    }
    out.length = 0;
    for (const p of src) out.push(W / 2 + (p.x / p.z) * focal, H / 2 - (p.y / p.z) * focal);
    return true;
  }

  function fillPoly(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.fill();
  }

  function burst(x, y, z, count, color, spread = 1) {
    for (let i = 0; i < count; i++) {
      dust.push({
        x: x + (Math.random() - 0.5) * spread,
        y: y + (Math.random() - 0.5) * spread,
        z: z + (Math.random() - 0.5) * spread,
        vx: (Math.random() - 0.5) * 3.4,
        vy: Math.random() * 2.2 - 0.4,
        vz: (Math.random() - 0.5) * 3.4,
        life: 1.5 + Math.random() * 1.6,
        size: 0.1 + Math.random() * 0.16,
        color,
      });
    }
  }

  function meteor(tx, ty, tz) {
    meteors.push({ tx, ty, tz, t: 0, dur: 1.5, sx: tx + 16, sy: ty + 52, sz: tz - 12 });
  }

  // Sprig, the rim-keeper: cloak, head, leaf hat and lantern, all vector shapes.
  function drawKeeper(sx, sy, size, time) {
    const bob = Math.sin(time * 2.1) * size * 0.015;
    const h = size * 0.9;
    const w = size * 0.42;
    const feet = sy + h * 0.5 + bob;

    ctx.globalAlpha = 0.25;
    ctx.fillStyle = '#08161c';
    ctx.beginPath();
    ctx.ellipse(sx, feet, w * 0.8, h * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.globalAlpha = 0.85;
    ctx.drawImage(glow, sx + w * 0.5, sy - h * 0.1 + bob, h * 0.5, h * 0.5);
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#1f4b50';
    ctx.beginPath();
    ctx.moveTo(sx - w * 0.45, feet);
    ctx.lineTo(sx + w * 0.45, feet);
    ctx.lineTo(sx + w * 0.3, sy + bob);
    ctx.lineTo(sx - w * 0.3, sy + bob);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2d6a6b';
    ctx.fillRect(sx - w * 0.3, sy + bob, w * 0.16, h * 0.36);

    ctx.fillStyle = '#d9b08a';
    ctx.beginPath();
    ctx.arc(sx, sy - h * 0.16 + bob, w * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#16383c';
    ctx.beginPath();
    ctx.ellipse(sx, sy - h * 0.27 + bob, w * 0.5, h * 0.045, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(sx - w * 0.2, sy - h * 0.36 + bob, w * 0.4, h * 0.09);

    ctx.fillStyle = '#ffd98a';
    ctx.fillRect(sx + w * 0.42, sy + h * 0.04 + bob, w * 0.13, h * 0.1);
    ctx.strokeStyle = '#16383c';
    ctx.lineWidth = Math.max(1, size * 0.012);
    ctx.strokeRect(sx + w * 0.42, sy + h * 0.04 + bob, w * 0.13, h * 0.1);
  }

  // First-person block, drawn as a fixed isometric cube in the corner.
  function drawHeld(id) {
    const s = Math.max(46, Math.min(78, H * 0.13));
    const cx = W - s * 1.7;
    const cy = H - s * 1.15;
    const pal = COLORS[id] || COLORS[SLATE];
    const top = pal.top;
    const side = pal.side;
    const d = s * 0.5;
    ctx.fillStyle = `rgb(${top[0]},${top[1]},${top[2]})`;
    ctx.beginPath();
    ctx.moveTo(cx, cy - d * 0.86);
    ctx.lineTo(cx + d, cy - d * 0.45);
    ctx.lineTo(cx, cy - d * 0.05);
    ctx.lineTo(cx - d, cy - d * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = `rgb(${Math.round(side[0] * 0.78)},${Math.round(side[1] * 0.78)},${Math.round(side[2] * 0.78)})`;
    ctx.beginPath();
    ctx.moveTo(cx - d, cy - d * 0.45);
    ctx.lineTo(cx, cy - d * 0.05);
    ctx.lineTo(cx, cy + d * 0.78);
    ctx.lineTo(cx - d, cy + d * 0.38);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = `rgb(${side[0]},${side[1]},${side[2]})`;
    ctx.beginPath();
    ctx.moveTo(cx + d, cy - d * 0.45);
    ctx.lineTo(cx, cy - d * 0.05);
    ctx.lineTo(cx, cy + d * 0.78);
    ctx.lineTo(cx + d, cy + d * 0.38);
    ctx.closePath();
    ctx.fill();
  }

  function drawMap(world, cam, elapsed) {
    if (!mapCtx) return;
    const size = minimap.width;
    const half = size / 2;
    mapCtx.clearRect(0, 0, size, size);
    mapCtx.fillStyle = 'rgba(8,22,30,0.55)';
    mapCtx.beginPath();
    mapCtx.arc(half, half, half - 1, 0, Math.PI * 2);
    mapCtx.fill();

    const scale = (half - 6) / ISLAND_RADIUS;
    const cell = Math.max(1.6, scale * 1.15);
    const biomeColor = [
      [126, 176, 82],
      [206, 96, 54],
      [232, 240, 246],
      [218, 196, 138],
      [92, 136, 76],
      [120, 214, 226],
    ];
    for (let z = MIN_Z; z <= MAX_Z; z++) {
      for (let x = MIN_X; x <= MAX_X; x++) {
        const ci = columnIndex(x, z);
        if (world.terrain[ci] < 0 || world.clearedColumns[ci]) continue;
        const b = world.biomeMap[ci];
        const col = b === GLADE_INDEX ? [176, 214, 120] : biomeColor[b];
        mapCtx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
        mapCtx.fillRect(half + x * scale - cell / 2, half + z * scale - cell / 2, cell, cell);
      }
    }

    const cleared = Math.min(RING_COUNT, Math.floor(elapsed / (300 / RING_COUNT)));
    mapCtx.strokeStyle = 'rgba(255,144,88,0.85)';
    mapCtx.lineWidth = 1.5;
    mapCtx.beginPath();
    mapCtx.arc(half, half, (ISLAND_RADIUS - cleared) * scale, 0, Math.PI * 2);
    mapCtx.stroke();

    for (const seed of world.seeds) {
      if (seed.collected) continue;
      mapCtx.fillStyle = '#ffe98a';
      mapCtx.fillRect(half + (seed.x + 0.5) * scale - 1.4, half + (seed.z + 0.5) * scale - 1.4, 2.8, 2.8);
    }

    mapCtx.fillStyle = '#7ef2ff';
    mapCtx.beginPath();
    mapCtx.arc(half, half, 2.6, 0, Math.PI * 2);
    mapCtx.fill();

    const px = half + cam.x * scale;
    const pz = half + cam.z * scale;
    mapCtx.fillStyle = '#ffffff';
    mapCtx.beginPath();
    mapCtx.moveTo(px + Math.sin(cam.yaw) * 6, pz + Math.cos(cam.yaw) * 6);
    mapCtx.lineTo(px + Math.sin(cam.yaw + 2.5) * 4, pz + Math.cos(cam.yaw + 2.5) * 4);
    mapCtx.lineTo(px + Math.sin(cam.yaw - 2.5) * 4, pz + Math.cos(cam.yaw - 2.5) * 4);
    mapCtx.closePath();
    mapCtx.fill();
  }

  function draw(frame) {
    const t0 = performance.now();
    const world = frame.world;
    const cam = frame.camera;
    const focal = (W * 0.5) / Math.tan(((frame.fov ?? 78) * Math.PI) / 360);
    const dt = Math.min(frame.dt ?? 0.016, 0.05);
    const elapsed = frame.elapsed || 0;

    buildVignette();
    drawSky(frame, Math.min(frame.dtRaw ?? 0.016, 0.05));
    drawAtmosphere(frame);

    // Camera basis, reused for culling and for every projection this frame.
    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const camX = cam.x;
    const camY = cam.y;
    const camZ = cam.z;

    const toCam = (wx, wy, wz) => {
      const dx = wx - camX;
      const dy = wy - camY;
      const dz = wz - camZ;
      const rx = dx * cosY - dz * sinY;
      const fz = dx * sinY + dz * cosY;
      return { x: rx, y: dy * cosP - fz * sinP, z: dy * sinP + fz * cosP };
    };

    // Beacon beam, behind all island geometry.
    const beacon = world.beacon;
    if (beacon.grown) {
      const pulse = 0.45 + Math.sin(performance.now() / 240) * 0.15;
      const a = project(cam, focal, -1.1, beacon.topY - 1, -1.1);
      const b = project(cam, focal, 1.1, beacon.topY - 1, 1.1);
      const c = project(cam, focal, 1.1, beacon.topY + 22, 1.1);
      const d = project(cam, focal, -1.1, beacon.topY + 22, -1.1);
      if (a && b && c && d) {
        const grad = ctx.createLinearGradient(0, c.y, 0, a.y);
        grad.addColorStop(0, 'rgba(150,244,255,0)');
        grad.addColorStop(1, `rgba(150,244,255,${pulse.toFixed(2)})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.fill();
      }
    }

    const items = [];
    const blockList = world.blocks;
    const farSq = FAR * FAR;

    // 1. Collect every front-facing, exposed cube face inside the fog radius.
    for (let y = 0; y <= MAX_Y; y++) {
      for (let z = MIN_Z; z <= MAX_Z; z++) {
        const row = (y * SZ + (z - MIN_Z)) * SX;
        for (let x = MIN_X; x <= MAX_X; x++) {
          const id = blockList[row + (x - MIN_X)];
          if (id === AIR) continue;
          const bx = x + 0.5;
          const by = y + 0.5;
          const bz = z + 0.5;
          const dx = bx - camX;
          const dy = by - camY;
          const dz = bz - camZ;
          if (dx * dx + dy * dy + dz * dz > farSq) continue;

          for (let f = 0; f < 6; f++) {
            const face = FACES[f];
            const nx = face.n[0];
            const ny = face.n[1];
            const nz = face.n[2];
            if (getBlock(world, x + nx, y + ny, z + nz) !== AIR) continue;
            if (nx * (camX - bx) + ny * (camY - by) + nz * (camZ - bz) <= 0) continue;

            const poly = [];
            for (let k = 0; k < 4; k++) {
              const corner = face.corners[k];
              poly.push(toCam(bx + corner[0], by + corner[1], bz + corner[2]));
            }
            const pts = [];
            if (!clipAndProject(poly, focal, cam, pts)) continue;

            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (let i = 0; i < pts.length; i += 2) {
              if (pts[i] < minX) minX = pts[i];
              if (pts[i] > maxX) maxX = pts[i];
              if (pts[i + 1] < minY) minY = pts[i + 1];
              if (pts[i + 1] > maxY) maxY = pts[i + 1];
            }
            if (maxX < 0 || minX > W || maxY < 0 || minY > H) continue;
            if (maxX - minX < 0.7 && maxY - minY < 0.7) continue;

            const depth = (bx + nx * 0.5 - camX) * sinY + (bz + nz * 0.5 - camZ) * cosY;
            const fog = Math.round(clamp((depth - 55) / 70, 0, 1) * (FOG_LEVELS - 1));
            items.push({ d: depth, pts, color: colorOf(id, f, fog), kind: 'face' });
          }
        }
      }
    }

    // 2. Seeds, golden seeds and the keeper, all as billboards.
    for (const seed of world.seeds) {
      if (seed.collected) continue;
      const p = toCam(seed.x + 0.5, seed.y + 0.5, seed.z + 0.5);
      if (p.z <= NEAR) continue;
      const sx = W / 2 + (p.x / p.z) * focal;
      const sy = H / 2 - (p.y / p.z) * focal;
      if (sx < -80 || sx > W + 80 || sy < -80 || sy > H + 80) continue;
      items.push({ d: p.z, sx, sy, kind: 'seed' });
    }

    for (const g of frame.goldenSeeds || []) {
      if (g.collected) continue;
      const p = toCam(g.x + 0.5, g.y + 0.5, g.z + 0.5);
      if (p.z <= NEAR) continue;
      const sx = W / 2 + (p.x / p.z) * focal;
      const sy = H / 2 - (p.y / p.z) * focal;
      if (sx < -100 || sx > W + 100 || sy < -100 || sy > H + 100) continue;
      items.push({ d: p.z, sx, sy, kind: 'golden', spin: elapsed });
    }

    if (frame.keeperActive && frame.keeper) {
      const k = frame.keeper;
      const p = toCam(k.x, k.y + 1, k.z);
      if (p.z > NEAR && p.z < 70) {
        items.push({
          d: p.z,
          sx: W / 2 + (p.x / p.z) * focal,
          sy: H / 2 - (p.y / p.z) * focal,
          scale: (focal * 2) / p.z,
          kind: 'keeper',
        });
      }
    }

    // 3. Crumble debris: integrate, then queue in camera depth.
    for (let i = dust.length - 1; i >= 0; i--) {
      const p = dust[i];
      p.life -= dt;
      if (p.life <= 0) {
        dust.splice(i, 1);
        continue;
      }
      p.vy -= 13 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const c = toCam(p.x, p.y, p.z);
      if (c.z <= NEAR) continue;
      items.push({
        d: c.z,
        sx: W / 2 + (c.x / c.z) * focal,
        sy: H / 2 - (c.y / c.z) * focal,
        r: Math.max(1, (p.size * focal) / c.z),
        color: p.color,
        alpha: Math.min(1, p.life / 0.7),
        kind: 'dust',
      });
    }

    items.sort((a, b) => b.d - a.d);

    for (const item of items) {
      if (item.kind === 'face') {
        ctx.fillStyle = item.color;
        fillPoly(item.pts);
      } else if (item.kind === 'seed') {
        const scale = clamp(220 / item.d, 5, 86);
        ctx.globalAlpha = 0.9;
        ctx.drawImage(glow, item.sx - scale, item.sy - scale, scale * 2, scale * 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#fff6bd';
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(2, scale * 0.2), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = Math.max(1, scale * 0.045);
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(4, scale * 0.44), 0, Math.PI * 2);
        ctx.stroke();
      } else if (item.kind === 'golden') {
        const scale = clamp(300 / item.d, 8, 110);
        const pulse = 0.65 + Math.sin(item.spin * 3.2) * 0.2;
        ctx.globalAlpha = 0.95;
        ctx.drawImage(glow, item.sx - scale, item.sy - scale, scale * 2, scale * 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffd45e';
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(3, scale * 0.18), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(255,244,190,${pulse.toFixed(2)})`;
        ctx.lineWidth = Math.max(1.5, scale * 0.06);
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(5, scale * 0.4), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,214,110,0.85)';
        ctx.lineWidth = Math.max(1, scale * 0.03);
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(7, scale * 0.55), 0, Math.PI * 2);
        ctx.stroke();
      } else if (item.kind === 'keeper') {
        drawKeeper(item.sx, item.sy, item.scale, elapsed);
      } else {
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = item.color;
        ctx.fillRect(item.sx - item.r, item.sy - item.r, item.r * 2, item.r * 2);
      }
    }
    ctx.globalAlpha = 1;
    facesDrawn = items.length;

    // 4. Meteor trails, then a spark burst where they land.
    const proj = (px, py, pz) => {
      const p = toCam(px, py, pz);
      if (p.z <= NEAR) return null;
      return { x: W / 2 + (p.x / p.z) * focal, y: H / 2 - (p.y / p.z) * focal, z: p.z };
    };
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.t += dt;
      if (m.t >= m.dur) {
        burst(m.tx, m.ty, m.tz, 30, '#ffb35c', 1.4);
        meteors.splice(i, 1);
        continue;
      }
      const progress = m.t / m.dur;
      const ease = progress * progress;
      const head = proj(
        m.sx + (m.tx - m.sx) * ease,
        m.sy + (m.ty - m.sy) * ease,
        m.sz + (m.tz - m.sz) * ease
      );
      const tail = proj(
        m.sx + (m.tx - m.sx) * Math.max(0, ease - 0.2),
        m.sy + (m.ty - m.sy) * Math.max(0, ease - 0.2),
        m.sz + (m.tz - m.sz) * Math.max(0, ease - 0.2)
      );
      if (head && tail) {
        const grad = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
        grad.addColorStop(0, 'rgba(255,252,235,0.95)');
        grad.addColorStop(1, 'rgba(255,150,60,0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = Math.max(2, (H * 0.05) / head.z);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(head.x, head.y);
        ctx.lineTo(tail.x, tail.y);
        ctx.stroke();
        const g = Math.max(20, (H * 0.5) / head.z);
        ctx.globalAlpha = 0.9;
        ctx.drawImage(glow, head.x - g, head.y - g, g * 2, g * 2);
        ctx.globalAlpha = 1;
      }
    }

    if (frame.flash > 0.01) {
      ctx.fillStyle = `rgba(255,244,205,${Math.min(0.55, frame.flash * 0.55).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }

    // 5. Wireframe cage around the block under the crosshair.
    if (frame.aim) {
      const a = frame.aim;
      const corners = [];
      for (let k = 0; k < 8; k++) {
        const p = toCam(
          a.x + 0.5 + (k & 1 ? BF : -BF),
          a.y + 0.5 + (k & 2 ? BF : -BF),
          a.z + 0.5 + (k & 4 ? BF : -BF)
        );
        if (p.z <= NEAR) {
          corners.length = 0;
          break;
        }
        corners.push([W / 2 + (p.x / p.z) * focal, H / 2 - (p.y / p.z) * focal]);
      }
      if (corners.length === 8) {
        const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = Math.max(1, W / 900);
        ctx.beginPath();
        for (const [i, j] of edges) {
          ctx.moveTo(corners[i][0], corners[i][1]);
          ctx.lineTo(corners[j][0], corners[j][1]);
        }
        ctx.stroke();
      }
    }

    ctx.drawImage(vignette, 0, 0);
    drawHeld(frame.selected ?? TURF);
    drawMap(world, cam, elapsed);

    frameMs = performance.now() - t0;
  }

  resize();

  return {
    canvas,
    draw,
    resize,
    addDebris: burst,
    launchMeteor: meteor,
    get stats() {
      return { faces: facesDrawn, ms: frameMs, particles: dust.length };
    },
    clearParticles() {
      dust.length = 0;
    },
  };
}
