/**
 * Poltergeist Compiler Package
 * 
 * Pure functions to convert ward definitions into Kiro hook files.
 * No I/O code - this is a pure TypeScript package.
 */

import { spawn } from "child_process"
import { readFileSync } from "fs"

export interface Ward {
  id: string
  name: string
  paths: string[]  // repo-relative POSIX directory paths
}

export type HookFile = {
  version: "v1"
  hooks: Array<{
    name: string
    trigger: string
    matcher: string
    action: { type: "command"; command: string }
    timeout?: number
  }>
}

export interface CompileOptions {
  wardEntry?: string  // repo-relative path to ward bin (e.g., "node_modules/@poltergeist/ward/dist/bin.js")
}

/**
 * Ward ID regex: ^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$|^([a-z0-9])$
 * This ensures:
 * - 1-40 characters
 * - Only lowercase letters, digits, and hyphens
 * - Cannot start or end with hyphen
 */
const WARD_ID_REGEX = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/

/**
 * Ward entry path regex: ^[A-Za-z0-9_./@-]+$
 * No absolute paths, no .. segments
 */
const WARD_ENTRY_REGEX = /^[A-Za-z0-9_./@-]+$/

/**
 * Default ward entry path (repo-relative)
 */
const DEFAULT_WARD_ENTRY = "node_modules/@poltergeist/ward/dist/bin.js"

/**
 * Validate ward ID format
 */
function validateWardId(id: string): void {
  if (!WARD_ID_REGEX.test(id)) {
    throw new Error(`Invalid ward id: "${id}". Must match ^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$|^([a-z0-9])$`)
  }
}

/**
 * Validate ward entry path format
 */
function validateWardEntry(path: string): void {
  if (!WARD_ENTRY_REGEX.test(path)) {
    throw new Error(`Invalid ward entry path: "${path}". Must match ^[A-Za-z0-9_./@-]+$`)
  }
  if (path.startsWith('/')) {
    throw new Error(`Ward entry path must be repo-relative (no leading /): "${path}"`)
  }
  if (path.includes('..')) {
    throw new Error(`Ward entry path must not contain .. segments: "${path}"`)
  }
}

/**
 * Build the ward command with the given entry path and ward ID
 */
function buildWardCommand(wardId: string, options?: CompileOptions): string {
  const wardEntry = options?.wardEntry || DEFAULT_WARD_ENTRY
  if (options?.wardEntry) {
    validateWardEntry(wardEntry)
  }
  return `node ${wardEntry} ${wardId}`
}

/**
 * Produces a HookFile with one hook entry for the ward.
 * trigger: "PreToolUse"
 * matcher: "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$"
 * command: "node node_modules/@poltergeist/ward/dist/bin.js <ward.id>" (default)
 */
export function compileWard(ward: Ward, options?: CompileOptions): HookFile {
  validateWardId(ward.id)
  
  return {
    version: "v1",
    hooks: [{
      name: ward.id,
      trigger: "PreToolUse",
      matcher: "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$",
      action: {
        type: "command",
        command: buildWardCommand(ward.id, options)
      }
    }]
  }
}

/**
 * Produces a single HookFile with ONE hook entry that uses --all mode.
 * The resulting file registers ONE PreToolUse hook that checks all wards on every call.
 * This enables live haunting: a ward added mid-session will be evaluated immediately
 * because the ward reads wards.json on every invocation.
 */
export function compileAllWards(_wards: Ward[], options?: CompileOptions): HookFile {
  // No validation needed for ward IDs in --all mode since we don't encode them in the hook
  
  const wardEntry = options?.wardEntry || DEFAULT_WARD_ENTRY
  if (options?.wardEntry) {
    validateWardEntry(wardEntry)
  }
  
  // Single hook with --all flag
  return {
    version: "v1",
    hooks: [{
      name: "poltergeist-ward-all",
      trigger: "PreToolUse",
      matcher: "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$",
      action: {
        type: "command",
        command: `node ${wardEntry} --all`,
      },
      timeout: 10000,
    }]
  }
}

/**
 * Self-test a ward hook by spawning its command with a synthetic event.
 * For --all hooks, tests each ward by writing to its first path.
 * Returns ok=true only if all wards exit with code 2 (block).
 */
export async function selfTestWardHook(
  hookFile: string,
  repoRoot: string,
  wards: Ward[]
): Promise<{ ok: boolean; results: Array<{ wardId: string; exitCode: number | null; ok: boolean; error?: string }> }> {
  try {
    const content = readFileSync(hookFile, "utf-8")
    const parsed = JSON.parse(content) as HookFile
    
    if (parsed.version !== "v1" || !Array.isArray(parsed.hooks)) {
      return { ok: false, results: [] }
    }
    
    const results: Array<{ wardId: string; exitCode: number | null; ok: boolean; error?: string }> = []
    
    // Check if this is an --all hook (command ends with --all)
    const isAllHook = parsed.hooks.length === 1 && parsed.hooks[0].action.command.trim().endsWith('--all')
    
    if (isAllHook) {
      // --all mode: test each ward by writing to its first path
      const command = parsed.hooks[0].action.command
      const argv = command.split(/\s+/)
      
      if (argv.length < 3) {
        return { ok: false, results: [{ wardId: 'all', exitCode: null, ok: false, error: 'Invalid command format' }] }
      }
      
      for (const ward of wards) {
        if (ward.paths.length === 0) {
          results.push({ wardId: ward.id, exitCode: null, ok: false, error: 'Ward has no paths' })
          continue
        }
        
        const targetPath = ward.paths[0].endsWith('/') ? `${ward.paths[0]}test.txt` : ward.paths[0]
        const syntheticEvent = JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "fs_write",
          tool_input: { path: targetPath, text: "test" },
          session_id: "test-session",
          cwd: repoRoot
        })
        
        try {
          const exitCode = await new Promise<number | null>((resolve) => {
            const proc = spawn(argv[0], argv.slice(1), {
              cwd: repoRoot,
              stdio: ['pipe', 'pipe', 'pipe'],
              env: { ...process.env, POLTERGEIST_SELFTEST: '1' }
            })
            
            proc.stdin.write(syntheticEvent)
            proc.stdin.end()
            
            proc.on('close', (code) => {
              resolve(code)
            })
            
            proc.on('error', () => {
              resolve(null)
            })
            
            // Timeout after 5 seconds
            setTimeout(() => {
              proc.kill()
              resolve(null)
            }, 5000)
          })
          
          const ok = exitCode === 2
          results.push({ wardId: ward.id, exitCode, ok })
        } catch (err) {
          results.push({ wardId: ward.id, exitCode: null, ok: false, error: String(err) })
        }
      }
    } else {
      // Per-ward mode: test each hook
      for (const hook of parsed.hooks) {
        const wardId = hook.name
        const command = hook.action.command
        
        // Find the ward definition
        const ward = wards.find(w => w.id === wardId)
        if (!ward || ward.paths.length === 0) {
          results.push({ wardId, exitCode: null, ok: false, error: "Ward definition not found or has no paths" })
          continue
        }
        
        // Split command into argv (no shell)
        const argv = command.split(/\s+/)
        if (argv.length < 3) {
          results.push({ wardId, exitCode: null, ok: false, error: "Invalid command format" })
          continue
        }
        
        // Create synthetic PreToolUse fs_write event targeting the first path of that ward
        const targetPath = ward.paths[0].endsWith('/') ? `${ward.paths[0]}test.txt` : ward.paths[0]
        const syntheticEvent = JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "fs_write",
          tool_input: { path: targetPath, text: "test" },
          session_id: "test-session",
          cwd: repoRoot
        })
        
        try {
          const exitCode = await new Promise<number | null>((resolve) => {
            const proc = spawn(argv[0], argv.slice(1), {
              cwd: repoRoot,
              stdio: ['pipe', 'pipe', 'pipe'],
              env: { ...process.env, POLTERGEIST_SELFTEST: '1' }
            })
            
            proc.stdin.write(syntheticEvent)
            proc.stdin.end()
            
            proc.on('close', (code) => {
              resolve(code)
            })
            
            proc.on('error', () => {
              resolve(null)
            })
            
            // Timeout after 5 seconds
            setTimeout(() => {
              proc.kill()
              resolve(null)
            }, 5000)
          })
          
          const ok = exitCode === 2
          results.push({ wardId, exitCode, ok })
        } catch (err) {
          results.push({ wardId, exitCode: null, ok: false, error: String(err) })
        }
      }
    }
    
    const allOk = results.every(r => r.ok)
    return { ok: allOk, results }
  } catch (err) {
    return { ok: false, results: [] }
  }
}


