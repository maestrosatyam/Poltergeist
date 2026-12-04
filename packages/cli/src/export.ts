/**
 * poltergeist export <session> [--out <dir>]
 * poltergeist export --since <time> --until <time> [--sessions id1,id2,...] [--name <slug>] [--out dir] [--manifest path] [--description text]
 * 
 * Exports a session replay or multi-session window:
 * - Reads .poltergeist/events.jsonl
 * - Normalizes any raw hook JSON lines using parse()
 * - For single session: filters to the specified session (full ID or unique prefix)
 * - For window: filters by time range and optional session list
 * - Merges ACP enrichment from .poltergeist/acp/*.jsonl when available
 * - Writes <out>/<name>.jsonl and <out>/<name>.tree.json
 */

import fs from 'fs/promises'
import { existsSync, readdirSync } from 'fs'
import { execSync } from 'child_process'
import path from 'path'
import { readLogLine, type NormalisedEvent } from '@poltergeist/schema'
import { merge } from '@poltergeist/reducer'

/**
 * Parse command-line arguments for the export command
 */
function parseExportArgs(args: string[]): { 
  session: string
  outDir: string
  manifestPath?: string
  description?: string
} {
  const session = args[0]
  let outDir = '.'
  let manifestPath: string | undefined
  let description: string | undefined

  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--out' && i + 1 < args.length) {
      outDir = args[i + 1]
      i++
    } else if (args[i] === '--manifest' && i + 1 < args.length) {
      manifestPath = args[i + 1]
      i++
    } else if (args[i] === '--description' && i + 1 < args.length) {
      description = args[i + 1]
      i++
    }
  }

  return { session, outDir, manifestPath, description }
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
 * Filter events to those matching the session ID (full or prefix match)
 */
function filterBySession(events: NormalisedEvent[], sessionQuery: string): NormalisedEvent[] {
  const matches = events.filter(e => 
    e.session === sessionQuery || e.session.startsWith(sessionQuery)
  )
  
  if (matches.length === 0) {
    throw new Error(`Session ${sessionQuery} not found in .poltergeist/events.jsonl`)
  }

  // Check if the prefix is unique
  const matchingSessions = new Set(matches.map(e => e.session))
  if (matchingSessions.size > 1) {
    throw new Error(
      `Session prefix ${sessionQuery} matches multiple sessions: ${Array.from(matchingSessions).join(', ')}`
    )
  }

  return matches
}

/**
 * Compute tree metadata using git ls-files (or fallback to directory walk)
 */
async function computeTreeMetadata(): Promise<{
  root: string
  folders: Record<string, number>
  files: number
}> {
  const root = path.basename(process.cwd())

  try {
    // Use git ls-files with --cached --others --exclude-standard to get tracked + untracked files
    const output = execSync('git ls-files --cached --others --exclude-standard', { 
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore']
    })
    
    const allFiles = output.split('\n').filter(line => line.trim().length > 0)
    
    // Filter out excluded paths
    const files = allFiles.filter(file => {
      const parts = file.split('/')
      return !parts.some(part => 
        part === 'node_modules' || 
        part === 'dist' || 
        part === '.git' || 
        part === '.poltergeist'
      )
    })
    
    const folders: Record<string, number> = {}

    for (const file of files) {
      const parts = file.split('/')
      // Files at repo root go into "." folder (Foyer)
      const topLevel = parts.length > 1 ? parts[0] : '.'
      folders[topLevel] = (folders[topLevel] || 0) + 1
    }

    return { root, folders, files: files.length }
  } catch {
    // Fallback: directory walk
    return computeTreeMetadataFallback(root)
  }
}

/**
 * Fallback tree metadata computation using directory walk
 */
async function computeTreeMetadataFallback(root: string): Promise<{
  root: string
  folders: Record<string, number>
  files: number
}> {
  const folders: Record<string, number> = {}
  let totalFiles = 0

  const walk = async (dir: string, topLevel?: string): Promise<void> => {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      
      for (const entry of entries) {
        // Skip excluded paths
        if (['node_modules', '.git', 'dist', '.poltergeist'].includes(entry.name)) {
          continue
        }

        const fullPath = path.join(dir, entry.name)
        
        if (entry.isDirectory()) {
          // If we're at root level, this directory becomes the topLevel
          const currentTopLevel = topLevel || entry.name
          await walk(fullPath, currentTopLevel)
        } else if (entry.isFile()) {
          // Files at root (no topLevel yet) go into "." folder
          const currentTopLevel = topLevel || '.'
          folders[currentTopLevel] = (folders[currentTopLevel] || 0) + 1
          totalFiles++
        }
      }
    } catch {
      // Skip inaccessible directories
    }
  }

  await walk('.')
  
  return { root, folders, files: totalFiles }
}

/**
 * Export a session replay
 */
export async function exportSession(sessionQuery: string, args: string[]): Promise<void> {
  const { outDir, manifestPath, description } = parseExportArgs(args)
  
  console.log(`Reading events from .poltergeist/events.jsonl...`)
  const allEvents = await readAllEvents()
  
  console.log(`Filtering to session: ${sessionQuery}`)
  const sessionEvents = filterBySession(allEvents, sessionQuery)
  
  // Get the actual full session ID
  const fullSessionId = sessionEvents[0].session
  
  console.log(`Found ${sessionEvents.length} events for session ${fullSessionId}`)

  // Determine if outDir is a file path (ends with .jsonl) or a directory
  // Only treat as file path if it explicitly ends with .jsonl
  const isFilePath = outDir.endsWith('.jsonl')
  
  let eventsFile: string
  let actualOutDir: string
  
  if (isFilePath) {
    // User specified an exact file path
    eventsFile = outDir
    actualOutDir = path.dirname(outDir)
  } else {
    // User specified a directory
    actualOutDir = outDir
    eventsFile = path.join(actualOutDir, `${fullSessionId}.jsonl`)
  }

  // Ensure output directory exists
  if (!existsSync(actualOutDir)) {
    await fs.mkdir(actualOutDir, { recursive: true })
  }

  // Write session events using the FULL session ID (not the query)
  const eventsContent = sessionEvents.map(e => JSON.stringify(e)).join('\n') + '\n'
  await fs.writeFile(eventsFile, eventsContent, 'utf-8')
  console.log(`✓ Wrote ${eventsFile}`)

  // Compute and write tree metadata
  console.log('Computing tree metadata...')
  const tree = await computeTreeMetadata()
  const treeFile = path.join(actualOutDir, `${fullSessionId}.tree.json`)
  await fs.writeFile(treeFile, JSON.stringify(tree, null, 2) + '\n', 'utf-8')
  console.log(`✓ Wrote ${treeFile}`)

  // Update manifest if requested
  if (manifestPath) {
    console.log(`Updating manifest at ${manifestPath}...`)
    
    // Get ward metadata for wards referenced in the exported events
    const wards = await getWardMetadata(sessionEvents)
    
    // Get kiro-cli version
    const kiroCli = getKiroCliVersion()
    
    // Extract date from first event timestamp
    const firstEvent = sessionEvents[0]
    const date = new Date(firstEvent.ts).toISOString().split('T')[0]
    
    await updateManifest(manifestPath, {
      file: `${fullSessionId}.jsonl`,
      session: fullSessionId,
      date,
      description,
      tree,
      wards: wards.length > 0 ? wards : undefined,
      kiroCli,
      exportedAt: new Date().toISOString(),
    })
    console.log(`✓ Updated ${manifestPath}`)
  }

  console.log(`\nExport complete!`)
}

/**
 * Parse time argument (ISO string or epoch milliseconds)
 */
function parseTime(timeArg: string): number {
  // Try parsing as number first (epoch ms)
  const asNumber = parseInt(timeArg, 10)
  if (!isNaN(asNumber) && asNumber.toString() === timeArg) {
    return asNumber
  }
  
  // Try parsing as ISO string
  const asDate = new Date(timeArg)
  if (!isNaN(asDate.getTime())) {
    return asDate.getTime()
  }
  
  throw new Error(`Invalid time format: ${timeArg}. Use ISO 8601 string or epoch milliseconds.`)
}

/**
 * Get kiro-cli version if available
 */
function getKiroCliVersion(): string | undefined {
  try {
    const output = execSync('kiro-cli --version', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe']
    }).trim()
    
    // Extract version number
    const versionMatch = output.match(/(\d+\.\d+\.\d+)/)
    return versionMatch ? versionMatch[1] : undefined
  } catch {
    return undefined
  }
}

/**
 * Read ward definitions from .poltergeist/wards.json
 */
async function readWards(): Promise<Array<{ id: string; name: string; paths: string[] }>> {
  const wardsPath = '.poltergeist/wards.json'
  
  if (!existsSync(wardsPath)) {
    return []
  }

  try {
    const content = await fs.readFile(wardsPath, 'utf-8')
    const data = JSON.parse(content)
    const wards = data.wards || []
    
    return wards.map((w: any) => ({
      id: w.id || '',
      name: w.name || w.id || '',
      paths: Array.isArray(w.paths) ? w.paths : []
    }))
  } catch {
    return []
  }
}

/**
 * Get ward metadata for events that reference wards
 */
async function getWardMetadata(events: NormalisedEvent[]): Promise<Array<{ id: string; name: string; paths: string[] }>> {
  // Find all unique ward IDs referenced in events
  const wardIds = new Set<string>()
  
  for (const event of events) {
    if ((event.kind === 'ward_block' || event.kind === 'ward_allow') && event.detail) {
      // Extract ward ID from detail field (format: "ward: <id>")
      const match = event.detail.match(/ward:\s*([a-z0-9-]+)/)
      if (match) {
        wardIds.add(match[1])
      }
    }
  }
  
  if (wardIds.size === 0) {
    return []
  }
  
  // Load all wards from .poltergeist/wards.json
  const allWards = await readWards()
  const wardMap = new Map(allWards.map(w => [w.id, w]))
  
  // Build result with found wards and fallback for missing ones
  const result: Array<{ id: string; name: string; paths: string[] }> = []
  
  for (const id of wardIds) {
    const ward = wardMap.get(id)
    if (ward) {
      result.push(ward)
    } else {
      // Ward not found in wards.json - use id as name
      result.push({ id, name: id, paths: [] })
    }
  }
  
  return result
}

/**
 * Validate name slug (^[a-z0-9-]{1,64}$)
 */
function validateName(name: string): void {
  if (!/^[a-z0-9-]{1,64}$/.test(name)) {
    throw new Error(`Invalid name: ${name}. Must match ^[a-z0-9-]{1,64}$`)
  }
}

/**
 * Parse command-line arguments for window export
 */
function parseWindowArgs(args: string[]): {
  since: number
  until: number
  sessions?: string[]
  name?: string
  outDir: string
  manifestPath?: string
  description?: string
} {
  let since: number | undefined
  let until: number | undefined
  let sessions: string[] | undefined
  let name: string | undefined
  let outDir = '.'
  let manifestPath: string | undefined
  let description: string | undefined
  
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--since' && i + 1 < args.length) {
      since = parseTime(args[i + 1])
      i++
    } else if (args[i] === '--until' && i + 1 < args.length) {
      until = parseTime(args[i + 1])
      i++
    } else if (args[i] === '--sessions' && i + 1 < args.length) {
      sessions = args[i + 1].split(',').map(s => s.trim())
      i++
    } else if (args[i] === '--name' && i + 1 < args.length) {
      name = args[i + 1]
      i++
    } else if (args[i] === '--out' && i + 1 < args.length) {
      outDir = args[i + 1]
      i++
    } else if (args[i] === '--manifest' && i + 1 < args.length) {
      manifestPath = args[i + 1]
      i++
    } else if (args[i] === '--description' && i + 1 < args.length) {
      description = args[i + 1]
      i++
    }
  }
  
  if (since === undefined || until === undefined) {
    throw new Error('Both --since and --until are required for window export')
  }
  
  return { since, until, sessions, name, outDir, manifestPath, description }
}

/**
 * Read ACP events from .poltergeist/acp/*.jsonl
 */
async function readACPEvents(): Promise<NormalisedEvent[]> {
  const acpDir = '.poltergeist/acp'
  if (!existsSync(acpDir)) {
    return []
  }
  
  const files = readdirSync(acpDir).filter(f => f.endsWith('.jsonl'))
  const allEvents: NormalisedEvent[] = []
  
  for (const file of files) {
    const filePath = path.join(acpDir, file)
    try {
      const content = await fs.readFile(filePath, 'utf-8')
      const lines = content.split('\n').filter(line => line.trim().length > 0)
      
      for (let i = 0; i < lines.length; i++) {
        const event = readLogLine(lines[i], i)
        if (event) {
          allEvents.push(event)
        }
      }
    } catch {
      // Skip unreadable files
    }
  }
  
  return allEvents
}

/**
 * Update or append entry to replays manifest
 */
async function updateManifest(
  manifestPath: string,
  entry: {
    file: string
    session?: string
    sessions?: string[]
    date: string
    description?: string
    tree: { root: string; folders: Record<string, number>; files: number }
    wards?: Array<{ id: string; name: string; paths: string[] }>
    kiroCli?: string
    exportedAt: string
  }
): Promise<void> {
  let manifestData: { replays: any[] }
  
  // Read existing manifest if it exists
  if (existsSync(manifestPath)) {
    const content = await fs.readFile(manifestPath, 'utf-8')
    const parsed = JSON.parse(content)
    
    // Handle both formats: { replays: [...] } and bare array (migrate bare array)
    if (Array.isArray(parsed)) {
      manifestData = { replays: parsed }
    } else {
      manifestData = parsed
    }
  } else {
    // Create new manifest with correct format
    manifestData = { replays: [] }
  }
  
  // Check if entry for this file already exists
  const existingIndex = manifestData.replays.findIndex(m => m.file === entry.file)
  
  if (existingIndex >= 0) {
    // Update existing entry
    manifestData.replays[existingIndex] = entry
  } else {
    // Append new entry
    manifestData.replays.push(entry)
  }
  
  // Ensure manifest directory exists
  const manifestDir = path.dirname(manifestPath)
  if (!existsSync(manifestDir)) {
    await fs.mkdir(manifestDir, { recursive: true })
  }
  
  // Write updated manifest
  await fs.writeFile(manifestPath, JSON.stringify(manifestData, null, 2) + '\n', 'utf-8')
}

/**
 * Export a multi-session window
 */
export async function exportWindow(args: string[]): Promise<void> {
  const { since, until, sessions, name, outDir, manifestPath, description } = parseWindowArgs(args)
  
  console.log(`Reading events from .poltergeist/events.jsonl...`)
  const allHookEvents = await readAllEvents()
  
  console.log(`Reading ACP events from .poltergeist/acp/...`)
  const allACPEvents = await readACPEvents()
  
  // Filter by time window
  let filteredEvents = allHookEvents.filter(e => e.ts >= since && e.ts <= until)
  
  // Filter by session list if provided
  if (sessions && sessions.length > 0) {
    filteredEvents = filteredEvents.filter(e => 
      sessions.some(s => e.session === s || e.session.startsWith(s))
    )
  }
  
  if (filteredEvents.length === 0) {
    throw new Error('No events found in the specified window')
  }
  
  // Get unique session IDs
  const uniqueSessions = Array.from(new Set(filteredEvents.map(e => e.session)))
  console.log(`Found ${filteredEvents.length} events across ${uniqueSessions.length} session(s)`)
  
  // Merge with ACP events for enrichment
  const acpInWindow = allACPEvents.filter(e => e.ts >= since && e.ts <= until)
  const enrichedEvents = merge(filteredEvents, acpInWindow)
  
  // Sort by (ts, seq) to maintain order
  enrichedEvents.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts
    return a.seq - b.seq
  })
  
  // Generate name if not provided
  const exportName = name ?? `window-${since}-${until}`
  validateName(exportName)
  
  // Ensure output directory exists
  if (!existsSync(outDir)) {
    await fs.mkdir(outDir, { recursive: true })
  }
  
  // Write events
  const eventsFile = path.join(outDir, `${exportName}.jsonl`)
  const eventsContent = enrichedEvents.map(e => JSON.stringify(e)).join('\n') + '\n'
  await fs.writeFile(eventsFile, eventsContent, 'utf-8')
  console.log(`✓ Wrote ${eventsFile}`)
  
  // Compute and write tree metadata
  console.log('Computing tree metadata...')
  const tree = await computeTreeMetadata()
  const treeFile = path.join(outDir, `${exportName}.tree.json`)
  await fs.writeFile(treeFile, JSON.stringify(tree, null, 2) + '\n', 'utf-8')
  console.log(`✓ Wrote ${treeFile}`)
  
  // Update manifest if requested
  if (manifestPath) {
    console.log(`Updating manifest at ${manifestPath}...`)
    
    // Get ward metadata for wards referenced in the exported events
    const wards = await getWardMetadata(enrichedEvents)
    
    // Get kiro-cli version
    const kiroCli = getKiroCliVersion()
    
    await updateManifest(manifestPath, {
      file: `${exportName}.jsonl`,
      sessions: uniqueSessions,
      date: new Date(since).toISOString(),
      description,
      tree,
      wards: wards.length > 0 ? wards : undefined,
      kiroCli,
      exportedAt: new Date().toISOString(),
    })
    console.log(`✓ Updated ${manifestPath}`)
  }
  
  console.log(`\nExport complete!`)
  console.log(`Sessions: ${uniqueSessions.join(', ')}`)
  console.log(`Window: ${new Date(since).toISOString()} to ${new Date(until).toISOString()}`)
}
