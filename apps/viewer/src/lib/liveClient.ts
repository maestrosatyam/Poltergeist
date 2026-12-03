/**
 * WebSocket client for live Poltergeist event streaming
 * Handles connection, reconnection with backoff, and exactly-once delivery
 */

import type { NormalisedEvent } from '@poltergeist/schema'

export interface LiveClientOptions {
  wsUrl: string
  token: string
  onEvent: (event: NormalisedEvent) => void
  onConnected?: () => void
  onDisconnected?: () => void
  onReconnecting?: (delay: number) => void
}

export class LiveClient {
  private ws: WebSocket | null = null
  private options: LiveClientOptions
  private reconnectAttempt = 0
  private reconnectTimer: number | null = null
  private lastSeq = -1
  private intentionallyClosed = false
  private backoffDelays = [1000, 2000, 4000, 8000, 30000] // ms, capped at 30s

  constructor(options: LiveClientOptions) {
    this.options = options
  }

  async connect(): Promise<void> {
    this.intentionallyClosed = false
    
    // Fetch events since last seq before subscribing to WebSocket
    if (this.lastSeq >= 0) {
      await this.fetchMissedEvents()
    }
    
    this.connectWebSocket()
  }

  private async fetchMissedEvents(): Promise<void> {
    try {
      const response = await fetch(`/api/events?after=${this.lastSeq}`)
      if (!response.ok) {
        console.warn('Failed to fetch missed events:', response.status)
        return
      }

      const text = await response.text()
      const lines = text.split('\n').filter(l => l.trim().length > 0)

      for (const line of lines) {
        try {
          const event = JSON.parse(line) as NormalisedEvent
          
          // Skip if already seen
          if (event.seq <= this.lastSeq) continue
          
          this.lastSeq = event.seq
          this.options.onEvent(event)
        } catch (err) {
          console.warn('Failed to parse event line:', err)
        }
      }
    } catch (err) {
      console.warn('Failed to fetch missed events:', err)
    }
  }

  private connectWebSocket(): void {
    if (this.ws && this.ws.readyState !== WebSocket.CLOSED) {
      return
    }

    const url = `${this.options.wsUrl}?token=${encodeURIComponent(this.options.token)}`
    this.ws = new WebSocket(url)

    this.ws.onopen = () => {
      console.log('WebSocket connected')
      this.reconnectAttempt = 0
      this.options.onConnected?.()
    }

    this.ws.onmessage = (event) => {
      try {
        const normalizedEvent = JSON.parse(event.data) as NormalisedEvent
        
        // Exactly-once: skip if already seen
        if (normalizedEvent.seq <= this.lastSeq) {
          return
        }
        
        this.lastSeq = normalizedEvent.seq
        this.options.onEvent(normalizedEvent)
      } catch (err) {
        console.warn('Failed to parse WebSocket message:', err)
      }
    }

    this.ws.onerror = (err) => {
      console.error('WebSocket error:', err)
    }

    this.ws.onclose = () => {
      console.log('WebSocket closed')
      this.options.onDisconnected?.()
      
      if (!this.intentionallyClosed) {
        this.scheduleReconnect()
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return
    }

    const delayIndex = Math.min(this.reconnectAttempt, this.backoffDelays.length - 1)
    const delay = this.backoffDelays[delayIndex]
    
    this.reconnectAttempt++
    this.options.onReconnecting?.(delay)
    
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  disconnect(): void {
    this.intentionallyClosed = true
    
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  getLastSeq(): number {
    return this.lastSeq
  }
}
