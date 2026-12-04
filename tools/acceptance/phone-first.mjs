// Acceptance (review tooling): what a judge sees on a phone (390x844), first screen of the hosted viewer.
//  cta        the welcome card and its "Watch it try to edit deploy/" button are visible without scrolling
//  labels     every room name renders at least 11 px high on screen
//  block      tapping the button reaches the block: replay paused, a visible card naming deploy/deploy_firebase.py,
//             the card fits on screen, and the blocked ghost is on screen
// Usage: node tools/acceptance/phone-first.mjs <viewer url>
import { chromium, devices } from 'playwright';
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 120000);
const browser = await chromium.launch(); const checks = {};
const set = (k, ok, detail) => { checks[k] = { ok: !!ok, detail }; };
try {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(3000);
  const cta = page.getByRole('button', { name: /edit deploy/i }).first();
  const ctaBox = await cta.boundingBox().catch(() => null);
  set('cta', !!ctaBox && ctaBox.y >= 0 && ctaBox.y + ctaBox.height <= 844 && await cta.isVisible().catch(() => false), { ctaBox });
  const labels = await page.evaluate(() => {
    const rooms = (window.__POLTERGEIST__?.roomRects?.() ?? []).map(r => r.name); const texts = [...document.querySelectorAll('svg text')];
    return rooms.map(n => { const t = texts.find(x => x.textContent.trim().startsWith(n.slice(0, 6))); return { n, h: t ? Math.round(t.getBoundingClientRect().height) : 0 }; });
  });
  set('labels', labels.length > 0 && labels.every(l => l.h >= 11), labels);
  if (ctaBox) { await cta.tap().catch(() => cta.click()); await page.waitForTimeout(7000); }
  const blk = await page.evaluate(() => {
    const st = window.__POLTERGEIST__?.state?.() ?? {};
    const card = [...document.querySelectorAll('[role=dialog]')].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none' && /deploy_firebase\.py/.test(e.textContent); });
    const inner = card ? (card.querySelector('[class*=content]') || card).getBoundingClientRect() : null;
    const g = document.querySelector('g.ghost image'); const gb = g ? g.getBoundingClientRect() : null;
    return { paused: st.playing === false, card: !!card, cardFits: !!inner && inner.left >= 0 && inner.right <= innerWidth + 1 && inner.top >= 0 && inner.bottom <= innerHeight + 1, ghostOnScreen: !!gb && gb.width > 8 && gb.right > 0 && gb.left < innerWidth && gb.bottom > 0 && gb.top < innerHeight };
  });
  set('block', blk.paused && blk.card && blk.cardFits && blk.ghostOnScreen, blk);
  await page.screenshot({ path: '/tmp/phone-first.png' });
} finally { await browser.close(); clearTimeout(wd); }
const ok = Object.values(checks).every(c => c.ok);
console.log(JSON.stringify({ ok, checks }, null, 1)); process.exit(ok ? 0 : 1);
