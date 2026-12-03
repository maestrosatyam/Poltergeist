// Acceptance (review tooling): hosted first-screen layout at phone, tablet and desktop sizes.
// (1) every room in the Rooms panel is the top element at its own centre (nothing drawn over it, e.g. the Event Log),
// (2) the "Event Log" heading does not overlap the Rooms panel,
// (3) "Watch 9 agents build this app", "Drop a log" and "Legend" are visible at every size, "View" from 768 px up,
// (4) at 1600x900 those header controls sit on one row.
// Usage: node tools/acceptance/layout-check.mjs <viewer url, e.g. http://localhost:4173>
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 180000);
const browser = await chromium.launch();
const result = { sizes: [] };
try {
  for (const [w, h] of [[390, 844], [768, 1024], [1600, 900]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const rect = e => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
      const panel = document.querySelector('.room-selection-panel');
      const items = panel ? [...panel.querySelectorAll('.room-item')] : [];
      const covered = [];
      for (const it of items) {
        it.scrollIntoView({ block: 'nearest' });
        const b = it.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2;
        const top = document.elementFromPoint(x, y);
        if (!top || !it.contains(top) && top !== it) covered.push(it.textContent.trim() + ' under ' + (top ? top.tagName + '.' + top.className : 'nothing'));
      }
      const heading = [...document.querySelectorAll('h1,h2,h3,h4,.event-log-header > *')].find(e => /^\s*Event Log\s*$/.test(e.textContent));
      const p = panel && rect(panel), hd = heading && rect(heading);
      const headingOverlaps = !!(p && hd && hd.top < p.bottom - 1 && hd.bottom > p.top + 1 && hd.left < p.right && hd.right > p.left);
      const want = [/watch 9 agents/i, /drop a log/i, /^legend$/i, /^view$/i];
      const controls = want.map(re => { const e = [...document.querySelectorAll('button, [role=button], summary, label')].find(b => re.test(b.textContent.trim())); if (!e) return { name: String(re), visible: false };
        const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { name: String(re), visible: b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none', top: Math.round(b.top) }; });
      return { rooms: items.length, covered, headingOverlaps, controls };
    });
    r.size = `${w}x${h}`;
    r.oneRow = w < 1600 || (r.controls.every(c => c.visible) && Math.max(...r.controls.map(c => c.top)) - Math.min(...r.controls.map(c => c.top)) <= 10);
    r.ok = r.rooms > 0 && r.covered.length === 0 && !r.headingOverlaps && r.controls.every(c => c.visible || (w < 768 && /view/.test(c.name))) && r.oneRow;
    await page.screenshot({ path: `/tmp/layout-${w}x${h}.png` });
    result.sizes.push(r); await page.close();
  }
  result.ok = result.sizes.every(s => s.ok);
} finally { await browser.close(); clearTimeout(wd); }
console.log(JSON.stringify(result, null, 1)); process.exit(result.ok ? 0 : 1);
