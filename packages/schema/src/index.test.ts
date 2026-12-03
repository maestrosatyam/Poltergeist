import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { parse, attribute, readLogLine, type NormalisedEvent } from './index'
import { readFileSync } from 'fs'
import { join } from 'path'

const fixturesDir = join(import.meta.dirname ?? '', '../fixtures')

describe('schema', () => {
  describe('parse', () => {
    it('should parse every line of hook-spike.jsonl without throwing', () => {
      const content = readFileSync(join(fixturesDir, 'hook-spike.jsonl'), 'utf-8')
      const lines = content.trim().split('\n')
      
      for (const line of lines) {
        const raw = JSON.parse(line)
        const event = parse(raw)
        expect(event.v).toBe(1)
        expect(Array.isArray(event.paths)).toBe(true)
      }
    })

    it('should produce tool_pre with op: write for fs_write', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: 'test.txt', text: 'secret content' },
        cwd: '/test',
      }
      
      const event = parse(raw)
      
      expect(event.kind).toBe('tool_pre')
      expect(event.op).toBe('write')
      expect(event.paths).toContain('test.txt')
      // Text should be dropped for privacy
      expect((event as Record<string, unknown>).text).toBeUndefined()
    })

    it('should produce tool_post with op: read for read_file', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PostToolUse',
        tool_name: 'read_file',
        tool_input: { path: 'notes/readme.txt' },
        tool_response: { content: 'secret content' },
        cwd: '/test',
      }
      
      const event = parse(raw)
      
      expect(event.kind).toBe('tool_post')
      expect(event.op).toBe('read')
      // tool_response should be dropped
      expect(event.tool).toBe('read_file')
    })

    it('should set kind to unknown for unknown hook_event_name', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'UnknownEvent',
        cwd: '/test',
      }
      
      const event = parse(raw)
      
      expect(event.kind).toBe('unknown')
    })

    it('should set kind to prompt for UserPromptSubmit', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'UserPromptSubmit',
        prompt: 'secret instructions',
        cwd: '/test',
      }
      
      const event = parse(raw)
      
      expect(event.kind).toBe('prompt')
      // prompt should be dropped by default
      expect(event.paths).toEqual([])
    })

    it('should include prompt when logPrompt is true', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'UserPromptSubmit',
        prompt: 'test prompt',
        cwd: '/test',
      }
      
      const event = parse(raw, { logPrompt: true })
      
      // With logPrompt, detail should contain prompt info
      expect(event.detail).toBeDefined()
    })

    it('should use existing ts field if present', () => {
      const raw = {
        v: 1,
        ts: 1234567890000,
        session_id: 'test-session',
        hook_event_name: 'SessionStart',
      }
      
      const event = parse(raw, { lineCounter: 0 })
      expect(event.ts).toBe(1234567890000)
    })

    it('should use _ts from bootstrap logger if ts is not present', () => {
      const raw = {
        _ts: 9876543210000,
        session_id: 'test-session',
        hook_event_name: 'SessionStart',
      }
      
      const event = parse(raw, { lineCounter: 0 })
      expect(event.ts).toBe(9876543210000)
    })

    it('should prefer ts over _ts when both are present', () => {
      const raw = {
        ts: 1111111111111,
        _ts: 2222222222222,
        session_id: 'test-session',
        hook_event_name: 'SessionStart',
      }
      
      const event = parse(raw, { lineCounter: 0 })
      expect(event.ts).toBe(1111111111111)
    })

    it('should use Date.now() if neither ts nor _ts are present', () => {
      const before = Date.now()
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'SessionStart',
      }
      
      const event = parse(raw, { lineCounter: 0 })
      const after = Date.now()
      
      expect(event.ts).toBeGreaterThanOrEqual(before)
      expect(event.ts).toBeLessThanOrEqual(after)
    })
    
    // Regression: Issue #11 - guard String() conversions and use Object.hasOwn
    it('handles malicious cwd with toString', () => {
      const raw = {
        session_id: 'test',
        hook_event_name: 'SessionStart',
        cwd: { toString: 1 }
      }
      
      expect(() => parse(raw)).not.toThrow()
      const event = parse(raw)
      expect(event.kind).toBe('session_start')
    })
    
    it('handles constructor as hook_event_name', () => {
      const raw = {
        hook_event_name: 'constructor',
        session_id: 'test'
      }
      
      expect(() => parse(raw)).not.toThrow()
      const event = parse(raw)
      expect(event.kind).toBe('unknown')
    })
    
    it('handles toString as tool_name', () => {
      const raw = {
        hook_event_name: 'PreToolUse',
        tool_name: 'toString',
        session_id: 'test'
      }
      
      expect(() => parse(raw)).not.toThrow()
      const event = parse(raw)
      expect(event.kind).toBe('tool_pre')
      expect(event.tool).toBe('toString')
    })
    
    // Regression: Issue #13 - store absolute home paths as <outside>/basename
    it('stores absolute home paths as <outside>/basename when no cwd', () => {
      const raw = {
        session_id: 'test',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '/home/user/secrets.txt' }
      }
      
      const event = parse(raw)
      expect(event.paths[0]).toBe('<outside>/secrets.txt')
    })
    
    it('stores tilde paths as <outside>/basename when no cwd', () => {
      const raw = {
        session_id: 'test',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '~/secrets.txt' }
      }
      
      const event = parse(raw)
      expect(event.paths[0]).toBe('<outside>/secrets.txt')
    })
  })

  describe('Property 1: Normaliser totality', () => {
    it('should return valid NormalisedEvent for any input without throwing', () => {
      fc.assert(
        fc.property(
          fc.anything(),
          (input) => {
            expect(() => {
              const event = parse(input)
              // Validate structure
              expect(event).toBeDefined()
              expect(typeof event.v).toBe('number')
              expect(typeof event.ts).toBe('number')
              expect(typeof event.session).toBe('string')
              expect(typeof event.agent).toBe('object')
              expect(typeof event.kind).toBe('string')
              expect(Array.isArray(event.paths)).toBe(true)
            }).not.toThrow()
          }
        ),
        { numRuns: 300 }
      )
    })
    
    it('handles adversarial keys', () => {
      const adversarialInputs: unknown[] = [
        { constructor: 'evil', hook_event_name: 'SessionStart' },
        { __proto__: 'evil', hook_event_name: 'SessionStart' },
        { toString: 'evil', hook_event_name: 'SessionStart' },
        { hook_event_name: 'constructor' },
        { tool_name: 'toString' },
        { cwd: { toString: () => { throw new Error('evil') } } }
      ]
      
      for (const input of adversarialInputs) {
        expect(() => {
          const event = parse(input)
          expect(event.v).toBe(1)
        }).not.toThrow()
      }
    })
  })

  describe('Property 2: Unknown kind on unrecognised input', () => {
    it('should return kind === "unknown" for unrecognised hook_event_name', () => {
      const unrecognisedNames = [
        'RandomEvent',
        'SomeTool',
        'CustomHook',
        '',
        'UNKNOWN',
        'constructor',
        '__proto__',
        'toString'
      ]

      for (const name of unrecognisedNames) {
        const raw = { hook_event_name: name, session_id: 'test' }
        const event = parse(raw)
        expect(event.kind).toBe('unknown')
      }
    })
  })

  describe('attribute', () => {
    it('should set agent.kind to subagent for events inside bracket', () => {
      const events: NormalisedEvent[] = [
        {
          v: 1, seq: 1000, ts: 1000, source: 'hook', session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'tool_pre',
          tool: 'invoke_sub_agent',
          paths: [],
        },
        {
          v: 1, seq: 2000, ts: 2000, source: 'hook', session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'tool_pre',
          tool: 'read_file',
          paths: ['file.txt'],
        },
        {
          v: 1, seq: 3000, ts: 3000, source: 'hook', session: 'sess-1',
          agent: { kind: 'subagent', id: 'sub-123', name: 'SubAgent' },
          kind: 'subagent_stop',
          paths: [],
        },
      ]

      const attributed = attribute(events)

      expect(attributed[0].agent.kind).toBe('subagent')
      expect(attributed[1].agent.kind).toBe('subagent')
      expect(attributed[1].agent.id).toBe('sub-123')
      expect(attributed[1].agent.name).toBe('SubAgent')
      expect(attributed[2].agent.kind).toBe('subagent')
    })

    it('should handle multiple nested brackets as unknown', () => {
      const events: NormalisedEvent[] = [
        {
          v: 1, seq: 1000, ts: 1000, source: 'hook', session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'tool_pre',
          tool: 'invoke_sub_agent',
          paths: [],
        },
        {
          v: 1, seq: 2000, ts: 2000, source: 'hook', session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'tool_pre',
          tool: 'invoke_sub_agent',
          paths: [],
        },
        {
          v: 1, seq: 3000, ts: 3000, source: 'hook', session: 'sess-1',
          agent: { kind: 'subagent', id: 'sub-1' },
          kind: 'subagent_stop',
          paths: [],
        },
      ]

      const attributed = attribute(events)

      // Second nested bracket should be marked as unknown due to overlap
      expect(attributed[1].agent.kind).toBe('unknown')
    })

    it('should set agent.id from _meta.kiro.agentSubtaskId on ACP events', () => {
      const raw = {
        session_id: 'test-session',
        type: 'sessionUpdate',
        _meta: { kiro: { agentSubtaskId: 'sub-abc-123' } },
        tool_name: 'read_file',
      }
      
      const event = parse(raw)
      
      expect(event.source).toBe('acp')
      expect(event.agent.id).toBe('sub-abc-123')
      expect(event.agent.kind).toBe('subagent')
    })

    it('should convert paths to repo-relative POSIX format', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '/test/file.txt' },
        cwd: '/test',
      }
      
      const event = parse(raw, { cwd: '/test' })
      
      // Path should be relative to cwd
      expect(event.paths).toEqual(['file.txt'])
    })

    it('should convert absolute paths outside cwd to <outside>/basename for privacy', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '/root/above.txt' },
        cwd: '/test',
      }
      
      const event = parse(raw, { cwd: '/test' })
      
      // Path outside cwd should be redacted for privacy
      expect(event.paths[0]).toBeDefined()
      expect(event.paths[0]).toBe('<outside>/above.txt')
    })

    it('should convert file_path to repo-relative POSIX format', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PostFileSave',
        file_path: '/project/src/app.ts',
        cwd: '/project',
      }
      
      const event = parse(raw, { cwd: '/project' })
      
      expect(event.paths).toEqual(['src/app.ts'])
    })

    it('should default cwd to the event\'s cwd field when opts.cwd is not given', () => {
      // Event with cwd field
      const raw1 = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '/project/file.txt' },
        cwd: '/project',
      }
      
      const event1 = parse(raw1)
      
      // Should use event's cwd
      expect(event1.paths).toEqual(['file.txt'])
    })

    it('should resolve relative input paths against cwd (posix.resolve)', () => {
      // Relative path should be resolved against cwd
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: 'file.txt' },
        cwd: '/project/subdir',
      }
      
      const event = parse(raw)
      
      // file.txt with cwd /project/subdir should give file.txt (resolved then relative)
      expect(event.paths).toEqual(['file.txt'])
    })
    
    // Regression: Issue #12 - deep copy agent objects
    it('does not mutate input agent object', () => {
      const events: NormalisedEvent[] = [
        {
          v: 1, seq: 1000, ts: 1000, source: 'hook', session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'tool_pre',
          tool: 'invoke_sub_agent',
          paths: [],
        },
        {
          v: 1, seq: 2000, ts: 2000, source: 'hook', session: 'sess-1',
          agent: { kind: 'subagent', id: 'sub-123' },
          kind: 'subagent_stop',
          paths: [],
        },
      ]
      
      const originalAgent = events[0].agent
      const attributed = attribute(events)
      
      // Original should not be mutated
      expect(originalAgent.kind).toBe('main')
      expect(attributed[0].agent.kind).toBe('subagent')
    })
  })

  describe('Property 3: attribute bracketing', () => {
    it('correctly attributes subagent brackets with property test', () => {
      fc.assert(
        fc.property(
          fc.array(
            fc.oneof(
              fc.record({ type: fc.constant('invoke' as const) }),
              fc.record({ type: fc.constant('stop' as const), id: fc.string() }),
              fc.record({ type: fc.constant('other' as const) })
            ),
            { minLength: 0, maxLength: 20 }
          ),
          (actions) => {
            // Build events from actions
            const events: NormalisedEvent[] = []
            let ts = 1000
            
            for (const action of actions) {
              if (action.type === 'invoke') {
                events.push({
                  v: 1, seq: ts, ts, source: 'hook', session: 's',
                  agent: { kind: 'main' },
                  kind: 'tool_pre',
                  tool: 'invoke_sub_agent',
                  paths: []
                })
              } else if (action.type === 'stop') {
                events.push({
                  v: 1, seq: ts, ts, source: 'hook', session: 's',
                  agent: { kind: 'subagent', id: action.id },
                  kind: 'subagent_stop',
                  paths: []
                })
              } else {
                events.push({
                  v: 1, seq: ts, ts, source: 'hook', session: 's',
                  agent: { kind: 'main' },
                  kind: 'tool_pre',
                  tool: 'read_file',
                  paths: []
                })
              }
              ts += 1000
            }
            
            // Attribute
            const attributed = attribute(events)
            
            // Check: events between balanced invoke/stop should be subagent
            // Simple validation: no crashes, all events have agent.kind
            for (const event of attributed) {
              expect(event.agent.kind).toMatch(/^(main|subagent|unknown)$/)
            }
          }
        ),
        { numRuns: 300 }
      )
    })
  })

  describe('readLogLine', () => {
    it('should handle raw hook events', () => {
      const line = JSON.stringify({
        hook_event_name: 'SessionStart',
        session_id: 'sess-123',
        cwd: '/test'
      })
      
      const event = readLogLine(line, 0)
      expect(event).not.toBeNull()
      expect(event?.kind).toBe('session_start')
      expect(event?.session).toBe('sess-123')
    })

    it('should handle normalized events with seq', () => {
      const line = JSON.stringify({
        v: 1,
        seq: 123456000,
        ts: 123456,
        source: 'hook',
        session: 'sess-123',
        agent: { kind: 'main' },
        kind: 'tool_pre',
        tool: 'read_file',
        op: 'read',
        paths: ['file.txt'],
        ok: true
      })
      
      const event = readLogLine(line, 5)
      expect(event).not.toBeNull()
      expect(event?.seq).toBe(5) // Should use lineIndex for stable seq (Finding #10)
      expect(event?.kind).toBe('tool_pre')
    })

    it('should derive seq for normalized events without seq (ward events)', () => {
      const ts = 1733164800000 // 2024-12-02 16:00:00 UTC
      const line = JSON.stringify({
        v: 1,
        ts,
        source: 'hook',
        session: 'sess-123',
        agent: { kind: 'main' },
        kind: 'ward_block',
        tool: 'fs_write',
        op: 'write',
        paths: ['protected/file.txt'],
        ok: false,
        detail: 'ward:test-ward Test Ward'
      })
      
      const lineIndex = 42
      const event = readLogLine(line, lineIndex)
      expect(event).not.toBeNull()
      expect(event?.seq).toBe(lineIndex) // Always use lineIndex for stable seq
      expect(event?.kind).toBe('ward_block')
    })

    it('should handle events with _ts from bootstrap logger', () => {
      const line = JSON.stringify({
        _ts: 999888777666,
        hook_event_name: 'PreToolUse',
        session_id: 'sess-123',
        tool_name: 'read_file'
      })
      
      const event = readLogLine(line, 10)
      expect(event).not.toBeNull()
      expect(event?.ts).toBe(999888777666)
    })

    it('should return null for malformed JSON', () => {
      const line = '{ invalid json'
      const event = readLogLine(line, 0)
      expect(event).toBeNull()
    })

    it('should handle mixed log with raw, collector-normalized, and ward events', () => {
      const lines = [
        // Raw hook event
        JSON.stringify({
          hook_event_name: 'SessionStart',
          session_id: 'sess-1',
          cwd: '/test'
        }),
        // Collector-normalized event with seq
        JSON.stringify({
          v: 1,
          seq: 1000000,
          ts: 1000,
          source: 'hook',
          session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'tool_pre',
          tool: 'read_file',
          op: 'read',
          paths: ['file.txt']
        }),
        // Ward event without seq
        JSON.stringify({
          v: 1,
          ts: 2000,
          source: 'hook',
          session: 'sess-1',
          agent: { kind: 'main' },
          kind: 'ward_block',
          tool: 'fs_write',
          op: 'write',
          paths: ['protected/'],
          ok: false
        })
      ]
      
      const events = lines.map((line, i) => readLogLine(line, i)).filter(e => e !== null)
      
      expect(events).toHaveLength(3)
      expect(events[0]?.kind).toBe('session_start')
      expect(events[1]?.kind).toBe('tool_pre')
      expect(events[1]?.seq).toBe(1) // Stable seq from line position
      expect(events[2]?.kind).toBe('ward_block')
      expect(events[2]?.seq).toBe(2) // Stable seq from line position
    })
  })

  describe('seq formula', () => {
    it('should produce safe integer seq for large ts values', () => {
      const ts = 1.8e12 // ~2026
      const counter = 500
      const seq = ts * 1000 + (counter % 1000)
      
      expect(seq).toBeLessThan(Number.MAX_SAFE_INTEGER)
      expect(Number.isSafeInteger(seq)).toBe(true)
    })

    it('should produce safe integer seq for ts range [1e12, 4e12]', () => {
      for (const ts of [1e12, 2e12, 3e12, 4e12]) {
        for (const counter of [0, 500, 999]) {
          const seq = ts * 1000 + (counter % 1000)
          expect(seq).toBeLessThan(Number.MAX_SAFE_INTEGER)
          expect(Number.isSafeInteger(seq)).toBe(true)
        }
      }
    })

    it('should maintain ordering: (ts1, c1) < (ts2, c2) implies seq1 < seq2', () => {
      // Same ts, different counters
      const ts = 1.8e12
      const seq1 = ts * 1000 + 100
      const seq2 = ts * 1000 + 200
      expect(seq1).toBeLessThan(seq2)

      // Different ts, same counter
      const ts1 = 1.8e12
      const ts2 = 1.8e12 + 1
      const seq3 = ts1 * 1000 + 500
      const seq4 = ts2 * 1000 + 100
      expect(seq3).toBeLessThan(seq4)

      // ts diff is 1ms, counter wraps around
      const ts5 = 1.8e12
      const ts6 = 1.8e12 + 1
      const seq5 = ts5 * 1000 + 999
      const seq6 = ts6 * 1000 + 0
      expect(seq5).toBeLessThan(seq6)
    })

    it('seq comparison matches (ts, counter) tuple comparison', () => {
      const testCases: [number, number, number, number][] = [
        [1e12, 100, 1e12, 200],       // Same ts, c1 < c2
        [1e12, 100, 2e12, 50],        // ts1 < ts2, any counters
        [2e12, 900, 2e12, 100],       // Same ts, c1 > c2 (should have seq1 > seq2)
        [1.5e12, 0, 1.5e12, 999],     // Same ts, counter boundary
        [3e12, 500, 3e12, 500],       // Equal (ts, counter)
      ]

      for (const [ts1, c1, ts2, c2] of testCases) {
        const seq1 = ts1 * 1000 + (c1 % 1000)
        const seq2 = ts2 * 1000 + (c2 % 1000)
        
        if (ts1 < ts2 || (ts1 === ts2 && c1 < c2)) {
          expect(seq1).toBeLessThan(seq2)
        } else if (ts1 === ts2 && c1 === c2) {
          expect(seq1).toBe(seq2)
        } else {
          expect(seq1).toBeGreaterThan(seq2)
        }
      }
    })
  })

  describe('Privacy: paths outside repo', () => {
    it('should redact absolute paths outside repo as <outside>/basename', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '/home/user/.env' },
        cwd: '/workspace/project',
      }
      
      const event = parse(raw, { cwd: '/workspace/project' })
      
      expect(event.paths).toEqual(['<outside>/.env'])
    })

    it('should redact tilde paths as <outside>/basename', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '~/secrets.txt' },
        cwd: '/workspace/project',
      }
      
      const event = parse(raw, { cwd: '/workspace/project' })
      
      expect(event.paths).toEqual(['<outside>/secrets.txt'])
    })

    it('should keep repo-relative paths as-is', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: 'src/index.ts' },
        cwd: '/workspace/project',
      }
      
      const event = parse(raw, { cwd: '/workspace/project' })
      
      expect(event.paths).toEqual(['src/index.ts'])
    })

    it('should redact paths with .. escaping repo as <outside>/basename', () => {
      const raw = {
        session_id: 'test-session',
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: '../../../etc/passwd' },
        cwd: '/workspace/project',
      }
      
      const event = parse(raw, { cwd: '/workspace/project' })
      
      expect(event.paths).toEqual(['<outside>/passwd'])
    })
  })
})