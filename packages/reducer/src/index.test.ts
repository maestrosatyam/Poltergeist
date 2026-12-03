/**
 * Poltergeist Reducer Package Tests
 * 
 * Property-based tests for reducer functions.
 */

import { describe, it, expect } from 'vitest'
import { NormalisedEvent } from '@poltergeist/schema'
import { step, reduceFrom, reduce, merge, initialState, computeGhostColour, HouseState } from './index'

/**
 * Create a tool_post event with the given parameters
 */
function makeToolPostEvent(
  overrides: Partial<NormalisedEvent> = {}
): NormalisedEvent {
  const base: NormalisedEvent = {
    v: 1,
    seq: 1,
    ts: Date.now(),
    source: 'hook' as const,
    session: 'sess-test',
    agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
    kind: 'tool_post' as const,
    tool: 'fs_write',
    op: 'write' as const,
    paths: ['test/file.txt'],
    ok: true,
  }
  return { ...base, ...overrides }
}

/**
 * Create a session_start event
 */
function makeSessionStartEvent(
  overrides: Partial<NormalisedEvent> = {}
): NormalisedEvent {
  const base: NormalisedEvent = {
    v: 1,
    seq: 0,
    ts: Date.now(),
    source: 'hook' as const,
    session: 'sess-test',
    agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
    kind: 'session_start' as const,
    paths: [],
  }
  return { ...base, ...overrides }
}

/**
 * Create a subagent_stop event
 */
function makeSubagentStopEvent(
  overrides: Partial<NormalisedEvent> = {}
): NormalisedEvent {
  const base: NormalisedEvent = {
    v: 1,
    seq: 10,
    ts: Date.now(),
    source: 'hook' as const,
    session: 'sess-test',
    agent: { kind: 'subagent' as const, id: 'sub-1', name: 'Sub Agent 1' },
    kind: 'subagent_stop' as const,
    paths: [],
  }
  return { ...base, ...overrides }
}

/**
 * Create a ward_block event
 */
function makeWardBlockEvent(
  overrides: Partial<NormalisedEvent> = {}
): NormalisedEvent {
  const base: NormalisedEvent = {
    v: 1,
    seq: 5,
    ts: Date.now(),
    source: 'hook' as const,
    session: 'sess-test',
    agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
    kind: 'ward_block' as const,
    paths: ['infra/prod.tf'],
    detail: 'ward-protect-infra',
  }
  return { ...base, ...overrides }
}

describe('computeGhostColour', () => {
  it('should generate consistent colours for the same id', () => {
    const colour1 = computeGhostColour('test-id')
    const colour2 = computeGhostColour('test-id')
    expect(colour1).toBe(colour2)
  })

  it('should generate different colours for different ids', () => {
    const colour1 = computeGhostColour('id-1')
    const colour2 = computeGhostColour('id-2')
    expect(colour1).not.toBe(colour2)
  })

  it('should exclude red hues', () => {
    // Test multiple IDs to ensure none produce red
    for (let i = 0; i < 100; i++) {
      const colour = computeGhostColour(`id-${i}`)
      // Red would be hsl(0, ...) or near that
      // Our implementation offsets red hues to 30 degrees
      expect(colour).not.toMatch(/^hsl\(0,/i)
    }
  })
})

describe('step', () => {
  describe('session_start', () => {
    it('should create a ghost for the agent', () => {
      const event = makeSessionStartEvent()
      const state = step(initialState, event)
      const ghost = state.ghosts.get('main-ghost')
      expect(ghost).toBeDefined()
      expect(ghost?.active).toBe(true)
      expect(ghost?.id).toBe('main-ghost')
    })

    it('should set ghost active to true', () => {
      const state: HouseState = {
        ...initialState,
        ghosts: new Map([['main-ghost', { id: 'main-ghost', name: '', kind: 'main' as const, colour: 'hsl(0,0%,0%)', currentRoom: null, active: false, session: 'sess-test' }]]),
      }
      const event = makeSessionStartEvent()
      const newState = step(state, event)
      const ghost = newState.ghosts.get('main-ghost')
      expect(ghost?.active).toBe(true)
    })
  })

  describe('tool_pre', () => {
    it('should update ghost current room', () => {
      const event = makeToolPostEvent({
        kind: 'tool_pre' as const,
        paths: ['src/index.ts'],
      })
      const state = step(initialState, event)
      const ghost = state.ghosts.get('main-ghost')
      expect(ghost).toBeDefined()
      expect(ghost?.currentRoom).toBe('src')
    })
  })

  describe('tool_post with op: read', () => {
    it('should update ghost current room and add read record', () => {
      const event = makeToolPostEvent({
        op: 'read' as const,
        tool: 'read_file',
        paths: ['src/index.ts'],
      })
      const state = step(initialState, event)
      const ghost = state.ghosts.get('main-ghost')
      expect(ghost?.currentRoom).toBe('src')
      
      const room = state.rooms.get('src')
      expect(room).toBeDefined()
      expect(room?.reads.length).toBe(1)
      expect(room?.reads[0].paths).toEqual(['src/index.ts'])
    })
  })

  describe('tool_post with op: write', () => {
    it('should add write record when ok is true', () => {
      const event = makeToolPostEvent({
        op: 'write' as const,
        paths: ['src/index.ts'],
      })
      const state = step(initialState, event)
      
      const room = state.rooms.get('src')
      expect(room).toBeDefined()
      expect(room?.writes.length).toBe(1)
      expect(room?.writes[0].ok).toBe(true)
    })

    it('should increment file count', () => {
      const event = makeToolPostEvent({
        op: 'write' as const,
        paths: ['src/index.ts'],
      })
      const state = step(initialState, event)
      
      const room = state.rooms.get('src')
      expect(room?.fileCount).toBe(1)
    })
  })

  describe('tool_post with op: shell and ok: false', () => {
    it('should mark room as having failed shell', () => {
      const event = makeToolPostEvent({
        op: 'shell' as const,
        ok: false,
        paths: ['scripts/build.sh'],
      })
      const state = step(initialState, event)
      
      const room = state.rooms.get('scripts')
      expect(room?.hasFailedShell).toBe(true)
    })
  })

  describe('task_pre', () => {
    it('should add an unlit candle record', () => {
      const event: NormalisedEvent = {
        v: 1,
        seq: 3,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'task_pre' as const,
        detail: 'task-1',
        paths: [],
      }
      const state = step(initialState, event)
      
      expect(state.candles.length).toBe(1)
      expect(state.candles[0].lit).toBe(false)
    })
  })

  describe('task_post', () => {
    it('should light the matching candle', () => {
      const preEvent: NormalisedEvent = {
        v: 1,
        seq: 3,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'task_pre' as const,
        detail: 'task-1',
        paths: [],
      }
      const postEvent: NormalisedEvent = {
        v: 1,
        seq: 4,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'task_post' as const,
        detail: 'task-1',
        paths: [],
      }
      
      let state = step(initialState, preEvent)
      state = step(state, postEvent)
      
      expect(state.candles.length).toBe(1)
      expect(state.candles[0].lit).toBe(true)
    })
  })

  describe('ward_block', () => {
    it('should add a block record', () => {
      const event = makeWardBlockEvent()
      const state = step(initialState, event)
      
      expect(state.blocks.length).toBe(1)
      expect(state.blocks[0].wardName).toBe('ward-protect-infra')
      expect(state.blocks[0].path).toBe('infra/prod.tf')
    })
  })

  describe('file_delete', () => {
    it('should add a write record with ok: false (tombstone)', () => {
      const event: NormalisedEvent = {
        v: 1,
        seq: 6,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'file_delete' as const,
        tool: 'delete_file',
        op: 'write' as const,
        paths: ['src/old.ts'],
        ok: true, // The delete operation succeeded
      }
      const state = step(initialState, event)
      
      const room = state.rooms.get('src')
      expect(room?.writes.length).toBe(1)
      expect(room?.writes[0].ok).toBe(false) // Tombstone marker
      expect(room?.fileCount).toBe(-1)
    })
  })

  describe('subagent_stop', () => {
    it('should set ghost active to false', () => {
      const event = makeSubagentStopEvent()
      const state = step(initialState, event)
      
      const ghost = state.ghosts.get('sub-1')
      expect(ghost?.active).toBe(false)
    })
  })

  describe('stop', () => {
    it('should set all ghosts in session inactive', () => {
      const sessionStart = makeSessionStartEvent()
      const stopEvent: NormalisedEvent = {
        v: 1,
        seq: 100,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'stop' as const,
        paths: [],
      }
      
      let state = step(initialState, sessionStart)
      state = step(state, stopEvent)
      
      const ghost = state.ghosts.get('main-ghost')
      expect(ghost?.active).toBe(false)
    })
  })

  describe('unknown kind', () => {
    it('should return state unchanged', () => {
      const event: NormalisedEvent = {
        v: 1,
        seq: 1,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'unknown',
        paths: [],
      }
      const state = step(initialState, event)
      expect(state).toBe(initialState)
    })
  })

  describe('lastSeq', () => {
    it('should track the maximum seq', () => {
      const event1: NormalisedEvent = {
        v: 1,
        seq: 5,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'session_start' as const,
        paths: [],
      }
      const event2: NormalisedEvent = {
        v: 1,
        seq: 10,
        ts: Date.now(),
        source: 'hook' as const,
        session: 'sess-test',
        agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
        kind: 'session_start' as const,
        paths: [],
      }
      
      let state = step(initialState, event1)
      expect(state.lastSeq).toBe(5)
      
      state = step(state, event2)
      expect(state.lastSeq).toBe(10)
    })
  })
})

describe('reduceFrom', () => {
  it('should fold step over multiple events', () => {
    const events: NormalisedEvent[] = [
      makeSessionStartEvent(),
      makeToolPostEvent({
        op: 'read' as const,
        paths: ['src/index.ts'],
      }),
      makeToolPostEvent({
        op: 'write' as const,
        paths: ['src/index.ts'],
      }),
    ]
    
    const state = reduceFrom(initialState, events)
    
    expect(state.rooms.get('src')).toBeDefined()
    expect(state.rooms.get('src')?.reads.length).toBe(1)
    expect(state.rooms.get('src')?.writes.length).toBe(1)
    expect(state.rooms.get('src')?.fileCount).toBe(2)
  })
})

describe('reduce', () => {
  it('should filter events by timestamp and sort by (ts, seq)', () => {
    const now = Date.now()
    const events: NormalisedEvent[] = [
      makeToolPostEvent({ ts: now + 2000, paths: ['later/file.txt'] }),
      makeToolPostEvent({ ts: now, paths: ['now/file.txt'] }),
      makeToolPostEvent({ ts: now + 1000, paths: ['mid/file.txt'] }),
    ]
    
    // With t = now + 1500, only events at now and now+1000 should be included
    const state = reduce(events, now + 1500)
    
    const nowRoom = state.rooms.get('now')
    const midRoom = state.rooms.get('mid')
    const laterRoom = state.rooms.get('later')
    
    expect(nowRoom).toBeDefined()
    expect(midRoom).toBeDefined()
    expect(laterRoom).toBeUndefined()
  })
})

describe('merge', () => {
  it('should merge hook and ACP events', () => {
    const now = Date.now()
    const hookEvent: NormalisedEvent = {
      v: 1,
      seq: 1,
      ts: now,
      source: 'hook' as const,
      session: 'sess-test',
      agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file.ts'],
      ok: true,
    }
    
    const acpEvent: NormalisedEvent = {
      v: 1,
      seq: 2,
      ts: now + 100,
      source: 'acp' as const,
      session: 'sess-test',
      agent: { kind: 'subagent' as const, id: 'sub-1' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file.ts'],
      ok: true,
    }
    
    const merged = merge([hookEvent], [acpEvent])
    
    expect(merged.length).toBe(1)
    expect(merged[0].source).toBe('hook')
    expect(merged[0].agent.id).toBe('sub-1')
    expect(merged[0].agent.kind).toBe('subagent')
  })

  it('should append unmatched ACP events with source: acp', () => {
    const now = Date.now()
    const hookEvent: NormalisedEvent = {
      v: 1,
      seq: 1,
      ts: now,
      source: 'hook' as const,
      session: 'sess-test',
      agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file.ts'],
      ok: true,
    }
    
    const acpEvent: NormalisedEvent = {
      v: 1,
      seq: 2,
      ts: now + 3000, // More than 2000ms window
      source: 'acp' as const,
      session: 'sess-test',
      agent: { kind: 'subagent' as const, id: 'sub-1' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file.ts'],
      ok: true,
    }
    
    const merged = merge([hookEvent], [acpEvent])
    
    expect(merged.length).toBe(2)
    expect(merged[1].source).toBe('acp')
  })

  it('should sort output by (ts, seq)', () => {
    const now = Date.now()
    const hookEvent1: NormalisedEvent = {
      v: 1,
      seq: 2,
      ts: now + 100,
      source: 'hook' as const,
      session: 'sess-test',
      agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file2.ts'],
      ok: true,
    }
    
    const hookEvent2: NormalisedEvent = {
      v: 1,
      seq: 1,
      ts: now,
      source: 'hook' as const,
      session: 'sess-test',
      agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file1.ts'],
      ok: true,
    }
    
    const merged = merge([hookEvent1, hookEvent2], [])
    
    expect(merged.length).toBe(2)
    expect(merged[0].paths[0]).toBe('src/file1.ts')
    expect(merged[1].paths[0]).toBe('src/file2.ts')
  })

  it('should produce at most one output event per distinct tool call', () => {
    const now = Date.now()
    const hookEvent: NormalisedEvent = {
      v: 1,
      seq: 1,
      ts: now,
      source: 'hook' as const,
      session: 'sess-test',
      agent: { kind: 'main' as const, id: 'main-ghost', name: 'Main Agent' },
      kind: 'tool_post' as const,
      tool: 'fs_write',
      op: 'write' as const,
      paths: ['src/file.ts'],
      ok: true,
    }
    
    // Multiple ACP events that would match the same tool call
    const acpEvents: NormalisedEvent[] = [
      {
        v: 1,
        seq: 2,
        ts: now + 100,
        source: 'acp' as const,
        session: 'sess-test',
        agent: { kind: 'subagent' as const, id: 'sub-1' },
        kind: 'tool_post' as const,
        tool: 'fs_write',
        op: 'write' as const,
        paths: ['src/file.ts'],
        ok: true,
      },
      {
        v: 1,
        seq: 3,
        ts: now + 200,
        source: 'acp' as const,
        session: 'sess-test',
        agent: { kind: 'subagent' as const, id: 'sub-2' },
        kind: 'tool_post' as const,
        tool: 'fs_write',
        op: 'write' as const,
        paths: ['src/file.ts'],
        ok: true,
      },
    ]
    
    const merged = merge([hookEvent], acpEvents)
    
    // Should have at most one event for this tool call
    const eventsForFile = merged.filter(e => e.paths[0] === 'src/file.ts')
    expect(eventsForFile.length).toBeLessThanOrEqual(1)
  })
})

// Property-based tests

import fc from 'fast-check'

describe('Property 7: Reducer chunking invariance', () => {
  it('should produce same result when events are chunked at any split point', () => {
    const eventArb = fc.record<NormalisedEvent>({
      v: fc.constant(1),
      seq: fc.integer({ min: 0, max: 1000000 }),
      ts: fc.integer({ min: 0, max: 1000000 }),
      source: fc.oneof(fc.constant('hook'), fc.constant('acp')),
      session: fc.string({ minLength: 1, maxLength: 100 }),
      agent: fc.record({
        kind: fc.oneof(
          fc.constant('main'),
          fc.constant('subagent'),
          fc.constant('unknown')
        ),
        id: fc.option(fc.string({ minLength: 1, maxLength: 100 })),
        name: fc.option(fc.string({ minLength: 1, maxLength: 100 })),
      }),
      kind: fc.oneof(
        fc.constant('session_start'),
        fc.constant('tool_pre'),
        fc.constant('tool_post'),
        fc.constant('file_create'),
        fc.constant('file_save'),
        fc.constant('file_delete'),
        fc.constant('subagent_stop'),
        fc.constant('task_pre'),
        fc.constant('task_post'),
        fc.constant('ward_block'),
        fc.constant('ward_allow'),
        fc.constant('stop'),
        fc.constant('session_end'),
        fc.constant('unknown')
      ),
      tool: fc.option(fc.string({ minLength: 1, maxLength: 100 })),
      op: fc.option(
        fc.oneof(
          fc.constant('read'),
          fc.constant('write'),
          fc.constant('shell'),
          fc.constant('subagent'),
          fc.constant('other')
        )
      ),
      paths: fc.array(fc.string({ minLength: 1, maxLength: 100 }), {
        minLength: 0,
        maxLength: 10,
      }),
      ok: fc.option(fc.boolean()),
      detail: fc.option(fc.string({ minLength: 0, maxLength: 300 })),
    })

    fc.assert(
      fc.property(
        fc.array(eventArb, { minLength: 0, maxLength: 20 }),
        fc.nat({ max: 20 }),
        (events, k) => {
          // Sort events by (ts, seq)
          const sorted = [...events].sort((a, b) => {
            if (a.ts !== b.ts) return a.ts - b.ts
            return a.seq - b.seq
          })

          // Compute full reduction
          const fullResult = reduceFrom(initialState, sorted)

          // Compute chunked reduction
          const splitIndex = Math.min(k, sorted.length)
          const chunk1 = sorted.slice(0, splitIndex)
          const chunk2 = sorted.slice(splitIndex)
          
          const chunkedResult = reduceFrom(
            reduceFrom(initialState, chunk1),
            chunk2
          )

          // Compare results
          expect(chunkedResult.rooms.size).toBe(fullResult.rooms.size)
          expect(chunkedResult.ghosts.size).toBe(fullResult.ghosts.size)
          expect(chunkedResult.blocks.length).toBe(fullResult.blocks.length)
          expect(chunkedResult.candles.length).toBe(fullResult.candles.length)
        }
      ),
      { numRuns: 200 }
    )
  })
})

describe('Property 8: Merge no-duplicates', () => {
  it('should produce at most one output event per distinct tool call', () => {
    const hookEventArb = fc.record<NormalisedEvent>({
      v: fc.constant(1),
      seq: fc.integer({ min: 0, max: 1000000 }),
      ts: fc.integer({ min: 0, max: 1000000 }),
      source: fc.constant('hook'),
      session: fc.string({ minLength: 1, maxLength: 100 }),
      agent: fc.record({
        kind: fc.constant('main'),
        id: fc.option(fc.string({ minLength: 1, maxLength: 100 })),
        name: fc.option(fc.string({ minLength: 1, maxLength: 100 })),
      }),
      kind: fc.constant('tool_post'),
      tool: fc.string({ minLength: 1, maxLength: 100 }),
      op: fc.constant('write'),
      paths: fc.array(fc.string({ minLength: 1, maxLength: 100 }), {
        minLength: 1,
        maxLength: 10,
      }),
      ok: fc.constant(true),
      detail: fc.option(fc.string({ minLength: 0, maxLength: 300 })),
    })

    const acpEventArb = fc.record<NormalisedEvent>({
      v: fc.constant(1),
      seq: fc.integer({ min: 0, max: 1000000 }),
      ts: fc.integer({ min: 0, max: 1000000 }),
      source: fc.constant('acp'),
      session: fc.string({ minLength: 1, maxLength: 100 }),
      agent: fc.record({
        kind: fc.constant('subagent'),
        id: fc.string({ minLength: 1, maxLength: 100 }),
        name: fc.option(fc.string({ minLength: 1, maxLength: 100 })),
      }),
      kind: fc.constant('tool_post'),
      tool: fc.string({ minLength: 1, maxLength: 100 }),
      op: fc.constant('write'),
      paths: fc.array(fc.string({ minLength: 1, maxLength: 100 }), {
        minLength: 1,
        maxLength: 10,
      }),
      ok: fc.constant(true),
      detail: fc.option(fc.string({ minLength: 0, maxLength: 300 })),
    })

    fc.assert(
      fc.property(
        fc.array(hookEventArb, { minLength: 0, maxLength: 10 }),
        fc.array(acpEventArb, { minLength: 0, maxLength: 10 }),
        (hookEvents, acpEvents) => {
          const merged = merge(hookEvents, acpEvents)

          // Group events by (session, tool, paths[0])
          const groups = new Map<string, NormalisedEvent[]>()
          for (const event of merged) {
            const key = `${event.session}:${event.tool ?? ''}:${event.paths[0] ?? ''}`
            const group = groups.get(key) || []
            group.push(event)
            groups.set(key, group)
          }

          // Check that no group has more than one event
          for (const group of groups.values()) {
            expect(group.length).toBeLessThanOrEqual(1)
          }
        }
      ),
      { numRuns: 200 }
    )
  })
})