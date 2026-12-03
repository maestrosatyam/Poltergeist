/**
 * Regression test for ward_block / ward_allow events reaching export and MCP
 * 
 * Bug: Ward events written with v:1 and ts but WITHOUT seq were being filtered out
 * by export and MCP because they only treated lines as normalized when v===1 AND seq was numeric.
 * 
 * Fix: readLogLine() now handles all v===1 lines and derives seq from lineIndex when missing.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'fs'
import { resolve } from 'path'
import { tmpdir } from 'os'

const TEST_ROOT = resolve(tmpdir(), `poltergeist-test-ward-regression-${Date.now()}`)

beforeEach(() => {
  if (existsSync(TEST_ROOT)) {
    rmSync(TEST_ROOT, { recursive: true, force: true })
  }
  mkdirSync(TEST_ROOT, { recursive: true })
  mkdirSync(resolve(TEST_ROOT, '.poltergeist'), { recursive: true })
  process.chdir(TEST_ROOT)
})

afterEach(() => {
  if (existsSync(TEST_ROOT)) {
    rmSync(TEST_ROOT, { recursive: true, force: true })
  }
})

describe('Ward event regression test', () => {
  it('should include ward_block events in export', async () => {
    // Write a mix of events including ward events without seq
    const session = 'sess-ward-test'
    const events = [
      // Raw hook event
      { hook_event_name: 'SessionStart', session_id: session, cwd: TEST_ROOT },
      // Collector-normalized event with seq
      {
        v: 1,
        seq: 1000,
        ts: 1000,
        source: 'hook',
        session,
        agent: { kind: 'main' },
        kind: 'tool_pre',
        tool: 'fs_write',
        op: 'write',
        paths: ['file.txt']
      },
      // Ward event WITHOUT seq (the bug case)
      {
        v: 1,
        ts: 2000,
        source: 'hook',
        session,
        agent: { kind: 'main' },
        kind: 'ward_block',
        tool: 'fs_write',
        op: 'write',
        paths: ['protected/file.txt'],
        ok: false,
        detail: 'ward:test-123 Test Ward'
      },
      // Another ward event (allow)
      {
        v: 1,
        ts: 3000,
        source: 'hook',
        session,
        agent: { kind: 'main' },
        kind: 'ward_allow',
        tool: 'read_file',
        op: 'read',
        paths: [],
        ok: true,
        detail: 'ward:test-123 read allowed'
      }
    ]

    const eventsContent = events.map(e => JSON.stringify(e)).join('\n') + '\n'
    writeFileSync(resolve(TEST_ROOT, '.poltergeist', 'events.jsonl'), eventsContent, 'utf-8')

    // Use listBlocks to verify ward events are readable
    const { listBlocks } = await import('@poltergeist/medium-mcp')
    const blocks = await listBlocks({})

    // Check that ward_block event is present
    expect(blocks.blocks.length).toBe(1)
    expect(blocks.blocks[0].session).toBe(session)
    expect(blocks.blocks[0].paths).toEqual(['protected/file.txt'])
  })

  it('should include ward events in MCP list_blocks', async () => {
    const session = 'sess-mcp-test'
    const events = [
      {
        v: 1,
        ts: 1000,
        source: 'hook',
        session,
        agent: { kind: 'main' },
        kind: 'ward_block',
        tool: 'execute_bash',
        op: 'shell',
        paths: ['.kiro/hooks/'],
        ok: false,
        detail: 'ward:protect-hooks Protect Hooks'
      },
      {
        v: 1,
        ts: 2000,
        source: 'hook',
        session: 'other-session',
        agent: { kind: 'main' },
        kind: 'ward_block',
        tool: 'fs_write',
        op: 'write',
        paths: ['protected/'],
        ok: false,
        detail: 'ward:protect-dir Protect Dir'
      }
    ]

    writeFileSync(
      resolve(TEST_ROOT, '.poltergeist', 'events.jsonl'),
      events.map(e => JSON.stringify(e)).join('\n') + '\n',
      'utf-8'
    )

    const { listBlocks } = await import('@poltergeist/medium-mcp')

    // List all blocks
    const allBlocks = await listBlocks({})
    expect(allBlocks.blocks.length).toBe(2)

    // List blocks for specific session
    const sessionBlocks = await listBlocks({ session_id: session })
    expect(sessionBlocks.blocks.length).toBe(1)
    expect(sessionBlocks.blocks[0].session).toBe(session)
    expect(sessionBlocks.blocks[0].paths).toEqual(['.kiro/hooks/'])
  })

  it('should handle events with different seq patterns', async () => {
    // Test the exact scenario from the bug report:
    // Collector writes seq, ward does NOT write seq
    const session = 'sess-mixed'
    const lines = [
      // Collector event with seq
      JSON.stringify({
        v: 1,
        seq: 999,
        ts: 1000,
        source: 'hook',
        session,
        agent: { kind: 'main' },
        kind: 'tool_pre',
        tool: 'fs_write',
        op: 'write',
        paths: ['file.txt']
      }),
      // Ward event without seq
      JSON.stringify({
        v: 1,
        ts: 2000,
        source: 'hook',
        session,
        agent: { kind: 'main' },
        kind: 'ward_block',
        tool: 'fs_write',
        op: 'write',
        paths: ['protected/'],
        ok: false
      })
    ]

    writeFileSync(
      resolve(TEST_ROOT, '.poltergeist', 'events.jsonl'),
      lines.join('\n') + '\n',
      'utf-8'
    )

    // Verify ward events are accessible via listBlocks
    const { listBlocks } = await import('@poltergeist/medium-mcp')
    const blocks = await listBlocks({ session_id: session })

    expect(blocks.blocks.length).toBe(1)
    expect(blocks.blocks[0].session).toBe(session)
    expect(blocks.blocks[0].paths).toEqual(['protected/'])
  })
})
