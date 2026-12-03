// Measure viewer frame rate and per-frame label work under headless software WebGL (review tooling).
import { chromium } from 'playwright';
const [url = 'http://localhost:4181'] = process.argv.slice(2);
const wd = setTimeout(() => { console.error('watchdog'); process.exit(3); }, 80000);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1024, height: 640 } });
p.setDefaultTimeout(60000);
await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(6000);
const r = await p.evaluate(() => new Promise(res => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 5000) requestAnimationFrame(f); else res({ fps: +(n / 5).toFixed(1) }); }; requestAnimationFrame(f); }));
const s = await p.evaluate(() => window.__POLTERGEIST__?.state?.());
console.log(JSON.stringify({ ...r, state: s }));
await b.close(); clearTimeout(wd);
