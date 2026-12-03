// Capture the screenshots an independent reviewer needs (review tooling).
import { chromium } from 'playwright';
const url = process.argv[2], out = process.argv[3];
const wd = setTimeout(() => process.exit(3), 600000);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const shot = async (p, name) => p.screenshot({ path: `${out}/${name}.png`, timeout: 120000 }).catch(() => {});
let p = await b.newPage({ viewport: { width: 1440, height: 900 } }); p.setDefaultTimeout(90000);
await p.goto(url, { waitUntil: 'networkidle' });
await p.waitForTimeout(1500); await shot(p, '01-first-second');
await p.waitForTimeout(6000); await shot(p, '02-after-8s');
await p.waitForTimeout(12000); await shot(p, '03-after-20s');
await p.getByRole('button', { name: /legend/i }).click().catch(() => {}); await p.waitForTimeout(800); await shot(p, '04-legend');
await p.keyboard.press('Escape').catch(() => {});
await p.locator('select').first().selectOption({ index: 2 }).catch(() => {}); await p.waitForTimeout(15000); await shot(p, '05-parallel-replay');
await p.getByRole('button', { name: /3d/i }).click().catch(() => {}); await p.waitForTimeout(8000); await shot(p, '06-3d-view');
await p.close();
p = await b.newPage({ viewport: { width: 390, height: 844 } }); p.setDefaultTimeout(90000);
await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(8000); await shot(p, '07-mobile');
await b.close(); clearTimeout(wd); console.log('done');
