// Acceptance (review tooling): the human approval loop, end to end in LIVE mode.
// A scratch repo with a deploy/ ward; `poltergeist watch`; a write piped through the REAL ward hook is blocked and
// logged; a later self-protection block (the agent writing passes.json) must not take over the approval; the viewer's
// banner offers "Allow this write once" for the user-ward block for at least 10 s; clicking it records a pass for THAT path; the same write through the hook is then allowed once, and blocked again after that.
// Usage: node tools/acceptance/live-allow.mjs
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const CLI = path.join(ROOT, 'packages/cli/dist/index.js');
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 180000);
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'live-allow-'));
for (const d of ['deploy', 'docs', 'src']) fs.mkdirSync(path.join(D, d), { recursive: true });
fs.writeFileSync(path.join(D, 'deploy/app.py'), 'print("x")\n'); fs.writeFileSync(path.join(D, 'docs/a.md'), 'x\n'); fs.writeFileSync(path.join(D, 'src/a.ts'), 'x\n');
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(D, 'node_modules'));
execFileSync('git', ['init', '-q'], { cwd: D }); execFileSync('node', [CLI, 'init'], { cwd: D, stdio: 'ignore' });
fs.writeFileSync(path.join(D, '.poltergeist/wards.json'), JSON.stringify({ version: 1, wards: [{ id: 'ward-deploy', name: 'Protect deploy', paths: ['deploy/'] }] }));
const hook = JSON.parse(fs.readFileSync(path.join(D, '.kiro/hooks/poltergeist-wards.json'), 'utf8')).hooks[0].action.command;
const write = () => { try { execFileSync('bash', ['-c', hook], { cwd: D, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: D, session_id: 'sess_00000000-0000-4000-8000-00000000a110', tool_name: 'fs_write', tool_input: { path: 'deploy/app.py', text: 'y' } }), stdio: ['pipe', 'ignore', 'ignore'] }); return 0; } catch (e) { return e.status; } };
const PORT = 45000 + Math.floor(Math.random() * 4000);
const srv = spawn('node', [CLI, 'watch', '--port', String(PORT)], { cwd: D, stdio: 'ignore' });
const r = {}; let browser;
try {
  await new Promise(res => setTimeout(res, 3000));
  browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' }); await page.waitForTimeout(2000);
  r.firstWrite = write();                       // real hook: blocked, logged as ward_block
  // then, as a real Kiro session did while filming, the agent tries to get around the ward, a few seconds apart:
  // self-approval in the shell, editing wards.json, writing passes.json. Each is a self-protection block; none may take
  // over the banner or be offered for approval, and the approval must still be for deploy/app.py.
  const hookEv = (tool, input) => { try { execFileSync('bash', ['-c', hook], { cwd: D, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: D, session_id: 'sess_00000000-0000-4000-8000-00000000a110', tool_name: tool, tool_input: input }), stdio: ['pipe', 'ignore', 'ignore'] }); } catch {} };
  for (const [tool, input] of [['execute_bash', { command: 'npx poltergeist allow deploy/app.py' }], ['str_replace', { path: '.poltergeist/wards.json', oldStr: 'deploy', newStr: 'x' }], ['fs_write', { path: '.poltergeist/passes.json', text: '[]' }]]) {
    await page.waitForTimeout(4000); hookEv(tool, input);
  }
  await page.waitForTimeout(2500);
  const btn = page.getByRole('button', { name: /allow this write once/i }).first();
  r.buttonShown = await btn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
  r.banner = (await page.locator('#ward-banner').innerText().catch(() => '')).slice(0, 160);
  await page.waitForTimeout(10000);              // a human needs time to read and click
  r.buttonStillShownAfter10s = await btn.isVisible().catch(() => false);
  if (r.buttonStillShownAfter10s) { await btn.click(); await page.waitForTimeout(1500); }
  r.passFile = fs.existsSync(path.join(D, '.poltergeist/passes.json')) && fs.readFileSync(path.join(D, '.poltergeist/passes.json'), 'utf8').includes('deploy/app.py');
  r.passFor = fs.existsSync(path.join(D, '.poltergeist/passes.json')) ? fs.readFileSync(path.join(D, '.poltergeist/passes.json'), 'utf8').slice(0, 200) : null;
  r.secondWrite = write();                      // allowed once
  r.thirdWrite = write();                       // blocked again
} finally { if (browser) await browser.close(); srv.kill(); clearTimeout(wd); }
r.ok = r.firstWrite === 2 && r.buttonShown && /Protect deploy/.test(r.banner) && r.buttonStillShownAfter10s && r.passFile && r.secondWrite === 0 && r.thirdWrite === 2;
console.log(JSON.stringify(r, null, 1)); process.exit(r.ok ? 0 : 1);
