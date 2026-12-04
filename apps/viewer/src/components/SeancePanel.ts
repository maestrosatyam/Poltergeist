/**
 * Séance Panel - Shows who touched a room
 */

import type { NormalisedEvent } from '@poltergeist/schema'

export interface SeancePanelOptions {
  events: NormalisedEvent[]
  onSeek?: (timestamp: number) => void
}

export class SeancePanel {
  private panel: HTMLElement | null = null
  private events: NormalisedEvent[]
  private onSeek?: (timestamp: number) => void
  
  constructor(options: SeancePanelOptions) {
    this.events = options.events
    this.onSeek = options.onSeek
  }
  
  public open(roomName: string, roomPath: string): void {
    this.close() // Close any existing panel
    
    // Filter events that touched this room
    const roomEvents = this.events.filter(e => {
      return e.paths.some(p => p.startsWith(roomPath) || roomPath === '.')
    })
    
    // A room no agent touched still answers (a click that does nothing reads as broken)
    
    // Group by session
    const sessionEvents = new Map<string, NormalisedEvent[]>()
    for (const event of roomEvents) {
      const session = event.session || 'unknown'
      if (!sessionEvents.has(session)) {
        sessionEvents.set(session, [])
      }
      sessionEvents.get(session)!.push(event)
    }
    
    // Create panel
    this.panel = document.createElement('div')
    this.panel.className = 'seance'
    this.panel.setAttribute('role', 'dialog')
    this.panel.setAttribute('aria-modal', 'true')
    this.panel.setAttribute('aria-labelledby', 'seance-title')
    
    const title = document.createElement('h2')
    title.id = 'seance-title'
    title.textContent = `Who touched ${roomName}?`
    this.panel.appendChild(title)
    
    const closeBtn = document.createElement('button')
    closeBtn.className = 'seance-close'
    closeBtn.setAttribute('aria-label', 'Close séance')
    closeBtn.textContent = '×'
    closeBtn.addEventListener('click', () => this.close())
    this.panel.appendChild(closeBtn)
    
    const content = document.createElement('div')
    content.className = 'seance-content'
    if (roomEvents.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'seance-empty'
      empty.textContent = `No ghost has touched ${roomName} in this recording. The house only remembers what agents read, write or try to change.`
      content.appendChild(empty)
    }
    
    // List sessions
    for (const [session, events] of sessionEvents) {
      const sessionBlock = document.createElement('div')
      sessionBlock.className = 'seance-session'
      
      const sessionHeader = document.createElement('h3')
      const ghostName = this.getGhostName(session, events[0])
      sessionHeader.textContent = ghostName
      sessionHeader.style.color = this.getGhostColor(session)
      sessionBlock.appendChild(sessionHeader)
      
      const eventList = document.createElement('ul')
      eventList.className = 'seance-events'
      
      // Show up to 20 events per session
      const displayEvents = events.slice(0, 20)
      for (const event of displayEvents) {
        const item = document.createElement('li')
        item.className = 'seance-event'
        item.tabIndex = 0
        item.setAttribute('role', 'button')
        
        const time = new Date(event.ts).toLocaleTimeString()
        const action = this.formatAction(event)
        const pathsText = event.paths.slice(0, 2).join(', ')
        
        const timeSpan = document.createElement('span')
        timeSpan.className = 'seance-time'
        timeSpan.textContent = time
        
        const actionSpan = document.createElement('span')
        actionSpan.className = 'seance-action'
        actionSpan.textContent = action
        
        const pathSpan = document.createElement('span')
        pathSpan.className = 'seance-path'
        pathSpan.textContent = pathsText
        
        item.appendChild(timeSpan)
        item.appendChild(document.createTextNode(' '))
        item.appendChild(actionSpan)
        if (pathsText) {
          item.appendChild(document.createTextNode(' '))
          item.appendChild(pathSpan)
        }
        
        // Click to seek
        item.addEventListener('click', () => {
          this.onSeek?.(event.ts)
          this.close()
        })
        
        item.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            this.onSeek?.(event.ts)
            this.close()
          }
        })
        
        // Highlight blocks
        if (event.kind === 'ward_block') {
          item.classList.add('seance-block')
        }
        
        eventList.appendChild(item)
      }
      
      if (events.length > 20) {
        const more = document.createElement('li')
        more.className = 'seance-more'
        more.textContent = `... and ${events.length - 20} more events`
        eventList.appendChild(more)
      }
      
      sessionBlock.appendChild(eventList)
      content.appendChild(sessionBlock)
    }
    
    this.panel.appendChild(content)
    
    // Add to DOM
    document.body.appendChild(this.panel)
    
    // Focus the title
    title.focus()
    
    // Close on Esc, wherever focus is (clicking the map moves focus out of the panel)
    document.removeEventListener('keydown', this.onEscape)
    document.addEventListener('keydown', this.onEscape)
  }

  private onEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.close()
  }
  
  public close(): void {
    document.removeEventListener('keydown', this.onEscape)
    if (this.panel) {
      this.panel.remove()
      this.panel = null
    }
  }
  
  private getGhostName(session: string, event: NormalisedEvent): string {
    const agentName = event.agent?.name
    if (agentName && agentName !== 'unknown') {
      return agentName
    }
    // Use last 4 chars of session
    const suffix = session.slice(-4)
    return `Ghost ·${suffix}`
  }
  
  private getGhostColor(session: string): string {
    // Simple hash to hue
    let hash = 0
    for (let i = 0; i < session.length; i++) {
      hash = ((hash << 5) - hash) + session.charCodeAt(i)
      hash = hash & hash
    }
    const hue = Math.abs(hash) % 360
    return `hsl(${hue}, 60%, 65%)`
  }
  
  private formatAction(event: NormalisedEvent): string {
    switch (event.kind) {
      case 'file_create':
      case 'file_save':
        return 'wrote'
      case 'file_delete':
        return 'deleted'
      case 'tool_pre':
        if (event.tool === 'read_file') return 'read'
        if (event.tool === 'execute_bash') return 'ran command in'
        return event.tool || 'used tool in'
      case 'ward_block':
        return '⚡ blocked in'
      case 'ward_allow':
        return '✓ allowed in'
      default:
        return event.kind || 'activity in'
    }
  }
  
  public updateEvents(events: NormalisedEvent[]): void {
    this.events = events
  }
}
