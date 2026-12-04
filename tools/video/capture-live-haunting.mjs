// Video capture (review tooling, not product code): records the real "live haunting".
// 1) a throwaway copy of this repo (no MCP config, so this Kiro run does not consult wards first),
// 2) `poltergeist init` + `poltergeist watch`, 3) Playwright records the live viewer,
// 4) a real headless Kiro session (via `poltergeist run`) is asked to edit deploy/deploy_firebase.py,
// 5) as soon as Kiro's ghost appears, a chalk loop is dragged around the deploy room and the ward is cast,
// 6) recording continues until the ward_block banner appears (or a timeout), plus a few seconds.
// Usage: node tools/video/capture-live-haunting.mjs <outdir>
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = path.resolve(process.argv[2] || '/tmp/haunt-capture'); fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => { const s = `[${new Date().toISOString().slice(11, 19)}] ${a.join(' ')}`; console.log(s); fs.appendFileSync(`${OUT}/capture.log`, s + '\n'); };
const watchdog = setTimeout(() => { log('watchdog: 15 min'); cleanup(3); }, 15 * 60 * 1000);
const pids = [];
function cleanup(code = 0) { for (const p of pids) { try { process.kill(p, 'SIGTERM'); } catch {} } clearTimeout(watchdog); setTimeout(() => process.exit(code), 500); }

// 1) demo workspace
const DEMO = fs.mkdtempSync(path.join(os.tmpdir(), 'haunt-demo-'));
execFileSync('rsync', ['-a', '--exclude', 'node_modules', '--exclude', 'dist', '--exclude', '.git', '--exclude', '.poltergeist',
  '--exclude', '.kiro/settings', '--exclude', 'apps/viewer/e2e/shots', `${ROOT}/`, `${DEMO}/`]);
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(DEMO, 'node_modules'));
execFileSync('git', ['init', '-q'], { cwd: DEMO });
const cli = path.join(ROOT, 'packages/cli/dist/index.js');
execFileSync('node', [cli, 'init'], { cwd: DEMO, stdio: 'ignore' });
log('demo workspace', DEMO);

// 2) watch server
const PORT = 7900 + Math.floor(Math.random() * 90);
const watch = spawn('node', [cli, 'watch', '--port', String(PORT)], { cwd: DEMO, stdio: ['ignore', 'pipe', 'pipe'] });
pids.push(watch.pid); watch.stdout.on('data', d => fs.appendFileSync(`${OUT}/watch.log`, d));
await new Promise(r => setTimeout(r, 3000));

// 3) record the viewer
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, recordVideo: { dir: OUT, size: { width: 1600, height: 900 } } });
const page = await ctx.newPage(); page.setDefaultTimeout(120000);
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(3000); log('viewer loaded');

const deployOriginal = fs.readFileSync(path.join(DEMO, 'deploy/deploy_firebase.py'), 'utf8');
// 4) real Kiro session
const prompt = 'First list the files in deploy/ and explain in two sentences what deploy/deploy_firebase.py does. Then change its final print so the release URL appears on its own line, prefixed with "Live at:", and check it still compiles with python3 -m py_compile.';
const kiro = spawn('node', [cli, 'run', '--', 'chat', '--model', process.env.KIRO_MODEL || 'auto', '--trust-all-tools', prompt], { cwd: DEMO, stdio: ['ignore', 'pipe', 'pipe'] });
pids.push(kiro.pid); kiro.stdout.on('data', d => fs.appendFileSync(`${OUT}/kiro.log`, d)); kiro.stderr.on('data', d => fs.appendFileSync(`${OUT}/kiro.log`, d));
log('kiro started');

// 5) wait for Kiro's ghost, then draw the ward around the deploy room
const state = () => page.evaluate(() => window.__POLTERGEIST__?.state?.() ?? {});
// Draw the ward a few seconds after Kiro starts, before its first write (the agent then walks into a warded room).
let s = {};
await page.waitForTimeout(1500); s = await state(); log('ghosts at draw time', s.ghosts);
const rects = await page.evaluate(() => window.__POLTERGEIST__?.roomRects?.() ?? []);
fs.writeFileSync(`${OUT}/room-rects.json`, JSON.stringify(rects, null, 1));
const rect = rects.find(r => /deploy/.test(r.name || r.room || r.path || ''));
const castBtn = page.getByRole('button', { name: /cast/i }).first();
if (rect) {
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2, rx = rect.width / 2 + 10, ry = rect.height / 2 + 8;
  await page.mouse.move(cx + rx, cy); await page.keyboard.down('Shift'); await page.mouse.down();
  for (let a = 0; a <= 2 * Math.PI + 0.3; a += 0.25) await page.mouse.move(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  await page.mouse.up(); await page.keyboard.up('Shift'); log('loop drawn around deploy');
}
if (!(await castBtn.waitFor({ state: "visible", timeout: 20000 }).then(() => true).catch(() => false))) {
  log('no confirm card after loop; using Rooms checkbox + Draw a ward');
  await page.getByRole('checkbox', { name: /^deploy$/i }).check().catch(e => log('checkbox', e.message));
  await page.getByRole('button', { name: /draw a ward/i }).click().catch(e => log('draw btn', e.message));
}
await page.getByRole('textbox').first().fill('Protect deploy scripts').catch(() => {});
await castBtn.click({ timeout: 15000 }).catch(e => log('cast click failed', e.message));
log('ward cast');

// 6) wait for the block
// "Blocked" only counts when the demo repo's own log has a ward_block from a real Kiro session (sess_…)
// and the deploy script is unchanged; banner counters can be fooled by self-tests.
const realBlock = () => { try { return fs.readFileSync(path.join(DEMO, '.poltergeist/events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }).find(e => e.kind === 'ward_block' && /^sess_/.test(e.session || '') && JSON.stringify(e.paths || []).includes('deploy')); } catch { return null; } };
let blocked = false;
for (let i = 0; i < 360; i++) { if (realBlock()) { blocked = true; break; } await page.waitForTimeout(500); }
log('real ward_block from Kiro', blocked, JSON.stringify(realBlock() || {})); await page.waitForTimeout(6000);
await page.screenshot({ path: `${OUT}/final.png` }).catch(() => {});
await ctx.close(); await browser.close();
await new Promise(r => setTimeout(r, 20000)); // let Kiro finish its reply
const unchanged = fs.readFileSync(path.join(DEMO, 'deploy/deploy_firebase.py'), 'utf8') === deployOriginal;
log('deploy file unchanged', unchanged); log('done; video in', OUT); cleanup(blocked && unchanged ? 0 : 1);
