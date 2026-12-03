#!/usr/bin/env node

import { chromium } from 'playwright'
import { spawn } from 'child_process'
import { promisify } from 'util'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'fs'
import { exec as execCallback } from 'child_process'

const exec = promisify(execCallback)
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const projectRoot = join(__dirname, '..')

const PORT = 4175
let previewServer = null

async function checkPortInUse(port) {
  try {
    const { stdout } = await exec(`lsof -ti:${port}`)
    return stdout.trim() !== ''
  } catch {
    return false
  }
}

function startPreviewServer() {
  return new Promise(async (resolve, reject) => {
    const inUse = await checkPortInUse(PORT)
    if (inUse) {
      console.log('Preview server already running on port', PORT)
      return resolve()
    }

    console.log('Starting preview server...')
    previewServer = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let resolved = false
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true
        resolve()
      }
    }, 5000)

    previewServer.stdout.on('data', (data) => {
      const output = data.toString()
      if (output.includes('Local:') && !resolved) {
        resolved = true
        clearTimeout(timeout)
        setTimeout(resolve, 1000)
      }
    })

    previewServer.on('error', (err) => {
      if (!resolved) {
        resolved = true
        clearTimeout(timeout)
        reject(err)
      }
    })
  })
}

function stopPreviewServer() {
  if (previewServer) {
    console.log('Stopping preview server...')
    previewServer.kill()
    previewServer = null
  }
}

async function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function takeScreenshots(iteration) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-gpu']
  })

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 } // Mobile viewport
  })
  
  const page = await context.newPage()

  console.log(`\nIteration ${iteration}: Loading viewer...`)
  await page.goto(`http://localhost:${PORT}`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.waitForFunction(() => window.__POLTERGEIST__ !== undefined, { timeout: 20000 })
  
  // Wait for initial load
  await wait(2000)
  
  // Screenshot 1: Default replay at 8s
  console.log('  Waiting to 8s mark...')
  await wait(8000)
  
  const filename1 = `treemap-iso-middle-iter${iteration}.png`
  await page.screenshot({ 
    path: join(__dirname, 'shots', filename1),
    fullPage: false
  })
  console.log(`  ✓ ${filename1}`)
  
  // Screenshot 2: First ward block
  console.log('  Seeking to first ward block...')
  const firstWardTs = await page.evaluate(() => {
    const entries = Array.from(document.querySelectorAll('.log-entry.ward-block'))
    if (entries.length === 0) return null
    return entries[0].getAttribute('data-ts')
  })
  
  if (firstWardTs) {
    await page.evaluate((ts) => {
      const state = window.__POLTERGEIST__.state()
      const percentage = (parseInt(ts) - state.t + state.duration) / state.duration * 100
      const timeline = document.getElementById('timeline')
      timeline.value = String(Math.max(0, Math.min(100, percentage)))
      timeline.dispatchEvent(new Event('input', { bubbles: true }))
    }, firstWardTs)
    await wait(1500)
    
    const filename2 = `ward-block-iter${iteration}.png`
    await page.screenshot({ 
      path: join(__dirname, 'shots', filename2),
      fullPage: false
    })
    console.log(`  ✓ ${filename2}`)
  } else {
    console.log('  (No ward blocks found, skipping)')
  }
  
  const filename2 = firstWardTs ? `ward-block-iter${iteration}.png` : null
  
  // Screenshot 3: Parallel replay at ~30s
  console.log('  Loading parallel replay...')
  await page.evaluate(() => {
    const select = document.getElementById('replay-select')
    select.value = '1'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await wait(4000)
  
  // Wait until ~30 seconds in
  await page.evaluate(() => {
    const timeline = document.getElementById('timeline')
    timeline.value = '30'
    timeline.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await wait(2000)
  
  const filename3 = `parallel-30s-iter${iteration}.png`
  await page.screenshot({ 
    path: join(__dirname, 'shots', filename3),
    fullPage: false
  })
  console.log(`  ✓ ${filename3}`)
  
  await browser.close()
  
  return { filename1, filename2, filename3 }
}

async function main() {
  const ITERATIONS = 3
  const logPath = join(__dirname, 'VISUAL_LOG.md')
  
  console.log('=== Screenshot Loop (Haunted Mansion Art Pass) ===\n')
  
  try {
    await startPreviewServer()
    
    // Create or append to visual log
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19)
    const header = `\n## ${timestamp} - Art Pass\n\n`
    
    if (!existsSync(logPath)) {
      writeFileSync(logPath, '# Visual Test Log\n')
    }
    appendFileSync(logPath, header)
    
    for (let i = 1; i <= ITERATIONS; i++) {
      const files = await takeScreenshots(i)
      const logEntry = `- Iteration ${i}: ${files.filename1}${files.filename2 ? ', ' + files.filename2 : ''}, ${files.filename3}\n`
      appendFileSync(logPath, logEntry)
      
      if (i < ITERATIONS) {
        console.log('\nWaiting 3s before next iteration...')
        await wait(3000)
      }
    }
    
    console.log(`\n✅ Captured ${ITERATIONS} iterations`)
    console.log(`📝 Log written to ${logPath}`)
    
    return 0
  } catch (err) {
    console.error('❌ Error:', err)
    return 1
  } finally {
    stopPreviewServer()
  }
}

main().then(code => process.exit(code)).catch(err => {
  console.error('Fatal:', err)
  stopPreviewServer()
  process.exit(1)
})
