#!/usr/bin/env node
import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://localhost:4199', { waitUntil: 'networkidle' });
  
  // Load first replay
  await page.selectOption('#replay-select', '0');
  await page.waitForTimeout(1000);
  
  // Click the "Watch 9 agents" button
  await page.getByRole('button', { name: /watch 9 agents/i }).first().click();
  await page.waitForTimeout(800);
  
  // Wait 9 seconds (like the judge test)
  await page.waitForTimeout(9000);
  
  // Check for overlaps using the same logic as the judge
  const result = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('g.ghost')];
    const boxes = groups.map((gr, idx) => {
      const img = gr.querySelector('image');
      if (!img) return null;
      const bbox = img.getBoundingClientRect();
      return {
        index: idx,
        id: gr.getAttribute('data-ghost-id'),
        bbox,
        area: bbox.width * bbox.height
      };
    }).filter(Boolean);
    
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].bbox;
        const b = boxes[j].bbox;
        const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        const intersectionArea = ix * iy;
        const threshold = 0.25 * a.width * a.height;
        
        if (intersectionArea > threshold) {
          overlaps.push({
            ghost1: boxes[i].id?.slice(-8),
            ghost2: boxes[j].id?.slice(-8),
            intersectionArea: Math.round(intersectionArea),
            threshold: Math.round(threshold),
            percent: Math.round((intersectionArea / (a.width * a.height)) * 100)
          });
        }
      }
    }
    
    return { ghostCount: boxes.length, overlaps, positions: boxes.map(b => ({
      id: b.id?.slice(-8),
      x: Math.round(b.bbox.x),
      y: Math.round(b.bbox.y),
      w: Math.round(b.bbox.width),
      h: Math.round(b.bbox.height)
    })) };
  });
  
  console.log(JSON.stringify(result, null, 2));
  
  await page.screenshot({ path: '/tmp/overlap-check.png' });
  
  await browser.close();
})();
