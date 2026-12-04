import type { NormalisedEvent } from '@poltergeist/schema'
import { reduce, type HouseState } from '@poltergeist/reducer'
import type { SceneState, Room } from '../types'
import { treemap } from './treemap'

/**
 * Format agent/ghost name for display
 * Returns "Kiro ·<4-char suffix>" for session IDs, or the agent name if present
 */
function formatGhostName(agent: { name?: string; id?: string; kind?: string }): string {
  // For session IDs (sess_xxx), extract last 4 chars and format as "Kiro ·xxxx"
  // Check both id and name fields since reducer might put session in either
  if (agent.id && agent.id.startsWith('sess_')) {
    const suffix = agent.id.slice(-4)
    return `Kiro ·${suffix}`
  }
  if (agent.name && agent.name.startsWith('sess_')) {
    const suffix = agent.name.slice(-4)
    return `Kiro ·${suffix}`
  }
  
  // If agent has a custom name (not "main", not a session ID), use it (but limit length)
  if (agent.name && agent.name !== 'main') {
    return agent.name.length > 16 ? agent.name.substring(0, 16) : agent.name
  }
  
  // For other IDs, extract last 4 chars
  if (agent.id) {
    const suffix = agent.id.slice(-4)
    return suffix
  }
  
  // Fallback
  return 'Kiro'
}

/**
 * Map HouseState to SceneState for rendering
 */
export function mapHouseToScene(
  house: HouseState,
  roomLayout: Room[],
  wardManifest?: { id: string; name: string; paths: string[] }[],
  currentTime?: number
): SceneState {
  const roomMap = new Map(roomLayout.map(r => [r.name, r]))

  // Map ghosts
  const ghosts = Array.from(house.ghosts.values()).map(ghost => {
    const targetRoom = ghost.currentRoom || 'Foyer'
    const room = roomMap.get(targetRoom)
    
    // Position ghost at room center
    const position = room
      ? {
          x: room.bounds.x + room.bounds.width / 2,
          y: 0.5,
          z: room.bounds.z + room.bounds.height / 2,
        }
      : { x: 0, y: 0.5, z: 0 }

    // Format ghost name properly
    const displayName = formatGhostName({ 
      name: ghost.name, 
      id: ghost.id, 
      kind: ghost.kind 
    })

    return {
      id: ghost.id || ghost.name || 'main',
      name: displayName,
      colour: ghost.colour,
      position,
      targetRoom,
      active: ghost.active,
    }
  })

  // Map writes (files with ectoplasm glow)
  const writes: { path: string; roomName: string; ts: number }[] = []
  for (const [roomName, room] of house.rooms) {
    for (const write of room.writes) {
      if (write.ok && write.paths.length > 0) {
        writes.push({
          path: write.paths[0],
          roomName,
          ts: write.ts,
        })
      }
    }
  }

  // Map reads
  const reads: { path: string; roomName: string; ts: number }[] = []
  for (const [roomName, room] of house.rooms) {
    for (const read of room.reads) {
      if (read.paths.length > 0) {
        reads.push({
          path: read.paths[0],
          roomName,
          ts: read.ts,
        })
      }
    }
  }

  // Map deletes (files with ok: false in writes)
  const deletes: { path: string; ts: number }[] = []
  for (const room of house.rooms.values()) {
    for (const write of room.writes) {
      if (!write.ok && write.paths.length > 0) {
        deletes.push({
          path: write.paths[0],
          ts: write.ts,
        })
      }
    }
  }

  // Map blocks
  const blocks = house.blocks.map(block => {
    // For self-protection (paths starting with .kiro/ or .poltergeist/), map to .kiro room
    const isSelfProtection = block.path.startsWith('.kiro/') || block.path.startsWith('.poltergeist/')
    const roomName = isSelfProtection ? '.kiro' : (block.path.split('/')[0] || 'Foyer')
    
    return {
      roomName,
      wardName: block.wardName,
      tool: 'unknown',
      path: block.path,
      ts: block.ts,
    }
  })

  // Map rattles (rooms with failed shells)
  const rattles: { roomName: string; ts: number }[] = []
  for (const [roomName, room] of house.rooms) {
    if (room.hasFailedShell) {
      rattles.push({ roomName, ts: Date.now() })
    }
  }

  // Map candles
  const candles = house.candles.map(candle => ({
    lit: candle.lit,
    ts: candle.ts,
  }))

  // Extract wards from blocks
  const wardMap = new Map<string, Set<string>>()
  for (const block of house.blocks) {
    const isSelfProtection = block.path.startsWith('.kiro/') || block.path.startsWith('.poltergeist/')
    const folderPath = block.path.split('/')[0] || '.'
    const displayName = isSelfProtection ? '.kiro' : (roomLayout.find(r => r.path === folderPath)?.name || (folderPath === '.' ? 'Foyer (repo root)' : folderPath))
    
    if (!wardMap.has(displayName)) {
      wardMap.set(displayName, new Set())
    }
    wardMap.get(displayName)!.add(block.path)
  }

  // Also include wards from manifest (wards that exist but haven't been tested yet)
  if (wardManifest) {
    for (const ward of wardManifest) {
      for (const path of ward.paths) {
        const folderPath = path.split('/')[0] || '.'
        const displayName = roomLayout.find(r => r.path === folderPath)?.name || (folderPath === '.' ? 'Foyer (repo root)' : folderPath)
        
        if (!wardMap.has(displayName)) {
          wardMap.set(displayName, new Set())
        }
        wardMap.get(displayName)!.add(path)
      }
    }
  }

  const wards = Array.from(wardMap.entries()).map(([roomName, paths]) => ({
    roomName,
    paths: Array.from(paths),
    name: 'ward',
  }))

  return {
    rooms: roomLayout,
    ghosts,
    wards,
    writes,
    reads,
    deletes,
    blocks,
    rattles,
    candles,
    wardManifest,
    currentTime: currentTime || Date.now(),
  }
}

/**
 * Compute room layout from tree or event-derived data with proper weighting
 */
export function computeRoomLayout(
  folders: Record<string, number>,
  touchedFiles?: Record<string, number>,
  bounds = { x: -12, z: -8, width: 24, height: 16 }
): Room[] {
  if (Object.keys(folders).length === 0) {
    return [
      {
        name: 'Foyer (repo root)',
        path: '.',
        fileCount: 1,
        bounds: { x: -5, z: -5, width: 10, height: 10 },
      },
    ]
  }

  // Rename "." to "Foyer (repo root)" for display, but keep track of the original path
  const normalizedFolders: Record<string, number> = {}
  const normalizedTouchedFiles: Record<string, number> = {}
  const pathToDisplayName = new Map<string, string>()
  
  for (const [name, count] of Object.entries(folders)) {
    const displayName = name === '.' ? 'Foyer (repo root)' : name
    normalizedFolders[displayName] = count
    pathToDisplayName.set(name, displayName)
  }
  
  if (touchedFiles) {
    for (const [name, count] of Object.entries(touchedFiles)) {
      const displayName = name === '.' ? 'Foyer (repo root)' : name
      normalizedTouchedFiles[displayName] = count
    }
  }

  // Apply weighting: sqrt(totalFiles) + 3 * touchedFilesInReplay
  const nodes = Object.entries(normalizedFolders).map(([displayName, count]) => {
    const touched = normalizedTouchedFiles?.[displayName] || 0
    return {
      name: displayName,
      value: Math.sqrt(count) + 3 * touched,
    }
  })

  // Apply minimum size constraint: raise each weight to at least 45% of median
  // (need to overshoot to account for treemap aspect ratio effects)
  const values = nodes.map(n => n.value)
  const sortedValues = [...values].sort((a, b) => a - b)
  const medianValue = sortedValues[Math.floor(sortedValues.length / 2)]
  const minValue = medianValue * 0.45  // Use 45% to ensure final area >= 40%
  
  const adjustedNodes = nodes.map(node => ({
    ...node,
    value: Math.max(node.value, minValue)
  }))

  const rects = treemap(adjustedNodes, bounds)

  // Create a reverse map from display name to path
  const displayNameToPath = new Map<string, string>()
  for (const [path, displayName] of pathToDisplayName) {
    displayNameToPath.set(displayName, path)
  }

  return rects.map(rect => ({
    name: rect.name,
    path: displayNameToPath.get(rect.name) || rect.name,  // Store actual path
    fileCount: normalizedFolders[rect.name] || 1,
    bounds: {
      x: rect.x,
      z: rect.z,
      width: rect.width,
      height: rect.height,
    },
  }))
}

/**
 * Map events to scene state at a specific timestamp
 */
export function mapEventsToScene(
  events: NormalisedEvent[],
  timestamp: number,
  roomLayout: Room[],
  wardManifest?: { id: string; name: string; paths: string[] }[]
): SceneState {
  const houseState = reduce(events, timestamp)
  return mapHouseToScene(houseState, roomLayout, wardManifest, timestamp)
}

/**
 * Precompute keyframe states for fast scrubbing
 */
export function precomputeKeyframes(
  events: NormalisedEvent[],
  roomLayout: Room[],
  wardManifest?: { id: string; name: string; paths: string[] }[],
  keyframeCount = 20
): Map<number, SceneState> {
  if (events.length === 0) return new Map()

  const keyframes = new Map<number, SceneState>()
  const minTs = events[0].ts
  const maxTs = events[events.length - 1].ts
  const interval = (maxTs - minTs) / (keyframeCount - 1)

  for (let i = 0; i < keyframeCount; i++) {
    const ts = minTs + interval * i
    const state = mapEventsToScene(events, ts, roomLayout, wardManifest)
    keyframes.set(Math.floor(ts), state)
  }

  return keyframes
}
