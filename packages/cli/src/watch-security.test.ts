/**
 * Security regression tests for watch server
 * Tests for key security findings from the security review
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'fs'
import { resolve } from 'path'

const TEST_ROOT = resolve(__dirname, '../../.test-workspace-watch-security')

describe('Watch server security', () => {
  beforeEach(() => {
    if (existsSync(TEST_ROOT)) {
      rmSync(TEST_ROOT, { recursive: true, force: true })
    }
    mkdirSync(TEST_ROOT, { recursive: true })
    mkdirSync(resolve(TEST_ROOT, '.poltergeist'), { recursive: true })
    mkdirSync(resolve(TEST_ROOT, '.kiro', 'hooks'), { recursive: true })
    mkdirSync(resolve(TEST_ROOT, '.git'), { recursive: true })
    
    // Create empty events.jsonl
    writeFileSync(resolve(TEST_ROOT, '.poltergeist', 'events.jsonl'), '', 'utf-8')
    
    // Create empty wards.json
    writeFileSync(
      resolve(TEST_ROOT, '.poltergeist', 'wards.json'),
      JSON.stringify({ version: 1, wards: [] }, null, 2),
      'utf-8'
    )
    
    process.chdir(TEST_ROOT)
  })

  afterEach(() => {
    if (existsSync(TEST_ROOT)) {
      rmSync(TEST_ROOT, { recursive: true, force: true })
    }
  })

  describe('Finding #5: Atomic wards.json writes with mutex', () => {
    it('should refuse to overwrite corrupted wards.json', async () => {
      // Write corrupted wards.json
      writeFileSync(
        resolve(TEST_ROOT, '.poltergeist', 'wards.json'),
        'not valid json',
        'utf-8'
      )
      
      // loadWards should throw rather than return []
      const { loadWards } = await import('./watch.js')
      await expect(loadWards()).rejects.toThrow()
    })
  })

  describe('Finding #7: Session ID validation', () => {
    it('should validate session ID format', async () => {
      const { isValidSessionId } = await import('./run.js')
      
      expect(isValidSessionId('sess_abc123-XYZ')).toBe(true)
      expect(isValidSessionId('valid-id_123')).toBe(true)
      expect(isValidSessionId('../../../escape')).toBe(false)
      expect(isValidSessionId('a'.repeat(129))).toBe(false)
      expect(isValidSessionId('invalid/path')).toBe(false)
    })
  })

  describe('Finding #9: Privacy whitelist', () => {
    it('should strip non-whitelisted fields from events', async () => {
      // Write an event with extra fields
      const event = {
        hook_event_name: 'PreToolUse',
        tool_name: 'fs_write',
        tool_input: { path: 'secret.txt', text: 'SECRET CONTENT' },
        cwd: TEST_ROOT,
        session_id: 'sess_123'
      }
      
      writeFileSync(
        resolve(TEST_ROOT, '.poltergeist', 'events.jsonl'),
        JSON.stringify(event) + '\n',
        'utf-8'
      )
      
      const { readAllEvents } = await import('./watch.js')
      const events = await readAllEvents()
      
      expect(events.length).toBe(1)
      const result = JSON.stringify(events[0])
      
      // Should NOT contain secret fields
      expect(result).not.toContain('SECRET CONTENT')
      expect(result).not.toContain('text')
      expect(result).not.toContain('tool_input')
    })
  })

  describe('Finding #10: Stable seq for cursor', () => {
    it('should use line position for stable seq', async () => {
      // Write events
      writeFileSync(
        resolve(TEST_ROOT, '.poltergeist', 'events.jsonl'),
        JSON.stringify({ v: 1, seq: 999, ts: Date.now(), session: 'test', kind: 'unknown', source: 'hook', agent: { kind: 'main' }, paths: [] }) + '\n' +
        JSON.stringify({ v: 1, seq: 888, ts: Date.now(), session: 'test', kind: 'unknown', source: 'hook', agent: { kind: 'main' }, paths: [] }) + '\n',
        'utf-8'
      )
      
      const { readAllEvents } = await import('./watch.js')
      const events = await readAllEvents()
      
      // Should have stable seq based on line position, not the original seq
      expect(events[0].seq).toBe(0)
      expect(events[1].seq).toBe(1)
    })
  })

  describe('Finding #12: Path validation', () => {
    it('should reject absolute paths', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['/etc/passwd'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('repo-relative')
    })

    it('should reject paths with ..', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['../../../escape'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('escapes')
    })

    it('should reject paths with control characters', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['path\x00with\x00null'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('control')
    })

    it('should reject globs', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['src/*.ts'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('Globs')
    })

    it('should reject drive letters', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['C:/windows'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('drive')
    })

    it('should reject tilde', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['~/home'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('~')
    })

    it('should deduplicate paths', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test', ['src/', 'src/', './src/'])
      expect(result.valid).toBe(true)
      expect(result.sanitizedPaths?.length).toBeLessThan(3)
    })

    it('should enforce max 50 paths', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const paths = Array.from({ length: 51 }, (_, i) => `dir${i}/`)
      const result = validateWardInput('Test', paths)
      expect(result.valid).toBe(false)
      expect(result.error).toContain('50')
    })

    it('should strip control chars from name', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('Test\x00Ward\x1F', ['src/'])
      expect(result.valid).toBe(true)
      expect(result.sanitizedName).toBe('TestWard')
    })

    it('should enforce max 120 char name', async () => {
      const { validateWardInput } = await import('./watch.js')
      
      const result = validateWardInput('a'.repeat(121), ['src/'])
      expect(result.valid).toBe(false)
      expect(result.error).toContain('120')
    })
  })

  describe('Finding #20: ANSI stripping', () => {
    it('should strip ANSI escape codes', async () => {
      const { stripAnsi } = await import('./run.js')
      
      const input = '\x1B[31mRed text\x1B[0m normal'
      const output = stripAnsi(input)
      
      expect(output).toBe('Red text normal')
      expect(output).not.toContain('\x1B')
    })

    it('should strip control characters except newline', async () => {
      const { stripAnsi } = await import('./run.js')
      
      const input = 'Text\x00with\x01control\x1Fchars\nbut\nkeep\nnewlines'
      const output = stripAnsi(input)
      
      expect(output).not.toContain('\x00')
      expect(output).not.toContain('\x01')
      expect(output).not.toContain('\x1F')
      expect(output).toContain('\n')
    })
  })
})
