import { readLogLine, attribute, type NormalisedEvent } from '@poltergeist/schema'
import type { ReplayManifest, ReplayEntry, ReplayData, ReplayTree } from '../types'

/**
 * Load and parse a replay from a .jsonl file
 */
export async function loadReplay(url: string): Promise<NormalisedEvent[]> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to load replay: ${response.statusText}`)
  }

  const text = await response.text()
  const lines = text.trim().split('\n').filter(line => line.length > 0)

  const events: NormalisedEvent[] = []

  for (let i = 0; i < lines.length; i++) {
    const event = readLogLine(lines[i], i)
    if (event) {
      events.push(event)
    }
  }

  // Apply attribution
  const sortedEvents = events.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts
    return a.seq - b.seq
  })

  return attribute(sortedEvents)
}

/**
 * Load the replay manifest
 */
export async function loadManifest(): Promise<ReplayManifest> {
  const response = await fetch('/replays/manifest.json')
  if (!response.ok) {
    throw new Error(`Failed to load manifest: ${response.statusText}`)
  }
  return await response.json()
}

/**
 * Load a specific replay entry with its tree data
 */
export async function loadReplayEntry(entry: ReplayEntry): Promise<ReplayData> {
  const events = await loadReplay(`/replays/${entry.file}`)
  
  let tree: ReplayTree | undefined
  if (entry.tree) {
    if (typeof entry.tree === 'string') {
      // Load from sibling file
      const response = await fetch(`/replays/${entry.tree}`)
      if (response.ok) {
        tree = await response.json()
      }
    } else {
      tree = entry.tree
    }
  }

  return {
    events,
    tree,
    meta: {
      session: entry.session,
      sessions: entry.sessions,
      date: entry.date,
      description: entry.description,
      wardManifest: entry.wards,
    },
  }
}

/**
 * Parse a dropped .jsonl file
 */
export async function parseDroppedFile(file: File): Promise<ReplayData> {
  const text = await file.text()
  const lines = text.trim().split('\n').filter(line => line.length > 0)

  const events: NormalisedEvent[] = []

  for (let i = 0; i < lines.length; i++) {
    const event = readLogLine(lines[i], i)
    if (event) {
      events.push(event)
    }
  }

  const sortedEvents = events.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts
    return a.seq - b.seq
  })

  const attributed = attribute(sortedEvents)

  // Extract session from first event
  const session = attributed[0]?.session || 'unknown'

  return {
    events: attributed,
    meta: {
      session,
      date: new Date().toISOString().split('T')[0],
      description: file.name,
    },
  }
}

/**
 * Derive room structure from events when tree data is not available
 */
export function deriveRoomsFromEvents(events: NormalisedEvent[]): Record<string, number> {
  const rooms: Record<string, number> = {}
  const touchedFiles = new Set<string>()

  for (const event of events) {
    for (const path of event.paths) {
      if (!path) continue
      
      touchedFiles.add(path)
      
      const segments = path.split('/')
      const room = segments.length > 1 ? segments[0] : 'Foyer (repo root)'
      
      if (!rooms[room]) {
        rooms[room] = 0
      }
    }
  }

  // Count touched files per room
  for (const path of touchedFiles) {
    const segments = path.split('/')
    const room = segments.length > 1 ? segments[0] : 'Foyer (repo root)'
    rooms[room] = (rooms[room] || 0) + 1
  }

  return rooms
}
