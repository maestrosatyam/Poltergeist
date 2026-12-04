// Acceptance (review tooling): adding a ward can never weaken the existing wards.
// Medium MCP add_ward and the watch server's POST /api/wards, in scratch git repos (node_modules symlinked to this clone):
//  1) add_ward with paths ['a/..'] or ['.'] is rejected and wards.json is byte-identical afterwards
//  2) a wards.json the strict schema does not accept (no "version" key, but enforced by the ward) is not overwritten:
//     add_ward('docs') either fails or keeps the infra ward
//  3) watch: POST /api/wards with paths ['a/..'] is rejected (4xx) and wards.json is unchanged
//  4) watch: when the ward self-test fails (here: no ward binary installed), the previous wards.json is restored, not deleted
// Usage: node tools/acceptance/ward-store.mjs
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 180000);
const checks = []; const check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
const INFRA = JSON.stringify({ version: 1, wards: [{ id: 'ward-infra', name: 'Protect infra', paths: ['infra/'] }] }, null, 2) + '\n';
function repo(withModules = true) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ward-store-'));
  for (const x of ['infra', 'docs', '.poltergeist', '.kiro/hooks']) fs.mkdirSync(path.join(d, x), { recursive: true });
  fs.writeFileSync(path.join(d, 'infra/a.tf'), 'x\n'); fs.writeFileSync(path.join(d, 'docs/a.md'), 'x\n');
  if (withModules) fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(d, 'node_modules'));
  execFileSync('git', ['init', '-q'], { cwd: d });
  return d;
}
function mcp(cwd) {
  const p = spawn('node', [path.join(ROOT, 'packages/medium-mcp/dist/cli.js')], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = ''; const waiters = new Map(); let id = 0;
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); waiters.get(m.id)?.(m); } catch {} } });
  const call = (method, params) => new Promise(res => { const n = ++id; waiters.set(n, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); setTimeout(() => res({ timeout: true }), 15000); });
  return { p, call, close: () => p.kill() };
}
async function addWard(cwd, name, paths) {
  const m = mcp(cwd);
  await m.call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'acceptance', version: '1' } });
  m.p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const r = await m.call('tools/call', { name: 'add_ward', arguments: { name, paths } });
  m.close(); return r;
}
try {
  for (const bad of [['a/..'], ['.']]) {
    const d = repo(); fs.writeFileSync(path.join(d, '.poltergeist/wards.json'), INFRA);
    const r = await addWard(d, 'bad', bad);
    const after = fs.existsSync(path.join(d, '.poltergeist/wards.json')) ? fs.readFileSync(path.join(d, '.poltergeist/wards.json'), 'utf8') : null;
    const rejected = !!(r.error || r.result?.isError);
    check(`mcp add_ward ${JSON.stringify(bad)} rejected, wards.json unchanged`, rejected && after === INFRA, { rejected, unchanged: after === INFRA, exists: after !== null });
  }
  {
    const d = repo(); const loose = JSON.stringify({ wards: [{ id: 'ward-infra', name: 'Protect infra', paths: ['infra/'] }] });
    fs.writeFileSync(path.join(d, '.poltergeist/wards.json'), loose);
    const r = await addWard(d, 'Protect docs', ['docs/']);
    const after = fs.readFileSync(path.join(d, '.poltergeist/wards.json'), 'utf8');
    const kept = /infra\//.test(after);
    check('mcp add_ward never drops a ward it could not parse', kept, { infraWardKept: kept, error: !!(r.error || r.result?.isError) });
  }
  // watch server
  async function watchCase(withModules, body) {
    const d = repo(withModules); fs.writeFileSync(path.join(d, '.poltergeist/wards.json'), INFRA);
    const PORT = 43000 + Math.floor(Math.random() * 5000);
    const srv = spawn('node', [path.join(ROOT, 'packages/cli/dist/index.js'), 'watch', '--port', String(PORT)], { cwd: d, stdio: 'ignore' });
    await new Promise(r => setTimeout(r, 3000));
    let status = 0;
    try {
      const html = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
      const token = (html.match(/name="poltergeist-token" content="([^"]+)"/) || html.match(/poltergeist-token[^>]*content="([^"]+)"/) || [])[1] || '';
      const res = await fetch(`http://127.0.0.1:${PORT}/api/wards`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Poltergeist-Token': token, Origin: `http://127.0.0.1:${PORT}` }, body: JSON.stringify(body) });
      status = res.status;
    } finally { srv.kill(); }
    const f = path.join(d, '.poltergeist/wards.json');
    return { status, after: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null };
  }
  {
    const r = await watchCase(true, { name: 'bad', paths: ['a/..'] });
    check("watch POST paths ['a/..'] rejected, wards.json unchanged", r.status >= 400 && r.status < 500 && r.after === INFRA, { status: r.status, unchanged: r.after === INFRA });
  }
  {
    const r = await watchCase(false, { name: 'Protect docs', paths: ['docs/'] });
    const kept = r.after !== null && /infra\//.test(r.after);
    check('watch self-test failure restores the previous wards.json', kept && r.status >= 400, { status: r.status, infraWardKept: kept, exists: r.after !== null });
  }
} finally { clearTimeout(wd); }
const ok = checks.every(c => c.ok);
console.log(JSON.stringify({ ok, checks }, null, 1)); process.exit(ok ? 0 : 1);
