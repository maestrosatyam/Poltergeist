#!/usr/bin/env node
// Visual check: take screenshots without premature browser close
import { chromium } from 'playwright';
import fs from 'node:fs';

const [url = 'http://localhost:4173', out = '/tmp/polt-shots', idx = '0', w = '1440', h = '900'] = process.argv.slice(2);

console.log(`Taking screenshots: ${url} -> ${out} (replay ${idx})`);
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ 
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] 
});

try {
  const page = await browser.newPage({ viewport: { width: +w, height: +h } });
  const logs = [];
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => logs.push(`pageerror: ${e.message}`));
  
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/1-initial.png` });
  console.log('1-initial.png saved');
  
  const sel = await page.$('select');
  if (sel && idx !== 'none') { 
    await sel.selectOption({ index: +idx + 1 }).catch(() => {}); 
    await page.waitForTimeout(4000); 
  }
  await page.screenshot({ path: `${out}/2-loaded.png` });
  console.log('2-loaded.png saved');
  
  const play = await page.$('button[aria-label*="lay" i]');
  if (play) { await play.click().catch(() => {}); }
  
  await page.waitForTimeout(3000); 
  await page.screenshot({ path: `${out}/3-playing-3s.png` });
  console.log('3-playing-3s.png saved');
  
  await page.waitForTimeout(5000); 
  await page.screenshot({ path: `${out}/3-playing-8s.png` });
  console.log('3-playing-8s.png saved');
  
  const gl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  fs.writeFileSync(`${out}/console.txt`, `webgl2=${gl}\n` + logs.join('\n'));
  console.log(`webgl2=${gl} errors=${logs.length}`);
  logs.slice(0, 15).forEach(l => console.log(l));
  
  await page.close();
} finally {
  await browser.close();
}

console.log('Done!');
