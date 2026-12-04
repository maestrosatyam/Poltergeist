// Acceptance (review tooling): the hosted build works under the response headers Firebase will send.
// Serves apps/viewer/dist with the headers from firebase.json (glob match, like deploy/deploy_firebase.py sends them),
// then loads it in Chromium: no CSP violation in the console, the default replay loads and plays, and
// "Watch it try to edit deploy/" still reaches a block.
// Usage: node tools/acceptance/csp-check.mjs
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const DIST = path.join(ROOT, 'apps/viewer/dist');
const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
const rules = (fb.hosting.headers || []).map(h => ({ re: new RegExp('^' + h.source.replace(/^\//, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*') + '$'), headers: h.headers }));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.jsonl': 'application/x-ndjson', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const srv = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
  let file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { rel = 'index.html'; file = path.join(DIST, rel); }
  const hdr = { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' };
  for (const r of rules) if (r.re.test(rel) || r.re.test(req.url.replace(/^\//, ''))) for (const h of r.headers) hdr[h.key] = h.value;
  res.writeHead(200, hdr); res.end(fs.readFileSync(file));
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/`;
const wd = setTimeout(() => { console.log(JSON.stringify({ ok: false, reason: 'watchdog' })); process.exit(3); }, 120000);
const browser = await chromium.launch(); const result = { violations: [], errors: [] };
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', m => { const t = m.text(); if (/Content Security Policy|Refused to/i.test(t)) result.violations.push(t.slice(0, 200)); else if (m.type() === 'error') result.errors.push(t.slice(0, 200)); });
  page.on('pageerror', e => result.errors.push(String(e).slice(0, 200)));
  const resp = await page.goto(url, { waitUntil: 'networkidle' });
  result.cspHeader = resp.headers()['content-security-policy'] || null;
  await page.waitForTimeout(3000);
  result.state = await page.evaluate(() => window.__POLTERGEIST__?.state?.() ?? null);
  const cta = page.getByRole('button', { name: /edit deploy/i }).first();
  if (await cta.isVisible().catch(() => false)) { await cta.click(); await page.waitForTimeout(5000); }
  result.after = await page.evaluate(() => window.__POLTERGEIST__?.state?.() ?? null);
} finally { await browser.close(); srv.close(); clearTimeout(wd); }
result.ok = !!result.cspHeader && result.violations.length === 0 && !!result.state?.loaded && (result.after?.wardBlocksShown ?? 0) >= 1;
console.log(JSON.stringify(result, null, 1)); process.exit(result.ok ? 0 : 1);
