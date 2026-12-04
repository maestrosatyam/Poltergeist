import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://localhost:4199/', { waitUntil: 'networkidle' });
await page.waitForTimeout(5000);

// Click the CTA to jump to ward block
const cta = page.getByRole('button', { name: /edit deploy/i }).first();
await cta.click();

// Wait for the block moment
await page.waitForTimeout(5000);

// Take screenshot at the block moment
await page.screenshot({ path: '/tmp/haunt-block.png' });
console.log('Block moment screenshot saved');

await browser.close();
