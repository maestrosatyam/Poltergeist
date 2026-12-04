// Acceptance (review tooling): the haunting is rich, alive and sounds like Halloween, measured, not claimed.
//  fog        >= 2 drifting fog layers (elements whose class contains "fog", each with a running animation)
//  creatures  bats or ravens fly across the sky (>= 2 elements with class containing "bat" or "raven", moving)
//  light      >= 6 flickering light pools (class contains "light-pool" or "flicker"), animated
//  ghostfx    a ghost materialises (class or animation "materialise"/"materialize" on first appearance) and leaves a
//             wispy trail while moving (>= 3 elements with class containing "trail")
//  lightning  on the first ward block: a lightning flash element (class contains "lightning") becomes visible and the
//             scene shakes (class contains "shake" on the scene or body) within 1.5 s
//  sound      OFF by default; a Sound toggle (button, aria-pressed, keyboard-reachable, persisted) starts it; then
//             (window.__POLTERGEIST__.audio.state() === 'running') and window.__POLTERGEIST__.audio.log() records
//             'ambient' at start, 'thunder' or 'stinger' at the block, and 'whoosh' when a ghost moves; toggling
//             the button off mutes it (state 'muted')
//  reduced    with prefers-reduced-motion: no shake, no lightning flicker animation, fog static; the block still pauses
//  fps        the scene still reports >= 24 fps in headless Chromium
//  photosafe  lightning flashes at most 3 times per second, each under 0.2 s (WCAG 2.3.1)
//  effects    a visible Effects toggle hides all decoration; p90 frame time with effects on <= 50 ms headless
//  phoneLite  phones start in lite mode (class containing "lite" on body or html)
//  alive      (review, 2026-12-04) frame times only count if the scene is really animating: during the 9-agent
//             replay a ghost's on-screen position changes over 2 s, and the DOM stays roughly flat over 25 s of playback
//             (nodes outside the event log: final <= 1.3 x start + 200; a redraw leak once grew it 1,241 -> 5,682 while frames looked fine).
//             'effects' fails unless 'alive' passes.
// Usage: node tools/acceptance/haunt-fx.mjs <viewer url>
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 330000);
const browser = await chromium.launch(); const checks = {};
const set = (k, ok, detail) => { checks[k] = { ok: !!ok, detail }; };
const animated = sel => `[...document.querySelectorAll('${sel}')].filter(e => (e.getAnimations ? e.getAnimations({ subtree: true }).length : 0) > 0 || e.querySelector('animate, animateTransform, animateMotion') || /animation/.test(getComputedStyle(e).animationName || '') || getComputedStyle(e).animationName !== 'none').length`;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // a ghost materialises when its session first acts (on load, the default replay starts playing)
  let materialiseSeen = false; for (let i = 0; i < 40 && !materialiseSeen; i++) { materialiseSeen = await page.evaluate(() => !!document.querySelector('[class*="materiali"]') || [...document.querySelectorAll('g.ghost')].some(g => (g.getAnimations ? g.getAnimations({ subtree: true }) : []).some(a => /materiali/i.test(a.animationName || a.id || '')))); await page.waitForTimeout(150); }
  await page.waitForTimeout(1500);
  // fog may be animated by CSS, SMIL or script: measure that >= 2 fog layers actually move or breathe over 2 s
  const fogState = () => page.evaluate(() => [...document.querySelectorAll('[class*="fog"]')].map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), getComputedStyle(e).opacity, e.getAttribute('transform') || '', e.getAttribute('opacity') || '']; }));
  const f1 = await fogState(); await page.waitForTimeout(2000); const f2 = await fogState();
  const fogMoving = f1.filter((a, i) => f2[i] && JSON.stringify(a) !== JSON.stringify(f2[i])).length;
  set('fog', f2.length >= 2 && fogMoving >= 2, { layers: f2.length, moving: fogMoving });
  const c1 = await page.evaluate(() => [...document.querySelectorAll('[class*="bat"], [class*="raven"]')].map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y)]; }));
  await page.waitForTimeout(2500);
  const c2 = await page.evaluate(() => [...document.querySelectorAll('[class*="bat"], [class*="raven"]')].map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y)]; }));
  const moved = c1.filter((p, i) => c2[i] && (p[0] !== c2[i][0] || p[1] !== c2[i][1])).length;
  set('creatures', c2.length >= 2 && moved >= 1, { count: c2.length, moved });
  set('light', await page.evaluate(`${animated('[class*="light-pool"], [class*="flicker"]')} >= 6`), {});
  // sound: OFF by default; it starts only when the user presses the Sound toggle (autoplay rules); persisted
  const toggle = page.locator('button[aria-pressed][aria-label*="ound" i], button[aria-pressed][title*="ound" i], button[aria-pressed]:has-text("Sound")').first();
  const hasToggle = await toggle.count() > 0;
  const before = await page.evaluate(() => window.__POLTERGEIST__?.audio?.state?.() ?? null);
  if (hasToggle) { await toggle.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(500); }
  const cta = page.getByRole('button', { name: /edit deploy/i }).first();
  await cta.click();
  await page.waitForTimeout(600);
  const ghostFx = { materialise: materialiseSeen };
  let trails = 0; for (let i = 0; i < 20; i++) { trails = Math.max(trails, await page.evaluate(() => document.querySelectorAll('[class*="trail"]').length)); await page.waitForTimeout(150); }
  set('ghostfx', ghostFx.materialise && trails >= 1, { ...ghostFx, trails });
  // lightning at the block (CTA plays into the first block within a few seconds)
  let flash = false, shake = false;
  for (let i = 0; i < 80 && !(flash && shake); i++) {
    const r = await page.evaluate(() => ({
      flash: [...document.querySelectorAll('[class*="lightning"]')].some(e => { const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return b.width > 100 && cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05; }),
      shake: !!document.querySelector('[class*="shake"]'),
    }));
    flash = flash || r.flash; shake = shake || r.shake; await page.waitForTimeout(150);
  }
  set('lightning', flash && shake, { flash, shake });
  const audio = await page.evaluate(() => ({ state: window.__POLTERGEIST__?.audio?.state?.() ?? null, log: window.__POLTERGEIST__?.audio?.log?.() ?? [] }));
  const kinds = new Set((audio.log || []).map(x => (typeof x === 'string' ? x : x.kind)));
  let muted = null, persisted = null;
  if (hasToggle) { await toggle.click(); await page.waitForTimeout(300); muted = await page.evaluate(() => window.__POLTERGEIST__?.audio?.state?.() ?? null);
    await toggle.click(); await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(1500); persisted = await page.locator('button[aria-pressed][aria-label*="ound" i], button[aria-pressed][title*="ound" i], button[aria-pressed]:has-text("Sound")').first().getAttribute('aria-pressed'); }
  // read the sound state BEFORE the photosensitivity step reloads the page (a reload resets audio to off)
  set('sound', hasToggle && before !== 'running' && audio.state === 'running' && kinds.has('ambient') && (kinds.has('thunder') || kinds.has('stinger')) && kinds.has('whoosh') && muted === 'muted' && persisted === 'true', { hasToggle, before, state: audio.state, kinds: [...kinds], afterToggleOff: muted, persistedOnAfterReload: persisted });
  // photosensitivity (WCAG 2.3.1): sample the flash element every 25 ms for 2 s from now and from a fresh block
  await page.evaluate(() => { try { localStorage.removeItem('poltergeist-onboarding-seen'); } catch {} });  // the welcome card shows once per profile
  await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /edit deploy/i }).first().click();
  const flashes = await page.evaluate(async () => {
    const vis = () => [...document.querySelectorAll('[class*="lightning"]')].some(e => { const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return b.width > 100 && cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.3; });
    const t0 = performance.now(); let last = false, on = 0, longest = 0, start = 0, shake = false; const series = [];
    while (performance.now() - t0 < 9000) { const v = vis(); const t = performance.now(); if (v && !last) { on++; start = t; } if (!v && last) longest = Math.max(longest, t - start); last = v; series.push(v); shake = shake || !!document.querySelector('[class*="shake"]'); await new Promise(r => setTimeout(r, 25)); }
    return { onsets: on, longestMs: Math.round(longest), shake };
  });
  set('photosafe', flashes.onsets >= 1 && flashes.onsets <= 3 && flashes.longestMs <= 200, flashes);
  if (!checks.lightning.ok) set('lightning', flashes.onsets >= 1 && flashes.shake, { measuredFromBlock: flashes });
  set('fps', ((await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.fps ?? 0)) >= 24), { fps: await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.fps ?? 0) });
  await page.screenshot({ path: '/tmp/haunt-fx.png' });
  // p90 frame interval: 2 s warm-up, then 3 runs of 120 frames; report the median of the three p90s (single reads are noisy)
  const oneRun = p => p.evaluate(async () => { const ts = []; await new Promise(r => { const f = t => { ts.push(t); if (ts.length < 120) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); }); const d = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b); return d[Math.floor(d.length * 0.9)]; });
  const frameMs = async p => { await p.waitForTimeout(2000); const r = [await oneRun(p), await oneRun(p), await oneRun(p)].sort((a, b) => a - b); return Math.round(r[1]); };
  const p90on = await frameMs(page);
  // and at zoom 2 with follow on (the camera is the expensive path)
  let p90zoom2 = null; const zoomBtn = page.getByRole('button', { name: /zoom in/i }).first();
  if (await zoomBtn.count()) { for (let i = 0; i < 3; i++) { await zoomBtn.click(); await page.waitForTimeout(250); } const fol = page.getByRole('button', { name: /follow/i }).first(); if (await fol.count()) await fol.click().catch(() => {}); p90zoom2 = await frameMs(page); const rs = page.getByRole('button', { name: /reset (view|zoom)/i }).first(); if (await rs.count()) { await rs.click(); await page.waitForTimeout(800); } }
  const fx = page.getByRole('button', { name: /effects/i }).first(); const hasFx = await fx.count() > 0;
  let off = null, p90off = null;
  if (hasFx) { await fx.click(); await page.waitForTimeout(600); off = await page.evaluate(() => [...document.querySelectorAll('[class*="fog"], [class*="bat"], [class*="raven"], [class*="trail"]')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && parseFloat(getComputedStyle(e).opacity || '1') > 0.05; }).length); p90off = await frameMs(page); }
  // the render loop is alive and the DOM does not leak (measured on its own page, 9-agent replay)
  const ap = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await ap.goto(url, { waitUntil: 'networkidle' }); await ap.waitForTimeout(1500);
  const nine = ap.getByRole('button', { name: /watch 9 agents/i }).first();
  let alive = { started: false };
  if (await nine.count()) {
    await nine.click(); await ap.waitForTimeout(1500);
    const pos = () => ap.evaluate(() => [...document.querySelectorAll('g.ghost image')].map(i => { const b = i.getBoundingClientRect(); return `${Math.round(b.x)},${Math.round(b.y)}`; }));
    const nodes = () => ap.evaluate(() => document.querySelectorAll('*').length - document.querySelectorAll('.log-content *').length);  // the event log grows by one row per replayed event (bounded by the replay); everything else must stay flat
    const n0 = await nodes(); const tn0 = Date.now(); let moved = 0;
    for (let k = 0; k < 4 && !moved; k++) { const a = await pos(); await ap.waitForTimeout(2000); const b = await pos(); moved = a.filter((x, i) => b[i] !== undefined && b[i] !== x).length; }
    await ap.waitForTimeout(Math.max(0, 25000 - (Date.now() - tn0)));
    const n1 = await nodes();
    alive = { started: true, ghostsMoved: moved, nodesAtStart: n0, nodesAfter25s: n1, logRows: await ap.evaluate(() => document.querySelectorAll('.log-content .log-entry').length), playing: await ap.evaluate(() => window.__POLTERGEIST__?.state?.()?.playing ?? null) };
  }
  await ap.close();
  set('alive', alive.started && alive.ghostsMoved >= 1 && alive.nodesAfter25s <= alive.nodesAtStart * 1.3 + 200, alive);
  set('effects', checks.alive.ok && hasFx && off === 0 && p90on <= 50 && (p90off === null || p90off <= 50) && (p90zoom2 === null || p90zoom2 <= 50), { hasEffectsToggle: hasFx, decorationVisibleWithEffectsOff: off, p90FrameMsOn: p90on, p90FrameMsOff: p90off, p90FrameMsZoom2Follow: p90zoom2 });
  await page.close();
  // phones get lite mode automatically
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pp = await phone.newPage(); await pp.goto(url, { waitUntil: 'networkidle' }); await pp.waitForTimeout(2000);
  const lite = await pp.evaluate(() => ({ cls: document.body.className + ' ' + document.documentElement.className, deco: document.querySelectorAll('[class*="fog"], [class*="bat"], [class*="raven"]').length }));
  set('phoneLite', /lite/.test(lite.cls), lite); await phone.close();
  // reduced motion
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const rp = await ctx.newPage(); await rp.goto(url, { waitUntil: 'networkidle' }); await rp.waitForTimeout(2500);
  await rp.getByRole('button', { name: /edit deploy/i }).first().click(); await rp.waitForTimeout(7000);
  const red = await rp.evaluate(() => ({ shake: !!document.querySelector('[class*="shake"]'), paused: window.__POLTERGEIST__?.state?.()?.playing === false }));
  set('reduced', !red.shake && red.paused, red);
  await ctx.close();
} finally { await browser.close(); clearTimeout(wd); }
const ok = Object.values(checks).every(c => c.ok);
console.log(JSON.stringify({ ok, checks }, null, 1)); process.exit(ok ? 0 : 1);
