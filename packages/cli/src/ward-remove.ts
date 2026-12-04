/**
 * poltergeist ward rm <id>
 * 
 * Removes a ward by ID.
 * Self-protection paths remain protected even with zero user wards.
 */

import fs from 'fs/promises'
import { existsSync, readFileSync } from 'fs'
import { compileAllWards } from '@poltergeist/compiler'

interface Ward {
  id: string
  name: string
  paths: string[]
}

/**
 * Load wards from .poltergeist/wards.json
 */
async function loadWards(): Promise<Ward[]> {
  const wardsPath = '.poltergeist/wards.json'
  
  if (!existsSync(wardsPath)) {
    return []
  }
  
  try {
    const content = await fs.readFile(wardsPath, 'utf8')
    const data = JSON.parse(content)
    
    if (!data || typeof data !== 'object' || !Array.isArray(data.wards)) {
      throw new Error('Invalid wards.json structure')
    }
    
    return data.wards
  } catch (err) {
    throw new Error(`Failed to read wards.json: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Save wards and regenerate hook file
 */
async function saveWards(wards: Ward[]): Promise<void> {
  // Ensure directories exist
  if (!existsSync('.poltergeist')) {
    await fs.mkdir('.poltergeist', { recursive: true })
  }
  if (!existsSync('.kiro/hooks')) {
    await fs.mkdir('.kiro/hooks', { recursive: true })
  }
  
  // Compile hook file
  const hookFile = compileAllWards(wards)
  
  // Write both files atomically
  const wardsPath = '.poltergeist/wards.json'
  const wardsTempPath = '.poltergeist/wards.json.tmp'
  const hookPath = '.kiro/hooks/poltergeist-wards.json'
  const hookTempPath = '.kiro/hooks/poltergeist-wards.json.tmp'
  
  try {
    await fs.writeFile(
      wardsTempPath,
      JSON.stringify({ version: 1, wards }, null, 2) + '\n',
      'utf8'
    )
    
    await fs.writeFile(
      hookTempPath,
      JSON.stringify(hookFile, null, 2) + '\n',
      'utf8'
    )
    
    // Atomic renames
    await fs.rename(wardsTempPath, wardsPath)
    await fs.rename(hookTempPath, hookPath)
  } catch (err) {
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
 * Remove a ward by ID
 */
export async function removeWard(wardId: string): Promise<void> {
  // Human-only guardrail: refuse if not running in a TTY
  if (!isInteractive()) {
    console.error('Error: poltergeist ward rm can only be run in an interactive terminal.')
    console.error('This is a guardrail to prevent agents from removing wards.')
    console.error('If you are a human, run this command directly in your terminal.')
    process.exit(1)
  }
  
  // Human-only guardrail: refuse if any ancestor process is kiro-cli
  if (hasKiroAncestor()) {
    console.error('Error: poltergeist ward rm must be run by a person in their own terminal, not by an agent.')
    console.error('This command was invoked under a kiro-cli process, which suggests an agent is trying to remove a ward.')
    console.error('If you are a human, run this command in a terminal outside of Kiro.')
    process.exit(1)
  }
  
  const wards = await loadWards()
  
  const wardIndex = wards.findIndex(w => w.id === wardId)
  
  if (wardIndex === -1) {
    console.error(`Error: Ward '${wardId}' not found`)
    process.exit(1)
  }
  
  const removedWard = wards[wardIndex]
  wards.splice(wardIndex, 1)
  
  await saveWards(wards)
  
  console.log(`✓ Removed ward '${removedWard.id}' (${removedWard.name})`)
  
  if (wards.length === 0) {
    console.log('  No user wards remaining. Self-protection paths are still protected.')
  }
}
