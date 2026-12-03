/**
 * Test suite for EventTailer - exactly-once delivery
 * Uses real filesystem and real ws client
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs/promises'
import { existsSync, mkdirSync, rmSync } from 'fs'
import path from 'path'
import http from 'http'
import { WebSocketServer, WebSocket } from 'ws'
import { watch as startWatchServer } from './watch.js'
import crypto from 'crypto'

const TEST_DIR = path.join(process.cwd(), '.test-tailer-' + crypto.randomBytes(4).toString('hex'))
const EVENTS_FILE = path.join(TEST_DIR, '.poltergeist', 'events.jsonl')

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function createTestEvent(index: number): Promise<string> {
  return JSON.stringify({
    hook_event_name: 'PostToolUse',
    cwd: TEST_DIR,
    session_id: 'test-session',
    tool_name: 'read_file',
    tool_input: { path: `file${index}` },
    _ts: 1796260000000 + index
  }) + '\n'
}

describe('EventTailer exactly-once delivery', () => {
  let originalCwd: string
  let server: any
  let port: number
  let token: string

  beforeEach(async () => {
    // Save original cwd
    originalCwd = process.cwd()

    // Create test directory
    if (existsSync(TEST_DIR)) {
      rmSync(TEST_DIR, { recursive: true, force: true })
    }
    mkdirSync(TEST_DIR, { recursive: true })
    mkdirSync(path.join(TEST_DIR, '.poltergeist'), { recursive: true })

    // Create empty events file
    await fs.writeFile(EVENTS_FILE, '')

    // Change to test directory
    process.chdir(TEST_DIR)
  })

  afterEach(async () => {
    // Stop server if running
    if (server) {
      await new Promise<void>(resolve => {
        server.close(() => resolve())
      })
      server = null
    }

    // Restore cwd
    process.chdir(originalCwd)

    // Clean up test directory
    if (existsSync(TEST_DIR)) {
      rmSync(TEST_DIR, { recursive: true, force: true })
    }
  })

  it('should deliver exactly 2000 appended events over websocket', async () => {
    // Pick a random port
    port = 40000 + Math.floor(Math.random() * 20000)

    // Start watch server in background
    const serverPromise = startWatchServer({ port })

    // Wait for server to start
    await sleep(2000)

    // Fetch token from index page
    const response = await fetch(`http://127.0.0.1:${port}/`)
    const html = await response.text()
    const match = html.match(/poltergeist-token" content="([^"]+)"/)
    if (!match) throw new Error('Token not found in HTML')
    token = match[1]

    // Connect websocket
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`, {
      headers: { Origin: `http://127.0.0.1:${port}` }
    })

    await new Promise(resolve => ws.once('open', resolve))

    const receivedEvents: any[] = []
    ws.on('message', (data: Buffer) => {
      const event = JSON.parse(data.toString())
      receivedEvents.push(event)
    })

    // Wait for connection to stabilize
    await sleep(300)

    // Append 2000 events (some bursty, some with delays)
    const N = 2000
    for (let i = 0; i < N; i++) {
      const event = await createTestEvent(i)
      await fs.appendFile(EVENTS_FILE, event)

      // Add small delays every 97 events to simulate burstiness
      if (i % 97 === 0) {
        await sleep(5)
      }
    }

    // Wait for all events to be delivered
    await sleep(3000)

    ws.close()

    // Verify exactly 2000 events received
    expect(receivedEvents.length).toBe(2000)

    // Verify no duplicates
    const seqNumbers = receivedEvents.map(e => e.seq)
    const uniqueSeqs = new Set(seqNumbers)
    expect(uniqueSeqs.size).toBe(2000)

    // Verify sequential seq numbers
    for (let i = 0; i < 2000; i++) {
      expect(seqNumbers[i]).toBe(i)
    }
  }, 30000)

  it('should handle rapid burst of 500 events exactly once', async () => {
    // Pick a random port
    port = 40000 + Math.floor(Math.random() * 20000)

    // Start watch server
    const serverPromise = startWatchServer({ port })
    await sleep(2000)

    // Fetch token
    const response = await fetch(`http://127.0.0.1:${port}/`)
    const html = await response.text()
    const match = html.match(/poltergeist-token" content="([^"]+)"/)
    if (!match) throw new Error('Token not found')
    token = match[1]

    // Connect websocket
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`, {
      headers: { Origin: `http://127.0.0.1:${port}` }
    })

    await new Promise(resolve => ws.once('open', resolve))

    const receivedEvents: any[] = []
    ws.on('message', (data: Buffer) => {
      receivedEvents.push(JSON.parse(data.toString()))
    })

    await sleep(300)

    // Rapid burst: append 500 events with no delays
    for (let i = 0; i < 500; i++) {
      await fs.appendFile(EVENTS_FILE, await createTestEvent(i))
    }

    await sleep(3000)

    ws.close()

    // Verify exactly 500 events
    expect(receivedEvents.length).toBe(500)

    // Verify no duplicates
    const seqNumbers = receivedEvents.map(e => e.seq)
    const uniqueSeqs = new Set(seqNumbers)
    expect(uniqueSeqs.size).toBe(500)
  }, 30000)
})
