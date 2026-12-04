/**
 * Poltergeist Ward Package
 * 
 * Path matching functions and poltergeist-ward CLI.
 * Implements Requirement 6: Ward block/allow decisions for file write and shell command tools.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync } from 'fs'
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

// One-time pass structure
interface Pass {
  path: string  // exact repo-relative path
  expiresAt: number  // Unix epoch milliseconds
}

// Ward ID validation: ^[a-z0-9-]{1,40}$
const WARD_ID_PATTERN = /^[a-z0-9-]{1,40}$/

// Self-protection paths that are always warded (entire directories)
const SELF_PROTECTION_PATHS: string[] = [
  '.poltergeist/',
  '.kiro/',
  'node_modules/@poltergeist/'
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

  // Check if path is outside repo (starts with ..)
  if (normalized.startsWith('..')) {
    return null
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
 * Resolve symlinks using realpathSync on the deepest existing parent.
 * Returns repo-relative POSIX segments or null if outside repo.
 */
function resolveSymlinks(raw: string, cwd: string, repoRoot: string): string[] | null {
  // First normalize to get the path
  const cwdPosix = cwd.replace(/\\/g, '/')
  const repoRootPosix = repoRoot.replace(/\\/g, '/')
  
  let pathToResolve = raw.replace(/\\/g, '/')
  
  // Make absolute for realpathSync
  if (!pathToResolve.startsWith('/')) {
    pathToResolve = posix.resolve(cwdPosix, pathToResolve)
  }
  
  // Convert to platform-specific path for filesystem operations
  const platformPath = platform() === 'win32' ? pathToResolve.replace(/\//g, '\\') : pathToResolve
  
  // Find the deepest existing parent
  let deepestExisting = platformPath
  const pathComponents: string[] = []
  
  while (deepestExisting && !existsSync(deepestExisting)) {
    const parent = dirname(deepestExisting)
    if (parent === deepestExisting) {
      // Reached filesystem root without finding existing path
      deepestExisting = repoRoot
      break
    }
    pathComponents.unshift(deepestExisting.split(platform() === 'win32' ? '\\' : '/').pop()!)
    deepestExisting = parent
  }
  
  // Resolve symlinks on the deepest existing parent
  let resolvedPath: string
  try {
    resolvedPath = realpathSync(deepestExisting)
  } catch {
    // If realpathSync fails, use the original path
    resolvedPath = deepestExisting
  }
  
  // Convert back to POSIX
  resolvedPath = resolvedPath.replace(/\\/g, '/')
  
  // Append non-existing components
  if (pathComponents.length > 0) {
    resolvedPath = posix.join(resolvedPath, ...pathComponents)
  }
  
  // Make repo-relative
  try {
    const relative = posix.relative(repoRootPosix, resolvedPath)
    
    // Check if path is outside repo
    if (relative.startsWith('..')) {
      return null
    }
    
    // Split into segments
    const segments = relative.split('/').filter(s => s && s !== '.')
    return segments.length === 0 ? [] : segments
  } catch {
    return null
  }
}

/**
 * Segment-level prefix matching.
 * Returns true iff wardDir's segments equal the first len(wardDir) segments of filePath.
 * Returns false if filePath normalises to above repo root or null.
 * On case-insensitive filesystems (darwin, win32), compares case-insensitively.
 * Uses symlink resolution for file paths.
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

  // filePath normalisation with symlink resolution - relative to eventCwd
  const fileSegments = resolveSymlinks(filePath, cwd, repoRoot)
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
 * Split command into segments by control operators (;, &&, ||, |, \n)
 * Returns array of command segments, respecting quotes and escapes.
 */
function splitCommandSegments(command: string): string[] {
  const segments: string[] = []
  let current = ''
  let inSingleQuote = false
  let inDoubleQuote = false
  let escaped = false

  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    const nextChar = i + 1 < command.length ? command[i + 1] : ''

    // Handle escapes
    if (escaped) {
      current += char
      escaped = false
      continue
    }

    if (char === '\\' && !inSingleQuote) {
      current += char
      escaped = true
      continue
    }

    // Handle quotes
    if (inSingleQuote) {
      current += char
      if (char === "'") {
        inSingleQuote = false
      }
      continue
    }

    if (inDoubleQuote) {
      current += char
      if (char === '"') {
        inDoubleQuote = false
      }
      continue
    }

    if (char === "'") {
      current += char
      inSingleQuote = true
      continue
    }

    if (char === '"') {
      current += char
      inDoubleQuote = true
      continue
    }

    // Check for segment boundaries
    if (char === '\n' || char === ';') {
      if (current.trim().length > 0) {
        segments.push(current.trim())
      }
      current = ''
      continue
    }

    if (char === '&' && nextChar === '&') {
      if (current.trim().length > 0) {
        segments.push(current.trim())
      }
      current = ''
      i++ // Skip next &
      continue
    }

    if (char === '|' && nextChar === '|') {
      if (current.trim().length > 0) {
        segments.push(current.trim())
      }
      current = ''
      i++ // Skip next |
      continue
    }

    if (char === '|' && nextChar !== '|') {
      // Check if this is part of a >| clobber redirect
      const prevChar = i > 0 ? command[i - 1] : ''
      if (prevChar === '>') {
        // This is >| clobber redirect, don't split here
        current += char
        continue
      }
      
      // Otherwise it's a pipe operator, split here
      if (current.trim().length > 0) {
        segments.push(current.trim())
      }
      current = ''
      continue
    }

    current += char
  }

  if (current.trim().length > 0) {
    segments.push(current.trim())
  }

  return segments
}

/**
 * Track cd commands in a segment and return the effective CWD.
 * Handles: cd path, cd "path", cd 'path', cd -P path
 */
function trackCdInSegment(segment: string, initialCwd: string, _repoRoot: string): string {
  const tokens = tokenizeCommand(segment)
  
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === 'cd' && i + 1 < tokens.length) {
      let targetDir = tokens[i + 1]
      
      // Skip flags
      let targetIndex = i + 1
      while (targetIndex < tokens.length && tokens[targetIndex].startsWith('-')) {
        targetIndex++
      }
      
      if (targetIndex < tokens.length) {
        targetDir = tokens[targetIndex]
        
        // Resolve target directory
        const cwdPosix = initialCwd.replace(/\\/g, '/')
        
        if (targetDir.startsWith('/')) {
          initialCwd = targetDir
        } else {
          initialCwd = posix.resolve(cwdPosix, targetDir)
        }
      }
    }
  }
  
  return initialCwd
}

/**
 * Extract all redirect targets from a command segment.
 * Handles: >, >>, >|, 1>, 2>, 1>>, 2>>
 * Returns array of redirect target paths.
 */
function extractAllRedirectTargets(command: string): string[] {
  const targets: string[] = []
  
  let inSingleQuote = false
  let inDoubleQuote = false
  let escaped = false
  const redirectIndices: number[] = []
  
  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    const nextChar = i + 1 < command.length ? command[i + 1] : ''
    const prevChar = i > 0 ? command[i - 1] : ''
    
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
      let startIndex = i + 1
      
      // Handle >> (append)
      if (nextChar === '>') {
        startIndex = i + 2
        i++ // Skip next >
      }
      // Handle >| (clobber)
      else if (nextChar === '|') {
        startIndex = i + 2
        i++ // Skip next |
      }
      // Handle 1>, 2> (numbered redirects)
      else if (prevChar >= '0' && prevChar <= '9') {
        // The startIndex is already i + 1
      }
      
      redirectIndices.push(startIndex)
    }
  }
  
  // Extract targets after each redirect
  for (const startIndex of redirectIndices) {
    let index = startIndex
    
    // Skip whitespace after redirect operator
    while (index < command.length && /\s/.test(command[index])) {
      index++
    }
    
    // Extract until next whitespace or operator
    let target = ''
    let targetEscaped = false
    let targetInSingleQuote = false
    let targetInDoubleQuote = false
    
    for (let i = index; i < command.length; i++) {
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
      
      // Stop at whitespace or operators (but not | which could be part of >|)
      if (/\s/.test(char) || char === ';' || char === '&') {
        break
      }
      
      // For | check if it's followed by another | (||) or is a standalone pipe
      if (char === '|') {
        const nextNextChar = i + 1 < command.length ? command[i + 1] : ''
        if (nextNextChar === '|') {
          break  // || operator
        }
        // Standalone | is a pipe, also break
        break
      }
      
      target += char
    }
    
    if (target.trim().length > 0) {
      targets.push(target.trim())
    }
  }
  
  return targets
}

/**
 * Extract paths from glued options.
 * Handles: of=path, if=path, -opath, -Opath, --output=path, --in-place=path
 */
function extractGluedOptionPaths(tokens: string[]): string[] {
  const paths: string[] = []
  
  for (const token of tokens) {
    // Check of=path, if=path patterns
    if (token.startsWith('of=') || token.startsWith('if=')) {
      paths.push(token.substring(3))
      continue
    }
    
    // Check -opath, -Opath patterns
    if ((token.startsWith('-o') || token.startsWith('-O')) && token.length > 2) {
      paths.push(token.substring(2))
      continue
    }
    
    // Check --output=path, --in-place=path patterns
    if (token.startsWith('--') && token.includes('=')) {
      const parts = token.split('=')
      if (parts.length === 2 && 
          (parts[0] === '--output' || parts[0] === '--in-place' || 
           parts[0] === '--file' || parts[0] === '--log')) {
        paths.push(parts[1])
      }
    }
  }
  
  return paths
}

/**
 * Check if command is a Git repo-wide rewrite operation.
 * Detects: 
 *   - git checkout . / git checkout (no path)
 *   - git restore . / git restore (no path)
 *   - git stash / git stash -u (no path or ".")
 *   - git rm -r . / git rm -r (no path) / git rm (affecting .)
 *   - git mv . / git mv (affecting .)
 *   - git reset --hard
 *   - git clean -fdx
 */
function isGitRepoWideRewrite(tokens: string[]): boolean {
  if (tokens.length < 2 || tokens[0] !== 'git') {
    return false
  }
  
  const subcmd = tokens[1]
  
  // git checkout . (with or without --)
  if (subcmd === 'checkout') {
    if (tokens.includes('.')) {
      return true
    }
  }
  
  // git restore . / git restore (no path argument)
  if (subcmd === 'restore') {
    if (tokens.includes('.')) {
      return true
    }
    // git restore with no path argument => repo-wide
    // Check if there's any path argument after flags
    let hasPathArg = false
    for (let i = 2; i < tokens.length; i++) {
      if (!tokens[i].startsWith('-')) {
        hasPathArg = true
        break
      }
    }
    if (!hasPathArg) {
      return true
    }
  }
  
  // git stash / git stash -u (always affects working tree)
  if (subcmd === 'stash') {
    // git stash without 'list', 'show', 'drop', 'pop', 'clear', 'branch', 'apply' subcommands
    // is a push (default), which affects the entire working tree
    if (tokens.length === 2) {
      return true  // Just "git stash"
    }
    // Check if next token is a read-only subcommand
    const readOnlyStashSubcmds = ['list', 'show', 'drop', 'clear', 'branch']
    if (tokens.length >= 3 && readOnlyStashSubcmds.includes(tokens[2])) {
      return false  // These subcommands don't affect working tree
    }
    // git stash with flags (like -u, -a, --include-untracked)
    // or git stash push is repo-wide
    return true
  }
  
  // git rm -r . / git rm -r (no path) / git rm .
  if (subcmd === 'rm') {
    if (tokens.includes('.')) {
      return true
    }
    // Check if no path argument (repo-wide rm)
    let hasPathArg = false
    for (let i = 2; i < tokens.length; i++) {
      if (!tokens[i].startsWith('-')) {
        hasPathArg = true
        break
      }
    }
    if (!hasPathArg) {
      return true
    }
  }
  
  // git mv . <dest> / git mv <src> . (affects .)
  if (subcmd === 'mv') {
    if (tokens.includes('.')) {
      return true
    }
  }
  
  // git reset --hard
  if (subcmd === 'reset' && tokens.includes('--hard')) {
    return true
  }
  
  // git clean with -d, -f, -x in any combination
  if (subcmd === 'clean') {
    const hasD = tokens.some(t => t.includes('d'))
    const hasF = tokens.some(t => t.includes('f'))
    const hasX = tokens.some(t => t.includes('x'))
    
    if ((hasD || hasF || hasX)) {
      return true
    }
  }
  
  return false
}

/**
 * Check if find command has destructive actions.
 * Detects: -delete, -exec, -execdir, -ok, -fprint
 */
function findHasDestructiveActions(tokens: string[]): boolean {
  if (tokens.length === 0 || tokens[0] !== 'find') {
    return false
  }
  
  for (const token of tokens) {
    if (['-delete', '-exec', '-execdir', '-ok', '-fprint'].includes(token)) {
      return true
    }
  }
  
  return false
}

/**
 * Check if token is path-like.
 * Returns true if token contains '/' OR matches first segment of any ward directory.
 */
function isPathLikeToken(token: string, wardDirs: string[]): boolean {
  // Contains slash
  if (token.includes('/')) {
    return true
  }
  
  // Matches first segment of any ward
  for (const wardDir of wardDirs) {
    const firstSegment = wardDir.split('/')[0]
    if (token === firstSegment) {
      return true
    }
  }
  
  return false
}

/**
 * Check if command verb is a known write command.
 * For npm/yarn, checks the subcommand to determine if it writes.
 */
function isKnownWriteCommand(verb: string, tokens?: string[]): boolean {
  const alwaysWriteCommands = [
    'rm', 'rmdir', 'mv', 'cp', 'dd', 'tee', 'shred', 'truncate',
    'touch', 'mkdir', 'ln', 'chmod', 'chown',
    'perl', 'python', 'ruby', 'node', 'curl', 'wget', 'git', 'find'
  ]
  
  if (alwaysWriteCommands.includes(verb)) {
    return true
  }
  
  // npm/yarn only write for certain subcommands
  if ((verb === 'npm' || verb === 'yarn') && tokens && tokens.length >= 2) {
    const subcmd = tokens[1]
    const writeSubcommands = ['install', 'uninstall', 'remove', 'add', 'ci', 'update', 'upgrade']
    return writeSubcommands.includes(subcmd)
  }
  
  return false
}

/**
 * Shell command ward matching with comprehensive bypass protection.
 * Splits command into segments, tracks cd, checks each segment independently.
 * Now also handles shell wrappers and variable substitution.
 */
function matchesBashWard(
  wardDirs: string[], 
  command: string, 
  repoRoot: string, 
  eventCwd?: string
): { matched: boolean; wardedPath: string | null } {
  const initialCwd = eventCwd !== undefined ? eventCwd : repoRoot
  
  // Do the recursive check for wrappers and variables on the full command
  // This catches cases like: bash -c "echo > infra/a", python3 -c "open('infra/a','w')"
  const recursiveResult = recursivelyCheckCommandForWardedPaths(
    command,
    wardDirs,
    SELF_PROTECTION_PATHS,
    repoRoot,
    initialCwd
  )
  
  if (recursiveResult.matched) {
    return recursiveResult
  }
  
  // Then do the existing checks (non-wrapper analysis)
  const segments = splitCommandSegments(command)
  let currentCwd = initialCwd
  
  for (const segment of segments) {
    // Track cd commands in this segment
    const segmentCwd = trackCdInSegment(segment, currentCwd, repoRoot)
    
    // Tokenize segment for analysis
    const tokens = tokenizeCommand(segment)
    
    // Check if Git repo-wide rewrite
    if (isGitRepoWideRewrite(tokens)) {
      // Check if any ward directory is affected
      for (const wardDir of wardDirs) {
        return { matched: true, wardedPath: wardDir }
      }
    }
    
    // Check all redirect targets in this segment
    const redirectTargets = extractAllRedirectTargets(segment)
    for (const target of redirectTargets) {
      for (const wardDir of wardDirs) {
        if (matchesWard(wardDir, target, repoRoot, segmentCwd)) {
          return { matched: true, wardedPath: wardDir }
        }
      }
    }
    
    // Check glued option paths
    const gluedPaths = extractGluedOptionPaths(tokens)
    for (const path of gluedPaths) {
      for (const wardDir of wardDirs) {
        if (matchesWard(wardDir, path, repoRoot, segmentCwd)) {
          return { matched: true, wardedPath: wardDir }
        }
      }
    }
    
    // Check if segment is read-only (after checking redirects)
    if (isReadOnlyCommand(segment)) {
      currentCwd = segmentCwd
      continue
    }
    
    if (tokens.length === 0) {
      currentCwd = segmentCwd
      continue
    }
    
    const verb = tokens[0]
    
    // For known write commands, check all tokens
    // For unknown commands, only check path-like tokens
    const isKnownWrite = isKnownWriteCommand(verb, tokens)
    
    // Check find destructive actions
    if (verb === 'find' && !findHasDestructiveActions(tokens)) {
      currentCwd = segmentCwd
      continue
    }
    
    // Check all tokens (but filter based on whether it's a known write command)
    for (const token of tokens) {
      // Skip the verb itself
      if (token === verb) {
        continue
      }
      
      // For known write commands, check everything that looks remotely path-like
      // For unknown commands, only check obvious paths
      const shouldCheck = isKnownWrite || isPathLikeToken(token, wardDirs)
      
      if (shouldCheck) {
        for (const wardDir of wardDirs) {
          if (matchesWard(wardDir, token, repoRoot, segmentCwd)) {
            return { matched: true, wardedPath: wardDir }
          }
        }
      }
    }
    
    currentCwd = segmentCwd
  }
  
  return { matched: false, wardedPath: null }
}

/**
 * Check if a command is read-only (no writes to filesystem)
 * 
 * This classification is used by both user wards and self-protection to allow
 * read-only operations on warded paths while blocking destructive ones.
 * 
 * Note: Commands with output redirects to actual files (not /dev/null, /dev/stdout, etc.) are NOT read-only.
 */
function isReadOnlyCommand(command: string): boolean {
  // Check for output redirects first, but allow redirects to /dev/*
  const redirectTargets = extractAllRedirectTargets(command)
  const hasRealFileRedirect = redirectTargets.some(target => {
    // /dev/null, /dev/stdout, /dev/stderr are safe
    if (target.startsWith('/dev/')) {
      return false
    }
    return true
  })
  
  if (hasRealFileRedirect) {
    return false
  }
  
  const tokens = tokenizeCommand(command)
  if (tokens.length === 0) {
    return true  // Empty command is safe
  }
  
  const verb = tokens[0]
  
  // Simple read-only verbs
  const readOnlyVerbs = [
    'ls', 'cat', 'head', 'tail', 'less', 'more',
    'grep', 'rg', 'ag', 'ack',
    'wc', 'stat', 'file',
    'echo', 'printf',
    'diff', 'cmp',
    'sort', 'uniq', 'cut', 'tr', 'paste'
  ]
  if (readOnlyVerbs.includes(verb)) {
    return true
  }
  
  // sed is read-only UNLESS it has -i or --in-place
  if (verb === 'sed') {
    // Check for -i flag (can be -i or -i.bak or --in-place or --in-place=.bak)
    const hasInPlace = tokens.some(t => 
      t === '-i' || 
      t.startsWith('-i') || 
      t === '--in-place' || 
      t.startsWith('--in-place=')
    )
    
    if (hasInPlace) {
      return false
    }
    
    // Check for 'w' command in sed script (writes to a file)
    // This is a heuristic: look for 'w filename' in the tokens
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.includes('w ') || token.match(/w\s+\S/)) {
        return false
      }
    }
    
    return true
  }
  
  // awk is read-only UNLESS its program redirects output into a path
  // Output redirects from shell are already checked above
  if (verb === 'awk') {
    // awk programs can write with: print ... > "file", print ... >> "file"
    // Check the full command for these patterns inside the awk program
    // Look for > followed by a path (not /dev/null or /dev/stdout or /dev/stderr)
    if (command.match(/>\s*["']?\S+["']?/) && !command.match(/>\s*["']?\/dev\/(null|stdout|stderr)["']?/)) {
      // Has a redirect in the awk program itself (but extractAllRedirectTargets might have caught it)
      // This is for internal awk redirects like: awk '{print > "file"}'
      // For now, treat as potentially writing
      return false
    }
    return true
  }
  
  // npm/yarn are read-only UNLESS they're install/uninstall commands
  if (verb === 'npm' || verb === 'yarn') {
    if (tokens.length < 2) {
      return true  // Just "npm" or "yarn" with no subcommand
    }
    const subcmd = tokens[1]
    // Block install/uninstall/add/remove
    const writeSubcommands = ['install', 'uninstall', 'remove', 'add', 'ci', 'update', 'upgrade']
    return !writeSubcommands.includes(subcmd)
  }
  
  // find without destructive actions is read-only
  if (verb === 'find') {
    return !findHasDestructiveActions(tokens)
  }
  
  // Git read-only subcommands
  if (verb === 'git' && tokens.length > 1) {
    const gitSubcmd = tokens[1]
    const readOnlyGitSubcommands = [
      'status', 'diff', 'log', 'show', 'ls-files', 
      'check-ignore', 'blame', 'rev-parse', 'describe',
      'grep', 'branch', 'tag', 'remote', 'config'
    ]
    
    if (!readOnlyGitSubcommands.includes(gitSubcmd)) {
      return false
    }
    
    // Check for --output flag which makes it a write operation
    if (tokens.some(t => t === '--output' || t.startsWith('--output='))) {
      return false
    }
    
    // git checkout with -- is NOT read-only (it's a rewrite operation)
    if (gitSubcmd === 'checkout' && tokens.includes('--')) {
      return false
    }
    
    return true
  }
  
  // Scripting languages with -c or -e flags run arbitrary code, not read-only
  // With -m (module), python3 -m json.tool is read-only (it's a JSON formatter)
  // Without -c/-e/-m, they're running files, treat as read-only unless output flags present
  const scriptingLanguages = ['python', 'python3', 'node', 'ruby', 'perl']
  if (scriptingLanguages.includes(verb)) {
    // If using -c or -e, the script can do anything (file writes), not read-only
    if (tokens.includes('-c') || tokens.includes('-e')) {
      return false
    }
    
    // If there are flags that suggest file writing, not read-only
    const writeFlags = ['-o', '-O', '--output', '--out']
    if (tokens.some(t => writeFlags.includes(t) || writeFlags.some(f => t.startsWith(f + '=')))) {
      return false
    }
    return true
  }
  
  // npm/yarn are generally not read-only
  if (verb === 'npm' || verb === 'yarn') {
    // Only read-only if it's a query command
    if (tokens.length > 1) {
      const subcmd = tokens[1]
      const readOnlySubcommands = ['list', 'ls', 'view', 'show', 'info', 'search']
      return readOnlySubcommands.includes(subcmd)
    }
    return false
  }
  
  // kiro-cli commands are mostly read-only except for specific write operations
  if (verb === 'kiro-cli' || verb === 'kiro') {
    // Most kiro-cli commands don't write to the workspace
    // The ones that do are caught by other checks (e.g., execute_bash for scripted changes)
    return true
  }
  
  return false
}

/**
 * Extract redirect target from command (>, >>)
 * This function parses the command string to find redirect operators,
 * skipping escaped and quoted operators.
 * 
 * @deprecated Use extractAllRedirectTargets instead
 */
function extractRedirectTarget(command: string): string | null {
  const targets = extractAllRedirectTargets(command)
  return targets.length > 0 ? targets[0] : null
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
    // Path outside repo
    return null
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
 * Load passes from .poltergeist/passes.json
 * Returns empty array if file doesn't exist or is corrupt
 */
function loadPasses(repoRoot: string): Pass[] {
  const passesPath = join(repoRoot, '.poltergeist', 'passes.json')
  
  if (!existsSync(passesPath)) {
    return []
  }
  
  try {
    const content = readFileSync(passesPath, 'utf8')
    const parsed = JSON.parse(content)
    
    if (!Array.isArray(parsed)) {
      return []
    }
    
    const now = Date.now()
    
    // Filter out expired passes
    const validPasses = parsed.filter((p: any) => {
      return typeof p.path === 'string' && 
             typeof p.expiresAt === 'number' && 
             p.expiresAt > now
    })
    
    return validPasses
  } catch {
    return []
  }
}

/**
 * Consume a pass for the given path
 * Returns true if a valid pass was found and consumed
 */
function consumePass(repoRoot: string, targetPath: string): boolean {
  const passes = loadPasses(repoRoot)
  
  // Find matching pass
  const matchIndex = passes.findIndex(p => p.path === targetPath)
  
  if (matchIndex === -1) {
    return false
  }
  
  // Remove the pass
  passes.splice(matchIndex, 1)
  
  // Write back the passes file
  const passesPath = join(repoRoot, '.poltergeist', 'passes.json')
  try {
    writeFileSync(passesPath, JSON.stringify(passes, null, 2) + '\n', 'utf8')
    return true
  } catch {
    // If we can't write, don't consume the pass
    return false
  }
}

/**
 * Extract variable assignments from command line tokens
 * Returns map of variable name to value
 * Handles: VAR=value, export VAR=value, VAR='value', VAR="value"
 */
function extractVariableAssignments(tokens: string[]): Map<string, string> {
  const vars = new Map<string, string>()
  
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    
    // Skip 'export' keyword
    if (token === 'export') {
      continue
    }
    
    // Check for VAR=value pattern
    if (token.includes('=')) {
      const eqIndex = token.indexOf('=')
      const varName = token.substring(0, eqIndex)
      let varValue = token.substring(eqIndex + 1)
      
      // Remove quotes if present
      if ((varValue.startsWith('"') && varValue.endsWith('"')) ||
          (varValue.startsWith("'") && varValue.endsWith("'"))) {
        varValue = varValue.slice(1, -1)
      }
      
      vars.set(varName, varValue)
    }
  }
  
  return vars
}

/**
 * Substitute variables in a string
 * Handles: $VAR and ${VAR}
 */
function substituteVariables(str: string, vars: Map<string, string>): string {
  let result = str
  
  // Substitute ${VAR} first
  result = result.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, varName) => {
    return vars.get(varName) || match
  })
  
  // Substitute $VAR (but not if followed by another alphanumeric to avoid partial matches)
  result = result.replace(/\$([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_])/g, (match, varName) => {
    return vars.get(varName) || match
  })
  
  return result
}

/**
 * Check if interpreter is reading from stdin (heredoc or pipe)
 * Returns true if the command is: python3 - or python3 (no script file, fed by pipe/heredoc)
 */
function isInterpreterStdin(tokens: string[], fullCommand: string): boolean {
  if (tokens.length === 0) return false
  
  const verb = tokens[0]
  
  // Check if this is an interpreter
  const interpreters = ['python', 'python3', 'node', 'perl', 'ruby']
  const isInterpreter = interpreters.some(interp => verb === interp || verb.startsWith('python'))
  
  if (!isInterpreter) return false
  
  // Check for explicit stdin argument: python3 -
  if (tokens.includes('-')) {
    // Make sure the '-' is not part of a flag like -c or -e
    for (let i = 1; i < tokens.length; i++) {
      if (tokens[i] === '-') {
        // Check if previous token was a flag that takes an argument
        if (i > 0 && ['-c', '-e'].includes(tokens[i - 1])) {
          continue  // This '-' is an argument to -c/-e, not stdin
        }
        return true
      }
    }
  }
  
  // Check for heredoc pattern: python3 <<EOF or python3 <<"EOF"
  if (fullCommand.includes('<<')) {
    // Tokenize may have split this, check the full command
    const hasHeredoc = /<<\s*['"]?[A-Z_]+['"]?\s/.test(fullCommand)
    if (hasHeredoc) {
      // Check that there's no explicit script file argument
      let hasScriptFile = false
      for (let i = 1; i < tokens.length; i++) {
        const token = tokens[i]
        // Skip flags
        if (token.startsWith('-')) {
          // Skip flag and its argument if it takes one
          if (['-c', '-e', '-m'].includes(token) && i + 1 < tokens.length) {
            i++  // Skip next token (flag argument)
          }
          continue
        }
        // If we find a non-flag token, it's likely a script file
        // But check if it's actually a file path (not a heredoc delimiter)
        if (!token.match(/^[A-Z_]+$/)) {
          hasScriptFile = true
          break
        }
      }
      
      if (!hasScriptFile) {
        return true
      }
    }
  }
  
  // Check for pipe pattern: echo 'code' | python3
  // This is harder to detect from a single segment, but we can check if there's no script file
  // and no -c/-e flag
  const hasInlineCode = tokens.includes('-c') || tokens.includes('-e')
  if (!hasInlineCode) {
    // Check if there's a script file argument
    let hasScriptFile = false
    for (let i = 1; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.startsWith('-')) {
        // Skip flags
        if (['-m', '-O', '-W'].includes(token) && i + 1 < tokens.length) {
          i++  // Skip next token (flag argument)
        }
        continue
      }
      // Non-flag, non-stdin token = script file
      hasScriptFile = true
      break
    }
    
    // If no script file and the command appears in a pipeline context, it's reading from stdin
    // We can't detect pipes perfectly from tokenization, but if there's no script file,
    // assume it might be reading from stdin
    if (!hasScriptFile) {
      return true
    }
  }
  
  return false
}

/**
 * Extract heredoc body from a command
 * Returns the heredoc content if found, or the full command if no heredoc
 */
function extractHeredocBody(command: string): string | null {
  // Pattern: <<EOF\nbody\nEOF or <<"EOF"\nbody\nEOF or <<'EOF'\nbody\nEOF
  const heredocMatch = command.match(/<<\s*['"]?([A-Z_]+)['"]?\s*\n([\s\S]*?)\n\1/)
  
  if (heredocMatch) {
    return heredocMatch[2]  // Return the body between delimiters
  }
  
  return null
}

/**
 * Extract piped input to an interpreter
 * Returns the piped content if found, or null
 */
function extractPipedInput(command: string): string | null {
  // Check if this segment is in a pipeline
  // For "echo 'code' | python3", we need to look at the previous segment
  // But in our segment splitting, pipes split segments, so we can't see the previous part
  
  // However, in recursivelyCheckCommandForWardedPaths, we can check the full command
  // before splitting into segments
  
  // For now, extract the echo argument if present before a pipe
  // Handle both single quotes and double quotes (with escaped quotes inside)
  const singleQuotePattern = /echo\s+['"]([^'"]+)['"]\s*\|\s*(python3?|python\d+\.\d+|node|perl|ruby)/
  const match = command.match(singleQuotePattern)
  
  if (match) {
    return match[1]  // Return the echo'd content
  }
  
  // Handle double-quoted strings with escaped quotes: echo "open(\"infra/a\",\"w\")" | python3
  // This is trickier because we need to handle backslash escapes
  const doubleQuotePattern = /echo\s+"([^"\\]*(\\.[^"\\]*)*)"\s*\|\s*(python3?|python\d+\.\d+|node|perl|ruby)/
  const doubleQuoteMatch = command.match(doubleQuotePattern)
  
  if (doubleQuoteMatch) {
    return doubleQuoteMatch[1]  // Return the echo'd content (with escapes)
  }
  
  return null
}

/**
 * Check if a token is a shell wrapper command
 * Returns the wrapper type if matched, null otherwise
 */
function detectWrapper(tokens: string[], fullCommand: string): { type: 'shell' | 'interpreter' | 'stdin' | null, argIndex: number, stdinContent?: string } | null {
  if (tokens.length < 2) {
    // Check for interpreter stdin with single token (e.g., bare "python3" in a pipe)
    if (tokens.length === 1 && isInterpreterStdin(tokens, fullCommand)) {
      const heredoc = extractHeredocBody(fullCommand)
      const piped = extractPipedInput(fullCommand)
      return { type: 'stdin', argIndex: -1, stdinContent: heredoc || piped || '' }
    }
    return null
  }
  
  const verb = tokens[0]
  
  // Check for interpreter reading from stdin first
  if (isInterpreterStdin(tokens, fullCommand)) {
    const heredoc = extractHeredocBody(fullCommand)
    const piped = extractPipedInput(fullCommand)
    return { type: 'stdin', argIndex: -1, stdinContent: heredoc || piped || '' }
  }
  
  // Shell wrappers: bash -c, sh -c, zsh -c, dash -c, ksh -c, eval, source, .
  if (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(verb)) {
    // Look for -c flag
    for (let i = 1; i < tokens.length; i++) {
      if (tokens[i] === '-c' && i + 1 < tokens.length) {
        return { type: 'shell', argIndex: i + 1 }
      }
    }
  }
  
  if (verb === 'eval' && tokens.length >= 2) {
    return { type: 'shell', argIndex: 1 }
  }
  
  if ((verb === 'source' || verb === '.') && tokens.length >= 2) {
    // For source and ., the script might contain shell commands
    // But we can't easily analyze file contents, so treat as shell
    return { type: 'shell', argIndex: 1 }
  }
  
  // Interpreter wrappers: python* -c, node -e, perl -e, ruby -e
  if (verb.startsWith('python') && tokens.includes('-c')) {
    const cIndex = tokens.indexOf('-c')
    if (cIndex + 1 < tokens.length) {
      return { type: 'interpreter', argIndex: cIndex + 1 }
    }
  }
  
  if (verb === 'node' && tokens.includes('-e')) {
    const eIndex = tokens.indexOf('-e')
    if (eIndex + 1 < tokens.length) {
      return { type: 'interpreter', argIndex: eIndex + 1 }
    }
  }
  
  if ((verb === 'perl' || verb === 'ruby') && (tokens.includes('-e') || tokens.includes('-c'))) {
    const flagIndex = tokens.indexOf('-e') !== -1 ? tokens.indexOf('-e') : tokens.indexOf('-c')
    if (flagIndex !== -1 && flagIndex + 1 < tokens.length) {
      return { type: 'interpreter', argIndex: flagIndex + 1 }
    }
  }
  
  // Terminal/pseudo-terminal wrappers: script, expect, unbuffer, socat
  if (['script', 'expect', 'unbuffer'].includes(verb)) {
    // These can wrap shell commands, look for -c or command patterns
    // script -qec "command"
    if (verb === 'script' && tokens.includes('-c')) {
      // -c is part of flags, actual command might be elsewhere
      // Look for the command after all flags
      for (let i = 1; i < tokens.length; i++) {
        if (!tokens[i].startsWith('-') && i > 1) {
          return { type: 'shell', argIndex: i }
        }
      }
    }
    
    // expect -c "spawn command"
    if (verb === 'expect' && tokens.includes('-c') && tokens.indexOf('-c') + 1 < tokens.length) {
      return { type: 'interpreter', argIndex: tokens.indexOf('-c') + 1 }
    }
    
    // unbuffer command [args]
    if (verb === 'unbuffer' && tokens.length >= 2) {
      return { type: 'shell', argIndex: 1 }
    }
  }
  
  // xargs: command is after the input
  if (verb === 'xargs' && tokens.length >= 2) {
    // xargs takes a command to run, the actual path comes from stdin (piped input)
    // We need to check the command it's running and look at the whole pipeline
    // For now, treat xargs as a potential wrapper that runs the command
    // The actual path check will happen in the pipeline analysis
    return null  // Let the pipeline analysis handle it
  }
  
  // env: VAR=value env VAR=value command
  if (verb === 'env') {
    // Skip all VAR=value assignments to find the actual command
    for (let i = 1; i < tokens.length; i++) {
      if (!tokens[i].includes('=') && !tokens[i].startsWith('-')) {
        // This is the command, check if it's a wrapper
        const restTokens = tokens.slice(i)
        const wrapper = detectWrapper(restTokens, fullCommand)
        if (wrapper) {
          return { type: wrapper.type, argIndex: i + wrapper.argIndex, stdinContent: wrapper.stdinContent }
        }
        break
      }
    }
  }
  
  return null
}

/**
 * Check if interpreter code mentions warded paths, self-protection paths, or 'allow'
 * This is a simple heuristic: if the code string contains the path or 'allow', block it
 * Used for stdin-based interpreters (heredoc, pipe, bare -)
 */
function interpreterCodeMentionsProtectedPaths(
  code: string,
  wardDirs: string[],
  selfProtectionPaths: string[]
): boolean {
  // Remove shell quoting and backslash escapes to get the actual program text
  let cleanCode = code
  
  // Remove backslash escapes (but be careful not to break the string)
  cleanCode = cleanCode.replace(/\\(.)/g, '$1')
  
  // Remove single quotes
  cleanCode = cleanCode.replace(/'/g, '')
  
  // Remove double quotes
  cleanCode = cleanCode.replace(/"/g, '')
  
  // Check for 'allow' keyword (self-approval)
  if (cleanCode.includes('allow')) {
    // Only block if it's related to poltergeist
    if (cleanCode.includes('poltergeist') || cleanCode.includes('/api/') || cleanCode.includes('cli/dist')) {
      return true
    }
  }
  
  // Check if the code mentions any warded path
  for (const wardDir of wardDirs) {
    // Check if the ward path appears in the code
    // Handle both 'infra/a' and 'infra/'
    const wardPath = wardDir.endsWith('/') ? wardDir.slice(0, -1) : wardDir
    if (cleanCode.includes(wardPath)) {
      return true
    }
    
    // Also check with trailing slash
    if (cleanCode.includes(wardPath + '/')) {
      return true
    }
  }
  
  // Check if the code mentions any self-protection path
  for (const protPath of selfProtectionPaths) {
    const cleanProtPath = protPath.endsWith('/') ? protPath.slice(0, -1) : protPath
    if (cleanCode.includes(cleanProtPath)) {
      return true
    }
    
    if (cleanCode.includes(cleanProtPath + '/')) {
      return true
    }
  }
  
  return false
}

/**
 * Recursively check a command for warded paths, handling wrappers and variables
 * Returns true if a warded path is found anywhere in the command or its wrapped commands
 */
function recursivelyCheckCommandForWardedPaths(
  command: string,
  wardDirs: string[],
  selfProtectionPaths: string[],
  repoRoot: string,
  cwd: string,
  depth: number = 0
): { matched: boolean; wardedPath: string | null } {
  // Prevent infinite recursion
  if (depth > 5) {
    return { matched: false, wardedPath: null }
  }
  
  // Before splitting, check for interpreter stdin patterns (heredoc or pipe)
  // These patterns span multiple lines and would be broken by segment splitting
  
  // Check for heredoc to interpreter: python3 - <<EOF ... EOF or python3 <<EOF ... EOF
  const heredocPattern = /(python3?|python\d+\.\d+|node|perl|ruby)\s+(-\s+)?<<\s*['"]?([A-Z_]+)['"]?\s*\n([\s\S]*?)\n\3/
  const heredocMatch = command.match(heredocPattern)
  if (heredocMatch) {
    const heredocBody = heredocMatch[4]
    if (interpreterCodeMentionsProtectedPaths(heredocBody, wardDirs, selfProtectionPaths)) {
      return { matched: true, wardedPath: wardDirs.length > 0 ? wardDirs[0] : selfProtectionPaths[0] }
    }
  }
  
  // Check for pipe to interpreter: echo '...' | python3
  // The pipe splits segments, so check the full command before splitting
  // Handle both single quotes and double quotes (with escapes)
  const pipeToInterpreterPattern = /echo\s+['"](.+?)['"]\s*\|\s*(python3?|python\d+\.\d+|node|perl|ruby)(\s|$)/
  const pipeMatch = command.match(pipeToInterpreterPattern)
  if (pipeMatch) {
    const pipedCode = pipeMatch[1]
    if (interpreterCodeMentionsProtectedPaths(pipedCode, wardDirs, selfProtectionPaths)) {
      return { matched: true, wardedPath: wardDirs.length > 0 ? wardDirs[0] : selfProtectionPaths[0] }
    }
  }
  
  // Also check for double-quoted echo with escaped quotes
  const doubleQuotePattern = /echo\s+"([^"\\]*(\\.[^"\\]*)*)"\s*\|\s*(python3?|python\d+\.\d+|node|perl|ruby)(\s|$)/
  const doubleQuoteMatch = command.match(doubleQuotePattern)
  if (doubleQuoteMatch) {
    const pipedCode = doubleQuoteMatch[1]
    if (interpreterCodeMentionsProtectedPaths(pipedCode, wardDirs, selfProtectionPaths)) {
      return { matched: true, wardedPath: wardDirs.length > 0 ? wardDirs[0] : selfProtectionPaths[0] }
    }
  }
  
  // Special handling for xargs: check if the command contains a pipe with xargs
  // "echo infra/a | xargs rm" -> check the echo argument
  if (command.includes('|') && command.includes('xargs')) {
    // Split by pipe to analyze each part
    const pipeParts = command.split('|').map(p => p.trim())
    
    for (let i = 0; i < pipeParts.length; i++) {
      const part = pipeParts[i]
      const partTokens = tokenizeCommand(part)
      
      if (partTokens.length === 0) continue
      
      // Check if this part is xargs
      if (partTokens[0] === 'xargs' && i > 0) {
        // Check the previous part (the input to xargs)
        const prevPart = pipeParts[i - 1]
        const prevTokens = tokenizeCommand(prevPart)
        
        // Check if any token in the previous part mentions a warded path
        for (const token of prevTokens) {
          for (const wardDir of wardDirs) {
            if (matchesWard(wardDir, token, repoRoot, cwd)) {
              return { matched: true, wardedPath: wardDir }
            }
          }
          
          for (const protPath of selfProtectionPaths) {
            if (matchesWard(protPath, token, repoRoot, cwd)) {
              return { matched: true, wardedPath: protPath }
            }
          }
        }
      }
    }
  }
  
  const segments = splitCommandSegments(command)
  let vars = new Map<string, string>()
  let currentCwd = cwd
  
  for (const segment of segments) {
    // Skip read-only segments entirely
    if (isReadOnlyCommand(segment)) {
      currentCwd = trackCdInSegment(segment, currentCwd, repoRoot)
      continue
    }
    
    currentCwd = trackCdInSegment(segment, currentCwd, repoRoot)
    const tokens = tokenizeCommand(segment)
    
    if (tokens.length === 0) continue
    
    // Extract variable assignments from this segment
    const segmentVars = extractVariableAssignments(tokens)
    for (const [key, value] of segmentVars) {
      vars.set(key, value)
    }
    
    // Substitute variables in the segment
    const substitutedSegment = substituteVariables(segment, vars)
    const substitutedTokens = tokenizeCommand(substitutedSegment)
    
    // Check if this segment is a wrapper
    const wrapper = detectWrapper(substitutedTokens, segment)
    
    if (wrapper) {
      if (wrapper.type === 'stdin') {
        // Interpreter reading from stdin (heredoc or pipe)
        const stdinContent = wrapper.stdinContent || ''
        
        // Check if the stdin content mentions protected paths
        if (interpreterCodeMentionsProtectedPaths(stdinContent, wardDirs, selfProtectionPaths)) {
          return { matched: true, wardedPath: wardDirs.length > 0 ? wardDirs[0] : selfProtectionPaths[0] }
        }
      } else if (wrapper.argIndex >= 0) {
        const innerCommand = substitutedTokens[wrapper.argIndex]
        
        if (wrapper.type === 'shell') {
          // Recursively analyze the shell command
          const innerResult = recursivelyCheckCommandForWardedPaths(
            innerCommand,
            wardDirs,
            selfProtectionPaths,
            repoRoot,
            currentCwd,
            depth + 1
          )
          
          if (innerResult.matched) {
            return innerResult
          }
        } else if (wrapper.type === 'interpreter') {
          // For interpreter code, check if it mentions protected paths
          if (interpreterCodeMentionsProtectedPaths(innerCommand, wardDirs, selfProtectionPaths)) {
            return { matched: true, wardedPath: wardDirs.length > 0 ? wardDirs[0] : selfProtectionPaths[0] }
          }
        }
      }
    } else {
      // Not a wrapper, check the segment normally
      // Check redirects
      const redirectTargets = extractAllRedirectTargets(substitutedSegment)
      for (const target of redirectTargets) {
        const substitutedTarget = substituteVariables(target, vars)
        
        for (const wardDir of wardDirs) {
          if (matchesWard(wardDir, substitutedTarget, repoRoot, currentCwd)) {
            return { matched: true, wardedPath: wardDir }
          }
        }
        
        for (const protPath of selfProtectionPaths) {
          if (matchesWard(protPath, substitutedTarget, repoRoot, currentCwd)) {
            return { matched: true, wardedPath: protPath }
          }
        }
      }
      
      // Check glued paths
      const gluedPaths = extractGluedOptionPaths(substitutedTokens)
      for (const path of gluedPaths) {
        const substitutedPath = substituteVariables(path, vars)
        
        for (const wardDir of wardDirs) {
          if (matchesWard(wardDir, substitutedPath, repoRoot, currentCwd)) {
            return { matched: true, wardedPath: wardDir }
          }
        }
        
        for (const protPath of selfProtectionPaths) {
          if (matchesWard(protPath, substitutedPath, repoRoot, currentCwd)) {
            return { matched: true, wardedPath: protPath }
          }
        }
      }
      
      // Check all tokens (with variable substitution)
      const verb = substitutedTokens[0]
      const isKnownWrite = isKnownWriteCommand(verb, substitutedTokens)
      
      for (const token of substitutedTokens) {
        if (token === verb) continue
        
        const substitutedToken = substituteVariables(token, vars)
        const shouldCheck = isKnownWrite || isPathLikeToken(substitutedToken, wardDirs)
        
        if (shouldCheck) {
          for (const wardDir of wardDirs) {
            if (matchesWard(wardDir, substitutedToken, repoRoot, currentCwd)) {
              return { matched: true, wardedPath: wardDir }
            }
          }
          
          for (const protPath of selfProtectionPaths) {
            if (matchesWard(protPath, substitutedToken, repoRoot, currentCwd)) {
              return { matched: true, wardedPath: protPath }
            }
          }
        }
      }
    }
  }
  
  return { matched: false, wardedPath: null }
}

/**
 * Check if a shell command is trying to approve itself
 * Blocks: poltergeist allow, npx poltergeist allow, node .../cli/dist/index.js allow, curl /api/allow
 * Also recursively checks inside wrapper commands (bash -c, sh -c, python -c, etc.)
 */
function isSelfApprovalAttempt(command: string): boolean {
  // First check if the command text contains self-approval patterns anywhere
  // This catches patterns even inside wrappers and interpreter code
  const lowerCommand = command.toLowerCase()
  
  // Block if command contains "poltergeist allow" or "api/allow"
  if (lowerCommand.includes('poltergeist') && lowerCommand.includes('allow')) {
    return true
  }
  
  if (lowerCommand.includes('/api/allow')) {
    return true
  }
  
  // Also block if it contains the CLI path pattern with allow
  if (lowerCommand.includes('cli/dist/index.js') && lowerCommand.includes('allow')) {
    return true
  }
  if (lowerCommand.includes('cli\\dist\\index.js') && lowerCommand.includes('allow')) {
    return true
  }
  
  // Block "ward rm" or "ward remove" in various forms
  if (lowerCommand.includes('poltergeist') && (lowerCommand.includes('ward') && (lowerCommand.includes(' rm') || lowerCommand.includes(' remove')))) {
    return true
  }
  
  // Block if it contains the CLI path pattern with ward rm
  if ((lowerCommand.includes('cli/dist/index.js') || lowerCommand.includes('cli\\dist\\index.js')) && 
      lowerCommand.includes('ward') && (lowerCommand.includes('rm') || lowerCommand.includes('remove'))) {
    return true
  }
  
  // Block DELETE /api/wards
  if (lowerCommand.includes('/api/wards') && (lowerCommand.includes('delete') || lowerCommand.includes('method') || lowerCommand.includes('curl') || lowerCommand.includes('fetch'))) {
    return true
  }
  
  return false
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
      
      // No wards.json file at all when ward hook is called -> fail closed (misconfiguration)
      // The ward hook should not be installed if wards are not configured
      if (wardsFile === null) {
        console.error('Poltergeist ward could not verify this call: .poltergeist/wards.json missing but ward hook is installed. Run `poltergeist init`.')
        process.exit(2)
      }

      // In --all mode, check all wards; in per-ward mode, check only the specified ward
      let wardsToCheck: Ward[]
      
      if (isAllMode) {
        // --all mode: check all configured wards
        wardsToCheck = wardsFile.wards || []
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
      
      // Create a pseudo-ward for self-protection (used when blocking on self-protection paths)
      const selfProtectionWard: Ward = { id: 'self-protection', name: 'Self-Protection', paths: [...SELF_PROTECTION_PATHS] }

      // ===== SELF-PROTECTION CHECKS (always enforced, even with zero user wards) =====
      
      // Check file write tools against self-protection
      if (['fs_write', 'fs_append', 'str_replace'].includes(toolName)) {
        if (!toolInput || typeof toolInput !== 'object') {
          blocked = true
          blockedWardedPath = '<invalid_input>'
          blockedWard = selfProtectionWard
          action = toolName
        } else {
          const path = (toolInput as Record<string, unknown>).path || (toolInput as Record<string, unknown>).file_path
          if (typeof path === 'string') {
            action = toolName
            if (isSelfProtectionPath(path, repoRoot, eventCwd)) {
              blocked = true
              blockedWardedPath = path
              blockedWard = selfProtectionWard
            }
          }
        }
      }
      
      // Check delete_file against self-protection
      else if (toolName === 'delete_file') {
        if (toolInput && typeof toolInput === 'object') {
          const path = (toolInput as Record<string, unknown>).path
          if (typeof path === 'string') {
            action = toolName
            
            if (isSelfProtectionPath(path, repoRoot, eventCwd)) {
              blocked = true
              blockedWardedPath = path
              blockedWard = selfProtectionWard
            }
            
            // Check if deleting ancestor of self-protection path
            if (!blocked) {
              const ancestorSelfProtect = deletesWardedAncestor(path, SELF_PROTECTION_PATHS, repoRoot, eventCwd)
              if (ancestorSelfProtect) {
                blocked = true
                blockedWardedPath = ancestorSelfProtect
                blockedWard = selfProtectionWard
              }
            }
          }
        }
      }
      
      // Check execute_bash against self-protection
      else if (toolName === 'execute_bash') {
        if (toolInput && typeof toolInput === 'object') {
          const command = (toolInput as Record<string, unknown>).command
          const bashCwd = (toolInput as Record<string, unknown>).cwd
          
          if (typeof command === 'string') {
            action = 'execute_bash'
            
            let effectiveCwd = eventCwd
            if (typeof bashCwd === 'string') {
              effectiveCwd = posix.resolve(repoRoot.replace(/\\/g, '/'), bashCwd.replace(/\\/g, '/'))
            }
            
            // Comprehensive self-protection: check every token of every non-read-only segment
            const segments = splitCommandSegments(command)
            
            for (const segment of segments) {
              // Skip read-only commands entirely
              if (isReadOnlyCommand(segment)) {
                effectiveCwd = trackCdInSegment(segment, effectiveCwd, repoRoot)
                continue
              }
              
              const segmentCwd = trackCdInSegment(segment, effectiveCwd, repoRoot)
              const tokens = tokenizeCommand(segment)
              
              // 0. Block poltergeist init (rewrites hook files)
              // Check for: npx poltergeist init, node .../cli/dist/index.js init, poltergeist init
              // Also check inside wrappers: bash -c "poltergeist init"
              if (tokens.length >= 2) {
                const isPoltergeistInit = 
                  (tokens[0] === 'npx' && tokens[1] === 'poltergeist' && tokens.includes('init')) ||
                  (tokens[0] === 'node' && tokens.some(t => t.includes('/cli/dist/index.js') || t.includes('\\cli\\dist\\index.js')) && tokens.includes('init')) ||
                  (tokens[0] === 'poltergeist' && tokens.includes('init'))
                
                if (isPoltergeistInit) {
                  blocked = true
                  blockedWardedPath = '.kiro/hooks/'
                  blockedWard = selfProtectionWard
                  break
                }
              }
              
              if (blocked) break
              
              // 1. Check all redirect targets
              const redirectTargets = extractAllRedirectTargets(segment)
              for (const target of redirectTargets) {
                if (isSelfProtectionPath(target, repoRoot, segmentCwd)) {
                  blocked = true
                  blockedWardedPath = target
                  blockedWard = selfProtectionWard
                  break
                }
              }
              
              if (blocked) break
              
              // 2. Check all glued option paths
              const gluedPaths = extractGluedOptionPaths(tokens)
              for (const gluedPath of gluedPaths) {
                if (isSelfProtectionPath(gluedPath, repoRoot, segmentCwd)) {
                  blocked = true
                  blockedWardedPath = gluedPath
                  blockedWard = selfProtectionWard
                  break
                }
              }
              
              if (blocked) break
              
              // 3. Check git checkout with -- (rewrite operation)
              if (isGitRepoWideRewrite(tokens)) {
                for (const protPath of SELF_PROTECTION_PATHS) {
                  if (matchesWard(protPath, '.', repoRoot, segmentCwd)) {
                    blocked = true
                    blockedWardedPath = protPath
                    blockedWard = selfProtectionWard
                    break
                  }
                }
              }
              
              if (blocked) break
              
              // 4. Special case: npm/yarn/pnpm uninstall @poltergeist/*
              // This is a write to node_modules/@poltergeist/
              if (tokens.length >= 3 && ['npm', 'pnpm', 'yarn'].includes(tokens[0])) {
                const subcmd = tokens[1]
                const uninstallSubcommands = ['uninstall', 'remove', 'rm', 'un']
                
                if (uninstallSubcommands.includes(subcmd)) {
                  // Check if any argument starts with @poltergeist/
                  for (let i = 2; i < tokens.length; i++) {
                    const arg = tokens[i]
                    if (arg.startsWith('@poltergeist/')) {
                      // This is an uninstall of a poltergeist package
                      // Treat as a write to node_modules/@poltergeist/
                      const targetPath = `node_modules/@poltergeist/${arg.substring('@poltergeist/'.length)}`
                      if (isSelfProtectionPath(targetPath, repoRoot, segmentCwd)) {
                        blocked = true
                        blockedWardedPath = targetPath
                        blockedWard = selfProtectionWard
                        break
                      }
                    }
                  }
                }
              }
              
              if (blocked) break
              
              // 5. Check command-specific argument patterns against self-protection paths
              // Only for commands that actually operate on files
              const verb = tokens[0]
              
              // cp, mv: check all non-flag arguments (source and dest)
              if (['cp', 'mv'].includes(verb)) {
                for (let i = 1; i < tokens.length; i++) {
                  const token = tokens[i]
                  if (!token.startsWith('-')) {
                    if (isSelfProtectionPath(token, repoRoot, segmentCwd)) {
                      blocked = true
                      blockedWardedPath = token
                      blockedWard = selfProtectionWard
                      break
                    }
                  }
                }
              }
              
              if (blocked) break
              
              // tee: first non-flag argument is output file
              if (verb === 'tee') {
                for (let i = 1; i < tokens.length; i++) {
                  const token = tokens[i]
                  if (!token.startsWith('-') && !token.startsWith('<')) {
                    if (isSelfProtectionPath(token, repoRoot, segmentCwd)) {
                      blocked = true
                      blockedWardedPath = token
                      blockedWard = selfProtectionWard
                      break
                    }
                    break  // Only check first non-flag arg for tee
                  }
                }
              }
              
              if (blocked) break
              
              // git checkout with --: check paths after --
              if (verb === 'git' && tokens.length >= 2 && tokens[1] === 'checkout' && tokens.includes('--')) {
                const dashDashIndex = tokens.indexOf('--')
                for (let i = dashDashIndex + 1; i < tokens.length; i++) {
                  const token = tokens[i]
                  if (isSelfProtectionPath(token, repoRoot, segmentCwd)) {
                    blocked = true
                    blockedWardedPath = token
                    blockedWard = selfProtectionWard
                    break
                  }
                }
              }
              
              if (blocked) break
              
              // git with --output: check the token after --output
              if (verb === 'git') {
                for (let i = 0; i < tokens.length - 1; i++) {
                  if (tokens[i] === '--output') {
                    const outputPath = tokens[i + 1]
                    if (isSelfProtectionPath(outputPath, repoRoot, segmentCwd)) {
                      blocked = true
                      blockedWardedPath = outputPath
                      blockedWard = selfProtectionWard
                      break
                    }
                  }
                }
              }
              
              if (blocked) break
              
              // For destructive commands (rm, rmdir, shred, truncate), check all path arguments
              if (isDestructiveCommand(segment)) {
                for (const token of tokens) {
                  // Skip flags
                  if (token.startsWith('-')) {
                    continue
                  }
                  
                  // Skip the verb itself
                  if (token === tokens[0]) {
                    continue
                  }
                  
                  // Check if token matches self-protection path
                  if (isSelfProtectionPath(token, repoRoot, segmentCwd)) {
                    blocked = true
                    blockedWardedPath = token
                    blockedWard = selfProtectionWard
                    break
                  }
                  
                  // Check if token is an ancestor of self-protection path
                  const ancestorSelfProtect = deletesWardedAncestor(token, SELF_PROTECTION_PATHS, repoRoot, segmentCwd)
                  if (ancestorSelfProtect) {
                    blocked = true
                    blockedWardedPath = ancestorSelfProtect
                    blockedWard = selfProtectionWard
                    break
                  }
                }
              }
              
              if (blocked) break
              
              effectiveCwd = segmentCwd
            }
          }
        }
      }
      
      // If blocked by self-protection, exit early
      if (blocked && blockedWard === selfProtectionWard) {
        let reason: string
        
        // Normalize blockedWardedPath to repo-relative before logging
        let pathToLog = blockedWardedPath || ''
        if (pathToLog && !pathToLog.startsWith('<')) {
          const normalizedSegments = normalisePath(pathToLog, eventCwd, repoRoot)
          if (normalizedSegments && normalizedSegments.length > 0) {
            pathToLog = normalizedSegments.join('/')
          } else if (normalizedSegments && normalizedSegments.length === 0) {
            pathToLog = '.'
          }
        }
        
        if (blockedWardedPath === '<self-approval-blocked>') {
          reason = `Blocked by ward '${blockedWard.name}': execute_bash is trying to approve itself. Only a human can approve.`
        } else {
          reason = `Blocked by ward '${blockedWard.name}': ${action} under ${pathToLog} is not allowed. Ask the user to approve this one write; they can run: npx poltergeist allow ${pathToLog}`
        }
        
        console.error(reason)
        logWardBlock(blockedWard.id, blockedWard.name, toolName, pathToLog, repoRoot, input.session_id || '')
        process.exit(2)
      }

      // ===== USER-DEFINED WARD CHECKS =====
      
      // If in --all mode with zero user wards, we've already done self-protection checks
      // and they passed, so allow the operation
      if (isAllMode && wardsToCheck.length === 0) {
        logWardAllow('all', toolName, 'no_user_wards', repoRoot, input.session_id || '')
        process.exit(0)
      }
      
      // Check all wards in the list
      for (const ward of wardsToCheck) {
        // Check file write tools
        if (['fs_write', 'fs_append', 'str_replace'].includes(toolName)) {
          // Block if tool_input is null or not an object
          if (!toolInput || typeof toolInput !== 'object') {
            blocked = true
            blockedWardedPath = '<invalid_input>'
            blockedWard = ward
            action = toolName
            break
          }
          
          // Try .path first, then .file_path
          const path = (toolInput as Record<string, unknown>).path || (toolInput as Record<string, unknown>).file_path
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
                // Check for a one-time pass before blocking
                const normalizedPath = normalisePath(path, eventCwd, repoRoot)
                const pathStr = normalizedPath ? normalizedPath.join('/') : path
                
                if (consumePass(repoRoot, pathStr)) {
                  // Pass consumed - allow this write and log it
                  logWardAllow(ward.id, toolName, `${action}_allowed_by_pass`, repoRoot, input.session_id || '')
                  process.exit(0)
                }
                
                blocked = true
                blockedWardedPath = pathStr  // Use normalized path, not wardDir
                blockedWard = ward
                break
              }
            }
            if (blocked) break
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
              
              // Block self-approval attempts
              if (isSelfApprovalAttempt(command)) {
                blocked = true
                blockedWardedPath = '<self-approval-blocked>'
                blockedWard = { id: 'self-protection', name: 'Self-Protection', paths: SELF_PROTECTION_PATHS }
                break
              }
              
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
              
              // ===== COMPREHENSIVE SELF-PROTECTION CHECKS =====
              
              // 1. Check all redirect targets from all segments
              const segments = splitCommandSegments(command)
              let segmentCwd = effectiveCwd
              
              for (const segment of segments) {
                segmentCwd = trackCdInSegment(segment, segmentCwd, repoRoot)
                
                const tokens = tokenizeCommand(segment)
                
                const redirectTargets = extractAllRedirectTargets(segment)
                for (const target of redirectTargets) {
                  if (isSelfProtectionPath(target, repoRoot, segmentCwd)) {
                    blocked = true
                    blockedWardedPath = target
                    blockedWard = ward
                    break
                  }
                }
                
                if (blocked) break
                
                // 2. Check all glued option paths
                const gluedPaths = extractGluedOptionPaths(tokens)
                for (const path of gluedPaths) {
                  if (isSelfProtectionPath(path, repoRoot, segmentCwd)) {
                    blocked = true
                    blockedWardedPath = path
                    blockedWard = ward
                    break
                  }
                }
                
                if (blocked) break
                
                // 3. Check all tokens in destructive commands
                if (isDestructiveCommand(segment)) {
                  const tokens = tokenizeCommand(segment)
                  for (const token of tokens) {
                    // Check if token matches a self-protection path
                    if (isSelfProtectionPath(token, repoRoot, segmentCwd)) {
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
                      segmentCwd
                    )
                    if (ancestorSelfProtect) {
                      blocked = true
                      blockedWardedPath = ancestorSelfProtect
                      blockedWard = ward
                      break
                    }
                  }
                  
                  if (blocked) break
                }
                
                // 4. Check Git repo-wide rewrites that affect self-protection paths
                if (isGitRepoWideRewrite(tokens)) {
                  // Check if any self-protection path is affected
                  for (const protectedPath of SELF_PROTECTION_PATHS) {
                    blocked = true
                    blockedWardedPath = protectedPath
                    blockedWard = ward
                    break
                  }
                }
                
                if (blocked) break
              }
              
              if (blocked) break
              
              // ===== END SELF-PROTECTION CHECKS =====
              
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
        // Build the block message with the approval command
        let reason: string
        
        // For self-approval attempts, don't suggest the approval command
        if (blockedWardedPath === '<self-approval-blocked>') {
          reason = `Blocked by ward '${blockedWard.name}': execute_bash is trying to approve itself. Only a human can approve.`
        } else {
          // For regular blocks, suggest the approval command
          const normalizedPath = blockedWardedPath && blockedWardedPath !== '<invalid_input>' 
            ? blockedWardedPath 
            : ''
          
          reason = `Blocked by ward '${blockedWard.name}': ${action} under ${normalizedPath} is not allowed. Ask the user to approve this one write; they can run: npx poltergeist allow ${normalizedPath}`
        }
        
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
  // Log repo-relative path from wardedPath parameter (don't convert to absolute)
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
export { 
  tokenizeCommand, 
  normalisePath, 
  matchesWard, 
  matchesBashWard, 
  validateWardId, 
  loadWards, 
  findRepoRoot, 
  isDestructiveCommand, 
  isReadOnlyCommand, 
  extractRedirectTarget,
  splitCommandSegments,
  extractAllRedirectTargets,
  extractGluedOptionPaths,
  resolveSymlinks
}