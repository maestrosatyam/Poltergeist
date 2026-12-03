#!/usr/bin/env node
/**
 * Test Changed Hook Script
 * 
 * Reads PostFileSave hook event JSON from stdin, extracts the package name
 * from file_path, and runs `npx vitest run` in that package directory.
 * 
 * This is a review tool (not product code) that enables build-time
 * verification via Kiro hooks.
 */

import { readFileSync } from 'fs'
import { resolve } from 'path'
import { spawnSync } from 'child_process'
import { appendFileSync, mkdirSync } from 'fs'
const logRun = (msg) => { try { mkdirSync('.poltergeist', { recursive: true }); appendFileSync('.poltergeist/hook-runs.log', `${new Date().toISOString()} ${msg}\n`) } catch {} }

// Read stdin
let stdinData = ''
process.stdin.on('data', chunk => {
  stdinData += chunk
})

process.stdin.on('end', () => {
  try {
    const event = JSON.parse(stdinData)
    
    // Extract file_path from tool_input
    // PostFileSave events carry a top-level file_path (often absolute); fall back to tool_input.path
    const rawPath = event.file_path ?? event.tool_input?.path
    const filePath = typeof rawPath === 'string'
      ? (rawPath.startsWith('/') ? rawPath.slice((event.cwd ?? process.cwd()).replace(/\/$/, '').length + 1) : rawPath)
      : undefined
    
    if (!filePath || typeof filePath !== 'string') {
      console.error('No file_path in hook event')
      process.exit(0)
    }
    
    // Extract package name from path: packages/{package}/src/...
    const match = filePath.match(/^packages\/([^/]+)\/src\//)
    
    if (!match) {
      // Not a package source file, skip
      process.exit(0)
    }
    
    const packageName = match[1]
    const packageDir = `packages/${packageName}`
    
    console.log(`Running tests in ${packageDir}...`)
    logRun(`start ${packageDir}`)
    
    // Run vitest in the package directory
    // Note: hooks run from workspace root, so paths are already correct
    const result = spawnSync('npx', ['vitest', 'run'], {
      cwd: resolve(process.cwd(), packageDir),
      stdio: 'inherit',
      shell: true
    })
    
    logRun(`end ${packageDir} exit=${result.status}`)
    // Exit with vitest's exit code
    process.exit(result.status ?? 1)
  } catch (err) {
    console.error(`Hook error: ${err.message}`)
    process.exit(0)
  }
})

process.stdin.resume()
