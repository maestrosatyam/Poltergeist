import { chromium } from 'playwright';
const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://localhost:4177', { waitUntil: 'networkidle' }); await p.waitForTimeout(9000);
console.log(JSON.stringify(await p.evaluate(() => window.__POLTERGEIST__?.state?.())));
await p.mouse.move(540, 500); for (let i=0;i<6;i++){ await p.mouse.wheel(0,-300); await p.waitForTimeout(150);} await p.waitForTimeout(1500);
await p.screenshot({ path: '/tmp/polt-shots4/zoom.png' }); await b.close();
