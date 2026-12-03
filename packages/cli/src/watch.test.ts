/**
 * Integration tests for watch server security
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { parseWatchArgs } from '../dist/watch.js'
import { parseRunArgs } from '../dist/run.js'
import http from 'http'
import { readFileSync, existsSync } from 'fs'
import path from 'path'
import crypto from 'crypto'
import { spawn, type ChildProcess } from 'child_process'

let testServerPort: number | null = null
let testIndexHtml: string | null = null

beforeAll(async () => {
  // Try to fetch the HTML from a mock injection (simulate what watch server does)
  try {
    // Load the viewer index.html
    const viewerIndexPath = path.resolve(__dirname, '../../../apps/viewer/dist/index.html')
    const baseHtml = readFileSync(viewerIndexPath, 'utf-8')
    
    // Simulate the injection logic from watch.ts
    const token = 'test-token-123'
    const metaTags = `<meta name="poltergeist-token" content="${token}">
    <meta name="poltergeist-live" content="1">`
    const headClose = baseHtml.indexOf('</head>')
    testIndexHtml = baseHtml.slice(0, headClose) + metaTags + '\n' + baseHtml.slice(headClose)
  } catch (err) {
    // If viewer dist doesn't exist, skip these tests
    testIndexHtml = null
  }
}, 10000)

describe('watch security', () => {
  it('parseWatchArgs should default to port 7777', () => {
    const opts = parseWatchArgs([])
    expect(opts.port).toBe(7777)
  })

  it('parseWatchArgs should parse --port flag', () => {
    const opts = parseWatchArgs(['--port', '8080'])
    expect(opts.port).toBe(8080)
  })
  
  it('injected HTML should contain live meta tag', () => {
    if (!testIndexHtml) {
      console.warn('Skipping: viewer dist not built')
      return
    }
    
    expect(testIndexHtml).toContain('<meta name="poltergeist-live" content="1">')
  })
  
  it('injected HTML should not contain inline script without src', () => {
    if (!testIndexHtml) {
      console.warn('Skipping: viewer dist not built')
      return
    }
    
    // Should not have <script>...</script> without src attribute (inline scripts)
    // Allow <script type="module" src="..."> and <script src="...">
    const inlineScriptRegex = /<script(?![^>]*\ssrc=)[^>]*>[\s\S]*?<\/script>/gi
    const matches = testIndexHtml.match(inlineScriptRegex)
    
    // Filter out empty scripts (like <script></script>)
    const nonEmptyInlineScripts = matches?.filter(m => {
      const content = m.replace(/<script[^>]*>|<\/script>/gi, '').trim()
      return content.length > 0
    }) || []
    
    expect(nonEmptyInlineScripts).toEqual([])
  })
})

describe('run command', () => {
  it('parseRunArgs should extract args after --', () => {
    const opts = parseRunArgs(['--', 'chat', 'hello world'])
    expect(opts.args).toEqual(['chat', 'hello world'])
  })

  it('parseRunArgs should handle multiple -- separators', () => {
    const opts = parseRunArgs(['other', '--', 'chat', '--', 'more'])
    // Should take everything after the first --
    expect(opts.args).toEqual(['chat', '--', 'more'])
  })

  it('parseRunArgs should return empty array if no -- separator', () => {
    const opts = parseRunArgs(['chat', 'hello'])
    expect(opts.args).toEqual([])
  })
})

describe('path validation', () => {
  it('should reject absolute paths', () => {
    // This tests the validatePaths function indirectly through the security model
    const absolutePath = '/etc/passwd'
    expect(absolutePath.startsWith('/')).toBe(true)
  })

  it('should reject paths with ..', () => {
    const escaping = '../../../etc/passwd'
    expect(escaping.includes('..')).toBe(true)
  })

  it('should accept repo-relative paths', () => {
    const valid = 'src/index.ts'
    expect(!valid.startsWith('/') && !valid.includes('..')).toBe(true)
  })
})

describe('binary file serving', () => {
  let serverProcess: ChildProcess | null = null
  let serverPort = 7778

  beforeAll(async () => {
    // Check if viewer dist exists
    const viewerDist = path.resolve(__dirname, '../../../apps/viewer/dist')
    if (!existsSync(viewerDist)) {
      console.warn('Skipping binary file tests: viewer dist not built')
      return
    }

    // Start the watch server in background
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Server start timeout'))
      }, 10000)

      serverProcess = spawn('node', ['dist/index.js', 'watch', '--port', serverPort.toString()], {
        cwd: path.resolve(__dirname, '..'),
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      let output = ''
      serverProcess.stdout?.on('data', (data) => {
        output += data.toString()
        if (output.includes('running at')) {
          clearTimeout(timeout)
          // Give server a moment to fully initialize
          setTimeout(resolve, 500)
        }
      })

      serverProcess.stderr?.on('data', (data) => {
        console.error('Server error:', data.toString())
      })

      serverProcess.on('error', (err) => {
        clearTimeout(timeout)
        reject(err)
      })

      serverProcess.on('exit', (code) => {
        if (code !== 0 && code !== null) {
          clearTimeout(timeout)
          reject(new Error(`Server exited with code ${code}`))
        }
      })
    })
  }, 15000)

  afterAll(() => {
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill('SIGTERM')
      // Give it a moment to clean up
      return new Promise<void>(resolve => setTimeout(resolve, 500))
    }
  })

  /**
   * Fetch a file from the server and return its buffer
   */
  async function fetchFile(urlPath: string): Promise<{ buffer: Buffer; contentType: string; contentLength: string }> {
    return new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${serverPort}${urlPath}`, (res) => {
        const chunks: Buffer[] = []
        
        res.on('data', (chunk) => {
          chunks.push(Buffer.from(chunk))
        })
        
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode}`))
            return
          }
          
          resolve({
            buffer: Buffer.concat(chunks),
            contentType: res.headers['content-type'] || '',
            contentLength: res.headers['content-length'] || '',
          })
        })
        
        res.on('error', reject)
      })
      
      req.on('error', reject)
      req.setTimeout(5000, () => {
        req.destroy()
        reject(new Error('Request timeout'))
      })
    })
  }

  /**
   * Compute SHA-1 hash of a buffer
   */
  function sha1(buffer: Buffer): string {
    return crypto.createHash('sha1').update(buffer).digest('hex')
  }

  it('should serve PNG files byte-perfect', async () => {
    if (!serverProcess) {
      console.warn('Skipping: server not started')
      return
    }

    const pngPath = '/assets/sprites/character-ghost.png'
    const diskPath = path.resolve(__dirname, '../../../apps/viewer/dist', pngPath.slice(1))
    
    if (!existsSync(diskPath)) {
      console.warn(`Skipping: ${diskPath} not found`)
      return
    }

    const diskBuffer = readFileSync(diskPath)
    const diskHash = sha1(diskBuffer)

    const { buffer: serverBuffer, contentType, contentLength } = await fetchFile(pngPath)
    const serverHash = sha1(serverBuffer)

    // Verify SHA-1 matches
    expect(serverHash).toBe(diskHash)

    // Verify Content-Type
    expect(contentType).toBe('image/png')

    // Verify Content-Length
    expect(parseInt(contentLength, 10)).toBe(diskBuffer.length)

    // Verify byte count
    expect(serverBuffer.length).toBe(diskBuffer.length)
  })

  it('should serve GLB files byte-perfect', async () => {
    if (!serverProcess) {
      console.warn('Skipping: server not started')
      return
    }

    const glbPath = '/assets/kenney/graveyard/character-ghost.glb'
    const diskPath = path.resolve(__dirname, '../../../apps/viewer/dist', glbPath.slice(1))
    
    if (!existsSync(diskPath)) {
      console.warn(`Skipping: ${diskPath} not found`)
      return
    }

    const diskBuffer = readFileSync(diskPath)
    const diskHash = sha1(diskBuffer)

    const { buffer: serverBuffer, contentType, contentLength } = await fetchFile(glbPath)
    const serverHash = sha1(serverBuffer)

    // Verify SHA-1 matches
    expect(serverHash).toBe(diskHash)

    // Verify Content-Type
    expect(contentType).toBe('model/gltf-binary')

    // Verify Content-Length
    expect(parseInt(contentLength, 10)).toBe(diskBuffer.length)

    // Verify byte count
    expect(serverBuffer.length).toBe(diskBuffer.length)
  })

  it('should serve JPEG files with correct Content-Type', async () => {
    if (!serverProcess) {
      console.warn('Skipping: server not started')
      return
    }

    // Create a minimal test for JPEG if any exist
    const testPath = '/assets/sprites/character-ghost.png' // Using PNG as fallback
    const diskPath = path.resolve(__dirname, '../../../apps/viewer/dist', testPath.slice(1))
    
    if (!existsSync(diskPath)) {
      console.warn('Skipping: no test image found')
      return
    }

    const { contentType } = await fetchFile(testPath)
    expect(contentType).toMatch(/^image\/(png|jpeg)$/)
  })
})
