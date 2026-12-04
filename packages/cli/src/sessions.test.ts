/**
 * Tests for sessions list functionality
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { listSessions } from './sessions.js'
import type { NormalisedEvent } from '@poltergeist/schema'

const TEST_DIR = '/tmp/poltergeist-sessions-test'
const EVENTS_FILE = path.join(TEST_DIR, '.poltergeist', 'events.jsonl')
const ACP_DIR = path.join(TEST_DIR, '.poltergeist', 'acp')

/**
 * Create test fixtures
 */
async function setupTestFixtures() {
  await fs.mkdir(path.dirname(EVENTS_FILE), { recursive: true })
  await fs.mkdir(ACP_DIR, { recursive: true })
  
  const session1 = 'sess_11111111-1111-1111-1111-111111111111'
  const session2 = 'sess_22222222-2222-2222-2222-222222222222'
  
  const baseTime = 1000000000000
  
  const events: NormalisedEvent[] = [
    // Session 1
    {
      v: 1,
      seq: 0,
      ts: baseTime,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: [],
    },
    {
      v: 1,
      seq: 1,
      ts: baseTime + 5000,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'tool_post',
      tool: 'read_file',
      op: 'read',
      paths: ['src/file1.ts'],
      ok: true,
    },
    {
      v: 1,
      seq: 2,
      ts: baseTime + 10000,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'ward_block',
      paths: ['infra/prod.tf'],
      detail: 'ward: infra-write',
    },
    {
      v: 1,
      seq: 3,
      ts: baseTime + 15000,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'session_end',
      paths: [],
    },
    // Session 2
    {
      v: 1,
      seq: 4,
      ts: baseTime + 20000,
      source: 'hook',
      session: session2,
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: [],
    },
    {
      v: 1,
      seq: 5,
      ts: baseTime + 25000,
      source: 'hook',
      session: session2,
      agent: { kind: 'main' },
      kind: 'tool_post',
      tool: 'fs_write',
      op: 'write',
      paths: ['packages/lib/index.ts'],
      ok: true,
    },
    {
      v: 1,
      seq: 6,
      ts: baseTime + 30000,
      source: 'hook',
      session: session2,
      agent: { kind: 'main' },
      kind: 'session_end',
      paths: [],
    },
  ]
  
  const eventsContent = events.map(e => JSON.stringify(e)).join('\n') + '\n'
  await fs.writeFile(EVENTS_FILE, eventsContent, 'utf-8')
  
  // Create ACP file for session 2
  const acpFile = path.join(ACP_DIR, `${session2}.jsonl`)
  await fs.writeFile(acpFile, '{"v":1}\n', 'utf-8')
  
  return { session1, session2, baseTime }
}

/**
 * Clean up test directory
 */
async function cleanup() {
  if (existsSync(TEST_DIR)) {
    await fs.rm(TEST_DIR, { recursive: true, force: true })
  }
}

describe('listSessions', () => {
  beforeEach(async () => {
    await cleanup()
  })
  
  afterEach(async () => {
    await cleanup()
  })
  
  it('should list sessions with metadata', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      // Capture console output
      const logs: string[] = []
      const originalLog = console.log
      console.log = (...args: any[]) => {
        logs.push(args.join(' '))
      }
      
      await listSessions()
      
      console.log = originalLog
      
      // Should output session information
      const output = logs.join('\n')
      expect(output).toContain('Found 2 session')
      expect(output).toContain('11111111')
      expect(output).toContain('22222222')
      expect(output).toContain('Duration')
      expect(output).toContain('Events')
      expect(output).toContain('Blocks')
      expect(output).toContain('ACP')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should count events correctly', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (...args: any[]) => {
        logs.push(args.join(' '))
      }
      
      await listSessions()
      
      console.log = originalLog
      
      const output = logs.join('\n')
      
      // Session 1 should have 4 events
      const lines = output.split('\n')
      const session1LineIdx = lines.findIndex(l => l.includes('Session: sess_11111111-1111-1111-1111-111111111111'))
      expect(session1LineIdx).toBeGreaterThan(-1)
      
      // Find events line after session1
      const eventsLine1 = lines.slice(session1LineIdx).find(l => l.includes('Events:'))
      expect(eventsLine1).toContain('Events:   4')
      
      // Session 2 should have 3 events
      const session2LineIdx = lines.findIndex(l => l.includes('Session: sess_22222222-2222-2222-2222-222222222222'))
      expect(session2LineIdx).toBeGreaterThan(-1)
      
      const eventsLine2 = lines.slice(session2LineIdx).find(l => l.includes('Events:'))
      expect(eventsLine2).toContain('Events:   3')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should count ward blocks correctly', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (...args: any[]) => {
        logs.push(args.join(' '))
      }
      
      await listSessions()
      
      console.log = originalLog
      
      const output = logs.join('\n')
      
      // Session 1 should have 1 block
      const lines = output.split('\n')
      const session1LineIdx = lines.findIndex(l => l.includes('Session: sess_11111111-1111-1111-1111-111111111111'))
      expect(session1LineIdx).toBeGreaterThan(-1)
      
      const blocksLine1 = lines.slice(session1LineIdx).find(l => l.includes('Blocks:'))
      expect(blocksLine1).toContain('Blocks:   1')
      
      // Session 2 should have 0 blocks
      const session2LineIdx = lines.findIndex(l => l.includes('Session: sess_22222222-2222-2222-2222-222222222222'))
      expect(session2LineIdx).toBeGreaterThan(-1)
      
      const blocksLine2 = lines.slice(session2LineIdx).find(l => l.includes('Blocks:'))
      expect(blocksLine2).toContain('Blocks:   0')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should detect ACP data presence', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (...args: any[]) => {
        logs.push(args.join(' '))
      }
      
      await listSessions()
      
      console.log = originalLog
      
      const output = logs.join('\n')
      
      // Session 1 should not have ACP
      const lines = output.split('\n')
      const session1LineIdx = lines.findIndex(l => l.includes('Session: sess_11111111-1111-1111-1111-111111111111'))
      expect(session1LineIdx).toBeGreaterThan(-1)
      
      const acpLine1 = lines.slice(session1LineIdx).find(l => l.includes('ACP:'))
      expect(acpLine1).toContain('ACP:      [ ]')
      
      // Session 2 should have ACP
      const session2LineIdx = lines.findIndex(l => l.includes('Session: sess_22222222-2222-2222-2222-222222222222'))
      expect(session2LineIdx).toBeGreaterThan(-1)
      
      const acpLine2 = lines.slice(session2LineIdx).find(l => l.includes('ACP:'))
      expect(acpLine2).toContain('ACP:      [✓]')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should handle empty event log', async () => {
    await fs.mkdir(path.dirname(EVENTS_FILE), { recursive: true })
    await fs.writeFile(EVENTS_FILE, '', 'utf-8')
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (...args: any[]) => {
        logs.push(args.join(' '))
      }
      
      await listSessions()
      
      console.log = originalLog
      
      const output = logs.join('\n')
      expect(output).toContain('No events found')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should sort sessions by start time', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (...args: any[]) => {
        logs.push(args.join(' '))
      }
      
      await listSessions()
      
      console.log = originalLog
      
      const output = logs.join('\n')
      
      // Session 1 should appear before Session 2
      const session1Pos = output.indexOf('Session: sess_11111111-1111-1111-1111-111111111111')
      const session2Pos = output.indexOf('Session: sess_22222222-2222-2222-2222-222222222222')
      
      expect(session1Pos).not.toBe(-1)
      expect(session2Pos).not.toBe(-1)
      expect(session1Pos).toBeLessThan(session2Pos)
    } finally {
      process.chdir(originalCwd)
    }
  })
})
