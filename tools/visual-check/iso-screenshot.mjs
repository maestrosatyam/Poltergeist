#!/usr/bin/env node

/**
 * Take screenshots of the isometric view for visual verification
 */

import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '../..');
const SCREENSHOT_DIR = join(REPO_ROOT, 'apps/viewer/e2e/screenshots');

const BASE_URL = process.env.VIEWER_URL || 'http://127.0.0.1:5174';

async function takeScreenshots() {
  console.log('Taking isometric view screenshots...');
  
  mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1200 },
  });
  const page = await context.newPage();

  // Listen for errors
  page.on('pageerror', err => {
    console.error('PAGE ERROR:', err.message);
  });

  await page.goto(BASE_URL);

  // Wait for the app to load
  await page.waitForSelector('#replay-select', { timeout: 10000 });

  // Select first replay
  await page.selectOption('#replay-select', '0');

  // Wait for scene to initialize
  await page.waitForTimeout(2000);

  // Check which view is active
  const viewMode = await page.evaluate(() => {
    const isoBtn = document.getElementById('view-iso');
    return isoBtn?.classList.contains('active') ? 'iso' : '3d';
  });

  console.log(`Active view: ${viewMode}`);

  // Seek to ~8 seconds
  await page.evaluate(() => {
    const timeline = document.getElementById('timeline');
    if (timeline) {
      const event = new Event('input', { bubbles: true });
      timeline.value = '20'; // 20% through
      timeline.dispatchEvent(event);
    }
  });

  await page.waitForTimeout(1000);

  // Take screenshot
  const isoScreenshot = join(SCREENSHOT_DIR, `iso-view-${viewMode}-main.png`);
  await page.screenshot({ path: isoScreenshot, fullPage: false });
  console.log(`✓ ${isoScreenshot}`);

  // Find first ward block if any
  const hasBlock = await page.evaluate(() => {
    return document.querySelector('.log-entry.ward-block') !== null;
  });

  if (hasBlock) {
    // Click the ward block log entry to seek to it
    await page.evaluate(() => {
      const blockEntry = document.querySelector('.log-entry.ward-block');
      if (blockEntry) {
        blockEntry.click();
      }
    });

    await page.waitForTimeout(500);

    const blockScreenshot = join(SCREENSHOT_DIR, `iso-view-${viewMode}-block.png`);
    await page.screenshot({ path: blockScreenshot, fullPage: false });
    console.log(`✓ ${blockScreenshot}`);
  }

  // Check parallel replay if available
  const parallelAvailable = await page.evaluate(() => {
    const select = document.getElementById('replay-select');
    return select.options.length > 1;
  });

  if (parallelAvailable) {
    // Select second replay (parallel)
    await page.selectOption('#replay-select', '1');
    await page.waitForTimeout(2000);

    const parallelScreenshot = join(SCREENSHOT_DIR, `iso-view-${viewMode}-parallel.png`);
    await page.screenshot({ path: parallelScreenshot, fullPage: false });
    console.log(`✓ ${parallelScreenshot}`);
  }

  // Mobile screenshot
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL);
  await page.waitForSelector('#replay-select', { timeout: 10000 });
  await page.selectOption('#replay-select', '0');
  await page.waitForTimeout(2000);

  const mobileScreenshot = join(SCREENSHOT_DIR, `iso-view-${viewMode}-mobile.png`);
  await page.screenshot({ path: mobileScreenshot, fullPage: false });
  console.log(`✓ ${mobileScreenshot}`);

  // Switch to 3D view if we were in iso
  if (viewMode === 'iso') {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await page.goto(BASE_URL);
    await page.waitForSelector('#view-3d', { timeout: 10000 });
    await page.click('#view-3d');
    await page.waitForTimeout(1000);

    await page.selectOption('#replay-select', '0');
    await page.waitForTimeout(3000);

    const threeDScreenshot = join(SCREENSHOT_DIR, `iso-view-3d-fallback.png`);
    await page.screenshot({ path: threeDScreenshot, fullPage: false });
    console.log(`✓ ${threeDScreenshot}`);
  }

  await browser.close();

  console.log('\nScreenshots saved to:', SCREENSHOT_DIR);
}

takeScreenshots().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
