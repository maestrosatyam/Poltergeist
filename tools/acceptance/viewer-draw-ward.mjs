// Acceptance (review tooling): hosted-mode "Draw a ward" flow in the built viewer.
// Usage: node tools/acceptance/viewer-draw-ward.mjs <url> <outdir>
import { chromium } from 'playwright';
import fs from 'node:fs';
const [url = 'http://localhost:4180', out = '/tmp/vdw'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const watchdog = setTimeout(() => { console.error('watchdog'); process.exit(3); }, +(process.env.WATCHDOG_MS || 90000));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(url, { waitUntil: 'networkidle' }); await page.waitForTimeout(5000);
await page.screenshot({ path: `${out}/1-loaded.png` });
const result = { steps: [] };
const btn = page.getByRole('button', { name: /draw a ward/i });
result.steps.push(['draw button visible', await btn.isVisible().catch(() => false)]);
const checks = page.getByRole('checkbox');
const n = await checks.count(); result.steps.push(['room checkboxes', n]);
// pick the checkbox whose label mentions deploy if present, else the first non-"internal events" one
let picked = false;
for (let i = 0; i < n; i++) { const c = checks.nth(i); const lbl = (await c.getAttribute('aria-label')) || (await c.evaluate(el => el.closest('label')?.innerText || el.id)); if (/deploy/i.test(lbl)) { await c.check(); picked = lbl; break; } }
result.steps.push(['picked room', picked]);
await btn.click().catch(e => result.steps.push(['click error', e.message]));
await page.waitForTimeout(800);
const dialog = page.getByRole('dialog'); result.steps.push(['dialog visible', await dialog.isVisible().catch(() => false)]);
await page.screenshot({ path: `${out}/2-dialog.png`, timeout: 120000 }).catch(() => {});
const name = dialog.getByRole('textbox').first(); await name.fill('Protect deploy (acceptance)').catch(() => {});
const confirm = dialog.getByRole('button', { name: /draw|confirm|create|save|cast/i }).first();
await confirm.click().catch(e => result.steps.push(['confirm error', e.message]));
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/3-after.png`, timeout: 120000 }).catch(e => result.steps.push(['after-screenshot timeout', true]));
const links = await page.$$eval('a[download]', as => as.map(a => ({ name: a.download, href: a.href })));
result.steps.push(['download links', links.map(l => l.name)]);
for (const l of links) { const txt = await page.evaluate(async h => (await fetch(h)).text(), l.href); fs.writeFileSync(`${out}/${l.name}`, txt); }
// Fall back to the code blocks shown in the dialog when there are no download links.
const blocks = await page.$$eval('dialog pre, [role=dialog] pre', ps => ps.map(p => p.textContent));
result.steps.push(['code blocks', blocks.length]);
let wardsTxt = null, hookTxt = null;
for (const l of links) { const t = fs.readFileSync(`${out}/${l.name}`, 'utf8'); if (/"hooks"/.test(t)) hookTxt = t; else if (/"wards"/.test(t)) wardsTxt = t; }
for (const t of blocks) { if (!hookTxt && /"hooks"/.test(t)) hookTxt = t; else if (!wardsTxt && /"wards"/.test(t)) wardsTxt = t; }
result.steps.push(['have wards.json', !!wardsTxt], ['have hook file', !!hookTxt]);
// End-to-end: install both generated files in a scratch repo and require a real block.
if (wardsTxt && hookTxt) {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const os = await import('node:os'); const path = await import('node:path');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'vdw-e2e-'));
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  fs.mkdirSync(path.join(repo, '.poltergeist')); fs.mkdirSync(path.join(repo, '.kiro/hooks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.poltergeist/wards.json'), wardsTxt); fs.writeFileSync(path.join(repo, '.kiro/hooks/poltergeist-wards.json'), hookTxt);
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(repo, 'node_modules')); execFileSync('git', ['init', '-q'], { cwd: repo });
  const hook = JSON.parse(hookTxt); const cmd = hook.hooks[0].action.command;
  result.steps.push(['hook command', cmd]);
  const ev = (p) => JSON.stringify({ hook_event_name: 'PreToolUse', cwd: repo, session_id: 'vdw', tool_name: 'fs_write', tool_input: { path: p } });
  const run = (p) => spawnSync('bash', ['-c', cmd], { cwd: repo, input: ev(p), encoding: 'utf8', env: { PATH: process.env.PATH } }).status;
  const blocked = run('deploy/x.py'), allowed = run('README.md');
  result.steps.push(['e2e block deploy/x.py (want 2)', blocked], ['e2e allow README.md (want 0)', allowed]);
  result.e2e_ok = blocked === 2 && allowed === 0;
} else { result.e2e_ok = false; }
result.errors = errors;
console.log(JSON.stringify(result, null, 1));
await browser.close(); clearTimeout(watchdog);
