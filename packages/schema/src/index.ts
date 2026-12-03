/**
 * Poltergeist Schema Package
 * 
 * Exports the NormalisedEvent type and pure functions for parsing and attribution.
 * No I/O code - this is a pure TypeScript package.
 */

// Browser-compatible path utilities (POSIX-only)
const pathUtils = {
  resolve(...parts: string[]): string {
    let resolvedPath = ''
    let resolvedAbsolute = false

    for (let i = parts.length - 1; i >= -1 && !resolvedAbsolute; i--) {
      const path = i >= 0 ? parts[i] : '/'
      
      if (!path || path.length === 0) {
        continue
      }

      resolvedPath = path + '/' + resolvedPath
      resolvedAbsolute = path[0] === '/'
    }

    // Normalize the path
    resolvedPath = this.normalizeArray(
      resolvedPath.split('/').filter(p => p.length > 0),
      !resolvedAbsolute
    ).join('/')

    return (resolvedAbsolute ? '/' : '') + resolvedPath
  },

  relative(from: string, to: string): string {
    from = this.resolve(from).slice(1)
    to = this.resolve(to).slice(1)

    const fromParts = from.split('/')
    const toParts = to.split('/')

    const length = Math.min(fromParts.length, toParts.length)
    let samePartsLength = length
    for (let i = 0; i < length; i++) {
      if (fromParts[i] !== toParts[i]) {
        samePartsLength = i
        break
      }
    }

    let outputParts = []
    for (let i = samePartsLength; i < fromParts.length; i++) {
      outputParts.push('..')
    }

    outputParts = outputParts.concat(toParts.slice(samePartsLength))

    return outputParts.join('/')
  },

  normalizeArray(parts: string[], allowAboveRoot: boolean): string[] {
    const res: string[] = []
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]

      if (!p || p === '.') {
        continue
      }

      if (p === '..') {
        if (res.length > 0 && res[res.length - 1] !== '..') {
          res.pop()
        } else if (allowAboveRoot) {
          res.push('..')
        }
      } else {
        res.push(p)
      }
    }

    return res
  }
}

const posix = pathUtils

export type NormalisedEvent = {
  v: 1
  seq: number
  ts: number                // Unix epoch milliseconds
  source: "hook" | "acp"
  session: string
  agent: {
    kind: "main" | "subagent" | "unknown"
    id?: string
    name?: string
  }
  kind:
    | "session_start" | "prompt" | "tool_pre" | "tool_post"
    | "file_create" | "file_save" | "file_delete"
    | "subagent_stop" | "task_pre" | "task_post"
    | "ward_block" | "ward_allow" | "stop" | "session_end" | "unknown"
  tool?: string
  op?: "read" | "write" | "shell" | "subagent" | "other"
  paths: string[]           // repo-relative POSIX paths
  ok?: boolean
  detail?: string           // ≤ 300 characters
  raw_ref?: string
}

// Mapping from hook_event_name to kind (use Object.create(null) for safe lookup)
const KNOWN_HOOK_EVENTS: Record<string, NormalisedEvent["kind"]> = Object.create(null)
KNOWN_HOOK_EVENTS["SessionStart"] = "session_start"
KNOWN_HOOK_EVENTS["UserPromptSubmit"] = "prompt"
KNOWN_HOOK_EVENTS["PreToolUse"] = "tool_pre"
KNOWN_HOOK_EVENTS["PostToolUse"] = "tool_post"
KNOWN_HOOK_EVENTS["PostFileCreate"] = "file_create"
KNOWN_HOOK_EVENTS["PostFileSave"] = "file_save"
KNOWN_HOOK_EVENTS["PostFileDelete"] = "file_delete"
KNOWN_HOOK_EVENTS["SubagentStop"] = "subagent_stop"
KNOWN_HOOK_EVENTS["PreTaskExec"] = "task_pre"
KNOWN_HOOK_EVENTS["PostTaskExec"] = "task_post"
KNOWN_HOOK_EVENTS["Stop"] = "stop"
KNOWN_HOOK_EVENTS["SessionEnd"] = "session_end"

// Tool name to op mapping (use Object.create(null) for safe lookup)
const TOOL_OPS: Record<string, NormalisedEvent["op"]> = Object.create(null)
TOOL_OPS["read_file"] = "read"
TOOL_OPS["glob_search"] = "read"
TOOL_OPS["grep_search"] = "read"
TOOL_OPS["file_search"] = "read"
TOOL_OPS["fs_write"] = "write"
TOOL_OPS["fs_append"] = "write"
TOOL_OPS["str_replace"] = "write"
TOOL_OPS["delete_file"] = "write"
TOOL_OPS["execute_bash"] = "shell"
TOOL_OPS["invoke_sub_agent"] = "subagent"

/**
 * Safely convert any value to string, handling prototype pollution attacks
 */
function safeString(val: unknown): string {
  if (val === null || val === undefined) {
    return ''
  }
  if (typeof val === 'string') {
    return val
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val)
  }
  // For objects, use toString() but guard against malicious toString
  if (typeof val === 'object') {
    try {
      // Check if it has a malicious toString
      if (typeof val.toString === 'function' && val.toString !== Object.prototype.toString) {
        return String(val)
      }
      return String(val)
    } catch {
      return ''
    }
  }
  return ''
}

/**
 * Truncate string to max length
 */
function truncate(str: string | undefined, maxLen: number): string | undefined {
  if (str === undefined) return undefined
  return str.length > maxLen ? str.slice(0, maxLen) : str
}

/**
 * Parse raw input into a NormalisedEvent.
 * Total function - never throws for any input.
 */
export function parse(raw: unknown, opts?: { logPrompt?: boolean, cwd?: string, lineCounter?: number }): NormalisedEvent {
  const counter = opts?.lineCounter ?? 0
  
  // Determine timestamp: use existing ts, then _ts from bootstrap logger, then Date.now()
  let ts: number
  if (raw && typeof raw === 'object' && 'ts' in raw && typeof raw.ts === 'number') {
    ts = raw.ts
  } else if (raw && typeof raw === 'object' && '_ts' in raw && typeof raw._ts === 'number') {
    ts = raw._ts
  } else {
    ts = Date.now()
  }
  
  const seq = ts * 1000 + (counter % 1000)
  
  // Determine cwd: opts.cwd takes precedence, then event's cwd field
  let cwd = opts?.cwd ?? ''
  if (!cwd && raw && typeof raw === 'object' && 'cwd' in raw) {
    cwd = safeString(raw['cwd'])
  }

  // Handle non-object input
  if (raw === null || raw === undefined || typeof raw !== "object") {
    return {
      v: 1,
      seq,
      ts,
      source: "hook",
      session: "",
      agent: { kind: "unknown" },
      kind: "unknown",
      paths: [],
    }
  }

  const obj = raw as Record<string, unknown>
  
  // Extract hook_event_name safely
  let hookEventName: string | undefined
  if (Object.hasOwn(obj, 'hook_event_name') && typeof obj.hook_event_name === 'string') {
    hookEventName = obj.hook_event_name
  } else if (Object.hasOwn(obj, 'type') && typeof obj.type === 'string') {
    hookEventName = obj.type
  }

  // Determine kind
  let kind: NormalisedEvent["kind"] = "unknown"
  if (hookEventName && Object.hasOwn(KNOWN_HOOK_EVENTS, hookEventName)) {
    kind = KNOWN_HOOK_EVENTS[hookEventName]
  }

  // Determine op for tool events
  let op: NormalisedEvent["op"] | undefined
  if (kind === "tool_pre" || kind === "tool_post") {
    const toolName = Object.hasOwn(obj, 'tool_name') && typeof obj.tool_name === 'string' ? obj.tool_name : undefined
    if (toolName && Object.hasOwn(TOOL_OPS, toolName)) {
      op = TOOL_OPS[toolName]
    } else {
      op = "other"
    }
  }

  // Extract session_id safely
  let session = ''
  if (Object.hasOwn(obj, 'session_id') && typeof obj.session_id === 'string') {
    session = obj.session_id
  } else if (Object.hasOwn(obj, 'sessionId') && typeof obj.sessionId === 'string') {
    session = obj.sessionId
  }

  // Extract paths - drop sensitive fields, convert to repo-relative POSIX
  let paths: string[] = []
  if (Object.hasOwn(obj, 'paths') && Array.isArray(obj.paths)) {
    paths = obj.paths
      .filter((p): p is string => typeof p === "string")
      .map(p => makeRepoRelative(p, cwd))
  } else if (Object.hasOwn(obj, 'path') && typeof obj.path === 'string') {
    paths = [makeRepoRelative(obj.path, cwd)]
  } else if (Object.hasOwn(obj, 'file_path') && typeof obj.file_path === 'string') {
    paths = [makeRepoRelative(obj.file_path, cwd)]
  } else if (Object.hasOwn(obj, 'tool_input') && typeof obj.tool_input === 'object' && obj.tool_input !== null) {
    const toolInput = obj.tool_input as Record<string, unknown>
    if (Object.hasOwn(toolInput, 'path') && typeof toolInput.path === 'string') {
      paths = [makeRepoRelative(toolInput.path, cwd)]
    }
  }

  // Extract tool safely
  const tool = Object.hasOwn(obj, 'tool_name') && typeof obj.tool_name === 'string' ? obj.tool_name : undefined

  // Extract ok
  let ok: boolean | undefined
  if (Object.hasOwn(obj, 'ok') && typeof obj.ok === 'boolean') {
    ok = obj.ok
  } else if (Object.hasOwn(obj, 'tool_response') && typeof obj.tool_response === 'object' && obj.tool_response !== null) {
    const toolResponse = obj.tool_response as Record<string, unknown>
    if (Object.hasOwn(toolResponse, 'ok') && typeof toolResponse.ok === 'boolean') {
      ok = toolResponse.ok
    }
  }

  // Extract agent info (deep copy to avoid mutation)
  let agent: NormalisedEvent["agent"] = { kind: "main" }
  
  // Handle subagent info from SubagentStop
  if (kind === "subagent_stop") {
    if (Object.hasOwn(obj, 'agent_id') && typeof obj.agent_id === 'string') {
      agent.id = obj.agent_id
    }
    if (Object.hasOwn(obj, 'agent_name') && typeof obj.agent_name === 'string') {
      agent.name = obj.agent_name
    }
    agent.kind = "subagent"
  }
  
  // Handle _meta.kiro.agentSubtaskId from ACP stream
  if (Object.hasOwn(obj, '_meta') && typeof obj._meta === 'object' && obj._meta !== null) {
    const meta = obj._meta as Record<string, unknown>
    if (Object.hasOwn(meta, 'kiro') && typeof meta.kiro === 'object' && meta.kiro !== null) {
      const kiro = meta.kiro as Record<string, unknown>
      if (Object.hasOwn(kiro, 'agentSubtaskId') && typeof kiro.agentSubtaskId === 'string') {
        agent.id = kiro.agentSubtaskId
        agent.kind = "subagent"
      }
    }
  }

  // Extract detail - include prompt when logPrompt is enabled
  let detail: string | undefined
  if (Object.hasOwn(obj, 'detail') && typeof obj.detail === 'string') {
    detail = truncate(obj.detail, 300)
  } else if (opts?.logPrompt && Object.hasOwn(obj, 'prompt') && typeof obj.prompt === 'string') {
    // When prompt logging is enabled, store prompt as detail
    detail = truncate("prompt: " + obj.prompt, 300)
  }

  // Determine source
  const source: "hook" | "acp" = (Object.hasOwn(obj, '_meta') && typeof obj._meta === 'object' && obj._meta !== null && Object.hasOwn(obj._meta as Record<string, unknown>, 'kiro')) 
    ? "acp" 
    : "hook"

  return {
    v: 1,
    seq,
    ts,
    source,
    session,
    agent,
    kind,
    tool,
    op,
    paths,
    ok,
    detail,
  }
}

/**
 * Convert a path to be relative to the cwd (repo root).
 * Uses path.posix.relative and prefixes with '../' for paths outside cwd.
 * For paths without cwd, store absolute home paths as "<outside>/basename"
 */
function makeRepoRelative(raw: string, cwd: string): string {
  // Normalize backslashes to forward slashes
  const normalized = raw.replace(/\\/g, '/')
  
  if (!cwd) {
    // No cwd: check if path is absolute and contains home directory indicators
    if (normalized.startsWith('/') || normalized.startsWith('~')) {
      // Extract basename only
      const parts = normalized.split('/')
      const basename = parts[parts.length - 1]
      return `<outside>/${basename}`
    }
    return raw
  }
  
  const normalizedCwd = cwd.replace(/\\/g, '/')
  
  // Handle tilde paths - treat as absolute outside repo
  if (normalized.startsWith('~')) {
    const parts = normalized.split('/')
    const basename = parts[parts.length - 1]
    return `<outside>/${basename}`
  }
  
  // If raw is relative, resolve it against cwd first
  let absolutePath: string
  if (normalized.startsWith('/')) {
    absolutePath = normalized
  } else {
    absolutePath = posix.resolve(normalizedCwd, normalized)
  }
  
  // Check if path is outside the repo (starts with /)
  // Compare with normalizedCwd to see if it's outside
  const relative = posix.relative(normalizedCwd, absolutePath)
  
  // If the path escapes the repo (starts with ../ or is absolute), mark as outside
  if (relative.startsWith('..') || absolutePath.startsWith('/') && !absolutePath.startsWith(normalizedCwd)) {
    // Extract basename for privacy
    const parts = absolutePath.split('/')
    const basename = parts[parts.length - 1]
    return `<outside>/${basename}`
  }
  
  return relative
}

/**
 * Read and normalize a single log line.
 * Handles raw hook events, collector-normalized events, and ward events (with or without seq).
 * Returns a NormalisedEvent with a stable seq based on lineIndex.
 */
export function readLogLine(line: string, lineIndex: number): NormalisedEvent | null {
  try {
    const raw = JSON.parse(line)
    
    // If it has v===1, treat it as already normalized
    if (raw.v === 1 && typeof raw.ts === 'number') {
      // Always use lineIndex for stable seq (Finding #10)
      return {
        ...raw,
        seq: lineIndex,
      } as NormalisedEvent
    }
    
    // Raw hook event - parse it with the line counter
    const event = parse(raw, { lineCounter: lineIndex })
    return { ...event, seq: lineIndex }
  } catch {
    return null
  }
}

/**
 * Attribute sub-agent events.
 * Input must be sorted by (ts, seq).
 * Assigns agent.kind = "subagent" to events within a tool_pre(invoke_sub_agent)…subagent_stop bracket.
 * Overlapping brackets result in agent.kind = "unknown".
 */
export function attribute(events: NormalisedEvent[]): NormalisedEvent[] {
  if (events.length === 0) return []

  // Deep copy events to avoid mutating input
  const result: NormalisedEvent[] = events.map(e => ({
    ...e,
    agent: { ...e.agent }
  }))
  const overlappingIndices = new Set<number>()

  // First pass: detect overlapping invoke_sub_agent brackets
  let bracketStack: number[] = []
  for (let i = 0; i < result.length; i++) {
    const event = result[i]
    
    if (event.kind === "tool_pre" && event.tool === "invoke_sub_agent") {
      // If there's already a bracket open, this creates an overlap
      if (bracketStack.length > 0) {
        // Mark all indices from the previous bracket start up to now as overlapping
        for (const idx of bracketStack) {
          overlappingIndices.add(idx)
        }
        overlappingIndices.add(i)
      }
      bracketStack.push(i)
    }
    
    if (event.kind === "subagent_stop" && bracketStack.length > 0) {
      bracketStack.pop()
    }
  }

  // Second pass: apply attribution
  bracketStack = []
  for (let i = 0; i < result.length; i++) {
    const event = result[i]

    // Handle subagent_start (tool_pre for invoke_sub_agent)
    if (event.kind === "tool_pre" && event.tool === "invoke_sub_agent") {
      // If this is an overlapping bracket, mark everything as unknown
      if (overlappingIndices.has(i)) {
        event.agent.kind = "unknown"
      }
      bracketStack.push(i)
    }

    // Handle subagent_stop
    if (event.kind === "subagent_stop") {
      if (bracketStack.length > 0) {
        const startIdx = bracketStack[bracketStack.length - 1]
        const isOverlapping = overlappingIndices.has(startIdx)
        
        // Propagate agent info back to all events in the bracket
        if (event.agent.id) {
          for (let j = startIdx; j < i; j++) {
            result[j].agent.id = event.agent.id
          }
        }
        if (event.agent.name) {
          for (let j = startIdx; j < i; j++) {
            result[j].agent.name = event.agent.name
          }
        }
        
        // Mark events in bracket based on overlap status
        for (let j = startIdx; j < i; j++) {
          if (isOverlapping) {
            result[j].agent.kind = "unknown"
          } else if (result[j].agent.kind === "main") {
            result[j].agent.kind = "subagent"
          }
        }
        
        bracketStack.pop()
      } else {
        // No matching bracket - mark as unknown
        event.agent.kind = "unknown"
      }
    }

    // If inside a bracket, mark as subagent unless there's an overlap
    if (bracketStack.length > 0) {
      const currentBracketStart = bracketStack[bracketStack.length - 1]
      if (overlappingIndices.has(currentBracketStart)) {
        event.agent.kind = "unknown"
      } else if (event.agent.kind === "main") {
        event.agent.kind = "subagent"
      }
    }
  }

  return result
}