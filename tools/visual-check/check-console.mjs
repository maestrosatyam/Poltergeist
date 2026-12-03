#!/usr/bin/env node
import { chromium } from 'playwright';

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[ERROR] ${e.message}\n${e.stack}`));

try {
  await page.goto('http://localhost:5555', { waitUntil: 'load', timeout: 15000 });
  await page.waitForTimeout(3000);
  
  console.log('Page loaded. Console logs:');
  logs.forEach(l => console.log(l));
  
  await page.screenshot({ path: '/tmp/f5-iter3/test.png' });
  console.log('Screenshot saved!');
} catch (err) {
  console.log('Error:', err.message);
  console.log('Console logs before error:');
  logs.forEach(l => console.log(l));
}

await browser.close();
