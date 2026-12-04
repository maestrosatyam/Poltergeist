import type { NormalisedEvent } from '@poltergeist/schema'

export interface ReplayManifest {
  replays: ReplayEntry[]
}

export interface ReplayEntry {
  file: string
  session?: string
  sessions?: string[]
  date: string
  description: string
  tree?: ReplayTree | string
  wards?: { id: string; name: string; paths: string[] }[]
}

export interface ReplayTree {
  root: string
  folders: Record<string, number>
  files: string[]
}

export interface Room {
  name: string  // Display name (e.g., "Foyer (repo root)")
  path: string  // Actual repo-relative path (e.g., ".")
  fileCount: number
  bounds: {
    x: number
    z: number
    width: number
    height: number
  }
}

export interface Ghost {
  id: string
  name: string
  colour: string
  position: { x: number, y: number, z: number }
  targetRoom: string | null
  active: boolean
}

export interface Ward {
  roomName: string
  paths: string[]
  name: string
}

export interface SceneState {
  rooms: Room[]
  ghosts: Ghost[]
  wards: Ward[]
  writes: { path: string, roomName: string, ts: number }[]
  reads: { path: string, roomName: string, ts: number }[]
  deletes: { path: string, ts: number }[]
  blocks: { roomName: string, wardName: string, tool: string, path: string, ts: number }[]
  rattles: { roomName: string, ts: number }[]
  candles: { lit: boolean, ts: number }[]
  wardManifest?: { id: string; name: string; paths: string[] }[]  // Initial wards from metadata
  currentTime: number  // Current replay timestamp for recency checks
}

export interface ReplayData {
  events: NormalisedEvent[]
  tree?: ReplayTree
  meta: {
    session?: string
    sessions?: string[]
    date: string
    description: string
    wardManifest?: { id: string; name: string; paths: string[] }[]
  }
}
