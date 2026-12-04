// Tooling (Devpost): gallery screenshots of the deployed viewer at 3:2 (Devpost's image ratio), real states
// only (no edits): the house, the block moment, nine agents, a séance, a possession, the ward dialog with its files.
// Usage: node tools/video/devpost-images.mjs <outdir> [url]
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path';
const OUT = path.resolve(process.argv[2] || 'docs/poltergeist/release/devpost-images'); const URL_ = process.argv[3] || 'https://poltergeist-kiroween26.web.app/';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const fresh = async () => { const p = await browser.newPage({ viewport: { width: 1800, height: 1200 }, deviceScaleFactor: 1 }); await p.goto(URL_, { waitUntil: 'networkidle' }); await p.waitForTimeout(2500); return p; };
const dismiss = async p => { const c = p.locator('#onboarding-card button[aria-label*="ismiss" i], #onboarding-card .close').first(); if (await c.isVisible().catch(() => false)) await c.click(); };
const shot = async (p, n) => { await p.screenshot({ path: path.join(OUT, n) }); console.log(n); };
let p = await fresh(); await shot(p, '01-house-welcome.png');
await p.getByRole('button', { name: /edit deploy/i }).first().click(); await p.waitForTimeout(9000); await shot(p, '02-block-moment.png'); await p.close();
p = await fresh(); await dismiss(p); await p.getByRole('button', { name: /watch 9 agents/i }).first().click(); await p.waitForTimeout(9000); await shot(p, '03-nine-agents.png');
const docs = (await p.evaluate(() => window.__POLTERGEIST__.roomRects())).find(r => r.name === 'docs') || (await p.evaluate(() => window.__POLTERGEIST__.roomRects()))[0];
await p.mouse.click(docs.x + docs.width / 2, docs.y + docs.height / 2); await p.waitForTimeout(1200); await shot(p, '04-seance.png'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
const g = await p.evaluate(() => { const i = document.querySelector('g.ghost image'); const r = i.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await p.mouse.click(g.x, g.y); await p.waitForTimeout(1500); await shot(p, '05-possession-follow.png'); await p.close();
p = await fresh(); await dismiss(p); await p.click('#camera-reset'); await p.waitForTimeout(800);
const r = (await p.evaluate(() => window.__POLTERGEIST__.roomRects())).find(x => x.name === 'docs');
const cx = r.x + r.width / 2, cy = r.y + r.height / 2, rx = r.width * 0.56, ry = r.height * 0.56;
await p.mouse.move(cx + rx, cy); await p.keyboard.down('Shift'); await p.mouse.down();
for (let i = 1; i <= 24; i++) { const a = (i / 24) * Math.PI * 2; await p.mouse.move(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); }
await p.mouse.move(cx + rx, cy + 2); await p.mouse.up(); await p.keyboard.up('Shift'); await p.waitForTimeout(1200);
await p.click('#ward-confirm'); await p.waitForTimeout(1500); await shot(p, '06-ward-files.png'); await p.close();
await browser.close();
