// Acceptance (review tooling): axe-core in a real browser (not JSDOM) on the hosted viewer at phone and desktop
// sizes, in three states: first screen (welcome card), after "Watch it try to edit deploy/" (block moment), and with the
// Draw-a-ward dialog open. Fails on any "serious" or "critical" violation.
// Usage: node tools/acceptance/axe-check.mjs <viewer url, e.g. http://localhost:4173>
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 240000);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const runs = [];
async function audit(page, label) {
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async () => {
    const res = await window.axe.run(document, { resultTypes: ['violations'] });
    return res.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map(n => n.target.join(' ')) }));
  });
  runs.push({ state: label, violations: r });
}
try {
  for (const [w, h] of [[390, 844], [1600, 900]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, bypassCSP: true });  // the hosted CSP (script-src 'self') blocks the injected axe script; the audit only reads the DOM
    await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(2000);
    await audit(page, `${w}x${h} first screen`);
    const jump = page.getByRole('button', { name: /edit deploy/i }).first();
    if (await jump.isVisible().catch(() => false)) { await jump.click(); await page.waitForTimeout(2500); await audit(page, `${w}x${h} block moment`); }
    else runs.push({ state: `${w}x${h} block moment`, violations: [{ id: 'missing', help: '"Watch it try to edit deploy/" button not found' }] });
    const room = page.getByRole('checkbox', { name: /^deploy$/i });
    if (await room.count()) { await room.check().catch(() => {}); await page.getByRole('button', { name: /draw a ward/i }).first().click().catch(() => {}); await page.waitForTimeout(800); await audit(page, `${w}x${h} ward dialog`); }
    await page.close();
  }
} finally { await browser.close(); clearTimeout(wd); }
const ok = runs.every(r => r.violations.length === 0);
console.log(JSON.stringify({ ok, runs }, null, 1)); process.exit(ok ? 0 : 1);
