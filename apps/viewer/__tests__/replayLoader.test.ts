import { describe, it, expect } from 'vitest'
import { deriveRoomsFromEvents } from '../src/lib/replayLoader'
import { parse } from '@poltergeist/schema'
import type { NormalisedEvent } from '@poltergeist/schema'

describe('replayLoader', () => {
  it('normalizes raw hook event line', () => {
    const rawLine = {
      session_id: 'sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375',
      hook_event_name: 'PostToolUse',
      cwd: '/tmp/polt-hooktest',
      tool_name: 'read_file',
      tool_input: { path: '/tmp/polt-hooktest/notes/readme.txt' },
      tool_response: 'file contents...',
    }

    const event = parse(rawLine, { cwd: '/tmp/polt-hooktest', lineCounter: 0 })

    expect(event.kind).toBe('tool_post')
    expect(event.tool).toBe('read_file')
    expect(event.op).toBe('read')
    expect(event.paths).toEqual(['notes/readme.txt'])
    expect(event.session).toBe('sess_91ed4c8f-d91d-46e2-a7e3-6fbe38b1e375')
  })

  it('derives rooms from events when tree is not provided', () => {
    const events: NormalisedEvent[] = [
      {
        v: 1,
        seq: 1,
        ts: 1000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'read',
        paths: ['packages/schema/src/index.ts', 'packages/reducer/src/index.ts'],
      },
      {
        v: 1,
        seq: 2,
        ts: 2000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'write',
        paths: ['apps/viewer/src/main.ts'],
      },
      {
        v: 1,
        seq: 3,
        ts: 3000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'read',
        paths: ['README.md'],
      },
    ]

    const rooms = deriveRoomsFromEvents(events)

    expect(rooms.packages).toBeGreaterThan(0)
    expect(rooms.apps).toBeGreaterThan(0)
    expect(rooms['Foyer (repo root)']).toBeGreaterThan(0) // README.md at root
  })

  it('handles paths at repo root correctly', () => {
    const events: NormalisedEvent[] = [
      {
        v: 1,
        seq: 1,
        ts: 1000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'read',
        paths: ['package.json', 'tsconfig.json'],
      },
    ]

    const rooms = deriveRoomsFromEvents(events)

    expect(rooms['Foyer (repo root)']).toBe(2)
  })

  it('counts unique files per room', () => {
    const events: NormalisedEvent[] = [
      {
        v: 1,
        seq: 1,
        ts: 1000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'read',
        paths: ['src/index.ts'],
      },
      {
        v: 1,
        seq: 2,
        ts: 2000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'read',
        paths: ['src/index.ts'], // Same file touched again
      },
      {
        v: 1,
        seq: 3,
        ts: 3000,
        source: 'hook',
        session: 'sess_test',
        agent: { kind: 'main' },
        kind: 'tool_post',
        op: 'write',
        paths: ['src/main.ts'],
      },
    ]

    const rooms = deriveRoomsFromEvents(events)

    expect(rooms.src).toBe(2) // Two unique files: index.ts and main.ts
  })
})
