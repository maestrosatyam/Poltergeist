// Tooling (film v3): record the 1:30 shot as real interaction on the deployed viewer, with the page's own
// sound. Opens the 9-agent replay with Sound on, then: wheel-zooms toward the ghosts, drags the house, clicks a ghost
// (possession + follow), clicks a room (séance), and returns to the whole house. Every painted frame is saved with its
// compositor timestamp (DevTools screencast, as film-cards.mjs does for this shot), and the page's audio output is
// recorded with MediaRecorder from a tap on the AudioContext destination. A headless screencast has no mouse pointer,
// so a small ring is drawn where the pointer is (and a ripple on clicks); that overlay is the only thing added.
// Usage: node tools/video/film-explore.mjs <outdir> [url]   -> <outdir>/replay9/*.jpg, <outdir>/explore-audio.webm, explore.json
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path';
const OUT = path.resolve(process.argv[2] || '/tmp/film-explore'); const URL_ = process.argv[3] || 'https://poltergeist-kiroween26.web.app/';
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, 'replay9'), { recursive: true });
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.addInitScript(() => {
  const oc = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...r) {
    const ctx = this.context;
    if (dest === ctx.destination) { if (!ctx.__tap) { ctx.__tap = ctx.createMediaStreamDestination(); window.__tapCtx = ctx; } oc.call(this, ctx.__tap); }
    return oc.call(this, dest, ...r);
  };
  window.__startRec = () => { const rec = new MediaRecorder(window.__tapCtx.__tap.stream); window.__chunks = []; rec.ondataavailable = e => window.__chunks.push(e.data); rec.start(250); window.__rec = rec; window.__recT0 = performance.now(); };
  addEventListener('DOMContentLoaded', () => {
    const ring = document.createElement('div'); ring.id = '__ptr';
    ring.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;border:3px solid #fff;border-radius:50%;box-shadow:0 0 0 2px rgba(0,0,0,.6);z-index:2147483647;pointer-events:none;transition:transform .08s';
    document.body.appendChild(ring);
    addEventListener('pointermove', e => { ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'; }, true);
    addEventListener('pointerdown', e => { ring.style.transform = 'scale(.7)'; const rp = document.createElement('div'); rp.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:16px;height:16px;margin:-8px 0 0 -8px;border:2px solid #7cff9b;border-radius:50%;z-index:2147483646;pointer-events:none;transition:all .45s ease-out`; document.body.appendChild(rp); requestAnimationFrame(() => { rp.style.transform = 'scale(4)'; rp.style.opacity = '0'; }); setTimeout(() => rp.remove(), 500); }, true);
    addEventListener('pointerup', () => { ring.style.transform = ''; }, true);
  });
});
await page.goto(URL_, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
const close = page.locator('#onboarding-card button[aria-label*="ismiss" i], #onboarding-card .close').first(); if (await close.isVisible().catch(() => false)) await close.click();
await page.mouse.move(960, 540);
await page.locator('#sound-toggle').click(); await page.waitForTimeout(400);
const cdp = await page.context().newCDPSession(page); let n = 0, t0 = null;
cdp.on('Page.screencastFrame', async f => { const ts = f.metadata.timestamp; if (t0 === null) t0 = ts; fs.writeFileSync(path.join(OUT, 'replay9', `${String(n++).padStart(6, '0')}_${(ts - t0).toFixed(3)}.jpg`), Buffer.from(f.data, 'base64')); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await page.getByRole('button', { name: /watch 9 agents/i }).first().click();
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080 });
await page.evaluate(() => window.__startRec());
const T = Date.now(); const at = async s => { const w = s * 1000 - (Date.now() - T); if (w > 0) await page.waitForTimeout(w); };
const steps = [];
const mark = async (k) => { steps.push({ k, t: (Date.now() - T) / 1000 }); };
const glide = async (x, y, ms = 600) => page.mouse.move(x, y, { steps: Math.max(2, Math.round(ms / 250)) });  // each move waits for a frame (~0.2-0.3 s headless at 1080p)
const ghostAt = () => page.evaluate(() => { const g = [...document.querySelectorAll('g.ghost image')].map(i => i.getBoundingClientRect()).filter(r => r.width > 10 && r.x > 100 && r.x < 1300 && r.y > 150 && r.y < 900); if (!g.length) return null; const r = g[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
// 1) wheel zoom toward the ghosts
await at(2.2); let g = await ghostAt(); await glide(g?.x ?? 800, g?.y ?? 500); await mark('wheel-zoom');
for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -130); await page.waitForTimeout(40); }
// 2) drag the house
await at(4.6); await glide(900, 600, 300); await mark('drag'); await page.mouse.down(); await glide(1150, 520, 250); await page.mouse.up();
// 3) click a room: its séance
await at(6.6);
const room = (await page.evaluate(() => window.__POLTERGEIST__?.roomRects?.() ?? [])).filter(r => ['docs', 'apps', 'packages'].includes(r.name)).map(r => ({ ...r, cx: Math.max(120, Math.min(1300, r.x + r.width / 2)), cy: Math.max(160, Math.min(900, r.y + r.height / 2)) })).sort((a, b) => ['docs', 'apps', 'packages'].indexOf(a.name) - ['docs', 'apps', 'packages'].indexOf(b.name))[0];
if (room) { await glide(room.cx, room.cy, 400); await mark('room-click:' + room.name + ':' + await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('class'), [room.cx, room.cy])); await page.mouse.click(room.cx, room.cy); await page.waitForTimeout(500); await mark('panel:' + await page.evaluate(() => [...document.querySelectorAll('.possess, .seance')].map(e => e.className).join('+'))); }
// 4) close it, click a ghost: possession panel, and the camera follows that ghost
await at(11.9); await page.keyboard.press('Escape');
g = await ghostAt(); if (g) { await glide(g.x, g.y, 400); g = (await ghostAt()) ?? g; await page.mouse.move(g.x, g.y); g = (await ghostAt()) ?? g; await mark('ghost-click'); await page.mouse.click(g.x, g.y); await page.waitForTimeout(400); await mark('panel:' + await page.evaluate(() => [...document.querySelectorAll('.possess, .seance')].map(e => e.className).join('+'))); }
// 5) close, show the whole house
await at(16.6); await page.keyboard.press('Escape'); const home = page.locator('#camera-reset'); const hb = await home.boundingBox(); if (hb) { await glide(hb.x + hb.width / 2, hb.y + hb.height / 2, 500); await mark('home'); await home.click(); }
await at(21.5);
await cdp.send('Page.stopScreencast');
const b64 = await page.evaluate(async () => { window.__rec.stop(); await new Promise(r => setTimeout(r, 600)); const blob = new Blob(window.__chunks, { type: 'audio/webm' }); const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); });
fs.writeFileSync(path.join(OUT, 'explore-audio.webm'), Buffer.from(b64, 'base64'));
const log = await page.evaluate(() => (window.__POLTERGEIST__?.audio?.log?.() || []).map(x => x.kind));
const kinds = {}; for (const k of log) kinds[k] = (kinds[k] || 0) + 1;
fs.writeFileSync(path.join(OUT, 'explore.json'), JSON.stringify({ url: URL_, frames: n, steps, soundCues: kinds }, null, 1));
console.log('frames', n, JSON.stringify(steps), JSON.stringify(kinds));
await browser.close();
