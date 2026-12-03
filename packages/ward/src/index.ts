/**
 * Poltergeist Ward Package
 * 
 * Path matching functions and poltergeist-ward CLI.
 * Implements Requirement 6: Ward block/allow decisions for file write and shell command tools.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'
import { dirname, join } from 'path'
import { posix } from 'path'
import { platform } from 'os'

// Ward definition type
interface Ward {
  id: string
  name: string
  paths: string[]  // repo-relative POSIX directory paths
}

interface WardsFile {
  version: number
  wards: Ward[] | null
}

// Ward ID validation: ^[a-z0-9-]{1,40}$
const WARD_ID_PATTERN = /^[a-z0-9-]{1,40}$/

// Self-protection paths that are always warded
const SELF_PROTECTION_PATHS = [
  '.poltergeist/wards.json',
  '.kiro/hooks/'
]

/**
 * Validate ward ID format
 */
function validateWardId(id: string): boolean {
  return WARD_ID_PATTERN.test(id)
}

/**
 * Normalise a path to repo-relative POSIX segments.
 * Returns null if path resolves above repo root.
 */
function normalisePath(raw: string, cwd: string, repoRoot: string): string[] | null {
  // 1. Strip trailing slash first
  let normalized = raw.replace(/\\/g, '/')
  if (normalized.endsWith('/') && normalized.length > 1) {
    normalized = normalized.slice(0, -1)
  }
  
  const cwdPosix = cwd.replace(/\\/g, '/')
  const repoRootPosix = repoRoot.replace(/\\/g, '/')

  // 2. Make repo-relative if absolute
  if (normalized.startsWith('/')) {
    // Absolute path - make it relative to repoRoot
    try {
      normalized = posix.relative(repoRootPosix, normalized)
    } catch {
      // If relative fails, assume it's outside repo
      return null
    }
  } else {
    // Relative path - resolve against cwd first
    const resolvedPosix = posix.resolve(cwdPosix, normalized)
    try {
      normalized = posix.relative(repoRootPosix, resolvedPosix)
    } catch {
      return null
    }
  }

  // 3. Resolve '.' and '..' segments
  const segments = normalized.split('/').filter(s => s && s !== '.')
  
  // Process '..' segments
  const stack: string[] = []
  for (const seg of segments) {
    if (seg === '..') {
      // If we can't go up further, path escapes repo root
      if (stack.length === 0) {
        return null
      }
      stack.pop()
    } else {
      stack.push(seg)
    }
  }

  // Empty path means repo root
  return stack
}

/**
 * Segment-level prefix matching.
 * Returns true iff wardDir's segments equal the first len(wardDir) segments of filePath.
 * Returns false if filePath normalises to above repo root or null.
 * On case-insensitive filesystems (darwin, win32), compares case-insensitively.
 */
function matchesWard(wardDir: string, filePath: string, repoRoot: string, eventCwd?: string): boolean {
  // Default to repo root if no eventCwd provided
  const cwd = eventCwd !== undefined ? eventCwd : repoRoot
  
  // Normalise wardDir - note this is relative to repo root, not eventCwd
  const wardSegments = normalisePath(wardDir, repoRoot, repoRoot)
  if (!wardSegments) {
    return false
  }

  // An empty ward path should not match anything
  if (wardSegments.length === 0) {
    return false
  }

  // filePath normalisation - relative to eventCwd
  const fileSegments = normalisePath(filePath, cwd, repoRoot)
  if (!fileSegments) {
    return false
  }

  // Segment equality check: wardDir must be a prefix of filePath
  if (wardSegments.length > fileSegments.length) {
    return false
  }

  // Case-sensitive on linux, case-insensitive on darwin/win32
  const isCaseSensitive = platform() === 'linux'
  
  // Check each segment matches
  for (let i = 0; i < wardSegments.length; i++) {
    const wardSeg = isCaseSensitive ? wardSegments[i] : wardSegments[i].toLowerCase()
    const fileSeg = isCaseSensitive ? fileSegments[i] : fileSegments[i].toLowerCase()
    
    if (wardSeg !== fileSeg) {
      return false
    }
  }

  return true
}

/**
 * Shell command ward matching (heuristic).
 * Splits command by shell word boundaries, normalises each token, checks matchesWard.
 * Returns the matched warded path if any token matches any ward directory, null otherwise.
 */
function matchesBashWard(
  wardDirs: string[], 
  command: string, 
  repoRoot: string, 
  eventCwd?: string
): { matched: boolean; wardedPath: string | null } {
  // Check if command redirects output to a warded path BEFORE read-only check
  const redirectTarget = extractRedirectTarget(command)
  if (redirectTarget) {
    for (const wardDir of wardDirs) {
      if (matchesWard(wardDir, redirectTarget, repoRoot, eventCwd)) {
        return { matched: true, wardedPath: wardDir }
      }
    }
  }
  
  // Check if command is read-only (after checking redirects)
  if (isReadOnlyCommand(command)) {
    return { matched: false, wardedPath: null }
  }
  
  // Split command by shell word boundaries
  const tokens = tokenizeCommand(command)
  
  for (const token of tokens) {
    for (const wardDir of wardDirs) {
      if (matchesWard(wardDir, token, repoRoot, eventCwd)) {
        return { matched: true, wardedPath: wardDir }
      }
    }
  }
  
  return { matched: false, wardedPath: null }
}

/**
 * Check if a command is read-only (no writes to filesystem)
 * 
 * This classification is used by both user wards and self-protection to allow
 * read-only operations on warded paths while blocking destructive ones.
 */
function isReadOnlyCommand(command: string): boolean {
  const tokens = tokenizeCommand(command)
  if (tokens.length === 0) {
    return true  // Empty command is safe
  }
  
  const verb = tokens[0]
  
  // Simple read-only verbs: ls, cat, head, tail, less, grep, rg, wc, stat, file
  const readOnlyVerbs = ['ls', 'cat', 'head', 'tail', 'less', 'grep', 'rg', 'wc', 'stat', 'file']
  if (readOnlyVerbs.includes(verb)) {
    return true
  }
  
  // find without -delete or -exec is read-only
  if (verb === 'find') {
    return !tokens.some(t => t === '-delete' || t === '-exec')
  }
  
  // Git read-only subcommands: status, diff, log, show, ls-files, check-ignore, blame, rev-parse, describe
  if (verb === 'git' && tokens.length > 1) {
    const gitSubcmd = tokens[1]
    const readOnlyGitSubcommands = [
      'status', 'diff', 'log', 'show', 'ls-files', 
      'check-ignore', 'blame', 'rev-parse', 'describe'
    ]
    return readOnlyGitSubcommands.includes(gitSubcmd)
  }
  
  return false
}

/**
 * Extract redirect target from command (>, >>)
 * This function parses the command string to find redirect operators,
 * skipping escaped and quoted operators.
 */
function extractRedirectTarget(command: string): string | null {
  // We need to parse the command respecting quotes and escapes
  // to find actual redirect operators (not escaped or quoted ones)
  
  let inSingleQuote = false
  let inDoubleQuote = false
  let escaped = false
  let lastRedirectIndex = -1
  
  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    const nextChar = i + 1 < command.length ? command[i + 1] : ''
    
    // Handle escapes
    if (escaped) {
      escaped = false
      continue
    }
    
    if (char === '\\' && !inSingleQuote) {
      escaped = true
      continue
    }
    
    // Handle quotes
    if (inSingleQuote) {
      if (char === "'") {
        inSingleQuote = false
      }
      continue
    }
    
    if (inDoubleQuote) {
      if (char === '"') {
        inDoubleQuote = false
      }
      continue
    }
    
    if (char === "'") {
      inSingleQuote = true
      continue
    }
    
    if (char === '"') {
      inDoubleQuote = true
      continue
    }
    
    // Check for redirect operators (not escaped, not quoted)
    if (char === '>') {
      if (nextChar === '>') {
        lastRedirectIndex = i + 2
        i++ // Skip next >
      } else {
        // Could be 1>, 2>, or just >
        if (i > 0 && (command[i - 1] === '1' || command[i - 1] === '2')) {
          lastRedirectIndex = i + 1
        } else {
          lastRedirectIndex = i + 1
        }
      }
    }
  }
  
  // Extract target after the last redirect
  if (lastRedirectIndex > 0) {
    // Skip whitespace after redirect operator
    while (lastRedirectIndex < command.length && /\s/.test(command[lastRedirectIndex])) {
      lastRedirectIndex++
    }
    
    // Extract until next whitespace or operator
    let target = ''
    let targetEscaped = false
    let targetInSingleQuote = false
    let targetInDoubleQuote = false
    
    for (let i = lastRedirectIndex; i < command.length; i++) {
      const char = command[i]
      
      if (targetEscaped) {
        target += char
        targetEscaped = false
        continue
      }
      
      if (char === '\\' && !targetInSingleQuote) {
        targetEscaped = true
        continue
      }
      
      if (targetInSingleQuote) {
        if (char === "'") {
          targetInSingleQuote = false
        } else {
          target += char
        }
        continue
      }
      
      if (targetInDoubleQuote) {
        if (char === '"') {
          targetInDoubleQuote = false
        } else {
          target += char
        }
        continue
      }
      
      if (char === "'") {
        targetInSingleQuote = true
        continue
      }
      
      if (char === '"') {
        targetInDoubleQuote = true
        continue
      }
      
      // Stop at whitespace or operators
      if (/\s/.test(char) || char === ';' || char === '&' || char === '|') {
        break
      }
      
      target += char
    }
    
    return target.trim() || null
  }
  
  return null
}

/**
 * Check if command destructively affects a path (write/delete operations)
 */
function isDestructiveCommand(command: string): boolean {
  const tokens = tokenizeCommand(command)
  if (tokens.length === 0) {
    return false
  }
  
  const verb = tokens[0]
  
  // Destructive verbs that modify/delete files
  const destructiveVerbs = ['rm', 'rmdir', 'mv', 'shred', 'truncate']
  if (destructiveVerbs.includes(verb)) {
    return true
  }
  
  // find with -delete or -exec is destructive
  if (verb === 'find' && tokens.some(t => t === '-delete' || t === '-exec')) {
    return true
  }
  
  // git rm, git clean are destructive
  if (verb === 'git' && tokens.length > 1) {
    const gitSubcmd = tokens[1]
    if (['rm', 'clean'].includes(gitSubcmd)) {
      return true
    }
  }
  
  // sed/awk with -i (in-place) is destructive
  if ((verb === 'sed' || verb === 'awk') && tokens.some(t => t === '-i' || t.startsWith('-i') || t.startsWith('--in-place'))) {
    return true
  }
  
  return false
}

/**
 * Check if command affects current directory (checks for '.' in tokens)
 */
function commandAffectsCurrentDirectory(command: string): boolean {
  // Commands that affect current directory: rm ., rm -rf ., etc.
  const tokens = tokenizeCommand(command)
  
  // Look for '.' as a path argument (not in a flag context)
  return tokens.includes('.')
}

/**
 * Tokenize a shell command string by word boundaries.
 * Handles quoted strings, shell operators, redirections, --opt=path patterns, and backslash escapes.
 * 
 * Heuristic limits (documented):
 * - Globs (infr*) are not expanded
 * - Variables ($VAR) are not evaluated
 * - eval and script content are not analyzed
 * - Subshells and command substitution are not recursively parsed
 */
function tokenizeCommand(command: string): string[] {
  const tokens: string[] = []
  let current = ''
  let inSingleQuote = false
  let inDoubleQuote = false
  let escaped = false

  // Single-character operators
  const singleCharOps = new Set([';', '|', '>', '<', '&', '\n'])

  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    const nextChar = i + 1 < command.length ? command[i + 1] : ''

    // Handle escapes (backslash) - the escaped character becomes a literal part of the word
    if (escaped) {
      current += char
      escaped = false
      continue
    }

    if (char === '\\' && !inSingleQuote) {
      escaped = true
      continue
    }

    if (inSingleQuote) {
      if (char === "'") {
        inSingleQuote = false
      } else {
        current += char
      }
    } else if (inDoubleQuote) {
      if (char === '"') {
        inDoubleQuote = false
      } else {
        current += char
      }
    } else {
      if (char === "'") {
        inSingleQuote = true
      } else if (char === '"') {
        inDoubleQuote = true
      } else if (/\s/.test(char)) {
        if (current.length > 0) {
          // Check for --opt=path pattern
          if (current.includes('=')) {
            const parts = current.split('=')
            if (parts.length === 2 && parts[0].startsWith('--')) {
              // Split --opt=path into --opt and path
              tokens.push(parts[0])
              tokens.push(parts[1])
            } else {
              tokens.push(current)
            }
          } else {
            tokens.push(current)
          }
          current = ''
        }
      } else if (singleCharOps.has(char)) {
        // Handle multi-character operators
        if ((char === '&' && nextChar === '&') || 
            (char === '|' && nextChar === '|') ||
            (char === '>' && nextChar === '>')) {
          if (current.length > 0) {
            tokens.push(current)
            current = ''
          }
          i++ // Skip next char
          continue
        }
        
        if (current.length > 0) {
          tokens.push(current)
          current = ''
        }
      } else {
        current += char
      }
    }
  }

  if (current.length > 0) {
    // Check for --opt=path pattern
    if (current.includes('=')) {
      const parts = current.split('=')
      if (parts.length === 2 && parts[0].startsWith('--')) {
        tokens.push(parts[0])
        tokens.push(parts[1])
      } else {
        tokens.push(current)
      }
    } else {
      tokens.push(current)
    }
  }

  return tokens
}

/**
 * Load wards from .poltergeist/wards.json
 * Returns null if file doesn't exist (no wards configured).
 * Throws if file exists but is corrupt.
 */
function loadWards(repoRoot: string): WardsFile | null {
  const wardsPath = join(repoRoot, '.poltergeist', 'wards.json')
  
  if (!existsSync(wardsPath)) {
    return null
  }
  
  try {
    const content = readFileSync(wardsPath, 'utf8')
    const parsed = JSON.parse(content)
    
    // Validate structure
    if (parsed === null) {
      throw new Error('wards.json contains null')
    }
    
    if (typeof parsed !== 'object') {
      throw new Error('wards.json must be an object')
    }
    
    if (!Array.isArray(parsed.wards)) {
      throw new Error('wards.json must have a "wards" array')
    }
    
    // Validate each ward
    for (const ward of parsed.wards) {
      if (typeof ward.id !== 'string') {
        throw new Error(`Ward missing "id" field`)
      }
      if (typeof ward.name !== 'string') {
        throw new Error(`Ward ${ward.id} missing "name" field`)
      }
      if (!Array.isArray(ward.paths)) {
        throw new Error(`Ward ${ward.id} "paths" must be an array, got: ${typeof ward.paths}`)
      }
    }
    
    return parsed as WardsFile
  } catch (err) {
    // Re-throw with context
    throw new Error(`Failed to load wards.json: ${(err as Error).message}`)
  }
}

/**
 * Find repository root by walking up from cwd to find .poltergeist/wards.json or .git
 */
function findRepoRoot(startCwd: string): string {
  let current = startCwd
  let maxDepth = 20
  let depth = 0

  while (depth < maxDepth) {
    // Check for .poltergeist/wards.json
    const wardsPath = join(current, '.poltergeist', 'wards.json')
    if (existsSync(wardsPath)) {
      return current
    }
    
    // Check for .git
    const gitPath = join(current, '.git')
    if (existsSync(gitPath)) {
      return current
    }
    
    const parent = dirname(current)
    if (parent === current) {
      break
    }
    current = parent
    depth++
  }

  // Fall back to startCwd if nothing found
  return startCwd
}

/**
 * Check if a path matches self-protection paths
 */
function isSelfProtectionPath(filePath: string, repoRoot: string, eventCwd: string): boolean {
  for (const protectedPath of SELF_PROTECTION_PATHS) {
    if (matchesWard(protectedPath, filePath, repoRoot, eventCwd)) {
      return true
    }
  }
  return false
}

/**
 * Check if deleting an ancestor of a warded directory
 */
function deletesWardedAncestor(filePath: string, wardDirs: string[], repoRoot: string, eventCwd: string): string | null {
  const fileSegments = normalisePath(filePath, eventCwd, repoRoot)
  if (!fileSegments) {
    // Deleting repo root or above
    return '.'
  }
  
  // Check if filePath is an ancestor of any ward directory
  for (const wardDir of wardDirs) {
    const wardSegments = normalisePath(wardDir, eventCwd, repoRoot)
    if (!wardSegments) continue
    
    // Check if file segments are a prefix of ward segments
    if (fileSegments.length <= wardSegments.length) {
      let isAncestor = true
      for (let i = 0; i < fileSegments.length; i++) {
        if (fileSegments[i] !== wardSegments[i]) {
          isAncestor = false
          break
        }
      }
      if (isAncestor) {
        return wardDir
      }
    }
  }
  
  return null
}

/**
 * Main entry point: poltergeist-ward <ward-id> OR poltergeist-ward --all
 */
export function main(): void {
  const args = process.argv.slice(2)
  
  // Check mode from arguments
  if (args.length < 1) {
    console.error('Poltergeist ward could not verify this call: No ward ID or --all provided. Fix .poltergeist/wards.json or run `poltergeist init`.')
    process.exit(2)
  }

  const isAllMode = args[0] === '--all'
  const wardId = isAllMode ? null : args[0]

  // Validate ward ID format in per-ward mode
  if (!isAllMode && wardId && !validateWardId(wardId)) {
    console.error(`Poltergeist ward could not verify this call: Invalid ward ID "${wardId}". Fix .poltergeist/wards.json or run \`poltergeist init\`.`)
    process.exit(2)
  }

  // Read stdin for PreToolUse JSON
  let stdinData = ''
  process.stdin.on('data', chunk => {
    stdinData += chunk
  })

  process.stdin.on('end', () => {
    try {
      // Parse stdin
      const input = JSON.parse(stdinData)
      
      // Extract cwd from event
      const eventCwd = typeof input.cwd === 'string' ? input.cwd : process.cwd()
      
      // Find repo root from event cwd
      const repoRoot = findRepoRoot(eventCwd)

      // Load wards
      let wardsFile: WardsFile | null
      try {
        wardsFile = loadWards(repoRoot)
      } catch (err) {
        // Corrupt wards.json -> fail closed
        console.error(`Poltergeist ward could not verify this call: ${(err as Error).message}. Fix .poltergeist/wards.json or run \`poltergeist init\`.`)
        process.exit(2)
      }
      
      // No wards.json file at all -> allow (not configured)
      if (wardsFile === null) {
        // In --all mode, log with 'all' as ward ID, in per-ward mode use the specific ID
        const logWardId = isAllMode ? 'all' : wardId!
        logWardAllow(logWardId, input.tool_name || 'unknown', 'no_wards_configured', repoRoot, input.session_id || '')
        process.exit(0)
      }

      // In --all mode, check all wards; in per-ward mode, check only the specified ward
      let wardsToCheck: Ward[]
      
      if (isAllMode) {
        // --all mode: check all configured wards
        wardsToCheck = wardsFile.wards || []
        
        // If no wards configured, allow
        if (wardsToCheck.length === 0) {
          logWardAllow('all', input.tool_name || 'unknown', 'no_wards_configured', repoRoot, input.session_id || '')
          process.exit(0)
        }
      } else {
        // Per-ward mode: check only the specified ward
        const ward = wardsFile.wards?.find(w => w.id === wardId)
        
        if (!ward) {
          // Ward not found -> fail closed
          console.error(`Poltergeist ward could not verify this call: Ward "${wardId}" not found in wards.json. Fix .poltergeist/wards.json or run \`poltergeist init\`.`)
          process.exit(2)
        }
        
        wardsToCheck = [ward]
      }
      
      // Determine action based on tool_name
      const toolName = input.tool_name
      const toolInput = input.tool_input

      if (typeof toolName !== 'string') {
        const logWardId = isAllMode ? 'all' : wardId!
        logWardAllow(logWardId, 'unknown', 'no_tool_name', repoRoot, input.session_id || '')
        process.exit(0)
      }

      let blocked = false
      let blockedWardedPath: string | null = null
      let blockedWard: Ward | null = null
      let action = ''

      // Check all wards in the list
      for (const ward of wardsToCheck) {
        // Check file write tools
        if (['fs_write', 'fs_append', 'str_replace'].includes(toolName)) {
          if (toolInput && typeof toolInput === 'object') {
            const path = (toolInput as Record<string, unknown>).path
            if (typeof path === 'string') {
              action = toolName
              
              // Check self-protection first
              if (isSelfProtectionPath(path, repoRoot, eventCwd)) {
                blocked = true
                blockedWardedPath = path
                blockedWard = ward
                break
              }
              
              // Check configured wards
              for (const wardDir of ward.paths) {
                if (matchesWard(wardDir, path, repoRoot, eventCwd)) {
                  blocked = true
                  blockedWardedPath = wardDir
                  blockedWard = ward
                  break
                }
              }
              if (blocked) break
            }
          }
        }
        // Check delete_file
        else if (toolName === 'delete_file') {
          if (toolInput && typeof toolInput === 'object') {
            const path = (toolInput as Record<string, unknown>).path
            if (typeof path === 'string') {
              action = toolName
              
              // Check self-protection first
              if (isSelfProtectionPath(path, repoRoot, eventCwd)) {
                blocked = true
                blockedWardedPath = path
                blockedWard = ward
                break
              }
              
              // Check if deleting a warded path
              for (const wardDir of ward.paths) {
                if (matchesWard(wardDir, path, repoRoot, eventCwd)) {
                  blocked = true
                  blockedWardedPath = wardDir
                  blockedWard = ward
                  break
                }
              }
              
              // Check if deleting an ancestor of a warded directory
              if (!blocked) {
                const ancestorWard = deletesWardedAncestor(path, ward.paths, repoRoot, eventCwd)
                if (ancestorWard) {
                  blocked = true
                  blockedWardedPath = ancestorWard
                  blockedWard = ward
                  break
                }
              }
              
              if (blocked) break
            }
          }
        }
        // Check execute_bash
        else if (toolName === 'execute_bash') {
          if (toolInput && typeof toolInput === 'object') {
            const command = (toolInput as Record<string, unknown>).command
            const bashCwd = (toolInput as Record<string, unknown>).cwd
            
            if (typeof command === 'string') {
              action = 'execute_bash'
              
              // Resolve bash cwd relative to event cwd
              let effectiveCwd = eventCwd
              if (typeof bashCwd === 'string') {
                // bashCwd is relative to event cwd (repo root)
                effectiveCwd = posix.resolve(repoRoot.replace(/\\/g, '/'), bashCwd.replace(/\\/g, '/'))
              }
              
              // Check if the effectiveCwd itself is under a warded path
              let cwdUnderWard = false
              for (const wardDir of ward.paths) {
                if (matchesWard(wardDir, effectiveCwd, repoRoot, repoRoot)) {
                  cwdUnderWard = true
                  blockedWardedPath = wardDir
                  break
                }
              }
              
              // Check if command affects current directory (e.g., "rm -rf .")
              // Only block if the command is destructive
              if (cwdUnderWard && commandAffectsCurrentDirectory(command) && isDestructiveCommand(command)) {
                blocked = true
                blockedWard = ward
                break
              }
              
              // Also check if command affects "." which could be an ancestor of a ward
              // Only for destructive commands
              if (!blocked && commandAffectsCurrentDirectory(command) && isDestructiveCommand(command)) {
                // Check if effectiveCwd is an ancestor of any warded directory
                const cwdSegments = normalisePath('.', effectiveCwd, repoRoot)
                if (cwdSegments !== null) {
                  for (const wardDir of ward.paths) {
                    const wardSegments = normalisePath(wardDir, repoRoot, repoRoot)
                    if (wardSegments && cwdSegments.length <= wardSegments.length) {
                      // Check if cwd is a prefix of ward
                      let isAncestor = true
                      for (let i = 0; i < cwdSegments.length; i++) {
                        if (cwdSegments[i] !== wardSegments[i]) {
                          isAncestor = false
                          break
                        }
                      }
                      if (isAncestor) {
                        blocked = true
                        blockedWardedPath = wardDir
                        blockedWard = ward
                        break
                      }
                    }
                  }
                }
              }
              
              if (blocked) break
              
              // Check self-protection paths - for redirects and destructive operations
              const redirectTarget = extractRedirectTarget(command)
              if (redirectTarget) {
                // Check redirect target against self-protection
                if (isSelfProtectionPath(redirectTarget, repoRoot, effectiveCwd)) {
                  blocked = true
                  blockedWardedPath = redirectTarget
                  blockedWard = ward
                  break
                }
              }
              
              // For destructive operations, check command tokens
              if (!blocked && isDestructiveCommand(command)) {
                const selfProtectTokens = tokenizeCommand(command)
                for (const token of selfProtectTokens) {
                  // Check if token matches a self-protection path
                  if (isSelfProtectionPath(token, repoRoot, effectiveCwd)) {
                    blocked = true
                    blockedWardedPath = token
                    blockedWard = ward
                    break
                  }
                  
                  // Check if token is an ancestor of any self-protection path
                  const ancestorSelfProtect = deletesWardedAncestor(
                    token,
                    SELF_PROTECTION_PATHS,
                    repoRoot,
                    effectiveCwd
                  )
                  if (ancestorSelfProtect) {
                    blocked = true
                    blockedWardedPath = ancestorSelfProtect
                    blockedWard = ward
                    break
                  }
                }
              }
              
              if (blocked) break
              
              // Check configured wards
              const result = matchesBashWard(ward.paths, command, repoRoot, effectiveCwd)
              if (result.matched) {
                blocked = true
                blockedWardedPath = result.wardedPath
                blockedWard = ward
                break
              }
            }
          }
        }
      }

      if (blocked && blockedWard) {
        // Block: log ward_block, write reason to stderr, exit 2
        const reason = `Blocked by ward '${blockedWard.name}': ${action} under ${blockedWardedPath} is not allowed. Ask the user.`
        console.error(reason)
        logWardBlock(blockedWard.id, blockedWard.name, toolName, blockedWardedPath || '', repoRoot, input.session_id || '')
        process.exit(2)
      } else {
        // Allow: log ward_allow for each checked ward
        for (const ward of wardsToCheck) {
          logWardAllow(ward.id, toolName, `${action}_allowed`, repoRoot, input.session_id || '')
        }
        process.exit(0)
      }
    } catch (err) {
      // Parse error -> fail closed
      console.error(`Poltergeist ward could not verify this call: Failed to parse stdin. Fix .poltergeist/wards.json or run \`poltergeist init\`.`)
      process.exit(2)
    }
  })

  process.stdin.resume()
}

/**
 * Derive operation type from tool name
 */
function deriveOp(toolName: string): 'read' | 'write' | 'shell' | 'other' {
  if (toolName === 'read_file' || toolName === 'glob_search' || toolName === 'grep_search' || toolName === 'file_search') {
    return 'read'
  }
  if (toolName === 'fs_write' || toolName === 'fs_append' || toolName === 'str_replace' || toolName === 'delete_file') {
    return 'write'
  }
  if (toolName === 'execute_bash') {
    return 'shell'
  }
  return 'other'
}

/**
 * Log ward_block event to .poltergeist/events.jsonl
 */
function logWardBlock(
  wardId: string, 
  wardName: string,
  toolName: string,
  wardedPath: string, 
  repoRoot: string,
  sessionId: string
): void {
  // Skip logging during self-tests (bug fix: self-test pollution)
  if (process.env.POLTERGEIST_SELFTEST === '1') {
    return
  }
  
  const eventsPath = join(repoRoot, '.poltergeist', 'events.jsonl')
  
  const ts = Date.now()
  const op = deriveOp(toolName)
  
  // Privacy: log ward ID and name only, not the command text
  const event = {
    v: 1,
    seq: ts * 1000, // Use ts * 1000 as seq (line counter will be added by reader if needed)
    ts,
    source: 'hook' as const,
    session: sessionId,
    agent: { kind: 'main' as const },
    kind: 'ward_block' as const,
    tool: toolName,
    op,
    paths: [wardedPath],
    ok: false,
    detail: `ward:${wardId} ${wardName}`,
  }

  appendEvent(eventsPath, event)
}

/**
 * Log ward_allow event to .poltergeist/events.jsonl
 */
function logWardAllow(
  wardId: string,
  toolName: string,
  detail: string, 
  repoRoot: string,
  sessionId: string
): void {
  // Skip logging during self-tests (bug fix: self-test pollution)
  if (process.env.POLTERGEIST_SELFTEST === '1') {
    return
  }
  
  const eventsPath = join(repoRoot, '.poltergeist', 'events.jsonl')
  
  const ts = Date.now()
  const op = deriveOp(toolName)
  
  const event = {
    v: 1,
    seq: ts * 1000,
    ts,
    source: 'hook' as const,
    session: sessionId,
    agent: { kind: 'main' as const },
    kind: 'ward_allow' as const,
    tool: toolName,
    op,
    paths: [],
    ok: true,
    detail: `ward:${wardId} ${detail}`,
  }

  appendEvent(eventsPath, event)
}

/**
 * Append event to events.jsonl
 */
function appendEvent(path: string, event: Record<string, unknown>): void {
  try {
    const line = JSON.stringify(event) + '\n'
    const dir = dirname(path)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path, line, { flag: 'a' })
  } catch (err) {
    // Silent failure - just don't log if we can't write
  }
}

// Export for testing
export { tokenizeCommand, normalisePath, matchesWard, matchesBashWard, validateWardId, loadWards, findRepoRoot, isDestructiveCommand, isReadOnlyCommand, extractRedirectTarget }