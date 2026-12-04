// Acceptance (review tooling): in LIVE mode at 1600x900 on a copy of this repo, (1) a chalk loop dragged around the
// deploy room (the smallest) opens the confirm card with exactly deploy selected, (2) every room is visible in the Rooms
// panel without scrolling, and (3) after a session event arrives, the ghost <image> really renders
// (its href loads as an image and the element has a visible size). Usage: node tools/acceptance/live-drag.mjs
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 300000);
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'live-drag-'));
// A copy of this repo, so the layout is the real one: deploy/ (1 file) is the smallest room, near the bottom of the canvas.
execFileSync('rsync', ['-a', '--exclude', 'node_modules', '--exclude', 'dist', '--exclude', '.git', '--exclude', '.poltergeist',
  '--exclude', '.kiro/settings', '--exclude', 'apps/viewer/e2e/shots', `${ROOT}/`, `${D}/`]);
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(D, 'node_modules'));
execFileSync('git', ['init', '-q'], { cwd: D }); execFileSync('git', ['add', '-A'], { cwd: D });
const cli = path.join(ROOT, 'packages/cli/dist/index.js');
execFileSync('node', [cli, 'init'], { cwd: D, stdio: 'ignore' });
const PORT = 7700 + Math.floor(Math.random() * 90);
const srv = spawn('node', [cli, 'watch', '--port', String(PORT)], { cwd: D, stdio: 'ignore' });
const result = { steps: [] }; let browser;
try {
  await new Promise(r => setTimeout(r, 3000));
  // binary assets must be served byte-identical (a UTF-8 decode corrupts PNG/GLB files)
  const { createHash } = await import('node:crypto');
  const binOk = [];
  for (const rel of ['assets/sprites/character-ghost.png', 'assets/sprites/coffin.png', 'assets/kenney/graveyard/character-ghost.glb']) {
    const disk = path.join(ROOT, 'apps/viewer/dist', rel); if (!fs.existsSync(disk)) continue;
    const buf = Buffer.from(await (await fetch(`http://127.0.0.1:${PORT}/${rel}`)).arrayBuffer());
    const same = createHash('sha1').update(buf).digest('hex') === createHash('sha1').update(fs.readFileSync(disk)).digest('hex');
    binOk.push([rel, same, buf.length, fs.statSync(disk).size]);
  }
  result.steps.push(['binary assets byte-identical', binOk]);
  const binariesOk = binOk.length > 0 && binOk.every(x => x[1]);
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } }); page.setDefaultTimeout(60000); const consoleMsgs = []; page.on('console', m => { if (/error|warn/.test(m.type())) consoleMsgs.push(m.type() + ': ' + m.text().slice(0, 300)); }); globalThis.__consoleMsgs = consoleMsgs;
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' }); await page.waitForTimeout(3000);
  // a session event (synthetic test data) so a ghost exists
  const ev = { hook_event_name: 'PostToolUse', cwd: D, session_id: 'sess_00000000-0000-4000-8000-00000000beef', tool_name: 'read_file', tool_input: { path: 'docs/poltergeist/PLAN.md' }, _ts: Date.now() };
  fs.appendFileSync(path.join(D, '.poltergeist/events.jsonl'), JSON.stringify(ev) + '\n');
  await page.waitForTimeout(3000);
  const ghost = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('image')].filter(i => /ghost/i.test(i.getAttribute('href') || i.getAttribute('xlink:href') || ''));
    if (!imgs.length) return { found: 0 };
    const i = imgs[0]; const href = i.getAttribute('href') || i.getAttribute('xlink:href'); const r = i.getBoundingClientRect();
    const res = await fetch(href); return { found: imgs.length, href, status: res.status, type: res.headers.get('content-type'), w: r.width, h: r.height };
  });
  result.steps.push(['ghost image', ghost]);
  const ghostOk = ghost.found > 0 && ghost.status === 200 && /image\/png/.test(ghost.type || '') && ghost.w > 8 && ghost.h > 8;
  const rects = await page.evaluate(() => window.__POLTERGEIST__?.roomRects?.() ?? []);
  const r = rects.find(x => /deploy/.test(x.name || '')); result.steps.push(['deploy rect', r || null]);
  // every room in the Rooms panel is visible without scrolling (the panel has room to spare at 1600x900)
  const roomItems = await page.evaluate(() => [...document.querySelectorAll('#room-list input[type=checkbox]')].map(c => { const r = c.getBoundingClientRect(); const l = c.closest('#room-list').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1 && r.bottom <= innerHeight; }));
  const listOk = roomItems.length === rects.length && roomItems.every(Boolean);
  result.steps.push(['all rooms visible in Rooms panel', { rooms: rects.length, items: roomItems.length, allVisible: roomItems.every(Boolean) }]);
  let cardOk = false;
  if (r) {
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2, rx = r.width / 2 + 10, ry = r.height / 2 + 8;
    await page.mouse.move(cx + rx, cy); await page.keyboard.down('Shift'); await page.mouse.down();
    for (let a = 0; a <= 2 * Math.PI + 0.3; a += 0.25) await page.mouse.move(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
    await page.mouse.up(); await page.keyboard.up('Shift');
    const cast = page.getByRole('button', { name: /cast/i }).first();
    cardOk = await cast.waitFor({ state: "visible", timeout: 20000 }).then(() => true).catch(() => false);
    const cardText = cardOk ? await page.evaluate(() => [...document.querySelectorAll('[role=dialog], .ward-confirm, dialog')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && /cast/i.test(e.textContent); }).map(e => e.innerText).join('\n')) : '';  // the visible ward card (other dialogs, e.g. the block moment, may come first in the DOM)
    // the loop encloses deploy only, so exactly deploy must be selected (no more, no fewer)
    const selected = await page.evaluate(() => [...document.querySelectorAll('#room-list input[type=checkbox]:checked')].map(c => c.value || c.dataset.room || c.closest('label, .room-item')?.textContent?.trim()));
    // the card is a centred modal, not pinned to the top-left corner
    const box = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const centred = !!box && Math.abs(box.x + box.w / 2 - 800) < 40 && Math.abs(box.y + box.h / 2 - 450) < 120;
    result.steps.push(['confirm card visible', cardOk], ['card lists deploy', /deploy/.test(cardText)], ['rooms selected by loop', selected], ['card centred', { box, centred }]);
    cardOk = cardOk && /deploy/.test(cardText) && selected.length === 1 && /deploy/.test(selected[0] || '') && centred;
  }
  await page.screenshot({ path: path.join(os.tmpdir(), 'live-drag.png') });
  result.console = (globalThis.__consoleMsgs || []).slice(0, 15); result.ok = ghostOk && cardOk && binariesOk && listOk; result.screenshot = path.join(os.tmpdir(), 'live-drag.png');
} finally { try { process.kill(srv.pid); } catch {} if (browser) await browser.close(); clearTimeout(wd); }
console.log(JSON.stringify(result, null, 1)); process.exit(result.ok ? 0 : 1);
