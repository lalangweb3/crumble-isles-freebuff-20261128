// Crumble Isles — capture the four screenshots.
//
//   node scripts/shot.js
//
// Serves the project over a local HTTP port, drives the headless Chrome shell that ships
// with Playwright's browser cache over the DevTools protocol, waits for the game to report
// window.__shotReady, then captures a 960x540 PNG for each staged scene.

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const shotsDir = join(here, 'screenshots');
const WIDTH = 960;
const HEIGHT = 540;
const MAX_BYTES = 256 * 1024;

const SHOTS = [
  { name: '01-title.jpg', mode: 'title', label: 'title — the island and its promise' },
  { name: '02-midplay.jpg', mode: 'play', label: 'midplay — HUD, combo, keeper, seeds' },
  { name: '03-edge.jpg', mode: 'edge', label: 'edge — ring 17 fell, the sky shows through' },
  { name: '04-win.jpg', mode: 'win', label: 'win — beacon awake, rank and story' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const cache = join(process.env.HOME ?? '', '.cache', 'ms-playwright');
  if (!existsSync(cache)) return null;
  const dirs = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell'));
  for (const dir of dirs) {
    const path = join(cache, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    if (existsSync(path)) return path;
  }
  return null;
}

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let path = decodeURIComponent(url.pathname);
      if (path === '/' || path.endsWith('/')) path += 'index.html';
      const full = normalize(join(here, path));
      if (!full.startsWith(here)) throw new Error('escape');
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

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.sessionId = null;
    this.pageErrors = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.pageErrors.push(d.exception?.description ?? d.text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.pageErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      }
    });
  }

  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => resolve(new CDP(ws)));
      ws.addEventListener('error', () => reject(new Error(`cannot connect to ${url}`)));
    });
  }

  send(method, params = {}, sessionId = this.sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method} timed out`));
        }
      }, 30000);
    });
  }
}

function launchChrome(bin, userDataDir) {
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
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];
  const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`chrome did not report a debugger port:\n${buffer}`)), 20000);
    const onData = (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ child, wsUrl: match[1] });
      }
    };
    child.stderr.on('data', onData);
    child.stdout.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`chrome exited early (${code})\n${buffer}`));
    });
  });
}

async function evaluate(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text);
  return res.result.value;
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
  const bin = findChrome();
  if (!bin) {
    console.error('No Chrome headless shell found. Set CHROME_BIN to a chrome-headless-shell binary.');
    process.exit(1);
  }
  await mkdir(shotsDir, { recursive: true });

  const server = await startServer();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const userDataDir = `/tmp/crumble-chrome-${process.pid}`;
  console.log(`serving ${here}\n  at ${base}\n  chrome ${bin}\n`);

  const { child, wsUrl } = await launchChrome(bin, userDataDir);
  const cdp = await CDP.connect(wsUrl);

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  cdp.sessionId = sessionId;

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });

  let failed = false;
  for (const shot of SHOTS) {
    const url = `${base}/game/index.html?mode=${shot.mode}`;
    cdp.pageErrors.length = 0;
    await cdp.send('Page.navigate', { url });
    let ready = false;
    const deadline = Date.now() + 20000;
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
      console.error(`  FAIL  ${shot.name}: window.__shotReady never became true`);
      failed = true;
      continue;
    }
    // Two more frames so the staged scene is fully drawn.
    await evaluate(cdp, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 92,
      captureBeyondViewport: false,
    });
    const buf = Buffer.from(data, 'base64');
    const path = join(shotsDir, shot.name);
    await writeFile(path, buf);
    const size = imageSize(buf);
    const bytes = (await stat(path)).size;
    const problems = [];
    if (!size) problems.push('not a recognised image');
    else if (size.width !== WIDTH || size.height !== HEIGHT) problems.push(`${size.width}x${size.height} instead of ${WIDTH}x${HEIGHT}`);
    if (bytes > MAX_BYTES) problems.push(`${bytes} bytes over the 256 KiB cap`);
    if (problems.length) {
      console.error(`  FAIL  ${shot.name}: ${problems.join(', ')}`);
      failed = true;
    } else {
      console.log(`  ok    ${shot.name}  ${size.width}x${size.height}, ${(bytes / 1024).toFixed(0)} KiB — ${shot.label}`);
    }
    if (cdp.pageErrors.length) {
      console.error(`  page errors during ${shot.mode}:\n        ${cdp.pageErrors.join('\n        ')}`);
      failed = true;
    }
  }

  child.kill('SIGTERM');
  server.close();

  if (failed) {
    console.error('\nSCREENSHOTS INCOMPLETE');
    process.exit(1);
  }
  const files = (await readdir(shotsDir)).filter((f) => /\.(png|jpe?g)$/i.test(f));
  console.log(`\nAll ${files.length} screenshots captured at ${WIDTH}x${HEIGHT}.`);
}

main().catch((err) => {
  console.error(err.stack ?? err);
  process.exit(1);
});
