/**
 * poltergeist sessions
 * 
 * Lists all sessions in .poltergeist/events.jsonl with metadata:
 * - Session ID (8-char prefix)
 * - Start/end time (local + ISO)
 * - Duration
 * - Event count
 * - Ward block count
 * - Whether ACP stream exists
 */

import fs from 'fs/promises'
import { existsSync, readdirSync } from 'fs'
import path from 'path'
import { readLogLine, type NormalisedEvent } from '@poltergeist/schema'

interface SessionInfo {
  id: string
  start: number
  end: number
  eventCount: number
  wardBlockCount: number
  hasACP: boolean
}

/**
 * Read and normalize all events from .poltergeist/events.jsonl
 */
async function readAllEvents(): Promise<NormalisedEvent[]> {
  const eventsPath = '.poltergeist/events.jsonl'
  
  if (!existsSync(eventsPath)) {
    throw new Error('No events file found at .poltergeist/events.jsonl')
  }

  const content = await fs.readFile(eventsPath, 'utf-8')
  const lines = content.split('\n').filter(line => line.trim().length > 0)
  
  const events: NormalisedEvent[] = []

  for (let i = 0; i < lines.length; i++) {
    const event = readLogLine(lines[i], i)
    if (event) {
      events.push(event)
    }
  }

  return events
}

/**
 * Check which sessions have ACP data
 */
function getSessionsWithACP(): Set<string> {
  const acpDir = '.poltergeist/acp'
  const sessions = new Set<string>()
  
  if (!existsSync(acpDir)) {
    return sessions
  }
  
  const files = readdirSync(acpDir).filter(f => f.endsWith('.jsonl'))
  
  // Session files are typically named <session-id>.jsonl
  for (const file of files) {
    const baseName = path.basename(file, '.jsonl')
    sessions.add(baseName)
  }
  
  return sessions
}

/**
 * Format duration in human-readable form
 */
function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  
  if (hours > 0) {
    return `${hours}h ${minutes % 60}m ${seconds % 60}s`
  } else if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`
  } else {
    return `${seconds}s`
  }
}

/**
 * Format timestamp as local time + ISO
 */
function formatTime(ts: number): string {
  const date = new Date(ts)
  const local = date.toLocaleString()
  const iso = date.toISOString()
  return `${local} (${iso})`
}

/**
 * List all sessions in the event log
 */
export async function listSessions(): Promise<void> {
  console.log('Reading events from .poltergeist/events.jsonl...')
  const events = await readAllEvents()
  
  if (events.length === 0) {
    console.log('No events found.')
    return
  }
  
  // Group events by session
  const sessionMap = new Map<string, SessionInfo>()
  
  for (const event of events) {
    const sessionId = event.session
    if (!sessionId) continue
    
    let info = sessionMap.get(sessionId)
    if (!info) {
      info = {
        id: sessionId,
        start: event.ts,
        end: event.ts,
        eventCount: 0,
        wardBlockCount: 0,
        hasACP: false,
      }
      sessionMap.set(sessionId, info)
    }
    
    info.end = Math.max(info.end, event.ts)
    info.eventCount++
    
    if (event.kind === 'ward_block') {
      info.wardBlockCount++
    }
  }
  
  // Check ACP data
  const acpSessions = getSessionsWithACP()
  for (const [sessionId, info] of sessionMap) {
    info.hasACP = acpSessions.has(sessionId)
  }
  
  // Sort by start time
  const sessions = Array.from(sessionMap.values()).sort((a, b) => a.start - b.start)
  
  console.log(`\nFound ${sessions.length} session(s):\n`)
  
  for (const session of sessions) {
    const prefix = session.id.substring(5, 13) // Skip "sess_" and take 8 chars
    const duration = formatDuration(session.end - session.start)
    const acpIndicator = session.hasACP ? '✓' : ' '
    
    console.log(`Session: ${prefix}...`)
    console.log(`  Start:  ${formatTime(session.start)}`)
    console.log(`  End:    ${formatTime(session.end)}`)
    console.log(`  Duration: ${duration}`)
    console.log(`  Events:   ${session.eventCount}`)
    console.log(`  Blocks:   ${session.wardBlockCount}`)
    console.log(`  ACP:      [${acpIndicator}]`)
    console.log()
  }
}
