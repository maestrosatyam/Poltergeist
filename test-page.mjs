import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://localhost:4199/', { waitUntil: 'networkidle' });
console.log('Page loaded');

await page.waitForTimeout(5000);
console.log('After 5s wait');

// Check for button
const button = await page.evaluate(() => {
  const btn = document.querySelector('#jump-to-ward');
  return {
    exists: !!btn,
    display: btn?.style?.display,
    text: btn?.textContent
  };
});

console.log('Button:', JSON.stringify(button, null, 2));

// Check onboarding card
const card = await page.evaluate(() => {
  const c = document.querySelector('#onboarding-card');
  return {
    exists: !!c,
    display: c?.style?.display
  };
});

console.log('Card:', JSON.stringify(card, null, 2));

// Take a screenshot
await page.screenshot({ path: '/tmp/test-page.png' });
console.log('Screenshot saved');

await browser.close();
