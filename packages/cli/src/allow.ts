/**
 * poltergeist allow <path>
 * 
 * Records a one-time pass for the given path in .poltergeist/passes.json.
 * The pass expires after 15 minutes.
 * 
 * This command MUST only run in a TTY (interactive terminal).
 * When run from a script (no TTY), it refuses and exits non-zero.
 * This prevents the agent from approving itself.
 */

import fs from 'fs/promises'
import { existsSync, readFileSync } from 'fs'

const PASS_TTL_MS = 15 * 60 * 1000 // 15 minutes

interface Pass {
  path: string
  expiresAt: number
}

/**
 * Check if stdin is a TTY (human-only guardrail)
 */
function isInteractive(): boolean {
  return process.stdin.isTTY === true
}

/**
 * Check if any ancestor process is kiro-cli
 * Walks /proc/<pid>/stat to find parent PIDs up to init (PID 1)
 * Checks /proc/<pid>/comm and argv[0] from /proc/<pid>/cmdline
 * Returns true if any ancestor is kiro-cli, kiro-cli-chat, or kiro
 */
function hasKiroAncestor(): boolean {
  try {
    let pid = process.pid
    
    // Walk up to init (PID 1)
    while (pid > 1) {
      // Read /proc/<pid>/comm
      let comm = ''
      try {
        comm = readFileSync(`/proc/${pid}/comm`, 'utf8').trim()
      } catch (err) {
        // If we can't read comm at all (not even for our own process), /proc is not available
        // Only fail closed if this is the first iteration (our own process)
        if (pid === process.pid) {
          return true  // fail closed: can't verify, so refuse
        }
        // Otherwise, process might have exited or we don't have permission - stop walking
        break
      }
      
      // Check comm for kiro patterns
      if (comm === 'kiro-cli' || comm === 'kiro-cli-chat' || comm === 'kiro') {
        return true
      }
      
      // Read /proc/<pid>/cmdline to get argv[0]
      try {
        const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
        // cmdline is null-separated, argv[0] is before the first null
        const argv0 = cmdline.split('\0')[0]
        
        // Check basename of argv0
        const basename = argv0.split('/').pop() || ''
        if (basename === 'kiro-cli' || basename === 'kiro-cli-chat' || basename === 'kiro') {
          return true
        }
      } catch {
        // Ignore errors reading cmdline
      }
      
      // Read /proc/<pid>/stat to get ppid
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
        // stat format: pid (comm) state ppid ...
        // comm can contain spaces and parens, so we need to find the last ) and parse from there
        const lastParen = stat.lastIndexOf(')')
        if (lastParen === -1) break
        
        const fields = stat.substring(lastParen + 1).trim().split(' ')
        const ppid = parseInt(fields[1], 10)
        
        if (isNaN(ppid) || ppid <= 0) break
        
        pid = ppid
      } catch {
        // If we can't read stat, stop walking
        break
      }
    }
    
    return false
  } catch {
    // If /proc is not available or any error, fail closed
    return true
  }
}

/**
 * Normalize path to repo-relative POSIX
 */
function normalizePath(raw: string): string {
  // Strip trailing slashes
  let normalized = raw.replace(/\\/g, '/')
  if (normalized.endsWith('/') && normalized.length > 1) {
    normalized = normalized.slice(0, -1)
  }
  
  // Remove leading ./ if present
  if (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  
  return normalized
}

/**
 * Load existing passes
 */
async function loadPasses(): Promise<Pass[]> {
  const passesPath = '.poltergeist/passes.json'
  
  if (!existsSync(passesPath)) {
    return []
  }
  
  try {
    const content = await fs.readFile(passesPath, 'utf8')
    const parsed = JSON.parse(content)
    
    if (!Array.isArray(parsed)) {
      return []
    }
    
    const now = Date.now()
    
    // Filter out expired passes
    return parsed.filter((p: any) => {
      return typeof p.path === 'string' && 
             typeof p.expiresAt === 'number' && 
             p.expiresAt > now
    })
  } catch {
    return []
  }
}

/**
 * Save passes to .poltergeist/passes.json
 */
async function savePasses(passes: Pass[]): Promise<void> {
  const passesPath = '.poltergeist/passes.json'
  
  // Ensure .poltergeist directory exists
  if (!existsSync('.poltergeist')) {
    await fs.mkdir('.poltergeist', { recursive: true })
  }
  
  await fs.writeFile(passesPath, JSON.stringify(passes, null, 2) + '\n', 'utf8')
}

/**
 * Allow a single write to the given path
 */
export async function allow(pathArg: string): Promise<void> {
  // Human-only guardrail: refuse if not running in a TTY
  if (!isInteractive()) {
    console.error('Error: poltergeist allow can only be run in an interactive terminal.')
    console.error('This is a guardrail to prevent agents from approving themselves.')
    console.error('If you are a human, run this command directly in your terminal.')
    process.exit(1)
  }
  
  // Human-only guardrail: refuse if any ancestor process is kiro-cli
  if (hasKiroAncestor()) {
    console.error('Error: poltergeist allow must be run by a person in their own terminal, not by an agent.')
    console.error('This command was invoked under a kiro-cli process, which suggests an agent is trying to approve itself.')
    console.error('If you are a human, run this command in a terminal outside of Kiro.')
    process.exit(1)
  }
  
  // Normalize the path
  const normalizedPath = normalizePath(pathArg)
  
  if (!normalizedPath || normalizedPath.length === 0) {
    console.error('Error: Path must be a non-empty string')
    process.exit(1)
  }
  
  // Reject placeholders
  if (normalizedPath.startsWith('<') && normalizedPath.endsWith('>')) {
    console.error('Error: Placeholder values are not allowed')
    process.exit(1)
  }
  
  // Check for path traversal
  if (normalizedPath.includes('..')) {
    console.error('Error: Path traversal (..) is not allowed')
    process.exit(1)
  }
  
  // Check for absolute paths
  if (normalizedPath.startsWith('/') || /^[a-zA-Z]:/.test(normalizedPath)) {
    console.error('Error: Path must be repo-relative (no leading / or drive letters)')
    process.exit(1)
  }
  
  // Reject self-protection paths
  const selfProtectionPaths = ['.poltergeist/', '.kiro/', 'node_modules/@poltergeist/']
  const isSelfProtection = selfProtectionPaths.some(prefix => 
    normalizedPath === prefix.slice(0, -1) || normalizedPath.startsWith(prefix)
  )
  
  if (isSelfProtection) {
    console.error('Error: Self-protection paths cannot be approved')
    console.error('These paths are always protected and cannot be modified by agents.')
    process.exit(1)
  }
  
  // Load existing passes
  const passes = await loadPasses()
  
  // Check if a pass for this path already exists
  const existingPass = passes.find(p => p.path === normalizedPath)
  if (existingPass) {
    console.log(`✓ Pass for ${normalizedPath} already exists (expires in ${Math.ceil((existingPass.expiresAt - Date.now()) / 60000)} minutes)`)
    return
  }
  
  // Create new pass
  const newPass: Pass = {
    path: normalizedPath,
    expiresAt: Date.now() + PASS_TTL_MS
  }
  
  passes.push(newPass)
  
  // Save passes
  await savePasses(passes)
  
  console.log(`✓ Allowed one write to ${normalizedPath} (expires in 15 minutes)`)
  console.log(`  The next write to this path will be allowed, then the pass is consumed.`)
}
