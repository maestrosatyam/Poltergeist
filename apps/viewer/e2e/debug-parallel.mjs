#!/usr/bin/env node
import { chromium } from 'playwright'
import { spawn } from 'child_process'
import { promisify } from 'util'
import { exec as execCallback } from 'child_process'

const exec = promisify(execCallback)
const PORT = 4174

async function checkPortInUse(port) {
  try {
    const { stdout } = await exec(`lsof -ti:${port}`)
    return stdout.trim() !== ''
  } catch (err) {
    return false
  }
}

let serverPid = null

function startPreviewServer() {
  return new Promise(async (resolve, reject) => {
    const inUse = await checkPortInUse(PORT)
    if (inUse) {
      console.log('Preview server already running on port', PORT)
      return resolve()
    }

    console.log('Starting preview server...')
    const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
      cwd: new URL('..', import.meta.url).pathname,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    serverPid = server.pid
    console.log(`Server PID: ${serverPid}`)

    let resolved = false
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true
        resolve()
      }
    }, 5000)

    server.stdout.on('data', (data) => {
      const output = data.toString()
      console.log('Preview server:', output.trim())
      if (output.includes('Local:') && !resolved) {
        resolved = true
        clearTimeout(timeout)
        setTimeout(resolve, 1000)
      }
    })

    server.stderr.on('data', (data) => {
      console.error('Preview server error:', data.toString())
    })
  })
}

async function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function main() {
  await startPreviewServer()

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-gpu-sandbox',
      '--no-sandbox'
    ]
  })

  const context = await browser.newContext()
  const page = await context.newPage()

  // Capture console and errors
  const browserLogs = []
  const browserErrors = []
  
  page.on('console', msg => {
    const text = `BROWSER [${msg.type()}]: ${msg.text()}`
    console.log(text)
    browserLogs.push(text)
  })

  page.on('pageerror', err => {
    const text = `BROWSER ERROR: ${err.toString()}`
    console.error(text)
    browserErrors.push(text)
  })

  console.log(`\nLoading http://localhost:${PORT}...`)
  await page.goto(`http://localhost:${PORT}`, { waitUntil: 'networkidle' })
  await wait(2000)

  console.log('\nSelecting parallel replay (entry 1)...')
  await page.evaluate(() => {
    const select = document.getElementById('replay-select')
    select.value = '1' // Second entry in manifest
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })

  console.log('Waiting for 10 seconds...')
  await wait(10000)

  console.log('\nChecking if page is responsive...')
  try {
    const state = await page.evaluate(() => window.__POLTERGEIST__.state())
    console.log('State:', JSON.stringify(state, null, 2))
  } catch (err) {
    console.error('Failed to get state:', err.message)
  }

  console.log('\nBrowser logs collected:', browserLogs.length)
  console.log('\nBrowser errors collected:', browserErrors.length)
  if (browserErrors.length > 0) {
    console.log('\n=== ERRORS ===')
    browserErrors.forEach(e => console.log(e))
  }

  console.log('\nChecking DOM elements...')
  const ghostLabelsHtml = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('.ghost-label')).map(el => el.textContent)
  })
  console.log('Ghost labels in 3D:', ghostLabelsHtml)

  const logGhostLabels = await page.evaluate(() => {
    const entries = Array.from(document.querySelectorAll('.log-ghost'))
    return entries.slice(0, 10).map(el => ({ 
      text: el.textContent.trim(),
      html: el.innerHTML,
      style: el.getAttribute('style')
    }))
  })
  console.log('Log ghost labels (first 10):', JSON.stringify(logGhostLabels, null, 2))

  const uniqueLogGhostLabels = await page.evaluate(() => {
    return [...new Set(Array.from(document.querySelectorAll('.log-ghost')).map(el => el.textContent.trim()))]
  })
  console.log('Unique log ghost labels:', uniqueLogGhostLabels)

  // Debug: Inspect what window.__POLTERGEIST__ contains
  const poltergeistDebug = await page.evaluate(() => {
    const obj = window.__POLTERGEIST__
    return {
      hasState: typeof obj.state === 'function',
      hasRings: typeof obj.rings === 'function',
      keys: Object.keys(obj)
    }
  })
  console.log('\n__POLTERGEIST__ structure:', poltergeistDebug)

  console.log('\nSkipping screenshot (known to timeout in headless)')
  
  await browser.close()
  
  if (serverPid) {
    console.log(`\nStopping server PID ${serverPid}...`)
    process.kill(serverPid)
  }
}

main().catch(err => {
  console.error('Fatal:', err)
  if (serverPid) {
    process.kill(serverPid)
  }
  process.exit(1)
})
