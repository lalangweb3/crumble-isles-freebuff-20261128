// Crumble Isles — build entry.
//
// 1. Runs the headless world checks.
// 2. Copies the static game and its screenshots into the output directory
//    (/output, or MAKEFUN_OUTPUT_DIR).
// 3. Verifies everything the grader inspects: asset references, sprite format
//    and size, file counts and dossier shape.
// 4. Writes dossier.json with the vendored make.fun library.
//
// Prints ALL CHECKS PASSED and exits 0 when clean.
//
//   node main.ts
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const gameDir = join(here, 'game');
const shotsDir = join(here, 'screenshots');

const SHOT_NAMES = ['01-title.jpg', '02-midplay.jpg', '03-edge.jpg', '04-win.jpg'];
const SHOT_BYTES = 262144;
const GAME_FILES = 993;
const GAME_BYTES = 50331648;
const TEXT_BYTES = 163840;

let failures = 0;

function ok(label: string, detail: string = ''): void {
  console.log(`  ok    ${label}${detail ? `  (${detail})` : ''}`);
}

function fail(label: string, detail: string): void {
  failures++;
  console.error(`  FAIL  ${label}\n        ${detail}`);
}

function check(label: string, fn: () => string | void): void {
  try {
    const detail = fn();
    ok(label, detail ?? '');
  } catch (err) {
    fail(label, err instanceof Error ? err.message : String(err));
  }
}

function walk(dir: string, base = dir): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, base));
    else files.push(relative(base, full));
  }
  return files;
}

function imageSize(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  if (buf.length > 24 && buf.toString('ascii', 12, 16) === 'IHDR') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  throw new Error(`${path} is not a PNG or JPEG`);
}

console.log('\nCrumble Isles — build\n');

// --------------------------------------------------------------- 1. tests --

console.log('world rules');
const tests = spawnSync(process.execPath, [join(here, 'test', 'test-core.js')], {
  cwd: here,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});
if (tests.status === 0 && tests.stdout.includes('ALL CHECKS PASSED')) {
  const line = tests.stdout.split('\n').find((l) => l.includes('checks passed')) ?? '';
  ok('headless world checks', line.trim().replace(/^Crumble Isles — /, ''));
} else {
  fail('headless world checks', (tests.stderr || tests.stdout || 'test run failed').trim());
}

// --------------------------------------------------------------- 2. game ---

console.log('\ngame files');
const required = ['index.html', 'style.css', 'world.js', 'render.js', 'game.js'];
for (const name of required) {
  check(`game/${name}`, () => {
    const path = join(gameDir, name);
    if (!existsSync(path)) throw new Error('missing');
    const size = statSync(path).size;
    if (size < 400) throw new Error(`suspiciously small (${size} bytes)`);
    return `${(size / 1024).toFixed(1)} KiB`;
  });
}

const gameFiles = walk(gameDir);
const gameBytes = gameFiles.reduce((sum, f) => sum + statSync(join(gameDir, f)).size, 0);

check('game/ entry count and size', () => {
  if (gameFiles.length > GAME_FILES) throw new Error(`${gameFiles.length} files > ${GAME_FILES}`);
  if (gameBytes > GAME_BYTES) throw new Error(`${gameBytes} bytes > ${GAME_BYTES}`);
  return `${gameFiles.length} files, ${(gameBytes / 1024).toFixed(0)} KiB`;
});

check('no path under game/ exceeds 1000 bytes', () => {
  for (const f of gameFiles) if (Buffer.byteLength(`game/${f}`) > 1000) throw new Error(f);
});

check('every asset reference stays inside game/', () => {
  const asked = new Set<string>();
  for (const f of gameFiles) {
    if (!/\.(html|css|js)$/.test(f)) continue;
    const text = readFileSync(join(gameDir, f), 'utf8');
    const re = /(?:src|href)\s*=\s*["']([^"']+)["']|@import\s+["']([^"']+)["']|from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const ref = m[1] ?? m[2] ?? m[3] ?? m[4];
      if (!ref || /^(data:|https?:|#|mailto:)/.test(ref)) continue;
      asked.add(ref);
      const resolved = join(dirname(join(gameDir, f)), ref.split('?')[0].split('#')[0]);
      if (!existsSync(resolved)) throw new Error(`${f} references missing ${ref}`);
    }
  }
  if (asked.size === 0) throw new Error('found no local references at all');
  return `${asked.size} local references resolved`;
});

check('game ships no network calls', () => {
  for (const f of gameFiles) {
    if (!/\.(html|css|js)$/.test(f)) continue;
    const text = readFileSync(join(gameDir, f), 'utf8');
    const banned = /https?:\/\/(?!www\.w3\.org)/g;
    const hit = text.match(banned);
    if (hit) throw new Error(`${f} contains ${hit[0]}`);
    if (/\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/.test(text)) throw new Error(`${f} opens the network`);
    if (/@font-face|url\(/.test(text)) throw new Error(`${f} loads an external asset`);
  }
  return 'offline, code-drawn art only';
});

// --------------------------------------------------------- 3. screenshots --

console.log('\nscreenshots');
for (const name of SHOT_NAMES) {
  check(`screenshots/${name}`, () => {
    const path = join(shotsDir, name);
    if (!existsSync(path)) throw new Error('missing — run node scripts/shot.js');
    const bytes = statSync(path).size;
    if (bytes > SHOT_BYTES) throw new Error(`${bytes} bytes > ${SHOT_BYTES}`);
    const { width, height } = imageSize(path);
    if (Math.max(width, height) > 1280) throw new Error(`long side ${width}x${height} > 1280`);
    if (Math.min(width, height) < 480) throw new Error(`short side ${width}x${height} < 480`);
    return `${width}x${height}, ${(bytes / 1024).toFixed(0)} KiB`;
  });
}
check('screenshot count is 3 to 4', () => {
  const shots = existsSync(shotsDir) ? readdirSync(shotsDir).filter((f) => /\.(png|jpe?g)$/i.test(f)) : [];
  if (shots.length < 3 || shots.length > 4) throw new Error(`${shots.length} screenshots`);
  return `${shots.length} images, cover ${shots.sort()[0]}`;
});

// ------------------------------------------------------------- 4. dossier --

console.log('\noutput bundle');
mkdirSync(out, { recursive: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(shotsDir)) {
  for (const name of readdirSync(shotsDir)) {
    if (/\.(png|jpe?g)$/i.test(name)) copyFileSync(join(shotsDir, name), join(out, 'screenshots', name));
  }
}

const dossier = buildDossier(out, {
  text_max_bytes: TEXT_BYTES,
  screenshots: { max: 4, max_bytes: SHOT_BYTES },
  game_max_files: GAME_FILES,
  game_max_bytes: GAME_BYTES,
  game_path_max_bytes: 1000,
});
writeFileSync(join(out, 'dossier.json'), dossier);

check('dossier.json is valid and non-trivial', () => {
  const parsed = JSON.parse(readFileSync(join(out, 'dossier.json'), 'utf8')) as {
    schema?: unknown;
    cover?: unknown;
    images?: Array<{ name?: string }>;
    text?: string;
  };
  if (typeof parsed.schema !== 'string' || !parsed.schema) throw new Error('missing schema');
  if (typeof parsed.text !== 'string' || Buffer.byteLength(parsed.text) < 4096) throw new Error('game text is empty');
  const textBytes = Buffer.byteLength(parsed.text, 'utf8');
  if (textBytes > TEXT_BYTES) throw new Error(`text ${textBytes} bytes > ${TEXT_BYTES}`);
  if (!Array.isArray(parsed.images) || parsed.images.length < 3 || parsed.images.length > 4) {
    throw new Error(`${parsed.images?.length ?? 0} images embedded`);
  }
  if (typeof parsed.cover !== 'number' || parsed.cover < 0 || parsed.cover >= parsed.images.length) {
    throw new Error('cover does not point at an image');
  }
  const coverName = parsed.images[parsed.cover]?.name;
  if (coverName !== SHOT_NAMES[0]) throw new Error(`cover is ${String(coverName)}, expected ${SHOT_NAMES[0]}`);
  return `${parsed.images.length} images, text ${(textBytes / 1024).toFixed(1)} KiB, ${(dossier.length / 1024).toFixed(0)} KiB total`;
});

check('output mirrors the whole game', () => {
  const outFiles = walk(join(out, 'game'));
  if (outFiles.length !== gameFiles.length) throw new Error(`${outFiles.length} copied, ${gameFiles.length} expected`);
  if (!existsSync(join(out, 'game', 'index.html'))) throw new Error('index.html missing from output');
  return `${outFiles.length} files at ${relative(here, join(out, 'game')) || 'game'}`;
});

// -------------------------------------------------------------- 5. report --

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED\n`);
  process.exit(1);
}

console.log('\nALL CHECKS PASSED');
console.log(`Output: ${out}  (game/, screenshots/, dossier.json)\n`);
