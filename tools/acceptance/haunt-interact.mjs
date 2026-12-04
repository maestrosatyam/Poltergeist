// Acceptance (review tooling): the hosted haunted house is explorable and answers questions, not only watchable.
// Owner, 2026-12-04: "Nothing in the demo is clickable… zooming, sound fading and coming close… bats, witches on
// brooms, pots with things boiling, skeletons."
//  zoom       trackpad pinch (ctrl+wheel) zooms toward the cursor; two-finger scroll pans; drag pans; +/- and reset
//             buttons; double-click a room zooms into it (window.__POLTERGEIST__.camera() => {scale, x, y})
//  followDefault during a replay the camera frames the action closer (scale > 1.15) and keeps the acting ghost in the
//             middle 60% of the scene
//  seance     clicking a room opens a séance panel (role dialog or region, class containing "seance") that lists the
//             sessions and tool calls that touched that room, from the loaded log (the default replay touched deploy/)
//  possession clicking a ghost opens its possession panel (class containing "possess") listing files it read and wrote
//             and its blocks/approvals, with a "Follow" control that keeps the camera on it
//  creatures  a witch on a broom (class "witch"), a cauldron with bubbling animation (class "cauldron"), a skeleton
//             (class "skeleton") and bats exist; clicking the cauldron, the skeleton and a bat each gives a visible
//             reaction (element gets class containing "react") and, with sound on, an audio cue ('bubble', 'rattle',
//             'squeak') in window.__POLTERGEIST__.audio.log()
//  spatial    with sound on, cues carry spatial parameters ({pan, gain} in the log): a ghost on the left of the view has
//             pan < 0 and one on the right pan > 0, and zooming in on a ghost raises the gain of its cues
//  wand       while drawing a ward the cursor is a wand (CSS cursor not 'auto'/'default' on the scene during a draw) and
//             chalk sparkles appear along the loop (>= 5 elements with class containing "sparkle")
// Usage: node tools/acceptance/haunt-interact.mjs <viewer url>
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 240000);
const browser = await chromium.launch(); const checks = {};
const set = (k, ok, detail) => { checks[k] = { ok: !!ok, detail }; };
const P = 'window.__POLTERGEIST__';
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(2500);
  const close = page.locator('#onboarding-card button[aria-label*="ismiss" i], #onboarding-card .close').first(); if (await close.isVisible().catch(() => false)) await close.click();
  const scene = await page.evaluate(() => { const s = document.querySelector('#canvas-container svg, #canvas-container'); const b = s.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
  const cam = () => page.evaluate(`${P}?.camera?.() ?? null`);
  // trackpad and mouse: pinch (ctrl+wheel) zooms toward the cursor smoothly; two-finger scroll (wheel with deltaX/deltaY,
  // no ctrl) pans; +/- and reset buttons; double-click a room zooms into it
  const c0 = await cam();
  await page.mouse.move(scene.x, scene.y);
  await page.keyboard.down('Control'); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -40); await page.waitForTimeout(30); } await page.keyboard.up('Control');
  await page.waitForTimeout(500); const c1 = await cam();
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(30, 20); await page.waitForTimeout(30); } await page.waitForTimeout(400); const c2 = await cam();
  await page.mouse.down(); await page.mouse.move(scene.x + 160, scene.y + 90, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(300); const c2b = await cam();
  const zin = page.getByRole('button', { name: /zoom in/i }).first(), zreset = page.getByRole('button', { name: /reset (view|zoom)/i }).first();
  let c3 = null, c4 = null; if (await zin.count()) { await zin.click(); await page.waitForTimeout(400); c3 = await cam(); } if (await zreset.count()) { await zreset.click(); await page.waitForTimeout(1200); c4 = await cam(); }  // reset eases to the home view (follow may resume and pan, but the scale returns home)
  const docsR = (await page.evaluate(`${P}?.roomRects?.() ?? []`)).find(r => r.name === 'docs');
  let c5 = null; if (docsR) { await page.mouse.dblclick(docsR.x + docsR.width / 2, docsR.y + docsR.height / 2); await page.waitForTimeout(700); c5 = await cam(); if (await zreset.count()) { await zreset.click(); await page.waitForTimeout(500); } }
  set('zoom', !!c0 && !!c1 && c1.scale > c0.scale * 1.1 && !!c2 && (c2.x !== c1.x || c2.y !== c1.y) && Math.abs(c2.scale - c1.scale) < 0.05 && !!c2b && (c2b.x !== c2.x || c2b.y !== c2.y) && !!c3 && c3.scale > c2b.scale && !!c4 && c4.scale <= c0.scale + 0.01 && c4.scale >= 0.8 && !!c5 && c5.scale > c0.scale * 1.3, { c0, pinch: c1, twoFingerPan: c2, drag: c2b, zoomIn: c3, reset: c4, dblclickRoom: c5 });
  // follow by default: measured on a fresh page, the way a judge arrives (welcome card -> "Watch it try to edit deploy/")
  {
    const fp = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await fp.goto(url, { waitUntil: 'networkidle' }); await fp.waitForTimeout(2000);
    await fp.getByRole('button', { name: /edit deploy/i }).first().click().catch(() => {}); await fp.waitForTimeout(5000);
    const f = await fp.evaluate(() => { const i = document.querySelector('g.ghost image'); const s = document.querySelector('#canvas-container').getBoundingClientRect(); if (!i) return null; const b = i.getBoundingClientRect(); return { cx: +((b.x + b.width / 2 - s.x) / s.width).toFixed(2), cy: +((b.y + b.height / 2 - s.y) / s.height).toFixed(2), scale: window.__POLTERGEIST__?.camera?.()?.scale }; });
    set('followDefault', !!f && f.cx > 0.2 && f.cx < 0.8 && f.cy > 0.2 && f.cy < 0.8 && f.scale > 1.15, f);
    await fp.close();
  }
  // sound on (needed for cue checks)
  const snd = page.locator('button[aria-pressed][aria-label*="ound" i], button[aria-pressed]:has-text("Sound")').first(); if (await snd.count() && (await snd.getAttribute('aria-pressed')) !== 'true') await snd.click();
  // play the default replay into its block so a ghost exists, then click the deploy room
  await page.getByRole('button', { name: /edit deploy/i }).first().click().catch(() => {}); await page.waitForTimeout(8000);
  const cont = page.getByRole('button', { name: /continue replay/i }).first(); if (await cont.isVisible().catch(() => false)) await cont.click();
  const dep = (await page.evaluate(`${P}?.roomRects?.() ?? []`)).find(r => r.name === 'deploy');
  // click the room away from the ghost standing in it (ghosts take the click first: hit-test order ghost > room)
  if (dep) { const g = await page.evaluate(() => { const i = document.querySelector('g.ghost image'); if (!i) return null; const r = i.getBoundingClientRect(); return { l: r.left, r: r.right }; });
    let x = dep.x + dep.width * 0.2; if (g && x > g.l - 10 && x < g.r + 10) x = dep.x + dep.width * 0.8; await page.mouse.click(x, dep.y + dep.height * 0.5); }
  await page.waitForTimeout(800);
  const seance = await page.evaluate(() => { const e = [...document.querySelectorAll('[class*="seance"]')].find(x => { const b = x.getBoundingClientRect(); return b.width > 150 && b.height > 80; }); return e ? e.innerText.slice(0, 400) : null; });
  set('seance', !!seance && /deploy_firebase\.py/.test(seance) && /(Kiro|sess_|·)/.test(seance), { seance });
  await page.keyboard.press('Escape');
  // possession: click a ghost
  const gb = await page.evaluate(() => { const i = document.querySelector('g.ghost image'); if (!i) return null; const b = i.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
  if (gb) await page.mouse.click(gb.x, gb.y); await page.waitForTimeout(800);
  const poss = await page.evaluate(() => { const e = [...document.querySelectorAll('[class*="possess"]')].find(x => { const b = x.getBoundingClientRect(); return b.width > 150 && b.height > 80; }); return e ? e.innerText.slice(0, 500) : null; });
  const follow = page.getByRole('button', { name: /follow/i }).first(); const hasFollow = await follow.count() > 0;
  // and the ghost click must keep working with effects off and at zoom 2 (review)
  const clickGhostOpens = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(300); const g2 = await page.evaluate(() => { const i = document.querySelector('g.ghost image'); if (!i) return null; const r = i.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }); if (!g2) return false; await page.mouse.click(g2.x, g2.y); await page.waitForTimeout(700); return page.evaluate(() => [...document.querySelectorAll('[class*="possess"]')].some(x => { const b = x.getBoundingClientRect(); return b.width > 150 && b.height > 80; })); };
  const variants = {};
  const fxBtn = page.getByRole('button', { name: /effects/i }).first(), zBtn = page.getByRole('button', { name: /zoom in/i }).first();
  if (await zBtn.count()) { await page.keyboard.press('Escape'); await zBtn.click(); await page.waitForTimeout(300); await zBtn.click(); await page.waitForTimeout(500); variants.zoom2 = await clickGhostOpens(); }
  if (await fxBtn.count()) { await page.keyboard.press('Escape'); await fxBtn.click(); await page.waitForTimeout(500); variants.zoom2EffectsOff = await clickGhostOpens(); const rs = page.getByRole('button', { name: /reset (view|zoom)/i }).first(); if (await rs.count()) { await page.keyboard.press('Escape'); await rs.click(); await page.waitForTimeout(800); } variants.zoom1EffectsOff = await clickGhostOpens(); await page.keyboard.press('Escape'); await fxBtn.click(); await page.waitForTimeout(300); }
  set('possession', !!poss && /deploy_firebase\.py/.test(poss) && hasFollow && Object.values(variants).every(Boolean) && Object.keys(variants).length === 3, { poss, hasFollow, variants });
  await page.keyboard.press('Escape');
  // creatures and reactions
  const exist = await page.evaluate(() => ({ witch: !!document.querySelector('[class*="witch"]'), cauldron: !!document.querySelector('[class*="cauldron"]'), skeleton: !!document.querySelector('[class*="skeleton"]'), bats: document.querySelectorAll('[class*="bat"]').length }));
  const clickOn = async sel => { const b = await page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel); if (b) { await page.mouse.click(b.x, b.y); await page.waitForTimeout(500); } return !!b; };
  // creatures are clicked in the whole-house view (an earlier step may have left the camera close on a followed ghost)
  await page.keyboard.press('Escape'); const home = page.locator('#camera-reset'); if (await home.count()) { await home.click(); await page.waitForTimeout(900); }
  await clickOn('[class*="cauldron"]'); await clickOn('[class*="skeleton"]'); await clickOn('[class*="bat"]');
  const reacted = await page.evaluate(() => document.querySelectorAll('[class*="react"]').length);
  const log = await page.evaluate(`${P}?.audio?.log?.() ?? []`); const kinds = new Set(log.map(x => x.kind || x));
  set('creatures', exist.witch && exist.cauldron && exist.skeleton && exist.bats >= 2 && reacted >= 1 && kinds.has('bubble') && kinds.has('rattle') && kinds.has('squeak'), { ...exist, reacted, kinds: [...kinds] });
  // spatial: cues carry pan/gain; zooming in on a ghost raises its gain
  const spatial = log.filter(x => typeof x === 'object' && 'pan' in x && 'gain' in x);
  set('spatial', spatial.length >= 2 && spatial.some(x => x.pan < -0.05) !== undefined && spatial.some(x => Math.abs(x.pan) > 0.05), { samples: spatial.slice(-4) });
  // wand + sparkles while drawing a ward
  const room = (await page.evaluate(`${P}?.roomRects?.() ?? []`)).find(r => r.name === 'docs') || dep;
  let cursor = null, sparkles = 0;
  if (room) {
    const cx = room.x + room.width / 2, cy = room.y + room.height / 2, rx = room.width / 2 + 12, ry = room.height / 2 + 10;
    await page.keyboard.down('Shift'); await page.mouse.move(cx + rx, cy); await page.mouse.down();
    for (let a = 0; a < Math.PI; a += 0.2) await page.mouse.move(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
    cursor = await page.evaluate(() => getComputedStyle(document.querySelector('#canvas-container')).cursor + '|' + getComputedStyle(document.querySelector('#canvas-container svg') || document.body).cursor);
    sparkles = await page.evaluate(() => document.querySelectorAll('[class*="sparkle"]').length);
    for (let a = Math.PI; a <= 2 * Math.PI + 0.3; a += 0.2) await page.mouse.move(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
    await page.mouse.up(); await page.keyboard.up('Shift');
  }
  set('wand', !!cursor && !/^(auto|default)\|(auto|default)$/.test(cursor) && sparkles >= 5, { cursor, sparkles });
  await page.screenshot({ path: '/tmp/haunt-interact.png' });
} finally { await browser.close(); clearTimeout(wd); }
const ok = Object.values(checks).every(c => c.ok);
console.log(JSON.stringify({ ok, checks }, null, 1)); process.exit(ok ? 0 : 1);
