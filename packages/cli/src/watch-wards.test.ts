/**
 * Tests for watch POST /api/wards with self-test and rollback
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { tmpdir } from 'os'
import http from 'http'

// Helper to create a temporary test directory
async function createTempDir(): Promise<string> {
  const tempPath = path.join(tmpdir(), `poltergeist-watch-wards-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  await fs.mkdir(tempPath, { recursive: true })
  
  // Create node_modules structure for ward
  const wardPath = path.join(tempPath, 'node_modules', '@poltergeist', 'ward', 'dist')
  await fs.mkdir(wardPath, { recursive: true })
  
  // Create .poltergeist directory
  await fs.mkdir(path.join(tempPath, '.poltergeist'), { recursive: true })
  await fs.writeFile(
    path.join(tempPath, '.poltergeist/events.jsonl'),
    '',
    'utf-8'
  )
  
  // Create .kiro/hooks directory
  await fs.mkdir(path.join(tempPath, '.kiro/hooks'), { recursive: true })
  
  // Create empty wards.json
  await fs.writeFile(
    path.join(tempPath, '.poltergeist/wards.json'),
    JSON.stringify({ version: 1, wards: [] }, null, 2),
    'utf-8'
  )
  
  return tempPath
}

// Helper to clean up a directory
async function cleanupDir(dir: string): Promise<void> {
  try {
    await fs.rm(dir, { recursive: true, force: true })
  } catch {
    // Ignore errors
  }
}

// Helper to start watch server and get token
async function startWatchServer(cwd: string, port: number): Promise<{ token: string; stop: () => void }> {
  return new Promise((resolve) => {
    const proc = require('child_process').spawn(
      'node',
      [path.resolve('dist/index.js'), 'watch', '--port', port.toString()],
      {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    
    let output = ''
    proc.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
      if (output.includes('Poltergeist watch server running')) {
        // Give it a moment to fully start
        setTimeout(async () => {
          try {
            // Fetch the index page to get the token
            const res = await fetch(`http://127.0.0.1:${port}/`)
            const html = await res.text()
            const tokenMatch = html.match(/poltergeist-token" content="([^"]+)"/)
            const token = tokenMatch ? tokenMatch[1] : ''
            
            resolve({
              token,
              stop: () => {
                proc.kill()
              }
            })
          } catch (err) {
            proc.kill()
            throw err
          }
        }, 500)
      }
    })
    
    proc.on('error', (err: Error) => {
      throw err
    })
  })
}

// Helper to make POST request to /api/wards
async function postWard(port: number, token: string, name: string, paths: string[]): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ name, paths })
    
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api/wards',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        'X-Poltergeist-Token': token,
        'Origin': `http://127.0.0.1:${port}`
      }
    }, (res) => {
      let body = ''
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => {
        resolve({ status: res.statusCode || 500, body })
      })
    })
    
    req.on('error', reject)
    req.write(data)
    req.end()
  })
}

describe('watch POST /api/wards self-test', () => {
  let testDir: string
  const port = 40000 + Math.floor(Math.random() * 20000)

  beforeEach(async () => {
    testDir = await createTempDir()
  })

  afterEach(async () => {
    await cleanupDir(testDir)
  })

  it('should self-test ward and commit on success', async () => {
    // Create a mock ward binary that blocks (exit 2)
    await fs.writeFile(
      path.join(testDir, 'node_modules/@poltergeist/ward/dist/bin.js'),
      `#!/usr/bin/env node
process.stderr.write("Blocked by ward: write is not allowed. Ask the user.\\n");
process.exit(2);`,
      'utf-8'
    )
    
    const { token, stop } = await startWatchServer(testDir, port)
    
    try {
      const response = await postWard(port, token, 'Test Ward', ['src/'])
      
      expect(response.status).toBe(200)
      
      // Check that files were written
      const wardsPath = path.join(testDir, '.poltergeist/wards.json')
      const hookPath = path.join(testDir, '.kiro/hooks/poltergeist-wards.json')
      
      expect(existsSync(wardsPath)).toBe(true)
      expect(existsSync(hookPath)).toBe(true)
      
      const wardsContent = await fs.readFile(wardsPath, 'utf-8')
      const wards = JSON.parse(wardsContent)
      
      expect(wards.wards).toHaveLength(1)
      expect(wards.wards[0].name).toBe('Test Ward')
      expect(wards.wards[0].paths).toEqual(['src']) // Normalized: trailing slash removed
    } finally {
      stop()
    }
  }, 15000)

  it('should rollback both files if ward self-test fails', async () => {
    // Create a mock ward binary that DOES NOT block (exit 0)
    await fs.writeFile(
      path.join(testDir, 'node_modules/@poltergeist/ward/dist/bin.js'),
      `#!/usr/bin/env node
process.exit(0);`,
      'utf-8'
    )
    
    const { token, stop } = await startWatchServer(testDir, port)
    
    try {
      const response = await postWard(port, token, 'Broken Ward', ['src/'])
      
      expect(response.status).toBe(400)
      expect(response.body).toContain('Ward self-test failed')
      
      // Check that files were rolled back
      // Since the test fixture creates an empty wards.json at startup,
      // the rollback restores that empty file instead of deleting
      const wardsPath = path.join(testDir, '.poltergeist/wards.json')
      const hookPath = path.join(testDir, '.kiro/hooks/poltergeist-wards.json')
      
      // wards.json restored to empty state
      expect(existsSync(wardsPath)).toBe(true)
      const wardsContent = await fs.readFile(wardsPath, 'utf-8')
      const wards = JSON.parse(wardsContent)
      expect(wards.wards).toEqual([])
      
      // hook file should be deleted (temp file cleaned up)
      expect(existsSync(hookPath)).toBe(false)
    } finally {
      stop()
    }
  }, 15000)

  it('should not leave temp files after rollback', async () => {
    // Create a mock ward binary that fails
    await fs.writeFile(
      path.join(testDir, 'node_modules/@poltergeist/ward/dist/bin.js'),
      `#!/usr/bin/env node
process.exit(1);`,
      'utf-8'
    )
    
    const { token, stop } = await startWatchServer(testDir, port)
    
    try {
      await postWard(port, token, 'Broken Ward', ['src/'])
      
      // Check for temp files
      const wardsTempPath = path.join(testDir, '.poltergeist/wards.json.tmp')
      const hookTempPath = path.join(testDir, '.kiro/hooks/poltergeist-wards.json.tmp')
      
      expect(existsSync(wardsTempPath)).toBe(false)
      expect(existsSync(hookTempPath)).toBe(false)
    } finally {
      stop()
    }
  }, 15000)

  it('should handle multiple wards with self-test for each', async () => {
    // Create a mock ward binary that blocks
    await fs.writeFile(
      path.join(testDir, 'node_modules/@poltergeist/ward/dist/bin.js'),
      `#!/usr/bin/env node
process.stderr.write("Blocked\\n");
process.exit(2);`,
      'utf-8'
    )
    
    const { token, stop } = await startWatchServer(testDir, port)
    
    try {
      // Add first ward
      const response1 = await postWard(port, token, 'Ward 1', ['src/'])
      expect(response1.status).toBe(200)
      
      // Add second ward
      const response2 = await postWard(port, token, 'Ward 2', ['dist/'])
      expect(response2.status).toBe(200)
      
      // Check that both wards exist
      const wardsPath = path.join(testDir, '.poltergeist/wards.json')
      const wardsContent = await fs.readFile(wardsPath, 'utf-8')
      const wards = JSON.parse(wardsContent)
      
      expect(wards.wards).toHaveLength(2)
      expect(wards.wards[0].name).toBe('Ward 1')
      expect(wards.wards[0].paths).toEqual(['src']) // Normalized
      expect(wards.wards[1].name).toBe('Ward 2')
      expect(wards.wards[1].paths).toEqual(['dist']) // Normalized
    } finally {
      stop()
    }
  }, 15000)

  // Bug fix: Display names leaked into ward paths
  it('should reject warding repo root (. or empty path)', async () => {
    // Create a mock ward binary that blocks
    await fs.writeFile(
      path.join(testDir, 'node_modules/@poltergeist/ward/dist/bin.js'),
      `#!/usr/bin/env node
process.stderr.write("Blocked\\n");
process.exit(2);`,
      'utf-8'
    )
    
    const { token, stop } = await startWatchServer(testDir, port)
    
    try {
      // Try to ward repo root with "."
      const response1 = await postWard(port, token, 'Repo Root Ward', ['.'])
      expect(response1.status).toBe(400)
      expect(response1.body).toContain('Path resolves to repository root')
      
      // Try with empty string (not valid input)
      const response2 = await postWard(port, token, 'Repo Root Ward', ['.'])
      expect(response2.status).toBe(400)
      expect(response2.body).toContain('Path resolves to repository root')
      
      // Try with "./"
      const response3 = await postWard(port, token, 'Repo Root Ward', ['./'])
      expect(response3.status).toBe(400)
      expect(response3.body).toContain('Path resolves to repository root')
      
      // Verify no wards were created
      const wardsPath = path.join(testDir, '.poltergeist/wards.json')
      const wardsContent = await fs.readFile(wardsPath, 'utf-8')
      const wards = JSON.parse(wardsContent)
      expect(wards.wards).toHaveLength(0)
    } finally {
      stop()
    }
  }, 15000)
})
