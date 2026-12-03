/**
 * Tests for multi-session export functionality
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { exportWindow } from './export.js'
import type { NormalisedEvent } from '@poltergeist/schema'

const TEST_DIR = '/tmp/poltergeist-export-test'
const EVENTS_FILE = path.join(TEST_DIR, '.poltergeist', 'events.jsonl')
const ACP_DIR = path.join(TEST_DIR, '.poltergeist', 'acp')

/**
 * Create test fixtures with multiple interleaved sessions
 */
async function setupTestFixtures() {
  await fs.mkdir(path.dirname(EVENTS_FILE), { recursive: true })
  await fs.mkdir(ACP_DIR, { recursive: true })
  
  const session1 = 'sess_11111111-1111-1111-1111-111111111111'
  const session2 = 'sess_22222222-2222-2222-2222-222222222222'
  const session3 = 'sess_33333333-3333-3333-3333-333333333333'
  
  const baseTime = 1000000000000
  
  // Create interleaved events from 3 sessions
  const events: NormalisedEvent[] = [
    // Session 1 events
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
      ts: baseTime + 1000,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'tool_post',
      tool: 'read_file',
      op: 'read',
      paths: ['src/file1.ts'],
      ok: true,
    },
    // Session 2 events (interleaved)
    {
      v: 1,
      seq: 2,
      ts: baseTime + 2000,
      source: 'hook',
      session: session2,
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: [],
    },
    {
      v: 1,
      seq: 3,
      ts: baseTime + 3000,
      source: 'hook',
      session: session2,
      agent: { kind: 'main' },
      kind: 'tool_post',
      tool: 'fs_write',
      op: 'write',
      paths: ['packages/lib/index.ts'],
      ok: true,
    },
    // More Session 1
    {
      v: 1,
      seq: 4,
      ts: baseTime + 4000,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'tool_post',
      tool: 'execute_bash',
      op: 'shell',
      paths: ['src'],
      ok: true,
    },
    // Session 3 events
    {
      v: 1,
      seq: 5,
      ts: baseTime + 5000,
      source: 'hook',
      session: session3,
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: [],
    },
    {
      v: 1,
      seq: 6,
      ts: baseTime + 6000,
      source: 'hook',
      session: session3,
      agent: { kind: 'main' },
      kind: 'ward_block',
      paths: ['infra/prod.tf'],
      detail: 'ward: infra-write',
    },
    // More Session 2
    {
      v: 1,
      seq: 7,
      ts: baseTime + 7000,
      source: 'hook',
      session: session2,
      agent: { kind: 'main' },
      kind: 'session_end',
      paths: [],
    },
    // Session 1 end
    {
      v: 1,
      seq: 8,
      ts: baseTime + 8000,
      source: 'hook',
      session: session1,
      agent: { kind: 'main' },
      kind: 'session_end',
      paths: [],
    },
    // Session 3 end
    {
      v: 1,
      seq: 9,
      ts: baseTime + 9000,
      source: 'hook',
      session: session3,
      agent: { kind: 'main' },
      kind: 'session_end',
      paths: [],
    },
  ]
  
  // Write events file
  const eventsContent = events.map(e => JSON.stringify(e)).join('\n') + '\n'
  await fs.writeFile(EVENTS_FILE, eventsContent, 'utf-8')
  
  // Create ACP enrichment data for session 2
  const acpEvents: NormalisedEvent[] = [
    {
      v: 1,
      seq: 0,
      ts: baseTime + 3100, // Within 2s of session 2 write event
      source: 'acp',
      session: session2,
      agent: { kind: 'subagent', id: 'subagent-abc123', name: 'task-worker' },
      kind: 'tool_post',
      tool: 'fs_write',
      op: 'write',
      paths: ['packages/lib/index.ts'],
      ok: true,
    },
  ]
  
  const acpFile = path.join(ACP_DIR, `${session2}.jsonl`)
  const acpContent = acpEvents.map(e => JSON.stringify(e)).join('\n') + '\n'
  await fs.writeFile(acpFile, acpContent, 'utf-8')
  
  return { session1, session2, session3, baseTime }
}

/**
 * Clean up test directory
 */
async function cleanup() {
  if (existsSync(TEST_DIR)) {
    await fs.rm(TEST_DIR, { recursive: true, force: true })
  }
}

describe('exportWindow', () => {
  beforeEach(async () => {
    await cleanup()
    process.chdir('/tmp')
  })
  
  afterEach(async () => {
    await cleanup()
  })
  
  it('should export events within time window', async () => {
    const { baseTime } = await setupTestFixtures()
    
    // Change to test directory
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      await exportWindow([
        '--since', String(baseTime + 2000),
        '--until', String(baseTime + 7000),
        '--name', 'test-window',
        '--out', outDir,
      ])
      
      // Check output files exist
      const eventsFile = path.join(outDir, 'test-window.jsonl')
      const treeFile = path.join(outDir, 'test-window.tree.json')
      
      expect(existsSync(eventsFile)).toBe(true)
      expect(existsSync(treeFile)).toBe(true)
      
      // Read and verify events
      const content = await fs.readFile(eventsFile, 'utf-8')
      const lines = content.trim().split('\n')
      const events = lines.map(line => JSON.parse(line))
      
      // Should have events from sessions 2 and 3 in the window
      expect(events.length).toBeGreaterThan(0)
      
      // All events should be within window
      for (const event of events) {
        expect(event.ts).toBeGreaterThanOrEqual(baseTime + 2000)
        expect(event.ts).toBeLessThanOrEqual(baseTime + 7000)
      }
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should filter by session list', async () => {
    const { session1, session2, baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 10000),
        '--sessions', `${session1.substring(0, 8)},${session2.substring(0, 8)}`,
        '--name', 'filtered',
        '--out', outDir,
      ])
      
      const eventsFile = path.join(outDir, 'filtered.jsonl')
      const content = await fs.readFile(eventsFile, 'utf-8')
      const lines = content.trim().split('\n')
      const events = lines.map(line => JSON.parse(line))
      
      // Should only have events from session1 and session2
      const sessions = new Set(events.map(e => e.session))
      expect(sessions.has(session1)).toBe(true)
      expect(sessions.has(session2)).toBe(true)
      expect(sessions.size).toBe(2)
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should merge ACP enrichment', async () => {
    const { session2, baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 10000),
        '--name', 'enriched',
        '--out', outDir,
      ])
      
      const eventsFile = path.join(outDir, 'enriched.jsonl')
      const content = await fs.readFile(eventsFile, 'utf-8')
      const lines = content.trim().split('\n')
      const events = lines.map(line => JSON.parse(line))
      
      // Find the session2 write event
      const session2Write = events.find(e => 
        e.session === session2 && 
        e.tool === 'fs_write' &&
        e.paths[0] === 'packages/lib/index.ts'
      )
      
      expect(session2Write).toBeDefined()
      // Should have agent.id from ACP enrichment
      expect(session2Write?.agent.id).toBe('subagent-abc123')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should validate name format', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      
      // Invalid name with uppercase
      await expect(
        exportWindow([
          '--since', '1000000000000',
          '--until', '1000000010000',
          '--name', 'InvalidName',
          '--out', outDir,
        ])
      ).rejects.toThrow(/Invalid name/)
      
      // Invalid name with special chars
      await expect(
        exportWindow([
          '--since', '1000000000000',
          '--until', '1000000010000',
          '--name', 'name_with_underscore',
          '--out', outDir,
        ])
      ).rejects.toThrow(/Invalid name/)
      
      // Name too long (>64 chars)
      await expect(
        exportWindow([
          '--since', '1000000000000',
          '--until', '1000000010000',
          '--name', 'a'.repeat(65),
          '--out', outDir,
        ])
      ).rejects.toThrow(/Invalid name/)
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should generate default name when not provided', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 5000),
        '--out', outDir,
      ])
      
      // Should create file with default name pattern
      const expectedFile = path.join(outDir, `window-${baseTime}-${baseTime + 5000}.jsonl`)
      expect(existsSync(expectedFile)).toBe(true)
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should update manifest when requested', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 5000),
        '--name', 'replay-1',
        '--out', outDir,
        '--manifest', manifestPath,
        '--description', 'Test replay',
      ])
      
      expect(existsSync(manifestPath)).toBe(true)
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      // Should use { replays: [...] } format
      expect(manifest.replays).toBeDefined()
      expect(Array.isArray(manifest.replays)).toBe(true)
      expect(manifest.replays.length).toBe(1)
      expect(manifest.replays[0].file).toBe('replay-1.jsonl')
      expect(manifest.replays[0].description).toBe('Test replay')
      expect(Array.isArray(manifest.replays[0].sessions)).toBe(true)
      expect(manifest.replays[0].tree).toBeDefined()
      
      // Add another entry
      await exportWindow([
        '--since', String(baseTime + 5000),
        '--until', String(baseTime + 10000),
        '--name', 'replay-2',
        '--out', outDir,
        '--manifest', manifestPath,
        '--description', 'Second replay',
      ])
      
      const updatedContent = await fs.readFile(manifestPath, 'utf-8')
      const updatedManifest = JSON.parse(updatedContent)
      
      expect(updatedManifest.replays.length).toBe(2)
      expect(updatedManifest.replays[1].file).toBe('replay-2.jsonl')
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should handle window boundaries correctly', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      
      // Window that exactly matches one event timestamp
      await exportWindow([
        '--since', String(baseTime + 3000),
        '--until', String(baseTime + 3000),
        '--name', 'exact',
        '--out', outDir,
      ])
      
      const eventsFile = path.join(outDir, 'exact.jsonl')
      const content = await fs.readFile(eventsFile, 'utf-8')
      const lines = content.trim().split('\n')
      const events = lines.map(line => JSON.parse(line))
      
      // Should have exactly one event at that timestamp
      expect(events.length).toBe(1)
      expect(events[0].ts).toBe(baseTime + 3000)
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should parse ISO time format', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      const startDate = new Date(baseTime)
      const endDate = new Date(baseTime + 5000)
      
      await exportWindow([
        '--since', startDate.toISOString(),
        '--until', endDate.toISOString(),
        '--name', 'iso-time',
        '--out', outDir,
      ])
      
      const eventsFile = path.join(outDir, 'iso-time.jsonl')
      expect(existsSync(eventsFile)).toBe(true)
    } finally {
      process.chdir(originalCwd)
    }
  })
  
  it('should throw error when no events in window', async () => {
    await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      
      // Window with no events
      await expect(
        exportWindow([
          '--since', '1',
          '--until', '100',
          '--name', 'empty',
          '--out', outDir,
        ])
      ).rejects.toThrow(/No events found/)
    } finally {
      process.chdir(originalCwd)
    }
  })

  it('should include ward metadata in manifest', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      // Create wards.json with ward definitions
      const wardsData = {
        version: 1,
        wards: [
          {
            id: 'infra-write',
            name: 'Infrastructure Write Protection',
            paths: ['infra/']
          }
        ]
      }
      await fs.writeFile(
        path.join(TEST_DIR, '.poltergeist/wards.json'),
        JSON.stringify(wardsData, null, 2),
        'utf-8'
      )
      
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 10000),
        '--name', 'with-wards',
        '--out', outDir,
        '--manifest', manifestPath,
      ])
      
      expect(existsSync(manifestPath)).toBe(true)
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      expect(manifest.replays[0].wards).toBeDefined()
      expect(Array.isArray(manifest.replays[0].wards)).toBe(true)
      expect(manifest.replays[0].wards.length).toBe(1)
      expect(manifest.replays[0].wards[0].id).toBe('infra-write')
      expect(manifest.replays[0].wards[0].name).toBe('Infrastructure Write Protection')
      expect(manifest.replays[0].wards[0].paths).toEqual(['infra/'])
    } finally {
      process.chdir(originalCwd)
    }
  })

  it('should use ward id as name when ward not found in wards.json', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      // No wards.json file - ward metadata should still be generated
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 10000),
        '--name', 'missing-ward',
        '--out', outDir,
        '--manifest', manifestPath,
      ])
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      expect(manifest.replays[0].wards).toBeDefined()
      expect(manifest.replays[0].wards.length).toBe(1)
      expect(manifest.replays[0].wards[0].id).toBe('infra-write')
      expect(manifest.replays[0].wards[0].name).toBe('infra-write') // Falls back to id
      expect(manifest.replays[0].wards[0].paths).toEqual([])
    } finally {
      process.chdir(originalCwd)
    }
  })

  it('should include kiroCli version in manifest when available', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 5000),
        '--name', 'with-version',
        '--out', outDir,
        '--manifest', manifestPath,
      ])
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      // kiroCli field should exist (may be undefined if kiro-cli not installed)
      expect('kiroCli' in manifest.replays[0]).toBe(true)
    } finally {
      process.chdir(originalCwd)
    }
  })

  it('should include exportedAt timestamp in manifest', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      const beforeExport = new Date().toISOString()
      
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 5000),
        '--name', 'with-timestamp',
        '--out', outDir,
        '--manifest', manifestPath,
      ])
      
      const afterExport = new Date().toISOString()
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      expect(manifest.replays[0].exportedAt).toBeDefined()
      expect(typeof manifest.replays[0].exportedAt).toBe('string')
      
      // Check it's an ISO string within reasonable time bounds
      const exportedAt = manifest.replays[0].exportedAt
      expect(exportedAt >= beforeExport).toBe(true)
      expect(exportedAt <= afterExport).toBe(true)
    } finally {
      process.chdir(originalCwd)
    }
  })

  it('should migrate bare array manifest to { replays: [] } format', async () => {
    const { baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      await fs.mkdir(outDir, { recursive: true })
      const manifestPath = path.join(outDir, 'manifest.json')
      
      // Create a bare array manifest (old format)
      const bareArrayManifest = [
        {
          file: 'old-replay.jsonl',
          sessions: ['sess_old'],
          date: '2026-01-01',
          description: 'Old format entry'
        }
      ]
      await fs.writeFile(manifestPath, JSON.stringify(bareArrayManifest, null, 2), 'utf-8')
      
      // Export a new session
      await exportWindow([
        '--since', String(baseTime),
        '--until', String(baseTime + 5000),
        '--name', 'new-replay',
        '--out', outDir,
        '--manifest', manifestPath,
      ])
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      // Should have migrated to { replays: [] } format
      expect(manifest.replays).toBeDefined()
      expect(Array.isArray(manifest.replays)).toBe(true)
      expect(manifest.replays.length).toBe(2)
      
      // Old entry should be preserved
      expect(manifest.replays[0].file).toBe('old-replay.jsonl')
      expect(manifest.replays[0].description).toBe('Old format entry')
      
      // New entry should be added
      expect(manifest.replays[1].file).toBe('new-replay.jsonl')
    } finally {
      process.chdir(originalCwd)
    }
  })
})

describe('exportSession with manifest', () => {
  beforeEach(async () => {
    await cleanup()
    process.chdir('/tmp')
  })
  
  afterEach(async () => {
    await cleanup()
  })

  it('should support --manifest flag for single session export', async () => {
    const { session1, baseTime } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      // Create wards.json with ward definitions
      const wardsData = {
        version: 1,
        wards: [
          {
            id: 'ward-123',
            name: 'Protect deploy scripts',
            paths: ['deploy/']
          }
        ]
      }
      await fs.writeFile(
        path.join(TEST_DIR, '.poltergeist/wards.json'),
        JSON.stringify(wardsData, null, 2),
        'utf-8'
      )
      
      // Add a ward_block event for session1
      const wardEvent = {
        v: 1,
        seq: 10,
        ts: baseTime + 500,
        source: 'hook',
        session: session1,
        agent: { kind: 'main' },
        kind: 'ward_block',
        paths: ['deploy/prod.sh'],
        detail: 'ward: ward-123',
      }
      
      // Append to events file
      const eventsPath = path.join(TEST_DIR, '.poltergeist/events.jsonl')
      const content = await fs.readFile(eventsPath, 'utf-8')
      await fs.writeFile(eventsPath, content + JSON.stringify(wardEvent) + '\n', 'utf-8')
      
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      // Import and use exportSession
      const { exportSession } = await import('./export.js')
      
      await exportSession(session1.substring(0, 8), [
        session1.substring(0, 8),
        '--out', outDir,
        '--manifest', manifestPath,
        '--description', 'Test single session export',
      ])
      
      expect(existsSync(manifestPath)).toBe(true)
      
      const manifestContent = await fs.readFile(manifestPath, 'utf-8')
      const manifest = JSON.parse(manifestContent)
      
      expect(manifest.replays).toBeDefined()
      expect(Array.isArray(manifest.replays)).toBe(true)
      expect(manifest.replays.length).toBe(1)
      
      const entry = manifest.replays[0]
      expect(entry.file).toBe(`${session1.substring(0, 8)}.jsonl`)
      expect(entry.session).toBe(session1)
      expect(entry.description).toBe('Test single session export')
      expect(entry.tree).toBeDefined()
      expect(entry.date).toBeDefined()
      expect(entry.exportedAt).toBeDefined()
      
      // Should include ward metadata
      expect(entry.wards).toBeDefined()
      expect(entry.wards.length).toBe(1)
      expect(entry.wards[0].id).toBe('ward-123')
      expect(entry.wards[0].name).toBe('Protect deploy scripts')
      expect(entry.wards[0].paths).toEqual(['deploy/'])
    } finally {
      process.chdir(originalCwd)
    }
  })

  it('should work without --manifest flag for backwards compatibility', async () => {
    const { session1 } = await setupTestFixtures()
    
    const originalCwd = process.cwd()
    process.chdir(TEST_DIR)
    
    try {
      const outDir = path.join(TEST_DIR, 'output')
      const manifestPath = path.join(outDir, 'manifest.json')
      
      const { exportSession } = await import('./export.js')
      
      // Export without --manifest flag
      await exportSession(session1.substring(0, 8), [
        session1.substring(0, 8),
        '--out', outDir,
      ])
      
      // Manifest should not be created
      expect(existsSync(manifestPath)).toBe(false)
      
      // But the .jsonl and .tree.json files should exist
      expect(existsSync(path.join(outDir, `${session1.substring(0, 8)}.jsonl`))).toBe(true)
      expect(existsSync(path.join(outDir, `${session1.substring(0, 8)}.tree.json`))).toBe(true)
    } finally {
      process.chdir(originalCwd)
    }
  })
})
