/**
 * Poltergeist Medium MCP Server
 * 
 * stdio MCP server providing tools to query Poltergeist's activity log.
 * Never returns file contents - only paths, tool names, timestamps, and decision outcomes.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from "fs"
import { resolve } from "path"
import { readLogLine, type NormalisedEvent } from "@poltergeist/schema"
import { compileAllWards, selfTestWardHook, type Ward } from "@poltergeist/compiler"
import { randomBytes } from "crypto"

// Tool input schemas
const WhoTouchedSchema = z.object({
  path: z.string().describe("Repository-relative path to query"),
})

const SessionSummarySchema = z.object({
  session_id: z.string().describe("Session identifier to summarize"),
})

const ListBlocksSchema = z.object({
  session_id: z.string().optional().describe("Optional session ID filter"),
})

const AddWardSchema = z.object({
  name: z.string().describe("Human-readable ward name"),
  paths: z.array(z.string()).describe("Array of repo-relative directory paths to protect"),
})

// Wards file schema
const WardsFileSchema = z.object({
  version: z.literal(1),
  wards: z.array(z.object({
    id: z.string(),
    name: z.string(),
    paths: z.array(z.string()),
  })),
})

/**
 * Get the workspace root from POLTERGEIST_ROOT env var or process.cwd()
 */
function getWorkspaceRoot(): string {
  const root = process.env.POLTERGEIST_ROOT || process.cwd()
  
  // Validate root exists and has .poltergeist/
  if (!existsSync(root)) {
    throw new Error(`POLTERGEIST_ROOT does not exist: ${root}`)
  }
  
  const poltergeistDir = resolve(root, ".poltergeist")
  if (!existsSync(poltergeistDir)) {
    throw new Error(`No .poltergeist/ directory found in: ${root}. Run: npx poltergeist init`)
  }
  
  return root
}

/**
 * Read and parse the events.jsonl file
 * Returns empty array on error (never crashes)
 * Applies privacy whitelist (finding #11)
 */
function readEvents(): NormalisedEvent[] {
  const root = getWorkspaceRoot()
  const eventsPath = resolve(root, ".poltergeist", "events.jsonl")
  
  if (!existsSync(eventsPath)) {
    return []
  }
  
  try {
    const content = readFileSync(eventsPath, "utf-8")
    const lines = content.trim().split("\n").filter(l => l.length > 0)
    
    const events: NormalisedEvent[] = []
    for (let i = 0; i < lines.length; i++) {
      const event = readLogLine(lines[i], i)
      if (event) {
        // Apply privacy whitelist (finding #11)
        events.push(whitelistEvent(event))
      }
    }
    
    return events
  } catch {
    return []
  }
}

/**
 * Convert timestamp to ISO 8601 UTC string
 */
function toISOTime(ts: number): string {
  return new Date(ts).toISOString()
}

/**
 * Whitelist event fields for privacy (finding #9, #11)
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
  }
}

/**
 * Read the wards.json file
 * Throws for corrupted or missing version field (finding #5)
 */
function readWards(): Ward[] {
  const root = getWorkspaceRoot()
  const wardsPath = resolve(root, ".poltergeist", "wards.json")
  
  if (!existsSync(wardsPath)) {
    return []
  }
  
  try {
    const content = readFileSync(wardsPath, "utf-8")
    const parsed = JSON.parse(content)
    const validated = WardsFileSchema.parse(parsed)
    return validated.wards
  } catch (err) {
    // For corrupted wards.json, throw instead of returning []
    throw new Error(`Cannot read wards.json: ${err instanceof Error ? err.message : String(err)}. The file exists but is not valid. Fix it manually or restore from backup.`)
  }
}

// In-process mutex for ward operations (finding #5)
let wardsMutex = Promise.resolve()

function withWardsMutex<T>(fn: () => T | Promise<T>): Promise<T> {
  const result = wardsMutex.then(fn) as Promise<T>
  wardsMutex = result.catch(() => {}) as Promise<void> // Don't let errors block future operations
  return result
}

/**
 * Write the wards.json file atomically (finding #5)
 * On failure, restores the previous wards.json byte-for-byte
 */
async function writeWards(wards: Ward[]): Promise<void> {
  const root = getWorkspaceRoot()
  const poltergeistDir = resolve(root, ".poltergeist")
  const hooksDir = resolve(root, ".kiro", "hooks")
  
  // Ensure directories exist
  if (!existsSync(poltergeistDir)) {
    mkdirSync(poltergeistDir, { recursive: true })
  }
  if (!existsSync(hooksDir)) {
    mkdirSync(hooksDir, { recursive: true })
  }
  
  const wardsPath = resolve(root, ".poltergeist", "wards.json")
  const wardsTempPath = resolve(root, ".poltergeist", "wards.json.tmp")
  const wardsBackupPath = resolve(root, ".poltergeist", "wards.json.backup")
  const hookPath = resolve(root, ".kiro", "hooks", "poltergeist-wards.json")
  const hookTempPath = resolve(root, ".kiro", "hooks", "poltergeist-wards.json.tmp")
  
  // Back up the existing wards.json if it exists
  let hadBackup = false
  if (existsSync(wardsPath)) {
    try {
      const existingContent = readFileSync(wardsPath)
      writeFileSync(wardsBackupPath, existingContent)
      hadBackup = true
    } catch {
      // If we can't back up, proceed anyway
    }
  }
  
  // Compile hook file first (may throw)
  const hookFile = compileAllWards(wards)
  
  const data = {
    version: 1,
    wards,
  }
  
  try {
    // Write temp files
    writeFileSync(wardsTempPath, JSON.stringify(data, null, 2) + "\n", "utf-8")
    writeFileSync(hookTempPath, JSON.stringify(hookFile, null, 2) + "\n", "utf-8")
    
    // Write wards.json first so the ward binary can read it during self-test
    renameSync(wardsTempPath, wardsPath)
    
    // Self-test the hook before committing
    const testResult = await selfTestWardHook(hookTempPath, root, wards)
    if (!testResult.ok) {
      // Roll back: restore the previous wards.json from backup
      if (hadBackup && existsSync(wardsBackupPath)) {
        try {
          const backupContent = readFileSync(wardsBackupPath)
          writeFileSync(wardsPath, backupContent)
        } catch {
          // If we can't restore, at least try to delete the bad one
          try {
            unlinkSync(wardsPath)
          } catch {}
        }
      } else {
        // No backup, just delete the bad wards.json
        try {
          unlinkSync(wardsPath)
        } catch {}
      }
      
      // Clean up temp hook file
      try {
        unlinkSync(hookTempPath)
      } catch {}
      
      const failedWards = testResult.results.filter(r => !r.ok).map(r => r.wardId).join(", ")
      throw new Error(`Ward self-test failed for: ${failedWards}. Generated hook does not block. Previous wards.json restored.`)
    }
    
    // Atomic rename of hook file
    renameSync(hookTempPath, hookPath)
    
    // Clean up backup
    if (hadBackup && existsSync(wardsBackupPath)) {
      try {
        unlinkSync(wardsBackupPath)
      } catch {}
    }
  } catch (err) {
    // On any error, restore the backup if we have one
    if (hadBackup && existsSync(wardsBackupPath)) {
      try {
        const backupContent = readFileSync(wardsBackupPath)
        writeFileSync(wardsPath, backupContent)
      } catch {
        // Restore failed
      }
    }
    
    // Clean up temp files on error
    try {
      if (existsSync(wardsTempPath)) {
        unlinkSync(wardsTempPath)
      }
      if (existsSync(hookTempPath)) {
        unlinkSync(hookTempPath)
      }
    } catch {
      // Ignore cleanup errors
    }
    throw err
  }
}

/**
 * Validate and sanitize ward input (finding #12)
 */
function validateWardInput(name: string, paths: string[]): { valid: boolean; error?: string; sanitizedName?: string; sanitizedPaths?: string[] } {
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

    // Check for glob characters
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
 * Generate a ward ID with uniqueness check (finding #19)
 */
function generateWardId(name: string, existingWards: Ward[]): string {
  // Convert name to slug: lowercase, replace non-alphanumeric with hyphens
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30) // Leave room for suffix
  
  // Try up to 10 times to generate a unique ID
  for (let attempt = 0; attempt < 10; attempt++) {
    const suffix = randomBytes(2).toString("hex").slice(0, 4)
    const id = slug ? `${slug}-${suffix}` : suffix
    const finalId = id.slice(0, 40)
    
    // Check uniqueness
    if (!existingWards.some(w => w.id === finalId)) {
      return finalId
    }
  }
  
  // Fallback: use a pure random ID
  return `ward-${randomBytes(8).toString("hex")}`.slice(0, 40)
}

// Tool handler exports (for direct testing)

export async function whoTouched(args: z.infer<typeof WhoTouchedSchema>) {
  const events = readEvents()
  
  // Filter to events with read or write op that touch the target path
  const matches = events.filter(e => {
    if (!e.op || (e.op !== "read" && e.op !== "write")) {
      return false
    }
    return e.paths.includes(args.path)
  })
  
  // Return only safe fields: no file contents, with ISO time
  return {
    path: args.path,
    events: matches.map(e => ({
      ts: e.ts,
      time: toISOTime(e.ts),
      session: e.session,
      kind: e.kind,
      tool: e.tool,
      op: e.op,
      agent: e.agent,
      ok: e.ok,
      detail: e.detail,
    })),
  }
}

export async function sessionSummary(args: z.infer<typeof SessionSummarySchema>) {
  const events = readEvents()
  const sessionEvents = events.filter(e => e.session === args.session_id)
  
  // Collect unique agents
  const agentMap = new Map<string, { kind: string; id?: string; name?: string }>()
  for (const event of sessionEvents) {
    const key = event.agent.id || event.agent.name || "main"
    if (!agentMap.has(key)) {
      agentMap.set(key, {
        kind: event.agent.kind,
        id: event.agent.id,
        name: event.agent.name,
      })
    }
  }
  
  // Count files by operation type
  const fileCounts: Record<string, number> = {}
  for (const event of sessionEvents) {
    if (event.op) {
      fileCounts[event.op] = (fileCounts[event.op] || 0) + event.paths.length
    }
  }
  
  // Count events by kind (all kinds except ward_allow)
  const kindCounts: Record<string, number> = {}
  let totalEvents = 0
  for (const event of sessionEvents) {
    // Count all events except ward_allow
    if (event.kind !== "ward_allow") {
      kindCounts[event.kind] = (kindCounts[event.kind] || 0) + 1
      totalEvents++
    }
  }
  
  // Count ward blocks
  const blockCount = sessionEvents.filter(e => e.kind === "ward_block").length
  
  // Get session start/end timestamps
  const startTime = sessionEvents.length > 0 ? toISOTime(Math.min(...sessionEvents.map(e => e.ts))) : undefined
  const endTime = sessionEvents.length > 0 ? toISOTime(Math.max(...sessionEvents.map(e => e.ts))) : undefined
  
  return {
    session_id: args.session_id,
    agents: Array.from(agentMap.values()),
    fileCounts,
    blockCount,
    totalEvents,
    kindCounts,
    startTime,
    endTime,
  }
}

export async function listBlocks(args: z.infer<typeof ListBlocksSchema>) {
  const events = readEvents()
  
  let blocks = events.filter(e => e.kind === "ward_block")
  
  if (args.session_id) {
    blocks = blocks.filter(e => e.session === args.session_id)
  }
  
  // Return only safe fields with ISO time
  return {
    blocks: blocks.map(e => ({
      ts: e.ts,
      time: toISOTime(e.ts),
      session: e.session,
      agent: e.agent,
      paths: e.paths,
      detail: e.detail,
    })),
  }
}

export async function listWards() {
  const wards = readWards()
  return { wards }
}

export async function addWard(args: z.infer<typeof AddWardSchema>) {
  return withWardsMutex(async () => {
    // Validate and sanitize input (finding #12)
    const validation = validateWardInput(args.name, args.paths)
    if (!validation.valid) {
      throw new Error(validation.error)
    }
    
    // Read current wards
    const wards = readWards()
    
    // Generate new ward ID with uniqueness check (finding #19)
    const id = generateWardId(validation.sanitizedName!, wards)
    
    // Create new ward
    const newWard: Ward = {
      id,
      name: validation.sanitizedName!,
      paths: validation.sanitizedPaths!,
    }
    
    // Append to wards list
    wards.push(newWard)
    
    // Write atomically with self-test (finding #5)
    await writeWards(wards)
    
    return { wards }
  })
}

/**
 * Start the MCP server
 */
export async function main() {
  const server = new Server(
    {
      name: "poltergeist-medium",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  )

  // Register tool list handler
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [
        {
          name: "who_touched",
          description: "List all agents that read or wrote a specific file path",
          inputSchema: {
            type: "object",
            properties: {
              path: {
                type: "string",
                description: "Repository-relative path to query",
              },
            },
            required: ["path"],
          },
        },
        {
          name: "session_summary",
          description: "Get a summary of agent activity for a session. Returns agents, file operation counts, block count, total event count (excluding ward_allow), per-kind event counts, and session start/end times in ISO 8601 UTC.",
          inputSchema: {
            type: "object",
            properties: {
              session_id: {
                type: "string",
                description: "Session identifier to summarize",
              },
            },
            required: ["session_id"],
          },
        },
        {
          name: "list_blocks",
          description: "List all ward block events, optionally filtered by session",
          inputSchema: {
            type: "object",
            properties: {
              session_id: {
                type: "string",
                description: "Optional session ID filter",
              },
            },
          },
        },
        {
          name: "list_wards",
          description: "List all configured wards",
          inputSchema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "add_ward",
          description: "Create a new ward to protect specific paths",
          inputSchema: {
            type: "object",
            properties: {
              name: {
                type: "string",
                description: "Human-readable ward name",
              },
              paths: {
                type: "array",
                items: { type: "string" },
                description: "Array of repo-relative directory paths to protect",
              },
            },
            required: ["name", "paths"],
          },
        },
      ],
    }
  })

  // Register tool call handler
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params

    try {
      switch (name) {
        case "who_touched": {
          const validated = WhoTouchedSchema.parse(args)
          const result = await whoTouched(validated)
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          }
        }

        case "session_summary": {
          const validated = SessionSummarySchema.parse(args)
          const result = await sessionSummary(validated)
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          }
        }

        case "list_blocks": {
          const validated = ListBlocksSchema.parse(args)
          const result = await listBlocks(validated)
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          }
        }

        case "list_wards": {
          const result = await listWards()
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          }
        }

        case "add_ward": {
          const validated = AddWardSchema.parse(args)
          const result = await addWard(validated)
          return {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          }
        }

        default:
          return {
            content: [{ type: "text", text: `Unknown tool: ${name}` }],
            isError: true,
          }
      }
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      }
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}
