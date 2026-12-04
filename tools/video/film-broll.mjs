// Tooling (film v4): two more real shots on the deployed viewer, so the film holds fewer stills.
//  house/  the welcome card's "Watch it try to edit deploy/" from a fresh page: the camera swoops to the ghost, it reads,
//          then the ward blocks it (lightning, the block card)                                     (~14 s)
//  ward/   drawing a ward: Shift+drag a chalk loop around a room (wand, sparkles), the dialog, Cast Ward, the generated
//          ward and hook files, Back to the house                                                 (~16 s)
// Frames are saved with compositor timestamps (DevTools screencast), as in film-explore.mjs; the pointer ring is drawn
// because a headless browser has no cursor.
// Usage: node tools/video/film-broll.mjs <outdir> [url]
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path';
const OUT = path.resolve(process.argv[2] || '/tmp/film-broll'); const URL_ = process.argv[3] || 'https://poltergeist-kiroween26.web.app/';
fs.rmSync(OUT, { recursive: true, force: true });
const browser = await chromium.launch();
const ring = () => {
  addEventListener('DOMContentLoaded', () => {
    const r = document.createElement('div');
    r.style.cssText = 'position:fixed;left:-50px;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;border:3px solid #fff;border-radius:50%;box-shadow:0 0 0 2px rgba(0,0,0,.6);z-index:2147483647;pointer-events:none';
    document.body.appendChild(r);
    addEventListener('pointermove', e => { r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; }, true);
  });
};
async function shot(name, body) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.addInitScript(ring);
  fs.mkdirSync(path.join(OUT, name), { recursive: true });
  await page.goto(URL_, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page); let n = 0, t0 = null;
  cdp.on('Page.screencastFrame', async f => { const ts = f.metadata.timestamp; if (t0 === null) t0 = ts; fs.writeFileSync(path.join(OUT, name, `${String(n++).padStart(6, '0')}_${(ts - t0).toFixed(3)}.jpg`), Buffer.from(f.data, 'base64')); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080 });
  const marks = await body(page);
  await cdp.send('Page.stopScreencast'); await page.close();
  console.log(name, 'frames', n, JSON.stringify(marks));
  return marks;
}
const result = {};
// house: from the welcome card into the block
result.house = await shot('house', async page => {
  const T = Date.now(); const m = [];
  await page.waitForTimeout(1200);
  const cta = page.getByRole('button', { name: /edit deploy/i }).first(); const b = await cta.boundingBox();
  if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 });
  await page.waitForTimeout(300); m.push(['cta', (Date.now() - T) / 1000]); await cta.click();
  await page.waitForTimeout(12500); m.push(['end', (Date.now() - T) / 1000]);
  return m;
});
// ward: Shift+drag a loop around the docs room, cast, see the files, back
result.ward = await shot('ward', async page => {
  const T = Date.now(); const m = [];
  const close = page.locator('#onboarding-card button[aria-label*="ismiss" i], #onboarding-card .close').first(); if (await close.isVisible().catch(() => false)) await close.click();
  await page.click('#camera-reset').catch(() => {}); await page.waitForTimeout(900);
  const r = (await page.evaluate(() => window.__POLTERGEIST__?.roomRects?.() ?? [])).find(x => x.name === 'docs');
  if (r) {
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2, rx = r.width * 0.56, ry = r.height * 0.56;
    await page.mouse.move(cx + rx, cy, { steps: 3 }); await page.keyboard.down('Shift'); await page.mouse.down(); m.push(['draw', (Date.now() - T) / 1000]);
    for (let i = 1; i <= 24; i++) { const a = (i / 24) * Math.PI * 2; await page.mouse.move(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, { steps: 1 }); } await page.mouse.move(cx + rx, cy + 2, { steps: 1 });
    await page.mouse.up(); await page.keyboard.up('Shift'); m.push(['drawn', (Date.now() - T) / 1000]);
  }
  await page.waitForTimeout(1600);
  const cast = page.locator('#ward-confirm'); if (await cast.isVisible().catch(() => false)) { const b = await cast.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 }); await page.waitForTimeout(500); m.push(['cast', (Date.now() - T) / 1000]); await cast.click(); }
  await page.waitForTimeout(2500);
  await page.evaluate(() => document.querySelector('.ward-install-steps')?.scrollIntoView({ behavior: 'smooth', block: 'center' })); await page.waitForTimeout(2600);
  const done = page.locator('.ward-done'); if (await done.isVisible().catch(() => false)) { await done.scrollIntoViewIfNeeded(); const b = await done.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 }); await page.waitForTimeout(400); m.push(['back', (Date.now() - T) / 1000]); await done.click(); }
  await page.waitForTimeout(2200); m.push(['end', (Date.now() - T) / 1000]);
  return m;
});
fs.writeFileSync(path.join(OUT, 'broll.json'), JSON.stringify(result, null, 1));
await browser.close();
