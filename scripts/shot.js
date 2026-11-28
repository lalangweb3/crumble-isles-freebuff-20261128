// Crumble Isles — capture four 960x540 screenshots of the real game.
//
//   node scripts/shot.js
//
// Serves the repository on a loopback port, starts headless Chrome, waits for
// each staged scene to set window.__shotReady, then writes a JPEG.

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const shotDir = join(root, 'screenshots');
const WIDTH = 960;
const HEIGHT = 540;
const LIMIT = 256 * 1024;

const SHOTS = [
  { file: '01-title.jpg', mode: 'title', note: 'title — the island before the fall' },
  { file: '02-midplay.jpg', mode: 'play', note: 'midplay — HUD, combo, keeper, seeds' },
  { file: '03-edge.jpg', mode: 'edge', note: 'edge — ring 17 fell, sky through the island' },
  { file: '04-win.jpg', mode: 'win', note: 'win — beacon awake, rank and story' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// Prefer CHROME_BIN, otherwise reuse the Playwright headless shell if present.
function chromePath() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const cache = join(process.env.HOME ?? '', '.cache', 'ms-playwright');
  if (!existsSync(cache)) return null;
  for (const entry of readdirSync(cache).sort().reverse()) {
    if (!entry.startsWith('chromium_headless_shell')) continue;
    const candidate = join(cache, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function staticServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      let file = decodeURIComponent(url.pathname);
      if (file === '/' || file.endsWith('/')) file += 'index.html';
      const full = normalize(join(root, file));
      if (!full.startsWith(root)) throw new Error('outside root');
      const body = await readFile(full);
      res.writeHead(200, {
        'content-type': MIME[extname(full).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Just enough of the DevTools protocol: request/response plus page errors.
class Devtools {
  constructor(socket) {
    this.socket = socket;
    this.id = 1;
    this.open = new Map();
    this.session = null;
    this.errors = [];
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.open.has(msg.id)) {
        const { ok, fail } = this.open.get(msg.id);
        this.open.delete(msg.id);
        if (msg.error) fail(new Error(msg.error.message));
        else ok(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.errors.push(d.exception?.description ?? d.text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      }
    });
  }

  static connect(url) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.addEventListener('open', () => resolve(new Devtools(socket)));
      socket.addEventListener('error', () => reject(new Error(`cannot reach ${url}`)));
    });
  }

  send(method, params = {}, sessionId = this.session) {
    const id = this.id++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.open.delete(id);
        reject(new Error(`${method} timed out`));
      }, 30000);
      this.open.set(id, {
        ok: (result) => { clearTimeout(timer); resolve(result); },
        fail: (err) => { clearTimeout(timer); reject(err); },
      });
      this.socket.send(JSON.stringify(message));
    });
  }
}

function launch(bin, profile) {
  const args = [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--disable-extensions',
    '--force-device-scale-factor=1',
    `--window-size=${WIDTH},${HEIGHT}`,
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ];
  const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(`no debugger port from chrome:\n${log}`)), 20000);
    const watch = (chunk) => {
      log += chunk.toString();
      const found = log.match(/DevTools listening on (ws:\/\/\S+)/);
      if (found) {
        clearTimeout(timer);
        resolve({ child, wsUrl: found[1] });
      }
    };
    child.stdout.on('data', watch);
    child.stderr.on('data', watch);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`chrome exited (${code}):\n${log}`));
    });
  });
}

async function evaluate(cdp, expression) {
  const out = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.text);
  return out.result.value;
}

function imageSize(buf) {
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
  return null;
}

async function main() {
  const bin = chromePath();
  if (!bin) {
    console.error('No chrome-headless-shell found. Set CHROME_BIN to one.');
    process.exit(1);
  }
  await mkdir(shotDir, { recursive: true });

  const server = await staticServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const profile = `/tmp/crumble-shots-${process.pid}`;
  console.log(`serving ${root}\n  at ${base}\n  browser ${bin}\n`);

  const { child, wsUrl } = await launch(bin, profile);
  const cdp = await Devtools.connect(wsUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  cdp.session = sessionId;

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });

  let bad = 0;
  for (const shot of SHOTS) {
    cdp.errors.length = 0;
    await cdp.send('Page.navigate', { url: `${base}/game/index.html?mode=${shot.mode}` });

    let ready = false;
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      try {
        ready = await evaluate(cdp, 'window.__shotReady === true');
      } catch {
        ready = false;
      }
      if (ready) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) {
      console.error(`  FAIL  ${shot.file}: __shotReady never appeared`);
      bad++;
      continue;
    }

    // Give CSS transitions on the title, banner and panel time to settle.
    await evaluate(cdp, 'new Promise((r) => setTimeout(r, 900))');

    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 92,
      captureBeyondViewport: false,
    });
    const buf = Buffer.from(data, 'base64');
    const target = join(shotDir, shot.file);
    await writeFile(target, buf);

    const size = imageSize(buf);
    const bytes = (await stat(target)).size;
    const problems = [];
    if (!size) problems.push('unrecognised image');
    else if (size.width !== WIDTH || size.height !== HEIGHT) problems.push(`${size.width}x${size.height}`);
    if (bytes > LIMIT) problems.push(`${bytes} bytes over 256 KiB`);
    if (cdp.errors.length) problems.push(`page errors: ${cdp.errors.join(' | ')}`);

    if (problems.length) {
      console.error(`  FAIL  ${shot.file}: ${problems.join(', ')}`);
      bad++;
    } else {
      console.log(`  ok    ${shot.file}  ${size.width}x${size.height}, ${(bytes / 1024).toFixed(0)} KiB — ${shot.note}`);
    }
  }

  child.kill('SIGTERM');
  server.close();

  if (bad > 0) {
    console.error('\nSCREENSHOTS INCOMPLETE');
    process.exit(1);
  }
  const files = (await readdir(shotDir)).filter((f) => /\.(png|jpe?g)$/i.test(f));
  console.log(`\nAll ${files.length} screenshots captured at ${WIDTH}x${HEIGHT}.`);
}

main().catch((err) => {
  console.error(err.stack ?? err);
  process.exit(1);
});
