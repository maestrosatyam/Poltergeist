import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'child_process'
import { join } from 'path'
import { readFileSync, rmSync, existsSync, mkdirSync } from 'fs'

// We'll use a temporary directory for each test
const testDir = join(__dirname, '.test-collector')

describe('collector', () => {
  beforeEach(() => {
    // Clean up test directory before each test
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true })
    }
    mkdirSync(testDir, { recursive: true })
  })

  afterEach(() => {
    // Clean up test directory after each test
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true, force: true })
    }
  })

  it('should process a PreToolUse event and append to events.jsonl', () => {
    const trigger = 'PreToolUse'
    
    // Create a fs_write fixture payload
    const payload = {
      session_id: 'test-session-123',
      hook_event_name: 'PreToolUse',
      tool_name: 'fs_write',
      tool_input: { path: '/test/file.txt', text: 'secret content' },
      cwd: '/test',
    }
    
    // Run the collector as a child process
    const collectorPath = join(__dirname, '../dist/index.js')
    const output = execFileSync(process.execPath, [collectorPath, trigger], {
      input: JSON.stringify(payload),
      cwd: testDir,
      encoding: 'utf-8',
    })
    
    // Assert exit code is 0 (no exception thrown by execFileSync)
    expect(output).toBe('')
    
    // Assert events.jsonl was created
    const eventsPath = join(testDir, '.poltergeist/events.jsonl')
    expect(existsSync(eventsPath)).toBe(true)
    
    // Read and parse the event
    const content = readFileSync(eventsPath, 'utf-8')
    const lines = content.trim().split('\n').filter(l => l.length > 0)
    expect(lines.length).toBe(1)
    
    const event = JSON.parse(lines[0])
    
    // Assert event structure
    expect(event.v).toBe(1)
    expect(event.kind).toBe('tool_pre')
    expect(event.op).toBe('write')
    expect(event.paths).toContain('file.txt')
    // Text should be dropped for privacy
    expect((event as Record<string, unknown>).text).toBeUndefined()
  })

  it('should process malformed JSON and log error, exit 0', () => {
    const trigger = 'PreToolUse'
    
    // Malformed JSON
    const malformed = '{ invalid json'
    
    // Run the collector as a child process
    const collectorPath = join(__dirname, '../dist/index.js')
    const output = execFileSync(process.execPath, [collectorPath, trigger], {
      input: malformed,
      cwd: testDir,
      encoding: 'utf-8',
    })
    
    // Assert exit code is 0
    expect(output).toBe('')
    
    // Assert collector-errors.log was created
    const errorLogPath = join(testDir, '.poltergeist/collector-errors.log')
    expect(existsSync(errorLogPath)).toBe(true)
    
    // Assert events.jsonl was NOT created (since parsing failed)
    const eventsPath = join(testDir, '.poltergeist/events.jsonl')
    expect(existsSync(eventsPath)).toBe(false)
  })

  it('should measure p95 latency over 100 invocations', () => {
    const trigger = 'PreToolUse'
    
    // Create a simple payload
    const payload = {
      session_id: 'test-session',
      hook_event_name: 'SessionStart',
      cwd: '/test',
    }
    
    const collectorPath = join(__dirname, '../dist/index.js')
    const latencies: number[] = []
    
    for (let i = 0; i < 100; i++) {
      const startTime = process.hrtime.bigint()
      
      execFileSync(process.execPath, [collectorPath, trigger], {
        input: JSON.stringify(payload),
        cwd: testDir,
        encoding: 'utf-8',
      })
      
      const endTime = process.hrtime.bigint()
      const elapsedMs = Number(endTime - startTime) / 1_000_000
      latencies.push(elapsedMs)
    }
    
    // Calculate p95
    latencies.sort((a, b) => a - b)
    const p95Index = Math.floor(latencies.length * 0.95)
    const p95 = latencies[p95Index]
    
    // p95 should be less than 500ms (includes Node.js process startup overhead)
    expect(p95).toBeLessThan(500)
  })

  it('should handle different hook event types correctly', () => {
    const testCases = [
      {
        name: 'PostFileSave',
        payload: {
          session_id: 'test-session',
          hook_event_name: 'PostFileSave',
          file_path: '/test/notes/hello.txt',
          cwd: '/test',
        },
        expectedKind: 'file_save',
      },
      {
        name: 'PostToolUse for read',
        payload: {
          session_id: 'test-session',
          hook_event_name: 'PostToolUse',
          tool_name: 'read_file',
          tool_input: { path: '/test/readme.txt' },
          tool_response: 'file contents',
          cwd: '/test',
        },
        expectedKind: 'tool_post',
        expectedOp: 'read',
      },
      {
        name: 'SubagentStop',
        payload: {
          session_id: 'test-session',
          hook_event_name: 'SubagentStop',
          agent_id: 'sub-123',
          agent_name: 'SubAgent',
          last_assistant_message: 'done',
          cwd: '/test',
        },
        expectedKind: 'subagent_stop',
      },
    ]

    for (const testCase of testCases) {
      const collectorPath = join(__dirname, '../dist/index.js')
      execFileSync(process.execPath, [collectorPath, testCase.name], {
        input: JSON.stringify(testCase.payload),
        cwd: testDir,
        encoding: 'utf-8',
      })
    }

    // Read all events
    const eventsPath = join(testDir, '.poltergeist/events.jsonl')
    const content = readFileSync(eventsPath, 'utf-8')
    const lines = content.trim().split('\n').filter(l => l.length > 0)
    
    expect(lines.length).toBe(3)
    
    for (let i = 0; i < lines.length; i++) {
      const event = JSON.parse(lines[i])
      expect(event.kind).toBe(testCases[i].expectedKind)
      if (testCases[i].expectedOp) {
        expect(event.op).toBe(testCases[i].expectedOp)
      }
    }
  })
})