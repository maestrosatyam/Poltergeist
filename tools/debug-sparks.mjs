#!/usr/bin/env node
import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://localhost:4199', { waitUntil: 'networkidle' });
  
  // Load 9-agent replay
  await page.selectOption('#replay-select', '0');
  await page.waitForTimeout(2000);
  
  // Jump to block moment
  const btn = await page.$('#jump-to-ward');
  if (btn) await btn.click();
  
  // Wait for block dialog
  await page.waitForSelector('#block-moment-dialog[style*="display: flex"]', { timeout: 15000 });
  await page.waitForTimeout(500);
  
  // Check for sparks in the DOM
  const sparks = await page.evaluate(() => {
    const all = [...document.querySelectorAll('svg [class*="spark"]')];
    return all.map(e => ({
      class: e.getAttribute('class'),
      cx: e.getAttribute('cx'),
      cy: e.getAttribute('cy'),
      r: e.getAttribute('r'),
      visible: e.getBoundingClientRect().width > 0
    }));
  });
  
  console.log(JSON.stringify({ sparkCount: sparks.length, sparks: sparks.slice(0, 3) }, null, 2));
  
  await page.screenshot({ path: '/tmp/block-moment.png' });
  
  await browser.close();
})();
