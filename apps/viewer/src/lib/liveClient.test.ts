/**
 * Tests for LiveClient WebSocket connection and reconnection logic
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { LiveClient } from './liveClient'
import type { NormalisedEvent } from '@poltergeist/schema'

// Mock WebSocket
class MockWebSocket {
  url: string
  readyState: number = 0 // WebSocket.CONNECTING
  onopen: ((ev: Event) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null

  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  constructor(url: string) {
    this.url = url
    setTimeout(() => this.simulateOpen(), 10)
  }

  simulateOpen() {
    this.readyState = 1 // WebSocket.OPEN
    if (this.onopen) {
      this.onopen(new Event('open'))
    }
  }

  simulateMessage(data: string) {
    if (this.onmessage) {
      this.onmessage(new MessageEvent('message', { data }))
    }
  }

  simulateClose() {
    this.readyState = 3 // WebSocket.CLOSED
    if (this.onclose) {
      this.onclose(new CloseEvent('close'))
    }
  }

  close() {
    this.simulateClose()
  }

  send(_data: string) {
    // Mock send
  }
}

describe('LiveClient', () => {
  let mockFetch: any
  let mockWebSocket: typeof MockWebSocket

  beforeEach(() => {
    // Mock global fetch
    mockFetch = vi.fn()
    global.fetch = mockFetch

    // Mock WebSocket
    mockWebSocket = MockWebSocket as any
    global.WebSocket = mockWebSocket as any
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.restoreAllMocks()
  })

  it('connects to WebSocket with token', async () => {
    const onEvent = vi.fn()
    const onConnected = vi.fn()

    const client = new LiveClient({
      wsUrl: 'ws://localhost:7777/ws',
      token: 'test-token',
      onEvent,
      onConnected,
    })

    await client.connect()

    // Wait for connection
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(onConnected).toHaveBeenCalled()
    expect(client.isConnected()).toBe(true)
  })

  it('receives events over WebSocket', async () => {
    const events: NormalisedEvent[] = []
    let ws: MockWebSocket | null = null

    const client = new LiveClient({
      wsUrl: 'ws://localhost:7777/ws',
      token: 'test-token',
      onEvent: (event) => events.push(event),
    })

    // Capture WebSocket instance
    const originalWebSocket = global.WebSocket
    global.WebSocket = function(url: string) {
      ws = new MockWebSocket(url) as any
      return ws as any
    } as any

    await client.connect()
    await new Promise(resolve => setTimeout(resolve, 50))

    // Send events
    const event1: NormalisedEvent = {
      v: 1,
      seq: 1,
      ts: Date.now(),
      source: 'hook',
      session: 'test',
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: [],
    }

    const event2: NormalisedEvent = {
      ...event1,
      seq: 2,
      kind: 'tool_pre',
      tool: 'fs_write',
      op: 'write',
    }

    ws!.simulateMessage(JSON.stringify(event1))
    ws!.simulateMessage(JSON.stringify(event2))

    await new Promise(resolve => setTimeout(resolve, 10))

    expect(events).toHaveLength(2)
    expect(events[0].seq).toBe(1)
    expect(events[1].seq).toBe(2)

    global.WebSocket = originalWebSocket
  })

  it('fetches missed events on reconnect', async () => {
    const events: NormalisedEvent[] = []

    // Mock fetch to return events
    mockFetch.mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        v: 1,
        seq: 10,
        ts: Date.now(),
        source: 'hook',
        session: 'test',
        agent: { kind: 'main' },
        kind: 'tool_pre',
        paths: [],
      }) + '\n',
    })

    const client = new LiveClient({
      wsUrl: 'ws://localhost:7777/ws',
      token: 'test-token',
      onEvent: (event) => events.push(event),
    })

    // Simulate having a last seq
    ;(client as any).lastSeq = 5

    await client.connect()
    await new Promise(resolve => setTimeout(resolve, 50))

    // Should have fetched events after seq 5
    expect(mockFetch).toHaveBeenCalledWith('/api/events?after=5')
    expect(events.length).toBeGreaterThan(0)
  })

  it('deduplicates events by seq', async () => {
    const events: NormalisedEvent[] = []
    let ws: MockWebSocket | null = null

    const client = new LiveClient({
      wsUrl: 'ws://localhost:7777/ws',
      token: 'test-token',
      onEvent: (event) => events.push(event),
    })

    const originalWebSocket = global.WebSocket
    global.WebSocket = function(url: string) {
      ws = new MockWebSocket(url) as any
      return ws as any
    } as any

    await client.connect()
    await new Promise(resolve => setTimeout(resolve, 50))

    const event: NormalisedEvent = {
      v: 1,
      seq: 1,
      ts: Date.now(),
      source: 'hook',
      session: 'test',
      agent: { kind: 'main' },
      kind: 'session_start',
      paths: [],
    }

    // Send same event twice
    ws!.simulateMessage(JSON.stringify(event))
    ws!.simulateMessage(JSON.stringify(event))

    await new Promise(resolve => setTimeout(resolve, 10))

    // Should only have received it once
    expect(events).toHaveLength(1)

    global.WebSocket = originalWebSocket
  })

  it('reconnects with exponential backoff', async () => {
    vi.useFakeTimers()

    const onReconnecting = vi.fn()
    let ws: MockWebSocket | null = null

    const client = new LiveClient({
      wsUrl: 'ws://localhost:7777/ws',
      token: 'test-token',
      onEvent: () => {},
      onReconnecting,
    })

    const originalWebSocket = global.WebSocket
    global.WebSocket = function(url: string) {
      ws = new MockWebSocket(url) as any
      return ws as any
    } as any

    await client.connect()
    vi.advanceTimersByTime(50)

    // Simulate connection drop
    ws!.simulateClose()

    // Should schedule reconnect
    expect(onReconnecting).toHaveBeenCalledWith(1000) // First backoff: 1s

    // Advance and simulate another failure
    vi.advanceTimersByTime(1100)
    ws!.simulateClose()

    expect(onReconnecting).toHaveBeenCalledWith(2000) // Second backoff: 2s

    vi.useRealTimers()
    global.WebSocket = originalWebSocket
  })

  it('stops reconnecting when disconnected intentionally', async () => {
    vi.useFakeTimers()

    const onReconnecting = vi.fn()
    let ws: MockWebSocket | null = null

    const client = new LiveClient({
      wsUrl: 'ws://localhost:7777/ws',
      token: 'test-token',
      onEvent: () => {},
      onReconnecting,
    })

    const originalWebSocket = global.WebSocket
    global.WebSocket = function(url: string) {
      ws = new MockWebSocket(url) as any
      return ws as any
    } as any

    await client.connect()
    vi.advanceTimersByTime(50)

    // Disconnect intentionally
    client.disconnect()

    vi.advanceTimersByTime(5000)

    // Should not attempt reconnect
    expect(onReconnecting).not.toHaveBeenCalled()

    vi.useRealTimers()
    global.WebSocket = originalWebSocket
  })
})
