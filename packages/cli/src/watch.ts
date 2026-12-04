/**
 * poltergeist watch [--port 7777]
 * 
 * Starts an HTTP + WebSocket server that:
 * - Serves the built viewer at /
 * - Provides event API at /api/events, /api/tree, /api/health, /api/wards
 * - Tail-follows .poltergeist/events.jsonl and broadcasts new events over /ws
 */

import http from 'http'
import fs from 'fs/promises'
import { existsSync, statSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import { WebSocketServer, WebSocket } from 'ws'
import { readLogLine, type NormalisedEvent } from '@poltergeist/schema'
import { compileAllWards, selfTestWardHook, type Ward } from '@poltergeist/compiler'
import crypto from 'crypto'

const require = createRequire(import.meta.url)

// In-process mutex for wards file operations (finding #5)
let wardsMutex = Promise.resolve()

function withWardsMutex<T>(fn: () => Promise<T>): Promise<T> {
  const result = wardsMutex.then(fn) as Promise<T>
  wardsMutex = result.catch(() => {}) as Promise<void> // Don't let errors block future operations
  return result
}

interface WatchOptions {
  port: number
}

/**
 * Parse command-line arguments for watch
 */
export function parseWatchArgs(args: string[]): WatchOptions {
  let port = 7777

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && i + 1 < args.length) {
      port = parseInt(args[i + 1], 10)
      i++
    }
  }

  return { port }
}

/**
 * Resolve the viewer dist directory
 */
function resolveViewerDist(): string {
  try {
    // Try to resolve the @poltergeist/viewer package
    const viewerPackageJson = require.resolve('@poltergeist/viewer/package.json')
    const viewerDir = path.dirname(viewerPackageJson)
    return path.join(viewerDir, 'dist')
  } catch {
    // Fallback: assume monorepo structure
    const __filename = fileURLToPath(import.meta.url)
    const __dirname = path.dirname(__filename)
    return path.resolve(__dirname, '../../../apps/viewer/dist')
  }
}

/**
 * Generate a random security token
 */
function generateToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

/**
 * Inject token and live flag into index.html
 */
function injectToken(html: string, token: string): string {
  // Inject meta tags for token and live mode
  const metaTags = `<meta name="poltergeist-token" content="${token}">
    <meta name="poltergeist-live" content="1">`
  const headClose = html.indexOf('</head>')
  if (headClose === -1) {
    return html
  }
  
  return html.slice(0, headClose) + metaTags + '\n' + html.slice(headClose)
}

/**
 * Validate Host header strictly (finding #2)
 * Returns the parsed port or null if invalid
 */
function validateHost(host: string | undefined, expectedPort: number): boolean {
  if (!host) return false
  
  // Must be exactly 127.0.0.1:<port> or localhost:<port>
  const regex = /^(127\.0\.0\.1|localhost):(\d+)$/
  const match = host.match(regex)
  
  if (!match) return false
  
  const port = parseInt(match[2], 10)
  return port === expectedPort
}

/**
 * Compare tokens with timing-safe comparison (finding #16)
 */
function timingSafeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  
  const bufA = Buffer.from(a, 'utf-8')
  const bufB = Buffer.from(b, 'utf-8')
  
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * Read all events from .poltergeist/events.jsonl
 * Normalizes once at read time with stable seq (finding #10)
 */
async function readAllEvents(): Promise<NormalisedEvent[]> {
  const eventsPath = '.poltergeist/events.jsonl'
  
  if (!existsSync(eventsPath)) {
    return []
  }

  const content = await fs.readFile(eventsPath, 'utf-8')
  const lines = content.split('\n').filter(line => line.trim().length > 0)
  
  const events: NormalisedEvent[] = []

  for (let i = 0; i < lines.length; i++) {
    const event = readLogLine(lines[i], i)
    if (event) {
      // Apply privacy whitelist (finding #9)
      events.push(whitelistEvent(event))
    }
  }

  return events
}

/**
 * Whitelist event fields for privacy (finding #9)
 */
function whitelistEvent(event: NormalisedEvent): NormalisedEvent {
  return {
    v: event.v,
    seq: event.seq,
    ts: event.ts,
    source: event.source,
    session: event.session,
    agent: {
      kind: event.agent.kind,
      id: event.agent.id,
      name: event.agent.name,
    },
    kind: event.kind,
    tool: event.tool,
    op: event.op,
    paths: event.paths,
    ok: event.ok,
    // Drop detail unless it's from a safe set
    ...(event.detail && isSafeDetail(event.detail) ? { detail: event.detail } : {}),
  }
}

/**
 * Check if detail string is safe to include
 */
function isSafeDetail(detail: string): boolean {
  // Always include details starting with "ward:" (they contain ward ID and name)
  if (detail.startsWith('ward:')) {
    return true
  }
  
  const safeDetails = [
    'Ward check complete',
    'Session started',
    'Session ended',
  ]
  return safeDetails.includes(detail)
}

/**
 * Compute tree metadata
 */
async function computeTree(): Promise<{ root: string; folders: Record<string, number>; files: number }> {
  const { execSync } = await import('child_process')
  const root = path.basename(process.cwd())

  try {
    const output = execSync('git ls-files --cached --others --exclude-standard', { 
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore']
    })
    
    const allFiles = output.split('\n').filter(line => line.trim().length > 0)
    
    const files = allFiles.filter(file => {
      const parts = file.split('/')
      return !parts.some(part => 
        part === 'node_modules' || 
        part === 'dist' || 
        part === '.git' || 
        part === '.poltergeist'
      )
    })
    
    const folders: Record<string, number> = {}

    for (const file of files) {
      const parts = file.split('/')
      const topLevel = parts.length > 1 ? parts[0] : '.'
      folders[topLevel] = (folders[topLevel] || 0) + 1
    }

    return { root, folders, files: files.length }
  } catch {
    return { root, folders: {}, files: 0 }
  }
}

/**
 * Load wards from .poltergeist/wards.json
 * Returns empty array for missing file, throws for corrupted file
 */
async function loadWards(): Promise<Ward[]> {
  const wardsPath = '.poltergeist/wards.json'
  if (!existsSync(wardsPath)) {
    return []
  }

  const content = await fs.readFile(wardsPath, 'utf-8')
  const data = JSON.parse(content)
  
  // Validate structure (finding #5)
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid wards.json: not an object')
  }
  
  if (!Array.isArray(data.wards)) {
    throw new Error('Invalid wards.json: wards field must be an array')
  }
  
  // Basic validation of each ward
  for (const ward of data.wards) {
    if (!ward.id || !ward.name || !Array.isArray(ward.paths)) {
      throw new Error('Invalid wards.json: each ward must have id, name, and paths')
    }
  }
  
  return data.wards
}

/**
 * Validate and sanitize ward name and paths (finding #12)
 * Exported for testing
 */
export function validateWardInput(name: string, paths: string[]): { valid: boolean; error?: string; sanitizedName?: string; sanitizedPaths?: string[] } {
  // Validate name
  if (typeof name !== 'string' || name.length === 0) {
    return { valid: false, error: 'Ward name must be a non-empty string' }
  }
  
  if (name.length > 120) {
    return { valid: false, error: 'Ward name must not exceed 120 characters' }
  }
  
  // Strip control characters from name
  const sanitizedName = name.replace(/[\x00-\x1F\x7F]/g, '')
  
  if (sanitizedName.length === 0) {
    return { valid: false, error: 'Ward name contains only control characters' }
  }

  // Validate paths array
  if (!Array.isArray(paths) || paths.length === 0) {
    return { valid: false, error: 'Paths must be a non-empty array' }
  }

  if (paths.length > 50) {
    return { valid: false, error: 'Maximum 50 paths allowed per ward' }
  }

  const sanitizedPaths: string[] = []
  const seen = new Set<string>()

  for (const p of paths) {
    if (typeof p !== 'string' || p.length === 0) {
      return { valid: false, error: 'Each path must be a non-empty string' }
    }

    // Check for control characters including NUL and newline
    if (/[\x00-\x1F\x7F]/.test(p)) {
      return { valid: false, error: `Path contains control characters: ${p}` }
    }

    // Check for absolute paths
    if (p.startsWith('/')) {
      return { valid: false, error: `Path must be repo-relative (no leading /): ${p}` }
    }

    // Check for Windows drive letters
    if (/^[a-zA-Z]:/.test(p)) {
      return { valid: false, error: `Path must be repo-relative (no drive letters): ${p}` }
    }

    // Check for ~ (home directory expansion)
    if (p.startsWith('~')) {
      return { valid: false, error: `Path must be repo-relative (no ~): ${p}` }
    }

    // Check for backslashes
    if (p.includes('\\')) {
      return { valid: false, error: `Path must use forward slashes: ${p}` }
    }

    // Check for glob characters (not supported in wards)
    if (/[*?[\]{}]/.test(p)) {
      return { valid: false, error: `Globs are not supported in ward paths: ${p}` }
    }

    // Normalize to POSIX with posix rules
    let normalized = p.replace(/\\/g, '/')
    
    // Split into segments and check for .. escaping
    const segments = normalized.split('/').filter(s => s && s !== '.')
    const resolvedSegments: string[] = []
    
    for (const seg of segments) {
      if (seg === '..') {
        if (resolvedSegments.length === 0) {
          return { valid: false, error: `Path escapes repository root: ${p}` }
        }
        resolvedSegments.pop()
      } else {
        resolvedSegments.push(seg)
      }
    }
    
    // Join back
    normalized = resolvedSegments.join('/')
    
    // Reject empty path (resolves to repo root)
    if (normalized === '' || normalized === '.') {
      return { valid: false, error: `Path resolves to repository root: ${p}. Ward specific folders instead.` }
    }

    // Dedupe
    if (!seen.has(normalized)) {
      seen.add(normalized)
      sanitizedPaths.push(normalized)
    }
  }

  if (sanitizedPaths.length === 0) {
    return { valid: false, error: 'No valid paths after deduplication' }
  }

  return { valid: true, sanitizedName, sanitizedPaths }
}

/**
 * Save wards and regenerate hook file atomically (finding #5)
 * With self-test and rollback on failure
 */
async function saveWards(wards: Ward[]): Promise<void> {
  // Ensure .poltergeist directory exists
  if (!existsSync('.poltergeist')) {
    await fs.mkdir('.poltergeist', { recursive: true })
  }

  // Ensure .kiro/hooks directory exists
  await fs.mkdir('.kiro/hooks', { recursive: true })

  const wardsPath = '.poltergeist/wards.json'
  const wardsTempPath = '.poltergeist/wards.json.tmp'
  const wardsBackupPath = '.poltergeist/wards.json.backup'
  const hookPath = '.kiro/hooks/poltergeist-wards.json'
  const hookTempPath = '.kiro/hooks/poltergeist-wards.json.tmp'

  // Back up the existing wards.json if it exists
  let hadBackup = false
  if (existsSync(wardsPath)) {
    try {
      const existingContent = await fs.readFile(wardsPath)
      await fs.writeFile(wardsBackupPath, existingContent)
      hadBackup = true
    } catch {
      // If we can't back up, proceed anyway
    }
  }

  // First, compile the hook file (may throw)
  const hookFile = compileAllWards(wards)

  try {
    // Write temp files
    await fs.writeFile(
      wardsTempPath,
      JSON.stringify({ version: 1, wards }, null, 2) + '\n',
      'utf-8'
    )

    await fs.writeFile(
      hookTempPath,
      JSON.stringify(hookFile, null, 2) + '\n',
      'utf-8'
    )

    // Commit wards.json first so ward binary can read it during self-test
    await fs.rename(wardsTempPath, wardsPath)

    // Self-test the hook before committing it
    if (wards.length > 0 || existsSync(hookPath)) {
      const repoRoot = process.cwd()
      const testResult = await selfTestWardHook(hookTempPath, repoRoot, wards)
      
      if (!testResult.ok) {
        // Roll back: restore the previous wards.json from backup
        if (hadBackup && existsSync(wardsBackupPath)) {
          try {
            const backupContent = await fs.readFile(wardsBackupPath)
            await fs.writeFile(wardsPath, backupContent)
          } catch {
            // If we can't restore, at least try to delete the bad one
            try {
              await fs.unlink(wardsPath)
            } catch {}
          }
        } else {
          // No backup, just delete the bad wards.json
          try {
            await fs.unlink(wardsPath)
          } catch {}
        }
        
        // Clean up temp hook file
        try {
          await fs.unlink(hookTempPath)
        } catch {}
        
        const failedWards = testResult.results
          .filter(r => !r.ok)
          .map(r => `${r.wardId} (exit ${r.exitCode ?? 'null'})`)
          .join(', ')
        
        throw new Error(`Ward self-test failed for: ${failedWards}. Generated hook does not block. Previous wards.json restored.`)
      }
    }

    // Atomic rename of hook file
    await fs.rename(hookTempPath, hookPath)
    
    // Clean up backup
    if (hadBackup && existsSync(wardsBackupPath)) {
      try {
        await fs.unlink(wardsBackupPath)
      } catch {}
    }
  } catch (err) {
    // On any error, restore the backup if we have one
    if (hadBackup && existsSync(wardsBackupPath)) {
      try {
        const backupContent = await fs.readFile(wardsBackupPath)
        await fs.writeFile(wardsPath, backupContent)
      } catch {
        // Restore failed
      }
    }
    
    // Clean up temp files on error
    try {
      if (existsSync(wardsTempPath)) {
        await fs.unlink(wardsTempPath)
      }
      if (existsSync(hookTempPath)) {
        await fs.unlink(hookTempPath)
      }
    } catch {
      // Ignore cleanup errors
    }
    throw err
  }
}

/**
 * Tail-follow .poltergeist/events.jsonl
 * Single-flight state machine: one reader loop, change notifications set dirty flag
 */
class EventTailer {
  private dirPath = '.poltergeist'
  private filePath = '.poltergeist/events.jsonl'
  private position = 0
  private buffer = ''
  private watchers: ((event: NormalisedEvent) => void)[] = []
  private watcher: any = null
  private lineCounter = 0
  private currentInode: number | null = null
  private dirty = false
  private running = false

  async start(): Promise<void> {
    // Read current file size and inode
    if (existsSync(this.filePath)) {
      const stat = statSync(this.filePath)
      this.position = stat.size
      this.currentInode = Number(stat.ino)
      
      // Count existing lines for lineCounter
      const content = await fs.readFile(this.filePath, 'utf-8')
      this.lineCounter = content.split('\n').filter(l => l.trim().length > 0).length
    }

    // Watch the directory only (detects all file events including recreation)
    const { watch } = await import('fs')
    
    if (existsSync(this.dirPath)) {
      this.watcher = watch(this.dirPath, (_eventType, filename) => {
        if (filename === 'events.jsonl') {
          this.dirty = true
        }
      })
    }

    // Start the reader loop
    this.running = true
    this.dirty = true  // Force initial check
    this.readerLoop()
  }

  /**
   * Single reader loop: check dirty flag, read from position to EOF, 
   * advance position synchronously, loop while dirty
   */
  private async readerLoop(): Promise<void> {
    while (this.running) {
      // Wait for dirty flag or poll every 500ms (reduced from 1s for responsiveness)
      if (!this.dirty) {
        await new Promise(resolve => setTimeout(resolve, 500))
        // Check anyway even if not dirty (polling fallback)
        this.dirty = true
        continue
      }

      this.dirty = false

      try {
        // Check if file exists
        if (!existsSync(this.filePath)) {
          // File was deleted - reset state and keep checking
          this.position = 0
          this.buffer = ''
          this.lineCounter = 0
          this.currentInode = null
          continue
        }

        const stat = statSync(this.filePath)
        const fileInode = Number(stat.ino)
        const fileSize = stat.size

        // Check for inode change (file replaced/recreated)
        if (this.currentInode !== null && fileInode !== this.currentInode) {
          // File was replaced - reopen from start
          this.position = 0
          this.buffer = ''
          this.lineCounter = 0
          this.currentInode = fileInode
        } else if (fileSize < this.position) {
          // File was truncated - reset
          this.position = 0
          this.buffer = ''
          this.lineCounter = 0
          this.currentInode = fileInode
        }

        // Update inode if first read
        if (this.currentInode === null) {
          this.currentInode = fileInode
        }

        // Read new data if file has grown
        if (fileSize > this.position) {
          // Read bytes from position to EOF
          const bytesToRead = fileSize - this.position
          const fd = await fs.open(this.filePath, 'r')
          
          try {
            const readBuffer = Buffer.allocUnsafe(bytesToRead)
            const { bytesRead } = await fd.read(readBuffer, 0, bytesToRead, this.position)
            
            // Advance position synchronously BEFORE processing
            const oldPosition = this.position
            this.position = oldPosition + bytesRead
            
            // Append to line buffer
            const chunk = readBuffer.slice(0, bytesRead).toString('utf-8')
            this.buffer += chunk

            // Split into complete lines
            const lines = this.buffer.split('\n')
            this.buffer = lines.pop() || '' // Keep incomplete tail

            // Process and broadcast complete lines
            for (const line of lines) {
              if (line.trim().length === 0) continue

              const event = readLogLine(line, this.lineCounter)
              if (event) {
                // Apply privacy whitelist
                const whitelisted = this.whitelistEvent(event)
                this.lineCounter++

                // Broadcast to all watchers
                for (const watcher of this.watchers) {
                  watcher(whitelisted)
                }
              } else {
                // Skip unparseable lines
                this.lineCounter++
              }
            }
          } finally {
            await fd.close()
          }
        }
      } catch (err) {
        // Log error but keep running
        console.error('EventTailer error:', err)
      }
    }
  }

  private whitelistEvent(event: NormalisedEvent): NormalisedEvent {
    // Whitelist only allowed fields (finding #9)
    return {
      v: event.v,
      seq: event.seq,
      ts: event.ts,
      source: event.source,
      session: event.session,
      agent: {
        kind: event.agent.kind,
        id: event.agent.id,
        name: event.agent.name,
      },
      kind: event.kind,
      tool: event.tool,
      op: event.op,
      paths: event.paths,
      ok: event.ok,
      // Only include detail if it exists and is from a known safe set
      ...(event.detail && isSafeDetail(event.detail) ? { detail: event.detail } : {}),
    }
  }

  subscribe(callback: (event: NormalisedEvent) => void): void {
    this.watchers.push(callback)
  }

  unsubscribe(callback: (event: NormalisedEvent) => void): void {
    const index = this.watchers.indexOf(callback)
    if (index !== -1) {
      this.watchers.splice(index, 1)
    }
  }

  stop(): void {
    this.running = false
    if (this.watcher) {
      this.watcher.close()
    }
  }
}

/**
 * Start the watch server
 */
export async function watch(options: WatchOptions): Promise<void> {
  const viewerDist = resolveViewerDist()

  if (!existsSync(viewerDist)) {
    console.error('Error: Viewer build not found.')
    console.error('Build the viewer first: npm run build -w @poltergeist/viewer')
    process.exit(1)
  }

  const token = generateToken()
  let port = options.port

  // Create HTTP server with error handling wrapper (finding #2)
  const server = http.createServer(async (req, res) => {
    try {
      await handleRequest(req, res, token, port, viewerDist)
    } catch (err) {
      console.error('Request handler error:', err)
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' })
        res.end('Internal server error')
      }
    }
  })

  // WebSocket server
  const wss = new WebSocketServer({ noServer: true })
  const wsSubscriptions = new Map<WebSocket, (event: NormalisedEvent) => void>()

  wss.on('connection', (ws: WebSocket) => {
    console.log('WebSocket client connected')

    // Create subscription callback
    const callback = (event: NormalisedEvent) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(event))
      }
    }

    // Store callback for cleanup (finding #14)
    wsSubscriptions.set(ws, callback)
    tailer.subscribe(callback)

    // Clean up on close (finding #14)
    ws.on('close', () => {
      const cb = wsSubscriptions.get(ws)
      if (cb) {
        tailer.unsubscribe(cb)
        wsSubscriptions.delete(ws)
      }
    })
  })

  server.on('upgrade', (request, socket, head) => {
    try {
      // Validate Host header BEFORE URL parsing (finding #2)
      const host = request.headers.host || ''
      if (!validateHost(host, port)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }

      const url = new URL(request.url || '/', `http://${host}`)

      if (url.pathname === '/ws') {
        // Check Origin header (finding #1)
        const origin = request.headers.origin
        const expectedOrigin1 = `http://127.0.0.1:${port}`
        const expectedOrigin2 = `http://localhost:${port}`
        
        if (origin && origin !== expectedOrigin1 && origin !== expectedOrigin2) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
          socket.destroy()
          return
        }

        // Check token (finding #1) - accept as query param or Sec-WebSocket-Protocol
        const tokenParam = url.searchParams.get('token')
        const protocols = request.headers['sec-websocket-protocol']
        const tokenFromProtocol = protocols 
          ? (Array.isArray(protocols) ? protocols[0] : protocols).split(',')[0].trim()
          : null
        
        const providedToken = tokenParam || tokenFromProtocol
        
        if (!providedToken || !timingSafeCompare(providedToken, token)) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
          socket.destroy()
          return
        }

        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request)
        })
      } else {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
        socket.destroy()
      }
    } catch (err) {
      console.error('WebSocket upgrade error:', err)
      socket.destroy()
    }
  })

  // Start event tailer
  const tailer = new EventTailer()
  await tailer.start()

  // Try to bind to port, with retries
  let attempts = 0
  const maxAttempts = 3

  const tryListen = () => {
    server.listen(port, '127.0.0.1', () => {
      console.log(`\nPoltergeist watch server running at http://127.0.0.1:${port}`)
      console.log('Press Ctrl+C to stop\n')
    })

    server.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE' && attempts < maxAttempts) {
        attempts++
        port++
        console.log(`Port in use, trying ${port}...`)
        server.close()
        setTimeout(tryListen, 100)
      } else {
        console.error(`Error starting server: ${err.message}`)
        process.exit(1)
      }
    })
  }

  tryListen()

  // Graceful shutdown
  process.on('SIGINT', () => {
    console.log('\nShutting down...')
    tailer.stop()
    
    // Close all WebSocket connections
    for (const ws of wsSubscriptions.keys()) {
      ws.close()
    }
    
    server.close(() => {
      process.exit(0)
    })
  })
}

/**
 * Handle HTTP request with comprehensive security checks
 */
async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  token: string,
  port: number,
  viewerDist: string
): Promise<void> {
  // Validate Host header FIRST, before URL parsing (finding #2)
  const host = req.headers.host || ''
  if (!validateHost(host, port)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' })
    res.end('Forbidden')
    return
  }

  // Now safe to parse URL
  const url = new URL(req.url || '/', `http://${host}`)

  // Handle API routes
  if (url.pathname.startsWith('/api/')) {
    // State-changing requests require token
    if (req.method === 'POST') {
      const tokenHeader = req.headers['x-poltergeist-token']
      const tokenValue = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
      
      if (!tokenValue || !timingSafeCompare(tokenValue, token)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' })
        res.end('Forbidden: Invalid token')
        return
      }

      // Check content type (finding #18 - allow charset)
      const contentType = req.headers['content-type'] || ''
      const isJsonContentType = 
        contentType === 'application/json' ||
        contentType.startsWith('application/json;')
      
      if (!isJsonContentType) {
        res.writeHead(403, { 'Content-Type': 'text/plain' })
        res.end('Forbidden: Invalid content type')
        return
      }

      // Origin must be absent or match server origin
      const origin = req.headers['origin']
      const expectedOrigin1 = `http://127.0.0.1:${port}`
      const expectedOrigin2 = `http://localhost:${port}`
      
      if (origin && origin !== expectedOrigin1 && origin !== expectedOrigin2) {
        res.writeHead(403, { 'Content-Type': 'text/plain' })
        res.end('Forbidden: Invalid origin')
        return
      }
    }

    // Health check
    if (url.pathname === '/api/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok' }))
      return
    }

    // Events
    if (url.pathname === '/api/events' && req.method === 'GET') {
      const after = url.searchParams.get('after')
      const events = await readAllEvents()
      
      let filtered = events
      if (after) {
        const afterSeq = parseInt(after, 10)
        // Validate 'after' parameter (finding #10)
        if (isNaN(afterSeq) || afterSeq < 0) {
          res.writeHead(400, { 'Content-Type': 'text/plain' })
          res.end('Invalid after parameter')
          return
        }
        filtered = events.filter(e => e.seq > afterSeq)
      }

      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      for (const event of filtered) {
        res.write(JSON.stringify(event) + '\n')
      }
      res.end()
      return
    }

    // Tree
    if (url.pathname === '/api/tree' && req.method === 'GET') {
      const tree = await computeTree()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(tree))
      return
    }

    // Wards - GET
    if (url.pathname === '/api/wards' && req.method === 'GET') {
      try {
        const wards = await loadWards()
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ wards }))
      } catch (err) {
        // If wards.json is corrupted, return error (finding #5)
        res.writeHead(500, { 'Content-Type': 'text/plain' })
        res.end(`Error loading wards: ${err instanceof Error ? err.message : String(err)}. Fix .poltergeist/wards.json manually.`)
      }
      return
    }

    // Wards - POST
    if (url.pathname === '/api/wards' && req.method === 'POST') {
      // Buffer body with byte limit (finding #15)
      const chunks: Buffer[] = []
      let totalBytes = 0
      const maxBytes = 16 * 1024

      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length
        if (totalBytes > maxBytes) {
          res.writeHead(413, { 'Content-Type': 'text/plain' })
          res.end('Request too large')
          req.destroy()
          return
        }
        chunks.push(chunk)
      })

      req.on('end', async () => {
        // Use mutex to serialize ward operations (finding #5)
        await withWardsMutex(async () => {
          try {
            const body = Buffer.concat(chunks).toString('utf-8')
            const data = JSON.parse(body)
            const { name, paths } = data

            if (!name || !Array.isArray(paths)) {
              res.writeHead(400, { 'Content-Type': 'text/plain' })
              res.end('Invalid request: name and paths required')
              return
            }

            // Validate and sanitize input (finding #12)
            const validation = validateWardInput(name, paths)
            if (!validation.valid) {
              res.writeHead(400, { 'Content-Type': 'text/plain' })
              res.end(`Invalid input: ${validation.error}`)
              return
            }

            // Load existing wards (may throw if corrupted)
            let wards: Ward[]
            try {
              wards = await loadWards()
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'text/plain' })
              res.end(`Cannot add ward: ${err instanceof Error ? err.message : String(err)}. Fix .poltergeist/wards.json manually.`)
              return
            }

            // Generate new ward ID with uniqueness check (finding #19)
            let id: string
            let attempts = 0
            do {
              id = `ward-${crypto.randomBytes(8).toString('hex')}`
              attempts++
            } while (wards.some(w => w.id === id) && attempts < 10)

            if (attempts >= 10) {
              res.writeHead(500, { 'Content-Type': 'text/plain' })
              res.end('Failed to generate unique ward ID')
              return
            }

            // Add new ward
            wards.push({ 
              id, 
              name: validation.sanitizedName!, 
              paths: validation.sanitizedPaths! 
            })

            // Save atomically (finding #5)
            await saveWards(wards)

            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ wards }))
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end(`Bad request: ${err instanceof Error ? err.message : String(err)}`)
          }
        })
      })

      return
    }

    // Allow - POST (one-time pass)
    if (url.pathname === '/api/allow' && req.method === 'POST') {
      // Buffer body with byte limit
      const chunks: Buffer[] = []
      let totalBytes = 0
      const maxBytes = 16 * 1024

      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length
        if (totalBytes > maxBytes) {
          res.writeHead(413, { 'Content-Type': 'text/plain' })
          res.end('Request too large')
          req.destroy()
          return
        }
        chunks.push(chunk)
      })

      req.on('end', async () => {
        try {
          const body = Buffer.concat(chunks).toString('utf-8')
          const data = JSON.parse(body)
          const { path: targetPath } = data

          if (!targetPath || typeof targetPath !== 'string') {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Invalid request: path required')
            return
          }

          // Normalize the path (same logic as CLI allow command)
          let normalizedPath = targetPath.replace(/\\/g, '/')
          if (normalizedPath.endsWith('/') && normalizedPath.length > 1) {
            normalizedPath = normalizedPath.slice(0, -1)
          }
          if (normalizedPath.startsWith('./')) {
            normalizedPath = normalizedPath.slice(2)
          }

          // Validate path
          if (!normalizedPath || normalizedPath.length === 0) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Invalid path: must be a non-empty string')
            return
          }

          // Reject placeholders
          if (normalizedPath.startsWith('<') && normalizedPath.endsWith('>')) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Invalid path: placeholder values are not allowed')
            return
          }

          if (normalizedPath.includes('..')) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Invalid path: path traversal (..) is not allowed')
            return
          }

          if (normalizedPath.startsWith('/') || /^[a-zA-Z]:/.test(normalizedPath)) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Invalid path: must be repo-relative (no leading / or drive letters)')
            return
          }

          // Reject self-protection paths
          const selfProtectionPaths = ['.poltergeist/', '.kiro/hooks/', 'node_modules/@poltergeist/']
          const isSelfProtection = selfProtectionPaths.some(prefix => 
            normalizedPath === prefix.slice(0, -1) || normalizedPath.startsWith(prefix)
          )
          
          if (isSelfProtection) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Invalid path: self-protection paths cannot be approved')
            return
          }

          // Load existing passes
          interface Pass {
            path: string
            expiresAt: number
          }

          const passesPath = '.poltergeist/passes.json'
          let passes: Pass[] = []

          if (existsSync(passesPath)) {
            try {
              const passesContent = await fs.readFile(passesPath, 'utf8')
              const parsed = JSON.parse(passesContent)
              if (Array.isArray(parsed)) {
                const now = Date.now()
                passes = parsed.filter((p: any) => 
                  typeof p.path === 'string' && 
                  typeof p.expiresAt === 'number' && 
                  p.expiresAt > now
                )
              }
            } catch {
              // Ignore parse errors
            }
          }

          // Check if pass already exists
          const existingPass = passes.find(p => p.path === normalizedPath)
          if (existingPass) {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ 
              message: 'Pass already exists',
              path: normalizedPath,
              expiresIn: Math.ceil((existingPass.expiresAt - Date.now()) / 60000)
            }))
            return
          }

          // Create new pass (15 minute TTL)
          const newPass: Pass = {
            path: normalizedPath,
            expiresAt: Date.now() + 15 * 60 * 1000
          }

          passes.push(newPass)

          // Ensure .poltergeist directory exists
          if (!existsSync('.poltergeist')) {
            await fs.mkdir('.poltergeist', { recursive: true })
          }

          // Save passes
          await fs.writeFile(passesPath, JSON.stringify(passes, null, 2) + '\n', 'utf8')

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ 
            message: 'Pass created',
            path: normalizedPath,
            expiresIn: 15
          }))
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'text/plain' })
          res.end(`Bad request: ${err instanceof Error ? err.message : String(err)}`)
        }
      })

      return
    }

    // Not found
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('Not found')
    return
  }

  // Serve viewer files with security headers (finding #17)
  const securityHeaders = {
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'",
  }

  let filePath: string
  if (url.pathname === '/') {
    filePath = path.join(viewerDist, 'index.html')
  } else {
    filePath = path.join(viewerDist, url.pathname)
  }

  // Prevent directory traversal
  const normalizedPath = path.normalize(filePath)
  if (!normalizedPath.startsWith(viewerDist)) {
    res.writeHead(403, { 'Content-Type': 'text/plain', ...securityHeaders })
    res.end('Forbidden')
    return
  }

  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain', ...securityHeaders })
    res.end('Not found')
    return
  }

  const stat = statSync(filePath)
  if (stat.isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain', ...securityHeaders })
    res.end('Not found')
    return
  }

  // Determine content type first
  const ext = path.extname(filePath).toLowerCase()
  const contentTypes: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
  }
  const contentType = contentTypes[ext] || 'application/octet-stream'

  // Text files that may need token injection: html, js, css, json, svg
  const textExtensions = ['.html', '.js', '.css', '.json', '.svg']
  const isTextFile = textExtensions.includes(ext)

  let content: Buffer | string

  if (isTextFile) {
    // Read as UTF-8 text
    content = await fs.readFile(filePath, 'utf-8')

    // Inject token only into HTML files
    if (ext === '.html' && (url.pathname === '/' || filePath.endsWith('index.html'))) {
      content = injectToken(content, token)
    }
  } else {
    // Read binary files as Buffer (no encoding)
    content = await fs.readFile(filePath)
  }

  const contentBuffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8')

  res.writeHead(200, { 
    'Content-Type': contentType,
    'Content-Length': contentBuffer.length.toString(),
    ...securityHeaders 
  })
  res.end(contentBuffer)
}

// Test exports (not part of public API)
export { readAllEvents, loadWards } // for testing only
