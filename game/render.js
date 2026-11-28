// Crumble Isles — software voxel renderer.
// Every visible cube face is projected and painted far-to-near on a 2D canvas.
// No images, no libraries: the sky, orbs, beacon beam, debris and minimap are all code-drawn.

import {
  AIR,
  DIMS,
  GRASS,
  DIRT,
  STONE,
  WOOD,
  LEAVES,
  SAND,
  SNOW,
  CRYSTAL,
  EMBER,
  MOSS,
  SHROOM_STEM,
  SHROOM_CAP,
  BIOMES,
  GLADE_INDEX,
  RING_COUNT,
  ISLAND_RADIUS,
  columnIndex,
  getBlock,
} from './world.js';

const BLOCK_COLORS = {
  [GRASS]: { top: [128, 178, 82], side: [126, 152, 78] },
  [DIRT]: { top: [134, 100, 68], side: [118, 86, 60] },
  [STONE]: { top: [136, 142, 152], side: [114, 120, 130] },
  [WOOD]: { top: [154, 116, 70], side: [124, 90, 56] },
  [LEAVES]: { top: [76, 142, 86], side: [62, 118, 72] },
  [SAND]: { top: [222, 200, 140], side: [204, 180, 122] },
  [SNOW]: { top: [238, 245, 250], side: [210, 224, 236] },
  [CRYSTAL]: { top: [112, 228, 238], side: [88, 192, 214] },
  [EMBER]: { top: [216, 98, 54], side: [172, 66, 46] },
  [MOSS]: { top: [88, 134, 74], side: [72, 108, 62] },
  [SHROOM_STEM]: { top: [226, 212, 188], side: [202, 186, 162] },
  [SHROOM_CAP]: { top: [208, 86, 76], side: [180, 66, 64] },
};

const FACE_SHADE = [1.0, 0.52, 0.84, 0.68, 0.92, 0.6];
const FOG_RGB = [216, 232, 238];
const FOG_STEPS = 9;
const FAR = 120;
const NEAR = 0.12;

const MIN_X = DIMS.MIN_X;
const MAX_X = DIMS.MAX_X;
const MIN_Z = DIMS.MIN_Z;
const MAX_Z = DIMS.MAX_Z;
const MAX_Y = DIMS.MAX_Y;
const SX = DIMS.SX;
const SZ = DIMS.SZ;

const CUBE_FACES = [
  { n: [0, 1, 0], shade: 0, corners: [[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  { n: [0, -1, 0], shade: 1, corners: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5]] },
  { n: [1, 0, 0], shade: 2, corners: [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]] },
  { n: [-1, 0, 0], shade: 3, corners: [[-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5]] },
  { n: [0, 0, 1], shade: 4, corners: [[0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, -0.5, 0.5]] },
  { n: [0, 0, -1], shade: 5, corners: [[-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5]] },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function makeSoftSprite(size, inner, outer) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.42, outer);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export function createRenderer(canvas, minimap) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const mapCtx = minimap ? minimap.getContext('2d') : null;

  let W = 960;
  let H = 540;
  let skyGrad = null;
  let skyFor = -1;
  let vignette = null;
  let vigFor = '';
  let mapFor = '';

  const colorCache = new Map();
  const glowSprite = makeSoftSprite(128, 'rgba(255,252,214,0.95)', 'rgba(150,244,255,0.35)');
  const cloudSprite = makeSoftSprite(96, 'rgba(255,255,255,0.9)', 'rgba(255,255,255,0.35)');
  const sunSprite = makeSoftSprite(256, 'rgba(255,251,226,0.9)', 'rgba(255,238,186,0.22)');

  const particles = [];
  const meteors = [];
  let frameFaces = 0;
  let lastMs = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    W = Math.max(320, Math.round((rect.width || 960) * dpr));
    H = Math.max(180, Math.round((rect.height || 540) * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    skyGrad = null;
  }

  function faceColor(id, face, fogStep) {
    const key = id * 128 + face * 16 + fogStep;
    const cached = colorCache.get(key);
    if (cached) return cached;
    const pal = BLOCK_COLORS[id] || BLOCK_COLORS[STONE];
    const base = face === 0 ? pal.top : face === 1 ? pal.side : pal.side;
    const shade = FACE_SHADE[face] * (face === 1 ? 0.9 : 1);
    const f = fogStep / (FOG_STEPS - 1);
    const r = Math.round(base[0] * shade * (1 - f) + FOG_RGB[0] * f);
    const g = Math.round(base[1] * shade * (1 - f) + FOG_RGB[1] * f);
    const b = Math.round(base[2] * shade * (1 - f) + FOG_RGB[2] * f);
    const str = 'rgb(' + r + ',' + g + ',' + b + ')';
    colorCache.set(key, str);
    return str;
  }

  const SKY_PALETTES = [
    [[86, 150, 190], [150, 205, 224], [220, 238, 234], [236, 246, 232]],
    [[122, 74, 96], [200, 124, 96], [246, 210, 170], [251, 232, 196]],
    [[96, 143, 192], [169, 209, 230], [238, 247, 251], [244, 251, 255]],
    [[92, 155, 192], [188, 216, 205], [243, 236, 205], [248, 240, 216]],
    [[74, 111, 168], [143, 134, 200], [217, 200, 232], [239, 227, 242]],
    [[63, 136, 168], [127, 208, 210], [223, 247, 242], [234, 252, 246]],
    [[79, 147, 196], [159, 208, 224], [225, 241, 236], [238, 247, 232]],
  ];
  const skyMix = SKY_PALETTES[6].map((c) => c.slice());

  function drawSky(frame, dt) {
    const target = SKY_PALETTES[clamp(frame.biome ?? 6, 0, 6)];
    const t = Math.min(1, Math.max(0.02, dt * 1.1));
    for (let i = 0; i < 4; i++) {
      for (let ch = 0; ch < 3; ch++) {
        skyMix[i][ch] += (target[i][ch] - skyMix[i][ch]) * t;
      }
    }
    const rgb = (c) => 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')';
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, rgb(skyMix[0]));
    grad.addColorStop(0.42, rgb(skyMix[1]));
    grad.addColorStop(0.62, rgb(skyMix[2]));
    grad.addColorStop(1, rgb(skyMix[3]));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (frame.greatCrumble) {
      ctx.fillStyle = 'rgba(126,38,22,0.24)';
      ctx.fillRect(0, 0, W, H);
    }

    // Distant cloud sea: soft streaks that make the void below feel deep.
    const drift = (frame.elapsed || 0) * 3;
    for (let i = 0; i < 26; i++) {
      const y = H * (0.68 + (i % 9) * 0.033);
      const x = (((i * 379 + drift * (3 + (i % 4))) % (W + 300)) - 150) / W;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.05 + (i % 4) * 0.025).toFixed(3) + ')';
      ctx.beginPath();
      ctx.ellipse(x * W, y, W * (0.07 + (i % 3) * 0.03), H * (0.012 + (i % 3) * 0.006), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function buildVignette() {
    const key = W + 'x' + H;
    if (vignette && vigFor === key) return;
    vignette = makeCanvas(W, H);
    const g = vignette.getContext('2d');
    const grad = g.createRadialGradient(W / 2, H * 0.48, H * 0.35, W / 2, H * 0.52, Math.max(W, H) * 0.78);
    grad.addColorStop(0, 'rgba(8,20,26,0)');
    grad.addColorStop(1, 'rgba(6,16,24,0.42)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    vigFor = key;
  }

  function projectPoints(poly, focal, cx, cy, out) {
    // Near-plane clip in camera space, then perspective divide.
    let src = poly;
    if (src.some((p) => p[2] < NEAR)) {
      const clipped = [];
      for (let i = 0; i < src.length; i++) {
        const a = src[i];
        const b = src[(i + 1) % src.length];
        const ain = a[2] >= NEAR;
        const bin = b[2] >= NEAR;
        if (ain) clipped.push(a);
        if (ain !== bin) {
          const t = (NEAR - a[2]) / (b[2] - a[2]);
          clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
        }
      }
      src = clipped;
      if (src.length < 3) return false;
    }
    out.length = 0;
    for (let i = 0; i < src.length; i++) {
      const p = src[i];
      out.push(cx + (p[0] / p[2]) * focal, cy - (p[1] / p[2]) * focal);
    }
    return true;
  }

  function tracePoly(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.fill();
  }

  function addDebris(x, y, z, count, color, spread = 1) {
    for (let i = 0; i < count; i++) {
      particles.push({
        x: x + (Math.random() - 0.5) * spread,
        y: y + (Math.random() - 0.5) * spread,
        z: z + (Math.random() - 0.5) * spread,
        vx: (Math.random() - 0.5) * 3.4,
        vy: Math.random() * 2.2 - 0.4,
        vz: (Math.random() - 0.5) * 3.4,
        life: 1.5 + Math.random() * 1.6,
        maxLife: 3.1,
        size: 0.1 + Math.random() * 0.16,
        color,
      });
    }
  }

  function launchMeteor(tx, ty, tz) {
    meteors.push({
      tx,
      ty,
      tz,
      t: 0,
      dur: 1.5,
      sx: tx + 16,
      sy: ty + 52,
      sz: tz - 12,
    });
  }

  function drawMinimap(world, cam, elapsed) {
    if (!mapCtx) return;
    const size = minimap.width;
    if (mapFor !== size) {
      mapFor = size;
    }
    mapCtx.clearRect(0, 0, size, size);
    mapCtx.fillStyle = 'rgba(8,22,30,0.55)';
    mapCtx.beginPath();
    mapCtx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    mapCtx.fill();

    const scale = (size / 2 - 6) / ISLAND_RADIUS;
    const half = size / 2;
    const cell = Math.max(1.6, scale * 1.15);
    const palette = [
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
        const biome = world.biomeMap[ci];
        const col = biome === GLADE_INDEX ? [176, 214, 120] : palette[biome];
        mapCtx.fillStyle = 'rgb(' + col[0] + ',' + col[1] + ',' + col[2] + ')';
        mapCtx.fillRect(half + x * scale - cell / 2, half + z * scale - cell / 2, cell, cell);
      }
    }

    // The rim that is still due to fall.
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

  function drawKeeperSprite(sx, sy, size, t) {
    const bob = Math.sin(t * 2.1) * size * 0.015;
    const h = size * 0.9;
    const w = size * 0.42;
    const groundY = sy + h * 0.5 + bob;

    ctx.globalAlpha = 0.25;
    ctx.fillStyle = '#08161c';
    ctx.beginPath();
    ctx.ellipse(sx, groundY, w * 0.8, h * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Lantern glow.
    ctx.globalAlpha = 0.85;
    ctx.drawImage(glowSprite, sx + w * 0.5, sy - h * 0.1 + bob, h * 0.5, h * 0.5);
    ctx.globalAlpha = 1;

    // Cloak.
    ctx.fillStyle = '#1f4b50';
    ctx.beginPath();
    ctx.moveTo(sx - w * 0.45, groundY);
    ctx.lineTo(sx + w * 0.45, groundY);
    ctx.lineTo(sx + w * 0.3, sy + bob);
    ctx.lineTo(sx - w * 0.3, sy + bob);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2d6a6b';
    ctx.fillRect(sx - w * 0.3, sy + bob, w * 0.16, h * 0.36);

    // Head and broad brim hat.
    ctx.fillStyle = '#d9b08a';
    ctx.beginPath();
    ctx.arc(sx, sy - h * 0.16 + bob, w * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#16383c';
    ctx.beginPath();
    ctx.ellipse(sx, sy - h * 0.27 + bob, w * 0.5, h * 0.045, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(sx - w * 0.2, sy - h * 0.36 + bob, w * 0.4, h * 0.09);

    // Lantern.
    ctx.fillStyle = '#ffd98a';
    ctx.fillRect(sx + w * 0.42, sy + h * 0.04 + bob, w * 0.13, h * 0.1);
    ctx.strokeStyle = '#16383c';
    ctx.lineWidth = Math.max(1, size * 0.012);
    ctx.strokeRect(sx + w * 0.42, sy + h * 0.04 + bob, w * 0.13, h * 0.1);
  }

  function drawHeldBlock(id, grown) {
    const s = Math.max(46, Math.min(78, H * 0.13));
    const cx = W - s * 1.7;
    const cy = H - s * 1.15;
    const pal = BLOCK_COLORS[id] || BLOCK_COLORS[STONE];
    const top = pal.top;
    const side = pal.side;
    const lift = grown ? Math.sin(performance.now() / 260) * 2 : 0;

    ctx.save();
    ctx.translate(0, lift);
    const d = s * 0.5;
    // Top rhombus.
    ctx.fillStyle = 'rgb(' + top[0] + ',' + top[1] + ',' + top[2] + ')';
    ctx.beginPath();
    ctx.moveTo(cx, cy - d * 0.86);
    ctx.lineTo(cx + d, cy - d * 0.45);
    ctx.lineTo(cx, cy - d * 0.05);
    ctx.lineTo(cx - d, cy - d * 0.45);
    ctx.closePath();
    ctx.fill();
    // Left face.
    ctx.fillStyle = 'rgb(' + Math.round(side[0] * 0.78) + ',' + Math.round(side[1] * 0.78) + ',' + Math.round(side[2] * 0.78) + ')';
    ctx.beginPath();
    ctx.moveTo(cx - d, cy - d * 0.45);
    ctx.lineTo(cx, cy - d * 0.05);
    ctx.lineTo(cx, cy + d * 0.78);
    ctx.lineTo(cx - d, cy + d * 0.38);
    ctx.closePath();
    ctx.fill();
    // Right face.
    ctx.fillStyle = 'rgb(' + side[0] + ',' + side[1] + ',' + side[2] + ')';
    ctx.beginPath();
    ctx.moveTo(cx + d, cy - d * 0.45);
    ctx.lineTo(cx, cy - d * 0.05);
    ctx.lineTo(cx, cy + d * 0.78);
    ctx.lineTo(cx + d, cy + d * 0.38);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function draw(frame) {
    const t0 = performance.now();
    const world = frame.world;
    const cam = frame.camera;
    const focal = W * 0.5 / Math.tan((frame.fov ?? 78) * Math.PI / 360);
    const cx = W / 2;
    const cy = H / 2;
    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const camX = cam.x;
    const camY = cam.y;
    const camZ = cam.z;

    buildVignette();
    const dt = Math.min(frame.dt ?? 0.016, 0.05);
    drawSky(frame, Math.min(frame.dtRaw ?? 0.016, 0.05));

    // Sun and drifting clouds.
    const sunX = W * 0.72 - (cam.yaw * 120) % (W * 2);
    ctx.globalAlpha = 0.85;
    ctx.drawImage(sunSprite, sunX - H * 0.4, H * 0.04, H * 0.8, H * 0.8);
    ctx.globalAlpha = 1;
    const drift = (frame.elapsed || 0) * 9;
    for (let i = 0; i < 7; i++) {
      const bx = ((i * 271 + drift * (0.5 + (i % 3) * 0.3)) % (W + 520)) - 260;
      const by = H * (0.07 + (i % 4) * 0.075);
      const cw = H * (0.5 + (i % 3) * 0.22);
      ctx.globalAlpha = 0.5;
      ctx.drawImage(cloudSprite, bx, by, cw, cw * 0.38);
      ctx.drawImage(cloudSprite, bx + cw * 0.4, by + cw * 0.06, cw * 0.7, cw * 0.3);
    }
    ctx.globalAlpha = 1;

    // Beacon beam, painted behind the terrain so blocks in front occlude it.
    const beacon = world.beacon;
    if (world.beacon.grown) {
      const pulse = 0.45 + Math.sin(performance.now() / 240) * 0.15;
      const projectBeam = (wx, wy, wz) => {
        const dx = wx - camX;
        const dy = wy - camY;
        const dz = wz - camZ;
        const rx = dx * cosY - dz * sinY;
        const fz = dx * sinY + dz * cosY;
        const yy = dy * cosP - fz * sinP;
        const zz = dy * sinP + fz * cosP;
        return [cx + (rx / zz) * focal, cy - (yy / zz) * focal, zz];
      };
      const beamTop = beacon.topY + 22;
      const a = projectBeam(-1.1, beacon.topY - 1, -1.1);
      const b = projectBeam(1.1, beacon.topY - 1, 1.1);
      const c = projectBeam(1.1, beamTop, 1.1);
      const d = projectBeam(-1.1, beamTop, -1.1);
      if (a[2] > NEAR && b[2] > NEAR && c[2] > NEAR && d[2] > NEAR) {
        const grad = ctx.createLinearGradient(0, c[1], 0, a[1]);
        grad.addColorStop(0, 'rgba(150,244,255,0)');
        grad.addColorStop(1, 'rgba(150,244,255,' + pulse.toFixed(2) + ')');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.lineTo(c[0], c[1]);
        ctx.lineTo(d[0], d[1]);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Collect visible faces.
    const faces = [];
    const poly = [];
    const blocks = world.blocks;
    const farSq = FAR * FAR;

    for (let y = 0; y <= MAX_Y; y++) {
      for (let z = MIN_Z; z <= MAX_Z; z++) {
        const bz = z - MIN_Z;
        for (let x = MIN_X; x <= MAX_X; x++) {
          const id = blocks[(y * SZ + bz) * SX + (x - MIN_X)];
          if (id === AIR) continue;
          const bx = x + 0.5;
          const by = y + 0.5;
          const blockZ = z + 0.5;
          const dx0 = bx - camX;
          const dy0 = by - camY;
          const dz0 = blockZ - camZ;
          const distSq = dx0 * dx0 + dy0 * dy0 + dz0 * dz0;
          if (distSq > farSq) continue;

          for (let f = 0; f < 6; f++) {
            const face = CUBE_FACES[f];
            const nx = face.n[0];
            const ny = face.n[1];
            const nz = face.n[2];
            if (getBlock(world, x + nx, y + ny, z + nz) !== AIR) continue;
            // Backface cull: the face must point at the camera.
            const facing = nx * (camX - bx) + ny * (camY - by) + nz * (camZ - blockZ) > 0;
            if (!facing) continue;

            poly.length = 0;
            for (let k = 0; k < 4; k++) {
              const c = face.corners[k];
              const dx = bx + c[0] - camX;
              const dy = by + c[1] - camY;
              const dz = blockZ + c[2] - camZ;
              const rx = dx * cosY - dz * sinY;
              const ry = dy;
              const fz = dx * sinY + dz * cosY;
              poly.push([rx, ry * cosP - fz * sinP, ry * sinP + fz * cosP]);
            }
            const pts = [];
            if (!projectPoints(poly, focal, cx, cy, pts)) continue;
            // Screen-space reject.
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

            const faceDepth = (bx + nx * 0.5 - camX) * sinY + (blockZ + nz * 0.5 - camZ) * cosY;
            const fogStep = Math.round(clamp((faceDepth - 55) / 70, 0, 1) * (FOG_STEPS - 1));
            faces.push({ d: faceDepth, pts, color: faceColor(id, f, fogStep), kind: 0 });
          }
        }
      }
    }

    // Sky Seeds as glowing billboards.
    for (const seed of world.seeds) {
      if (seed.collected) continue;
      const dx = seed.x + 0.5 - camX;
      const dy = seed.y + 0.5 - camY;
      const dz = seed.z + 0.5 - camZ;
      const rx = dx * cosY - dz * sinY;
      const ry = dy;
      const fz = dx * sinY + dz * cosY;
      const yy = ry * cosP - fz * sinP;
      const zz = ry * sinP + fz * cosP;
      if (zz <= NEAR) continue;
      const sx = cx + (rx / zz) * focal;
      const sy = cy - (yy / zz) * focal;
      if (sx < -80 || sx > W + 80 || sy < -80 || sy > H + 80) continue;
      faces.push({ d: zz, sx, sy, zz, kind: 1 });
    }

    // Golden seeds dropped by meteor showers.
    for (const g of frame.goldenSeeds || []) {
      if (g.collected) continue;
      const dx = g.x + 0.5 - camX;
      const dy = g.y + 0.5 - camY;
      const dz = g.z + 0.5 - camZ;
      const rx = dx * cosY - dz * sinY;
      const fz = dx * sinY + dz * cosY;
      const yy = dy * cosP - fz * sinP;
      const zz = dy * sinP + fz * cosP;
      if (zz <= NEAR) continue;
      const sx = cx + (rx / zz) * focal;
      const sy = cy - (yy / zz) * focal;
      if (sx < -100 || sx > W + 100 || sy < -100 || sy > H + 100) continue;
      faces.push({ d: zz, sx, sy, zz, kind: 5, spin: (frame.elapsed || 0) + g.id.length });
    }

    // Sprig, the Rim-Keeper, waiting by the beacon.
    if (frame.keeperActive && frame.keeper) {
      const k = frame.keeper;
      const dx = k.x - camX;
      const dy = k.y + 1.0 - camY;
      const dz = k.z - camZ;
      const rx = dx * cosY - dz * sinY;
      const fz = dx * sinY + dz * cosY;
      const yy = dy * cosP - fz * sinP;
      const zz = dy * sinP + fz * cosP;
      if (zz > NEAR && zz < 70) {
        const sx = cx + (rx / zz) * focal;
        const sy = cy - (yy / zz) * focal;
        faces.push({ d: zz, sx, sy, zz, kind: 4, scale: (focal * 2.0) / zz });
      }
    }

    // Crumble debris.
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vy -= 13 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const dx = p.x - camX;
      const dy = p.y - camY;
      const dz = p.z - camZ;
      const rx = dx * cosY - dz * sinY;
      const ry = dy;
      const fz = dx * sinY + dz * cosY;
      const yy = ry * cosP - fz * sinP;
      const zz = ry * sinP + fz * cosP;
      if (zz <= NEAR) continue;
      faces.push({
        d: zz,
        sx: cx + (rx / zz) * focal,
        sy: cy - (yy / zz) * focal,
        r: Math.max(1, (p.size * focal) / zz),
        color: p.color,
        alpha: Math.min(1, p.life / 0.7),
        kind: 2,
      });
    }

    faces.sort((a, b) => b.d - a.d);

    for (let i = 0; i < faces.length; i++) {
      const item = faces[i];
      if (item.kind === 0) {
        ctx.fillStyle = item.color;
        tracePoly(item.pts);
      } else if (item.kind === 1) {
        const scale = clamp(220 / item.zz, 5, 86);
        ctx.globalAlpha = 0.9;
        ctx.drawImage(glowSprite, item.sx - scale, item.sy - scale, scale * 2, scale * 2);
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
      } else if (item.kind === 5) {
        const scale = clamp(300 / item.zz, 8, 110);
        const pulse = 0.65 + Math.sin(item.spin * 3.2) * 0.2;
        ctx.globalAlpha = 0.95;
        ctx.drawImage(glowSprite, item.sx - scale, item.sy - scale, scale * 2, scale * 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffd45e';
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(3, scale * 0.18), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,244,190,' + pulse.toFixed(2) + ')';
        ctx.lineWidth = Math.max(1.5, scale * 0.06);
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(5, scale * 0.4), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,214,110,0.85)';
        ctx.lineWidth = Math.max(1, scale * 0.03);
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, Math.max(7, scale * 0.55), 0, Math.PI * 2);
        ctx.stroke();
      } else if (item.kind === 4) {
        drawKeeperSprite(item.sx, item.sy, item.scale, frame.elapsed || 0);
      } else {
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = item.color;
        ctx.fillRect(item.sx - item.r, item.sy - item.r, item.r * 2, item.r * 2);
      }
    }
    ctx.globalAlpha = 1;
    frameFaces = faces.length;

    // Meteor shower streaks.
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.t += dt;
      if (m.t >= m.dur) {
        addDebris(m.tx, m.ty, m.tz, 30, '#ffb35c', 1.4);
        meteors.splice(i, 1);
        continue;
      }
      const progress = m.t / m.dur;
      const ease = progress * progress;
      const project = (px, py, pz) => {
        const dx = px - camX;
        const dy = py - camY;
        const dz = pz - camZ;
        const rx = dx * cosY - dz * sinY;
        const fz = dx * sinY + dz * cosY;
        const yy = dy * cosP - fz * sinP;
        const zz = dy * sinP + fz * cosP;
        if (zz <= NEAR) return null;
        return [cx + (rx / zz) * focal, cy - (yy / zz) * focal, zz];
      };
      const head = project(
        m.sx + (m.tx - m.sx) * ease,
        m.sy + (m.ty - m.sy) * ease,
        m.sz + (m.tz - m.sz) * ease
      );
      const tail = project(
        m.sx + (m.tx - m.sx) * Math.max(0, ease - 0.2),
        m.sy + (m.ty - m.sy) * Math.max(0, ease - 0.2),
        m.sz + (m.tz - m.sz) * Math.max(0, ease - 0.2)
      );
      if (head && tail) {
        const width = Math.max(2, (H * 0.05) / head[2]);
        const grad = ctx.createLinearGradient(head[0], head[1], tail[0], tail[1]);
        grad.addColorStop(0, 'rgba(255,252,235,0.95)');
        grad.addColorStop(1, 'rgba(255,150,60,0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(head[0], head[1]);
        ctx.lineTo(tail[0], tail[1]);
        ctx.stroke();
        const glow = Math.max(20, (H * 0.5) / head[2]);
        ctx.globalAlpha = 0.9;
        ctx.drawImage(glowSprite, head[0] - glow, head[1] - glow, glow * 2, glow * 2);
        ctx.globalAlpha = 1;
      }
    }

    if (frame.flash > 0.01) {
      ctx.fillStyle = 'rgba(255,244,205,' + Math.min(0.55, frame.flash * 0.55).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    // Aim highlight: a white cage around the block the player is looking at.
    if (frame.aim) {
      const a = frame.aim;
      const corners = [];
      for (let k = 0; k < 8; k++) {
        const wx = a.x + 0.5 + (k & 1 ? 0.505 : -0.505);
        const wy = a.y + 0.5 + (k & 2 ? 0.505 : -0.505);
        const wz = a.z + 0.5 + (k & 4 ? 0.505 : -0.505);
        const dx = wx - camX;
        const dy = wy - camY;
        const dz = wz - camZ;
        const rx = dx * cosY - dz * sinY;
        const fz = dx * sinY + dz * cosY;
        const yy = dy * cosP - fz * sinP;
        const zz = dy * sinP + fz * cosP;
        if (zz <= NEAR) {
          corners.length = 0;
          break;
        }
        corners.push([cx + (rx / zz) * focal, cy - (yy / zz) * focal]);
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

    drawHeldBlock(frame.selected ?? GRASS, frame.grown);
    drawMinimap(world, cam, frame.elapsed ?? 0);

    lastMs = performance.now() - t0;
  }

  resize();

  return {
    canvas,
    draw,
    resize,
    addDebris,
    launchMeteor,
    get stats() {
      return { faces: frameFaces, ms: lastMs, particles: particles.length };
    },
    clearParticles() {
      particles.length = 0;
    },
  };
}
