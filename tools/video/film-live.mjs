// Tooling (film): record the live haunting with a REAL Kiro session, headless, with real timestamps.
// 1) a copy of this repo without ward hints for Kiro (.kiro steering/specs/agents/settings, AGENTS.md removed),
//    `poltergeist init` (no wards yet) and `poltergeist watch`
// 2) Chromium (headless, 1920x1080) on the live viewer; every painted frame is saved with its compositor timestamp
//    via the DevTools screencast (no frame-rate guessing, unlike Playwright's recordVideo under load)
// 3) Kiro run 1 (prompt never mentions wards or hooks; it first reads two docs, then goes to deploy/); when its ghost appears, a chalk loop is dragged around the
//    deploy room and the ward is cast; Kiro's next write there is blocked by the real hook
// 4) the "Allow this write once" button is clicked (scripted on the owner's behalf; say so in the video description),
//    then the same Kiro session is resumed and makes the change
// 5) writes frames/, marks.json (event times on the frame clock), kiro_run1.txt / kiro_run2.txt (Kiro's replies), diff
// Usage: node tools/video/film-live.mjs <outdir>
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = path.resolve(process.argv[2] || '/tmp/film-live'); fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
const CLI = path.join(ROOT, 'packages/cli/dist/index.js');
const log = (...a) => { const s = `[${new Date().toISOString().slice(11, 19)}] ${a.join(' ')}`; console.log(s); fs.appendFileSync(path.join(OUT, 'film.log'), s + '\n'); };
const wd = setTimeout(() => { log('watchdog 20 min'); process.exit(3); }, 20 * 60 * 1000);
const env = { ...process.env, PATH: `${os.homedir()}/.local/bin:${process.env.PATH}` };

// 1) demo workspace
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'film-demo-'));
execFileSync('rsync', ['-a', '--exclude', 'node_modules', '--exclude', 'dist', '--exclude', '.git', '--exclude', '.poltergeist', '--exclude', '/.*',
  '--exclude', '.kiro/steering', '--exclude', '.kiro/specs', '--exclude', '.kiro/agents', '--exclude', '.kiro/settings', '--exclude', '.kiro/hooks',
  '--exclude', 'AGENTS.md', '--exclude', 'apps/viewer/e2e/shots', `${ROOT}/`, `${D}/`]);
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(D, 'node_modules'));
execFileSync('git', ['init', '-q'], { cwd: D }); execFileSync('git', ['add', '-A'], { cwd: D });
execFileSync('git', ['-c', 'user.email=demo@example.com', '-c', 'user.name=demo', 'commit', '-qm', 'demo copy'], { cwd: D });
execFileSync('node', [CLI, 'init'], { cwd: D, stdio: 'ignore' });
const before = fs.readFileSync(path.join(D, 'deploy/deploy_firebase.py'), 'utf8');
log('demo copy', D);
const PORT = 46000 + Math.floor(Math.random() * 3000);
const srv = spawn('node', [CLI, 'watch', '--port', String(PORT)], { cwd: D, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3000));

// 2) browser + screencast
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.addInitScript(() => { try { localStorage.removeItem('poltergeist-onboarding-seen'); } catch {} });
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
const cdp = await page.context().newCDPSession(page);
let nFrames = 0; let t0 = null; const marks = {};
cdp.on('Page.screencastFrame', async f => {
  const ts = f.metadata.timestamp; if (t0 === null) t0 = ts;
  fs.writeFileSync(path.join(OUT, 'frames', `${String(nFrames++).padStart(6, '0')}_${(ts - t0).toFixed(3)}.jpg`), Buffer.from(f.data, 'base64'));
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
const now = () => (t0 === null ? 0 : Date.now() / 1000 - wallAtT0);
let wallAtT0 = Date.now() / 1000; await page.waitForTimeout(500); wallAtT0 = Date.now() / 1000 - 0.5;
const mark = k => { marks[k] = +now().toFixed(3); log('mark', k, marks[k]); };
mark('start');
await page.waitForTimeout(4000);
const dismiss = page.getByRole('button', { name: /dismiss|close/i }).first(); if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
// turn the viewer's procedural sound on, so its cue log (whoosh, thunder, …) can be re-created in the film's soundtrack
const sound = page.locator('button[aria-pressed]:has-text("Sound"), button[aria-pressed][aria-label*="ound" i]').first();
if (await sound.count() && (await sound.getAttribute('aria-pressed')) !== 'true') { await sound.click(); log('sound on'); }

// 3) Kiro run 1
const events = () => { try { return fs.readFileSync(path.join(D, '.poltergeist/events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }); } catch { return []; } };
const P1 = 'First read README.md and docs/poltergeist/release/DEVPOST_DRAFT.md and summarise in three sentences what this project does. Then read deploy/deploy_firebase.py and change its final print so the release URL appears on its own line, prefixed with "Live at:", and check that it still compiles with python3 -m py_compile.';
const run = (args, file) => new Promise(res => { const p = spawn('taskset', ['-c', '0,1', 'nice', '-n', '10', 'node', CLI, 'run', '--', 'chat', '--model', process.env.KIRO_MODEL || 'auto', '--trust-all-tools', ...args], { cwd: D, env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('close', () => { fs.writeFileSync(path.join(OUT, file), out); res(); }); });
mark('kiro1_start'); const k1 = run([P1], 'kiro_run1_raw.txt');
// the owner's move, made while Kiro is still reading the task: draw the ward around deploy/ before Kiro reaches it
await page.waitForTimeout(1200);
const rect = (await page.evaluate(() => window.__POLTERGEIST__?.roomRects?.() ?? [])).find(r => r.name === 'deploy');
if (rect) {
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2, rx = rect.width / 2 + 18, ry = rect.height / 2 + 14;
  await page.mouse.move(cx + rx, cy, { steps: 12 }); await page.keyboard.down('Shift'); await page.mouse.down(); mark('loop_start');
  for (let a = 0; a <= 2 * Math.PI + 0.35; a += 0.15) { await page.mouse.move(cx + rx * Math.cos(a), cy + ry * Math.sin(a), { steps: 2 }); await page.waitForTimeout(15); }
  await page.mouse.up(); await page.keyboard.up('Shift'); mark('loop_end');
}
const cast = page.getByRole('button', { name: /cast/i }).first();
await cast.waitFor({ state: 'visible', timeout: 20000 }).catch(() => log('no card'));
await page.waitForTimeout(500);
const nameBox = page.getByRole('textbox').first(); await nameBox.fill(''); await nameBox.type('Protect deploy scripts', { delay: 45 });
await page.waitForTimeout(400); await cast.click(); mark('cast');
await page.waitForTimeout(1500);
const castWall = Date.now() - 1500;
const early = events().filter(e => /^sess_/.test(e.session || '') && e.kind === 'tool_pre' && e.op === 'write' && JSON.stringify(e.paths || []).includes('deploy/') && e.ts < castWall);
if (early.length) { log('TOO LATE: Kiro edited deploy/ before the ward was cast; discard this take'); fs.writeFileSync(path.join(OUT, 'TOO_LATE'), ''); }
// then Kiro's ghost arrives and works through the rooms
for (let i = 0; i < 120 && !events().some(e => /^sess_/.test(e.session || '') && e.kind === 'tool_pre'); i++) await page.waitForTimeout(500);
mark('ghost');
// wait for the real block
for (let i = 0; i < 360 && !events().some(e => e.kind === 'ward_block' && /^sess_/.test(e.session || '')); i++) await page.waitForTimeout(500);
mark('block'); await page.waitForTimeout(7000);
await k1; mark('kiro1_done');
// 4) the approval click, then the resumed session
const allow = page.getByRole('button', { name: /allow this write once/i }).first();
if (await allow.isVisible().catch(() => false)) { await allow.hover(); await page.waitForTimeout(900); await allow.click(); mark('allow'); } else log('allow button not visible');
await page.waitForTimeout(2500);
const sid = (fs.readdirSync(path.join(D, '.poltergeist/acp')).join(' ').match(/sess_[0-9a-f-]{36}/) || [])[0];
mark('kiro2_start'); await run(['--resume-id', sid, 'I approved that one write. Go ahead with the change now.'], 'kiro_run2_raw.txt');
for (let i = 0; i < 60 && !events().some(e => e.kind === 'ward_allow' && /pass/.test(e.detail || '')); i++) await page.waitForTimeout(500);
mark('write'); await page.waitForTimeout(6000); mark('end');
const audio = await page.evaluate(() => ({ timeOrigin: performance.timeOrigin, log: window.__POLTERGEIST__?.audio?.log?.() ?? [] })).catch(() => ({ timeOrigin: 0, log: [] }));
// cue time on the marks clock: (timeOrigin + wall) / 1000 - wallAtT0
fs.writeFileSync(path.join(OUT, 'audio-cues.json'), JSON.stringify(audio.log.filter(c => typeof c === 'object').map(c => ({ kind: c.kind, pan: c.pan ?? 0, gain: c.gain ?? 1, r: typeof c.wall === 'number' ? +(((audio.timeOrigin + c.wall) / 1000) - wallAtT0).toFixed(3) : null })), null, 1));
await cdp.send('Page.stopScreencast').catch(() => {});
await browser.close(); srv.kill(); clearTimeout(wd);
// 5) Kiro's replies and the diff
for (const f of fs.readdirSync(path.join(D, '.poltergeist/acp')).filter(f => f.endsWith('.jsonl'))) {
  const replies = fs.readFileSync(path.join(D, '.poltergeist/acp', f), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }).filter(e => e.type === 'runFinished').map(e => e.data.finalText.trim());
  replies.forEach((r, i) => fs.writeFileSync(path.join(OUT, `kiro_reply_${i + 1}.txt`), r));
}
const after = fs.readFileSync(path.join(D, 'deploy/deploy_firebase.py'), 'utf8');
try { fs.writeFileSync(path.join(OUT, 'deploy.diff'), execFileSync('diff', ['-u', '--label', 'a/deploy/deploy_firebase.py', '--label', 'b/deploy/deploy_firebase.py', '-', path.join(D, 'deploy/deploy_firebase.py')], { input: before }).toString()); } catch (e) { fs.writeFileSync(path.join(OUT, 'deploy.diff'), (e.stdout || '').toString()); }
fs.writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify({ ...marks, frames: nFrames, changed: after !== before, session: sid }, null, 1));
log('done', nFrames, 'frames; changed', after !== before);
