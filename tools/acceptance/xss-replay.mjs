// Acceptance (review tooling): a crafted replay dropped into the hosted viewer cannot inject markup or run script.
// The log puts HTML in paths, tool names, agent names, ward names and details; the viewer must show them as text.
// Also: firebase.json sends a Content-Security-Policy header for the hosted site, and after a drop the play/pause
// button's label matches whether playback is running.
// Usage: node tools/acceptance/xss-replay.mjs <viewer url, e.g. http://localhost:4173>
import { chromium } from 'playwright';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 120000);
const S = 'sess_00000000-0000-4000-8000-0000000000aa', t0 = Date.now();
const evil = n => `<img src=x id=inj${n} onerror="window.__xss=${n}">`;
const ev = (i, o) => JSON.stringify({ v: 1, seq: i + 1, ts: t0 + i * 1500, source: 'hook', session: S, agent: { kind: 'main' }, paths: [], ...o });
const lines = [
  ev(0, { kind: 'prompt' }),
  ev(1, { kind: 'session_start' }),
  ev(2, { kind: 'tool_pre', tool: 'read_file', op: 'read', paths: ['docs/a.md'] }),
  ev(3, { kind: 'tool_post', tool: 'read_file', op: 'read', paths: ['docs/a.md'], ok: true }),
  ev(4, { kind: 'tool_pre', tool: 'fs_write', op: 'write', paths: [`docs/${evil(1)}.md`] }),
  ev(5, { kind: 'tool_post', tool: 'fs_write', op: 'write', paths: [`docs/${evil(1)}.md`], ok: true }),
  ev(6, { kind: 'tool_pre', tool: `<svg id=inj2 onload="window.__xss=2">`, op: 'other', paths: [] }),
  ev(7, { kind: 'tool_post', tool: `<svg id=inj2 onload="window.__xss=2">`, op: 'other', paths: [], ok: true }),
  ev(8, { kind: 'tool_pre', tool: 'read_file', op: 'read', paths: ['docs/a.md'], agent: { kind: 'sub', id: 'x', name: `<b id=inj3>boo</b>` } }),
  ev(9, { kind: 'tool_post', tool: 'read_file', op: 'read', paths: ['docs/a.md'], ok: true, agent: { kind: 'sub', id: 'x', name: `<b id=inj3>boo</b>` } }),
  ev(10, { kind: 'tool_pre', tool: 'fs_write', op: 'write', paths: [`deploy/${evil(4)}`] }),
  ev(11, { kind: 'ward_block', tool: 'fs_write', op: 'write', paths: [`deploy/${evil(4)}`], ok: false, detail: `ward:w1 ${evil(5)}` }),
  ev(12, { kind: 'tool_pre', tool: 'execute_bash', op: 'shell', paths: [evil(6)] }),
  ev(13, { kind: 'tool_post', tool: 'execute_bash', op: 'shell', paths: [evil(6)], ok: true }),
  ev(14, { kind: 'stop' }),
];
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xss-')), 'crafted.jsonl'); fs.writeFileSync(file, lines.join('\n') + '\n');
const browser = await chromium.launch(); const result = {};
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
  await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
  await page.setInputFiles('#file-input', file); await page.waitForTimeout(1500);
  // after a drop the play/pause button must describe the real state
  result.playLabelHonest = await page.evaluate(() => { const st = window.__POLTERGEIST__?.state?.(); const b = [...document.querySelectorAll('button')].find(x => /^(play|pause)$/i.test(x.getAttribute('aria-label') || '')); return !!b && (/^pause$/i.test(b.getAttribute('aria-label')) === !!st?.playing); });
  const internal = page.getByRole('checkbox', { name: /internal/i }); if (await internal.count()) await internal.check().catch(() => {});
  // play the crafted log to the end (entries render as playback reaches them); the play/pause label can be stale after a drop
  for (let i = 0; i < 2; i++) { const st = await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.playing); if (st) break; await page.evaluate(() => [...document.querySelectorAll('button')].find(x => /^(play|pause)$/i.test(x.getAttribute('aria-label') || ''))?.click()); await page.waitForTimeout(500); }
  for (let i = 0; i < 20; i++) { const n = await page.evaluate(() => document.querySelectorAll('.log-entry').length); if (n >= 8) break; await page.waitForTimeout(500); }
  await page.waitForTimeout(6000);
  await page.waitForTimeout(2000);
  result.entriesRendered = await page.evaluate(() => document.querySelectorAll('.log-entry').length);
  const showInternal = page.getByRole('checkbox', { name: /internal/i }); if (await showInternal.count()) await showInternal.check().catch(() => {});
  await page.waitForTimeout(800);
  Object.assign(result, await page.evaluate(() => ({ xss: window.__xss ?? null, injected: [...document.querySelectorAll('[id^=inj]')].map(e => e.tagName), textShown: document.body.innerText.includes('<img src=x') || document.body.innerText.includes('&lt;img') })));
  result.dialogs = dialogs;
} finally { await browser.close(); clearTimeout(wd); }
const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
result.csp = JSON.stringify(fb.hosting?.headers ?? []).includes('Content-Security-Policy');
result.ok = result.playLabelHonest && result.entriesRendered >= 6 && result.xss === null && result.injected.length === 0 && result.dialogs.length === 0 && result.csp;
console.log(JSON.stringify(result, null, 1)); process.exit(result.ok ? 0 : 1);
