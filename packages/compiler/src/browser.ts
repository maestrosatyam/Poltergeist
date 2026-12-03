/**
 * Browser-safe ward compiler exports
 * 
 * Pure functions only - no Node.js dependencies.
 * Use this in browser contexts like the viewer.
 */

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
 * Produces a single HookFile combining all wards, one hook entry per ward.
 * The resulting file registers one PreToolUse hook per ward.
 */
export function compileAllWards(wards: Ward[], options?: CompileOptions): HookFile {
  // Validate all ward IDs first (fail fast)
  for (const ward of wards) {
    validateWardId(ward.id)
  }
  
  const hooks = wards.map(ward => ({
    name: ward.id,
    trigger: "PreToolUse",
    matcher: "^(fs_write|fs_append|str_replace|delete_file|execute_bash)$",
    action: {
      type: "command" as const,
      command: buildWardCommand(ward.id, options)
    }
  }))
  
  return {
    version: "v1",
    hooks
  }
}
