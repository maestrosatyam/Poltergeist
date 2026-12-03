import { chromium } from 'playwright';
import fs from 'node:fs';
const url = process.argv[2];
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(9000);
const info = await p.evaluate(() => { const i = [...document.querySelectorAll('image')].find(i => /ghost/.test(i.getAttribute('href') || '')); if (!i) return null; const r = i.getBoundingClientRect(); return { outer: i.outerHTML.slice(0, 400), parent: i.parentElement.outerHTML.slice(0, 300), r: [r.x, r.y, r.width, r.height] }; });
console.log(JSON.stringify(info, null, 1));
if (info) await p.screenshot({ path: '/tmp/ghost-crop.png', clip: { x: info.r[0] - 20, y: info.r[1] - 20, width: info.r[2] + 40, height: info.r[3] + 40 } });
await b.close();
