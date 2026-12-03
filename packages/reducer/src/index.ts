/**
 * Poltergeist Reducer Package
 * 
 * Pure functional layer for deriving visual state from normalised events.
 * No I/O code - this is a pure TypeScript package.
 */

import { NormalisedEvent } from '@poltergeist/schema'

// WriteRecord represents a file write operation
export interface WriteRecord {
  ts: number
  tool: string
  paths: string[]
  ok: boolean
}

// ReadRecord represents a file read operation
export interface ReadRecord {
  ts: number
  tool: string
  paths: string[]
}

// RoomState represents the state of a top-level folder (room)
export interface RoomState {
  path: string            // top-level repo-relative folder
  fileCount: number
  writes: WriteRecord[]
  reads: ReadRecord[]
  hasFailedShell: boolean
}

// GhostState represents an agent's state
export interface GhostState {
  id: string              // agent.id ?? agent.name ?? "main"
  name: string
  kind: "main" | "subagent" | "unknown"
  colour: string          // assigned deterministically by hashing id
  currentRoom: string | null
  active: boolean
  session: string         // which session this ghost belongs to
}

// BlockRecord represents a ward block event
export interface BlockRecord {
  ts: number
  wardName: string
  path: string
  agentId: string
  detail: string
}

// CandleRecord represents a task lifecycle event
export interface CandleRecord {
  ts: number
  taskId: string
  lit: boolean
}

// HouseState represents the complete visual state
export interface HouseState {
  rooms: Map<string, RoomState>   // key = top-level folder name
  ghosts: Map<string, GhostState> // key = agent.id ?? agent.name ?? "main"
  blocks: BlockRecord[]
  candles: CandleRecord[]
  lastSeq: number
}

// Initial state
export const initialState: HouseState = {
  rooms: new Map(),
  ghosts: new Map(),
  blocks: [],
  candles: [],
  lastSeq: 0,
}

/**
 * Generate a deterministic colour from a string (for ghost identification).
 * Uses golden ratio hash to distribute hues.
 */
export function computeGhostColour(id: string): string {
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash)
  }
  
  // Use golden ratio to distribute hues
  const goldenRatio = 0.618033988749895
  const hue = Math.abs(hash * goldenRatio % 1)
  
  // Convert to HSL string, excluding red (hue 0° ± 20°) and pure white
  // HSL uses degrees for hue (0-360), percentage for saturation and lightness
  const degrees = Math.floor(hue * 360)
  
  // Exclude red hues (0-20 and 340-360 degrees)
  let safeDegrees = degrees
  if (degrees < 20) {
    safeDegrees = 30
  } else if (degrees > 340) {
    safeDegrees = 330
  }
  
  return `hsl(${safeDegrees}, 70%, 60%)`
}

/**
 * Get the top-level folder from a repo-relative path
 */
function getTopLevelFolder(path: string): string {
  if (!path) return ''
  const segments = path.split('/')
  return segments[0] || ''
}

/**
 * Clone a state object with deep cloning of Maps
 */
function cloneState(state: HouseState): HouseState {
  return {
    rooms: new Map(state.rooms),
    ghosts: new Map(state.ghosts),
    blocks: [...state.blocks],
    candles: [...state.candles],
    lastSeq: state.lastSeq,
  }
}

/**
 * Pure state transition. Returns a new HouseState without mutating the input.
 * Unknown event kinds are ignored without throwing.
 * Ghosts are created on the first event of each (session, agent) pair.
 */
export function step(state: HouseState, event: NormalisedEvent): HouseState {
  // Skip unknown event kinds
  if (event.kind === 'unknown') {
    return state
  }

  // Clone state to avoid mutating input
  let newState = cloneState(state)
  
  // Update lastSeq
  if (event.seq > state.lastSeq) {
    newState.lastSeq = event.seq
  }

  // Ensure ghost exists for every event (create on first event of each session+agent)
  const key = event.agent.id ?? event.agent.name ?? event.session
  if (!newState.ghosts.has(key)) {
    const newGhost: GhostState = {
      id: event.agent.id ?? '',
      name: event.agent.name ?? (event.agent.id ? '' : event.session),
      kind: event.agent.kind,
      colour: computeGhostColour(key),
      currentRoom: null,
      active: true,
      session: event.session,
    }
    newState.ghosts.set(key, newGhost)
  }

  switch (event.kind) {
    case 'session_start': {
      // Set ghost active
      const currentGhost = newState.ghosts.get(key)
      if (currentGhost) {
        newState.ghosts.set(key, { ...currentGhost, active: true })
      }
      return newState
    }

    case 'tool_pre': {
      // Update ghost's current room based on first path
      if (event.paths.length > 0) {
        const topFolder = getTopLevelFolder(event.paths[0])
        const currentGhost = newState.ghosts.get(key)
        if (currentGhost) {
          newState.ghosts.set(key, { ...currentGhost, currentRoom: topFolder })
        }
      }
      return newState
    }

    case 'tool_post': {
      // For reads: update ghost room and append read record
      if (event.op === 'read' && event.paths.length > 0) {
        const topFolder = getTopLevelFolder(event.paths[0])
        const currentGhost = newState.ghosts.get(key)
        if (currentGhost) {
          newState.ghosts.set(key, { ...currentGhost, currentRoom: topFolder })
        }
        
        // Get or create room and add read record
        let room = newState.rooms.get(topFolder)
        const newRoom: RoomState = room
          ? {
              ...room,
              reads: [...room.reads, {
                ts: event.ts,
                tool: event.tool ?? 'unknown',
                paths: [...event.paths],
              }],
              fileCount: room.fileCount + 1,
            }
          : {
              path: topFolder,
              fileCount: 1,
              writes: [],
              reads: [{
                ts: event.ts,
                tool: event.tool ?? 'unknown',
                paths: [...event.paths],
              }],
              hasFailedShell: false,
            }
        newState.rooms.set(topFolder, newRoom)
      }
      
      // For writes (ok: true): append write record
      if (event.op === 'write' && event.ok === true && event.paths.length > 0) {
        for (const path of event.paths) {
          const topFolder = getTopLevelFolder(path)
          let room = newState.rooms.get(topFolder)
          const newRoom: RoomState = room
            ? {
                ...room,
                writes: [...room.writes, {
                  ts: event.ts,
                  tool: event.tool ?? 'unknown',
                  paths: [path],
                  ok: true,
                }],
                fileCount: room.fileCount + 1,
              }
            : {
                path: topFolder,
                fileCount: 1,
                writes: [{
                  ts: event.ts,
                  tool: event.tool ?? 'unknown',
                  paths: [path],
                  ok: true,
                }],
                reads: [],
                hasFailedShell: false,
              }
          newState.rooms.set(topFolder, newRoom)
        }
      }
      
      // For shells (ok: false): mark room as having failed shell
      if (event.op === 'shell' && event.ok === false) {
        if (event.paths.length > 0) {
          const topFolder = getTopLevelFolder(event.paths[0])
          let room = newState.rooms.get(topFolder)
          const newRoom: RoomState = room
            ? { ...room, hasFailedShell: true }
            : {
                path: topFolder,
                fileCount: 0,
                writes: [],
                reads: [],
                hasFailedShell: true,
              }
          newState.rooms.set(topFolder, newRoom)
        }
      }
      
      return newState
    }

    case 'task_pre': {
      // Add unlit candle record
      const taskId = event.detail ?? `task-${event.ts}`
      newState.candles.push({
        ts: event.ts,
        taskId,
        lit: false,
      })
      return newState
    }

    case 'task_post': {
      // Light matching candle
      const taskId = event.detail ?? `task-${event.ts}`
      const candleIndex = newState.candles.findIndex(c => c.taskId === taskId)
      if (candleIndex !== -1) {
        // Create new candles array with updated candle
        const newCandles = [...newState.candles]
        newCandles[candleIndex] = { ...newCandles[candleIndex], lit: true }
        return { ...newState, candles: newCandles }
      }
      return newState
    }

    case 'ward_block': {
      // Append block record
      const path = event.paths.length > 0 ? event.paths[0] : ''
      newState.blocks.push({
        ts: event.ts,
        wardName: event.detail ?? 'unknown',
        path,
        agentId: event.agent.id ?? event.session,
        detail: event.detail ?? '',
      })
      return newState
    }

    case 'file_delete': {
      // Mark file as deleted in room (tombstone)
      if (event.paths.length > 0) {
        for (const path of event.paths) {
          const topFolder = getTopLevelFolder(path)
          let room = newState.rooms.get(topFolder)
          const newRoom: RoomState = room
            ? {
                ...room,
                writes: [...room.writes, {
                  ts: event.ts,
                  tool: event.tool ?? 'unknown',
                  paths: [path],
                  ok: false, // ok: false indicates deletion
                }],
                fileCount: room.fileCount - 1,
              }
            : {
                path: topFolder,
                fileCount: -1,
                writes: [{
                  ts: event.ts,
                  tool: event.tool ?? 'unknown',
                  paths: [path],
                  ok: false,
                }],
                reads: [],
                hasFailedShell: false,
              }
          newState.rooms.set(topFolder, newRoom)
        }
      }
      return newState
    }

    case 'subagent_stop': {
      // Set ghost inactive (or create if doesn't exist)
      const key = event.agent.id ?? event.agent.name ?? event.session
      const currentGhost = newState.ghosts.get(key)
      const ghostToSet: GhostState = currentGhost
        ? { ...currentGhost, active: false }
        : {
            id: event.agent.id ?? '',
            name: event.agent.name ?? (event.agent.id ? '' : event.session),
            kind: event.agent.kind,
            colour: computeGhostColour(key),
            currentRoom: null,
            active: false,
            session: event.session,
          }
      newState.ghosts.set(key, ghostToSet)
      return newState
    }

    case 'stop':
    case 'session_end': {
      // Set all ghosts in session inactive
      const newGhosts = new Map(newState.ghosts)
      for (const [key, ghost] of newGhosts) {
        if (ghost.session === event.session) {
          newGhosts.set(key, { ...ghost, active: false })
        }
      }
      return { ...newState, ghosts: newGhosts }
    }

    default:
      return newState
  }
}

/**
 * Fold step function over events
 */
export function reduceFrom(state: HouseState, events: NormalisedEvent[]): HouseState {
  let currentState = state
  for (const event of events) {
    currentState = step(currentState, event)
  }
  return currentState
}

/**
 * Convenience: sort by (ts, seq), filter ts ≤ t, then reduceFrom
 */
export function reduce(events: NormalisedEvent[], t: number): HouseState {
  const filtered = events
    .filter(e => e.ts <= t)
    .sort((a, b) => {
      if (a.ts !== b.ts) return a.ts - b.ts
      return a.seq - b.seq
    })
  return reduceFrom(initialState, filtered)
}

/**
 * Merge hook events and ACP events into one attributed event list.
 * ACP events enrich agent attribution on matching hook events (same session, overlapping paths,
 * same tool, within 2000 ms). Unmatched ACP tool events are appended with source: "acp".
 * Correctness property: at most one output event per distinct tool call.
 */
export function merge(hookEvents: NormalisedEvent[], acpEvents: NormalisedEvent[]): NormalisedEvent[] {
  // Build an index of hook tool_post events keyed by (session, tool, paths[0])
  const hookIndex = new Map<string, NormalisedEvent>()
  const hookEventsWithIndices: Array<{ event: NormalisedEvent; index: number }> = []
  
  for (let i = 0; i < hookEvents.length; i++) {
    const event = hookEvents[i]
    if (event.kind === 'tool_post' && event.paths.length > 0) {
      const key = `${event.session}:${event.tool ?? ''}:${event.paths[0]}`
      hookIndex.set(key, event)
      hookEventsWithIndices.push({ event, index: i })
    }
  }
  
  const output: NormalisedEvent[] = [...hookEvents]
  const matchedHookIndices = new Set<number>()
  
  // Process ACP events
  for (const acpEvent of acpEvents) {
    if (acpEvent.agent.id && acpEvent.kind === 'tool_post' && acpEvent.paths.length > 0) {
      // Try to match with hook event within 2000ms window
      const key = `${acpEvent.session}:${acpEvent.tool ?? ''}:${acpEvent.paths[0]}`
      const hookEvent = hookIndex.get(key)
      
      if (hookEvent && Math.abs(acpEvent.ts - hookEvent.ts) <= 2000) {
        // Match found - copy agent.id from ACP event onto hook event
        const hookEventIndex = hookEventsWithIndices.find(
          ({ event, index }) => event === hookEvent && !matchedHookIndices.has(index)
        )
        
        if (hookEventIndex) {
          matchedHookIndices.add(hookEventIndex.index)
          // Create a modified copy with enriched agent info
          const enhancedHook = {
            ...hookEvent,
            agent: {
              ...hookEvent.agent,
              id: acpEvent.agent.id,
              kind: acpEvent.agent.kind,
            },
          }
          output[hookEventIndex.index] = enhancedHook
        }
      }
    }
  }
  
  // Append unmatched ACP events
  for (const acpEvent of acpEvents) {
    if (acpEvent.kind === 'tool_post' && acpEvent.paths.length > 0) {
      const key = `${acpEvent.session}:${acpEvent.tool ?? ''}:${acpEvent.paths[0]}`
      const hookEvent = hookIndex.get(key)
      
      // If not matched or too far apart in time, append as acp source
      if (!hookEvent || Math.abs(acpEvent.ts - hookEvent.ts) > 2000) {
        output.push({
          ...acpEvent,
          source: 'acp',
        })
      }
    } else if (acpEvent.kind !== 'tool_post') {
      // Non-tool_post ACP events (like session_start, etc.) pass through
      output.push({
        ...acpEvent,
        source: 'acp',
      })
    }
  }
  
  // Sort output by (ts, seq)
  return output.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts
    return a.seq - b.seq
  })
}