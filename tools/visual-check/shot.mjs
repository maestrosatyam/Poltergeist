// Visual check (review tooling): load the viewer in headless Chromium with
// software WebGL, pick a replay, play, and save screenshots + console errors.
// Usage: node tools/visual-check/shot.mjs <url> <outdir> [replayIndex] [width] [height]
import { chromium } from 'playwright';
import fs from 'node:fs';
const [url = 'http://localhost:4173', out = '/tmp/polt-shots', idx = '0', w = '1440', h = '900'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
// watchdog: never let a headless browser outlive the job (laptop overheats)
const watchdog = setTimeout(() => { console.error('shot.mjs: watchdog fired after 90 s'); process.exit(3); }, 90000);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const logs = [];
page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => logs.push(`pageerror: ${e.message}`));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/1-initial.png` });
const sel = await page.$('select');
if (sel && idx !== 'none') { await sel.selectOption({ index: +idx + 1 }).catch(() => {}); await page.waitForTimeout(4000); }
await page.screenshot({ path: `${out}/2-loaded.png` });
const play = await page.$('button[aria-label*="lay" i]');
if (play) { await play.click().catch(() => {}); }
for (const t of [3, 8]) { await page.waitForTimeout(t * 1000); await page.screenshot({ path: `${out}/3-playing-${t}s.png` }); }
const gl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
fs.writeFileSync(`${out}/console.txt`, `webgl2=${gl}\n` + logs.join('\n'));
console.log(`webgl2=${gl} errors=${logs.length}`); logs.slice(0, 15).forEach(l => console.log(l));
await browser.close(); clearTimeout(watchdog);
