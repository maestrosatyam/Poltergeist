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
  
  // Wait for 9 seconds (when the test checks for overlaps)
  await page.waitForTimeout(9000);
  
  // Check ghost positions
  const ghosts = await page.evaluate(() => {
    const ghostElements = [...document.querySelectorAll('g.ghost')];
    return ghostElements.map(g => {
      const img = g.querySelector('image');
      if (!img) return null;
      const bbox = img.getBoundingClientRect();
      return {
        id: g.getAttribute('data-ghost-id'),
        x: bbox.x + bbox.width / 2,
        y: bbox.y + bbox.height * 0.8,
        width: bbox.width,
        height: bbox.height
      };
    }).filter(Boolean);
  });
  
  console.log(JSON.stringify({ ghostCount: ghosts.length, ghosts }, null, 2));
  
  // Check for overlaps
  let overlaps = 0;
  for (let i = 0; i < ghosts.length; i++) {
    for (let j = i + 1; j < ghosts.length; j++) {
      const a = ghosts[i];
      const b = ghosts[j];
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      if (dx < 69 && dy < 69) {
        overlaps++;
        console.log(`Overlap between ${a.id} and ${b.id}: dx=${dx.toFixed(1)}, dy=${dy.toFixed(1)}`);
      }
    }
  }
  
  console.log(`\nTotal overlaps: ${overlaps}`);
  
  await page.screenshot({ path: '/tmp/ghosts-9s.png' });
  
  await browser.close();
})();
