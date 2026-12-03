/**
 * poltergeist run -- <kiro-cli args>
 * 
 * Spawns kiro-cli with the provided args plus --output-format stream-json.
 * Tees the ACP stream to .poltergeist/acp/<session-id>.jsonl.
 * Streams stdout/stderr to parent process.
 * Prints agent message chunks and a final summary with credits.
 */

import { spawn } from 'child_process'
import fs from 'fs/promises'
import { existsSync, createWriteStream } from 'fs'
import { accessSync, constants } from 'fs'
import { randomBytes } from 'crypto'

interface RunOptions {
  args: string[]
}

/**
 * Parse command-line arguments for run
 */
export function parseRunArgs(args: string[]): RunOptions {
  // Everything after '--' goes to kiro-cli
  const dashDashIndex = args.indexOf('--')
  if (dashDashIndex === -1) {
    return { args: [] }
  }

  return { args: args.slice(dashDashIndex + 1) }
}

/**
 * Check if kiro-cli is available on PATH using ESM-compatible method (finding #6)
 */
function isKiroCliAvailable(): boolean {
  const pathEnv = process.env.PATH || ''
  const pathSeparator = process.platform === 'win32' ? ';' : ':'
  const paths = pathEnv.split(pathSeparator)
  
  const exeExtensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  
  for (const dir of paths) {
    if (!dir) continue
    
    for (const ext of exeExtensions) {
      try {
        const fullPath = `${dir}/kiro-cli${ext}`.replace(/\\/g, '/')
        accessSync(fullPath, constants.X_OK)
        return true
      } catch {
        // Try next
      }
    }
  }
  
  return false
}

/**
 * Extract session ID from an ACP stream event
 */
function extractSessionId(event: any): string | null {
  if (event && typeof event === 'object') {
    if (event.sessionId) return event.sessionId
    if (event.data && event.data.sessionId) return event.data.sessionId
  }
  return null
}

/**
 * Validate session ID (finding #7)
 * Exported for testing
 */
export function isValidSessionId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(id)
}

/**
 * Strip ANSI and control sequences from text (finding #20)
 * Exported for testing
 */
export function stripAnsi(text: string): string {
  // Remove ANSI escape codes and control characters except \n and \t
  return text
    .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '') // ANSI escape sequences
    .replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F]/g, '') // Control chars except \n
}

/**
 * Run kiro-cli with the provided args
 */
export async function run(options: RunOptions): Promise<void> {
  // Check if kiro-cli is available
  if (!isKiroCliAvailable()) {
    console.error('Error: kiro-cli not found on PATH.')
    console.error('Install Kiro CLI first: https://kiro.dev/docs/installation')
    process.exit(1)
  }

  // Build kiro-cli arguments
  let args = [...options.args]

  // Add --output-format stream-json if not present
  if (!args.includes('--output-format')) {
    args.push('--output-format', 'stream-json')
  }

  // Add --v3 if not present (for headless workspace hooks)
  if (!args.includes('--v3')) {
    args.push('--v3')
  }

  // Add --trust-workspace if not present (for headless workspace hooks)
  if (!args.includes('--trust-workspace')) {
    args.push('--trust-workspace')
  }

  console.log(`Running: kiro-cli ${args.join(' ')}\n`)

  // Ensure .poltergeist/acp directory exists
  if (!existsSync('.poltergeist')) {
    await fs.mkdir('.poltergeist', { recursive: true })
  }
  if (!existsSync('.poltergeist/acp')) {
    await fs.mkdir('.poltergeist/acp', { recursive: true })
  }

  // Spawn kiro-cli
  const child = spawn('kiro-cli', args, {
    stdio: ['inherit', 'pipe', 'pipe']
  })

  let sessionId: string | null = null
  let sessionStream: ReturnType<typeof createWriteStream> | null = null
  let totalCredits = 0
  let messageBuffer = ''

  // Parse and tee stdout (ACP stream)
  child.stdout.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf-8')
    
    // Try to parse JSON events
    const lines = (messageBuffer + text).split('\n')
    messageBuffer = lines.pop() || ''

    for (const line of lines) {
      if (line.trim().length === 0) continue

      try {
        const event = JSON.parse(line)

        // Extract session ID from first event (finding #7)
        if (!sessionId) {
          const id = extractSessionId(event)
          if (id && isValidSessionId(id)) {
            sessionId = id
            const sessionFile = `.poltergeist/acp/${sessionId}.jsonl`
            sessionStream = createWriteStream(sessionFile, { flags: 'a' })
            console.log(`Recording ACP stream to ${sessionFile}\n`)
          } else if (id && !isValidSessionId(id)) {
            // Session ID is invalid - generate a safe one
            const fallbackId = `fallback-${randomBytes(8).toString('hex')}`
            sessionId = fallbackId
            const sessionFile = `.poltergeist/acp/${sessionId}.jsonl`
            sessionStream = createWriteStream(sessionFile, { flags: 'a' })
            console.log(`Invalid session ID detected, using ${fallbackId}\n`)
            console.log(`Recording ACP stream to ${sessionFile}\n`)
          }
        }

        // Write to session file
        if (sessionStream) {
          sessionStream.write(line + '\n')
        }

        // Extract metadata for credits
        if (event.type === 'sessionUpdate' && event.data?.update?.sessionUpdate?.metadata) {
          const metadata = event.data.update.sessionUpdate.metadata
          if (metadata.creditsUsed !== undefined) {
            totalCredits = metadata.creditsUsed
          }
        }

        // Print agent messages (finding #20 - strip ANSI)
        if (event.type === 'sessionUpdate' && event.data?.update?.sessionUpdate?.message) {
          const message = event.data.update.sessionUpdate.message
          if (message.role === 'assistant' && message.content) {
            if (Array.isArray(message.content)) {
              for (const block of message.content) {
                if (block.type === 'text' && block.text) {
                  process.stdout.write(stripAnsi(block.text))
                }
              }
            } else if (typeof message.content === 'string') {
              process.stdout.write(stripAnsi(message.content))
            }
          }
        }
      } catch {
        // Not JSON - pass through
        process.stdout.write(line + '\n')
      }
    }
  })

  // Pass through stderr
  child.stderr.on('data', (chunk: Buffer) => {
    process.stderr.write(chunk)
  })

  // Handle process exit (finding #8 - await stream flush)
  child.on('close', async (code) => {
    if (sessionStream) {
      await new Promise<void>((resolve) => {
        sessionStream!.end(() => resolve())
      })
    }

    // Print summary
    console.log('\n' + '─'.repeat(50))
    if (sessionId) {
      console.log(`Session: ${sessionId}`)
    }
    if (totalCredits > 0) {
      console.log(`Credits used: ${totalCredits}`)
    }
    console.log('─'.repeat(50))

    process.exit(code || 0)
  })

  // Forward signals
  process.on('SIGINT', () => {
    child.kill('SIGINT')
  })

  process.on('SIGTERM', () => {
    child.kill('SIGTERM')
  })
}
