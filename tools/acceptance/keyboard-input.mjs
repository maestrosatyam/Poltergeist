// Acceptance (review tooling): playback shortcuts never steal keys from text fields or buttons.
// Found while filming: typing "Protect deploy scripts" into the ward name gave "Protectdeployscripts" because a
// document-level keydown handler turns every Space into play/pause.
//  typing     Space, Home and End typed into the ward-name field reach the field (value keeps its spaces)
//  button     Space on a focused button activates that button (the Legend toggle opens), not playback
//  shortcut   Space with focus on the page body still toggles playback
// Usage: node tools/acceptance/keyboard-input.mjs <viewer url>
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:4173';
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 90000);
const browser = await chromium.launch(); const r = {};
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(2000);
  const dismiss = page.locator('#onboarding-card button[aria-label*="ismiss"], #onboarding-card .close, #onboarding-card button:has-text("×"), #onboarding-card button:has-text("✕")').first();
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  // shortcut on the body
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  const p0 = await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.playing);
  await page.keyboard.press('Space'); await page.waitForTimeout(300);
  const p1 = await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.playing);
  r.shortcut = p0 !== p1;
  // button: Space activates the focused Legend button
  const legend = page.getByRole('button', { name: /^legend$/i }).first();
  await legend.focus(); const pb = await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.playing);
  await page.keyboard.press('Space'); await page.waitForTimeout(400);
  const pa = await page.evaluate(() => window.__POLTERGEIST__?.state?.()?.playing);
  const legendOpen = await page.evaluate(() => [...document.querySelectorAll('[class*=legend], #legend, [aria-label*=egend]')].some(e => { const b = e.getBoundingClientRect(); return b.width > 150 && b.height > 80 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden'; }));
  r.button = { legendOpen, playbackUnchanged: pb === pa }; r.buttonOk = legendOpen && pb === pa;
  await page.keyboard.press('Escape');
  // typing into the ward name
  await page.getByRole('checkbox', { name: /^deploy$/i }).check();
  await page.getByRole('button', { name: /draw a ward/i }).first().click(); await page.waitForTimeout(500);
  const name = page.locator('#ward-name'); await name.click(); await name.press('Control+a'); await name.press('Backspace');
  await page.keyboard.type('Protect deploy scripts', { delay: 30 }); await page.keyboard.press('Home'); await page.keyboard.type('X');
  r.value = await name.inputValue(); r.typing = r.value === 'XProtect deploy scripts';
} finally { await browser.close(); clearTimeout(wd); }
r.ok = r.shortcut && r.buttonOk && r.typing;
console.log(JSON.stringify(r, null, 1)); process.exit(r.ok ? 0 : 1);
