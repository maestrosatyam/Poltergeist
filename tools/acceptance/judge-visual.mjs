// Acceptance (review tooling): what a judge sees in the hosted viewer (isometric view).
// Each check maps to a defect we observed on 2026-12-04:
//  garden      the graveyard garden sprites (pines, gravestones, pumpkins, lamp-posts) are drawn (were dropped by a load race)
//  labels      room and ghost labels are readable: on-screen text height >= 11 px at 1440x900
//  header      header controls on one row at 1280x800 and 1440x900
//  block       "Watch it try to edit deploy/" pauses playback at the block, shows a caption naming deploy/deploy_firebase.py,
//              puts the blocked ghost at the deploy room, and shows sparks at the salt circle; nothing is blurred and the
//              card does not cover the warded room (the climax must stay visible)
//  rooms       the smallest room is at least 40% of the median room's area (the warded deploy/ room is the smallest)
//  wardVisible the deploy ward's salt circle is drawn at the first frame
//  reset       switching replay resets ward-block state (the 9-agent replay has no blocks)
//  props       written files leave visible props in their rooms (the 9-agent replay writes 53 files)
//  ghosts      ghost name tags and captions >= 11 px high; the welcome card is gone once a replay is chosen; ghosts are told apart: distinct colours (data-hue), no two ghosts drawn on top of each other,
//              each acting ghost shows what it is doing (a .ghost-activity text naming a file or action)
//  welcome     choosing a replay first hides the welcome card
//  log         the event log follows playback (the newest entry is in view while playing)
// Usage: node tools/acceptance/judge-visual.mjs <viewer url, e.g. http://localhost:4173>
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 300000);
const browser = await chromium.launch();
const checks = {};
const set = (k, ok, detail) => { checks[k] = { ok: !!ok, detail }; };
const state = p => p.evaluate(() => window.__POLTERGEIST__?.state?.() ?? {});
try {
  // header at two common laptop sizes
  const hdr = [];
  for (const [w, h] of [[1280, 800], [1440, 900]]) {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(1000);
    hdr.push(await p.evaluate(w => {
      const want = [/watch 9 agents/i, /drop a log/i, /^legend$/i, /^view$/i];
      const tops = want.map(re => { const e = [...document.querySelectorAll('button, label, summary')].find(b => re.test(b.textContent.trim())); return e ? Math.round(e.getBoundingClientRect().top) : null; });
      const sel = document.querySelector('header select, .replay-picker select, select');
      if (sel) tops.push(Math.round(sel.getBoundingClientRect().top));
      return { w, tops };
    }, w));
    await p.close();
  }
  set('header', hdr.every(x => x.tops.every(t => t !== null) && Math.max(...x.tops) - Math.min(...x.tops) <= 10), hdr);

  // a first-time visitor who goes straight to "Watch 9 agents": the welcome card must get out of the way
  {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
    await p.getByRole('button', { name: /watch 9 agents/i }).first().click(); await p.waitForTimeout(3000);
    const vis = await p.evaluate(() => { const e = document.querySelector('#onboarding-card, .onboarding-card'); if (!e) return false; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0'; });
    set('welcome', !vis, { welcomeCardVisibleAfterWatch9: vis });
    await p.close();
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(3000);
  const garden = await page.evaluate(() => [...document.querySelectorAll('svg image')].map(i => (i.getAttribute('href') || '').split('/').pop()).filter(n => /pine|gravestone|pumpkin|lightpost/.test(n)).length);
  set('garden', garden >= 10, { gardenSprites: garden });

  const labels = await page.evaluate(() => {
    const rooms = (window.__POLTERGEIST__?.roomRects?.() ?? []).map(r => r.name);
    const texts = [...document.querySelectorAll('svg text')];
    return rooms.map(n => { const t = texts.find(x => x.textContent.trim() === n || x.textContent.trim().startsWith(n.slice(0, 6))); return { n, h: t ? Math.round(t.getBoundingClientRect().height * 10) / 10 : 0 }; });
  });
  set('labels', labels.length > 0 && labels.every(l => l.h >= 11), labels);

  // rooms: the smallest room (here deploy/, 2 files, the one the demo is about) is still big enough to see and circle
  const rooms = await page.evaluate(() => (window.__POLTERGEIST__?.roomRects?.() ?? []).map(r => ({ n: r.name, a: Math.round(r.width * r.height) })));
  const med = [...rooms].map(r => r.a).sort((a, b) => a - b)[Math.floor(rooms.length / 2)] || 0;
  set('rooms', rooms.length > 0 && rooms.every(r => r.a >= 0.4 * med), { median: med, rooms });
  // the deploy ward's salt circle is visible from the first frame, not only at the block
  const ring = await page.evaluate(() => {
    const dep = (window.__POLTERGEIST__?.roomRects?.() ?? []).find(r => r.name === 'deploy'); if (!dep) return { found: false };
    const rings = [...document.querySelectorAll('svg [class*="ward"], svg [class*="salt"]')].map(e => e.getBoundingClientRect()).filter(b => b.width > 10 && b.height > 6);
    return { found: rings.some(b => b.left < dep.x + dep.width && b.right > dep.x && b.top < dep.y + dep.height && b.bottom > dep.y), rings: rings.length };
  });
  set('wardVisible', ring.found, ring);

  // the block moment
  const cta = page.getByRole('button', { name: /edit deploy/i }).first();
  await cta.click(); await page.waitForTimeout(6000);
  const blk = await page.evaluate(() => {
    const st = window.__POLTERGEIST__?.state?.() ?? {};
    const caption = [...document.querySelectorAll('[role=dialog], [role=alertdialog], .block-caption, .block-moment')].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && /deploy_firebase\.py/.test(e.textContent); });  // rect-based: offsetParent is null for position:fixed
    const dep = (window.__POLTERGEIST__?.roomRects?.() ?? []).find(r => r.name === 'deploy');
    const ghosts = [...document.querySelectorAll('g.ghost')]; const ghost = ghosts.length === 1 ? ghosts[0] : ghosts.find(g => /77e2|3a52c826|36669a/.test(g.outerHTML));  // the blocked session's ghost
    let atDeploy = false, gc = null;
    if (ghost && dep) { const b = ghost.querySelector('image').getBoundingClientRect(); gc = { x: b.x + b.width / 2, y: b.y + b.height * 0.8 }; atDeploy = gc.x > dep.x - 60 && gc.x < dep.x + dep.width + 60 && gc.y > dep.y - 80 && gc.y < dep.y + dep.height + 60; }
    const sparks = [...document.querySelectorAll('svg [class*="spark"]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length;
    // the scene must stay visible behind the card: no blur on the page, and the card must not cover the warded room
    const card = caption ? caption.querySelector('[class*=content]') || caption : null;
    const cb = card ? card.getBoundingClientRect() : null;
    const blurred = [...document.querySelectorAll('*')].some(e => { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return /blur/.test(cs.backdropFilter || '') || (/blur/.test(cs.filter || '') && r.width > 300 && r.height > 200); });  // page-level blur only; small glow halos are decoration
    const covers = !!(cb && dep && cb.left < dep.x + dep.width && cb.right > dep.x && cb.top < dep.y + dep.height && cb.bottom > dep.y);
    return { paused: st.playing === false, caption: !!caption, atDeploy, ghostCentre: gc, deploy: dep, sparks, blurred, cardCoversWardRoom: covers };
  });
  set('block', blk.paused && blk.caption && blk.atDeploy && blk.sparks > 0 && !blk.blurred && !blk.cardCoversWardRoom, blk);

  // switch to the 9-agent replay
  await page.getByRole('button', { name: /watch 9 agents/i }).first().click(); await page.waitForTimeout(800);
  const s0 = await state(page);
  set('reset', s0.wardBlocksShown === 0, { wardBlocksShownAfterSwitch: s0.wardBlocksShown });
  await page.waitForTimeout(9000);
  const g = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('g.ghost')];
    const boxes = groups.map(gr => gr.querySelector('image')?.getBoundingClientRect()).filter(Boolean);
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)), iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      if (ix * iy > 0.25 * a.width * a.height) overlaps++;
    }
    const hues = new Set(groups.map(gr => gr.getAttribute('data-hue')).filter(Boolean));
    const activity = [...document.querySelectorAll('.ghost-activity')].map(e => (e.textContent || '').trim());  // captions may live in their own layer
    const log = document.querySelector('.event-log-entries, .log-entries, #event-log-entries') || document.querySelector('.log-entry')?.parentElement;
    const entries = [...document.querySelectorAll('.log-entry')]; const newest = entries.reduce((m, e) => (+e.dataset.index > +(m?.dataset.index ?? -1) ? e : m), null);
    let newestInView = false;
    if (log && newest) { const L = log.getBoundingClientRect(), r = newest.getBoundingClientRect(); newestInView = r.bottom > L.top && r.top < L.bottom; }
    const tagH = [...document.querySelectorAll('g.ghost text, .ghost-activity')].map(t => Math.round(t.getBoundingClientRect().height)).filter(h => h > 0);
    const welcomeVisible = [...document.querySelectorAll('[class*=welcome], [class*=onboard], [class*=intro]')].some(e => { const r = e.getBoundingClientRect(); return r.width > 200 && r.height > 50 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && /Each ghost is/.test(e.textContent); });
    return { ghosts: groups.length, overlaps, hues: hues.size, activity, newestInView, minTagHeight: tagH.length ? Math.min(...tagH) : 0, welcomeVisible };
  });
  const st = await state(page);
  set('ghosts', g.ghosts >= 3 && g.overlaps === 0 && g.hues >= Math.min(g.ghosts, 4) && g.activity.filter(Boolean).length >= Math.min(g.ghosts, 3) && g.minTagHeight >= 11 && !g.welcomeVisible, g);
  set('log', st.playing !== false && g.newestInView, { playing: st.playing, newestInView: g.newestInView });
  // jump to the end of the 9-agent replay: props for written files
  await page.locator('input[type=range]').first().evaluate(r => { r.value = r.max; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(2500);
  const props = await page.evaluate(() => [...document.querySelectorAll('svg image')].map(i => (i.getAttribute('href') || '').split('/').pop()).filter(n => !/ghost|pine|gravestone|pumpkin|lightpost/.test(n)).length);
  set('props', props >= 5, { propSpritesAtEnd: props });
  await page.screenshot({ path: '/tmp/judge-visual-end.png' });
} finally { await browser.close(); clearTimeout(wd); }
const ok = Object.values(checks).every(c => c.ok);
console.log(JSON.stringify({ ok, checks }, null, 1)); process.exit(ok ? 0 : 1);
