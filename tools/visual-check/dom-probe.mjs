import { chromium } from 'playwright';
const wd = setTimeout(() => process.exit(3), 120000);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } }); p.setDefaultTimeout(60000);
await p.goto(process.argv[2], { waitUntil: 'networkidle' }); await p.waitForTimeout(4000);
console.log(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('button, [role=button]')].filter(e => /ward/i.test(e.textContent + (e.getAttribute('aria-label') || ''))).map(e => ({ tag: e.tagName, text: e.textContent.trim(), aria: e.getAttribute('aria-label'), disabled: e.disabled, hidden: e.offsetParent === null }))), null, 1));
await b.close(); clearTimeout(wd);
