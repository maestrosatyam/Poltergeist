/**
 * Possession Panel - Shows a ghost's journey
 */

import type { NormalisedEvent } from '@poltergeist/schema'

export interface PossessionPanelOptions {
  events: NormalisedEvent[]
  onSeek?: (timestamp: number) => void
  onFollow?: (ghostId: string) => void
}

export class PossessionPanel {
  private panel: HTMLElement | null = null
  private events: NormalisedEvent[]
  private onSeek?: (timestamp: number) => void
  private onFollow?: (ghostId: string) => void
  
  constructor(options: PossessionPanelOptions) {
    this.events = options.events
    this.onSeek = options.onSeek
    this.onFollow = options.onFollow
  }
  
  public open(ghostId: string, ghostData: any): void {
    this.close() // Close any existing panel
    
    // Filter events for this ghost
    const ghostEvents = this.events.filter(e => {
      return e.session === ghostData.session || e.agent?.id === ghostId
    })
    
    if (ghostEvents.length === 0) {
      return
    }
    
    // Create panel
    this.panel = document.createElement('div')
    this.panel.className = 'possess'
    this.panel.setAttribute('role', 'dialog')
    this.panel.setAttribute('aria-modal', 'true')
    this.panel.setAttribute('aria-labelledby', 'possess-title')
    
    const title = document.createElement('h2')
    title.id = 'possess-title'
    title.textContent = ghostData.name || `Ghost ·${ghostData.session.slice(-4)}`
    title.style.color = ghostData.colour || '#7cff9b'
    this.panel.appendChild(title)
    
    const closeBtn = document.createElement('button')
    closeBtn.className = 'possess-close'
    closeBtn.setAttribute('aria-label', 'Close possession')
    closeBtn.textContent = '×'
    closeBtn.addEventListener('click', () => this.close())
    this.panel.appendChild(closeBtn)
    
    const content = document.createElement('div')
    content.className = 'possess-content'
    
    // Summary section
    const summary = document.createElement('div')
    summary.className = 'possess-summary'
    
    const startTime = new Date(ghostEvents[0].ts).toLocaleTimeString()
    const endTime = new Date(ghostEvents[ghostEvents.length - 1].ts).toLocaleTimeString()
    const duration = this.formatDuration(ghostEvents[ghostEvents.length - 1].ts - ghostEvents[0].ts)
    
    const summaryText = document.createElement('p')
    summaryText.textContent = `Active from ${startTime} to ${endTime} (${duration})`
    summary.appendChild(summaryText)
    
    // Count file operations
    const writes = ghostEvents.filter(e => e.kind === 'file_save' || e.kind === 'file_create').length
    const reads = ghostEvents.filter(e => e.kind === 'tool_pre' && e.tool === 'read_file').length
    const blocks = ghostEvents.filter(e => e.kind === 'ward_block').length
    
    const stats = document.createElement('p')
    stats.className = 'possess-stats'
    stats.textContent = `${writes} writes · ${reads} reads`
    if (blocks > 0) {
      stats.textContent += ` · ${blocks} blocks`
    }
    summary.appendChild(stats)
    
    // Follow button
    const followBtn = document.createElement('button')
    followBtn.className = 'btn btn-primary possess-follow'
    followBtn.textContent = 'Follow this ghost'
    followBtn.addEventListener('click', () => {
      this.onFollow?.(ghostId)
      this.close()
    })
    summary.appendChild(followBtn)
    
    content.appendChild(summary)
    
    // Path through rooms
    const pathSection = document.createElement('div')
    pathSection.className = 'possess-path'
    
    const pathTitle = document.createElement('h3')
    pathTitle.textContent = 'Path through rooms'
    pathSection.appendChild(pathTitle)
    
    const rooms = this.extractRoomPath(ghostEvents)
    const roomList = document.createElement('ul')
    roomList.className = 'possess-rooms'
    
    for (const room of rooms) {
      const item = document.createElement('li')
      item.textContent = room
      roomList.appendChild(item)
    }
    
    pathSection.appendChild(roomList)
    content.appendChild(pathSection)
    
    // Activity timeline
    const timelineSection = document.createElement('div')
    timelineSection.className = 'possess-timeline'
    
    const timelineTitle = document.createElement('h3')
    timelineTitle.textContent = 'Activity timeline'
    timelineSection.appendChild(timelineTitle)
    
    const eventList = document.createElement('ul')
    eventList.className = 'possess-events'
    
    // Show up to 30 key events
    const keyEvents = ghostEvents.filter(e => {
      return e.kind === 'file_save' || e.kind === 'file_create' || 
             e.kind === 'ward_block' || e.kind === 'ward_allow'
    }).slice(0, 30)
    
    for (const event of keyEvents) {
      const item = document.createElement('li')
      item.className = 'possess-event'
      item.tabIndex = 0
      item.setAttribute('role', 'button')
      
      const time = new Date(event.ts).toLocaleTimeString()
      const action = this.formatAction(event)
      const pathsText = event.paths.slice(0, 1).join('')
      
      const timeSpan = document.createElement('span')
      timeSpan.className = 'possess-time'
      timeSpan.textContent = time
      
      const actionSpan = document.createElement('span')
      actionSpan.className = 'possess-action'
      actionSpan.textContent = action
      
      const pathSpan = document.createElement('span')
      pathSpan.className = 'possess-path'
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
      })
      
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          this.onSeek?.(event.ts)
        }
      })
      
      if (event.kind === 'ward_block') {
        item.classList.add('possess-block')
      }
      
      eventList.appendChild(item)
    }
    
    if (keyEvents.length < ghostEvents.length) {
      const more = document.createElement('li')
      more.className = 'possess-more'
      more.textContent = `... and ${ghostEvents.length - keyEvents.length} more events`
      eventList.appendChild(more)
    }
    
    timelineSection.appendChild(eventList)
    content.appendChild(timelineSection)
    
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
  
  private extractRoomPath(events: NormalisedEvent[]): string[] {
    const rooms: string[] = []
    let lastRoom = ''
    
    for (const event of events) {
      if (event.paths.length > 0) {
        // Extract room from path
        const path = event.paths[0]
        const room = path.split('/')[0] || '.'
        if (room !== lastRoom) {
          rooms.push(room === '.' ? 'root' : room)
          lastRoom = room
        }
      }
    }
    
    return rooms
  }
  
  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000)
    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`
    const hours = Math.floor(minutes / 60)
    return `${hours}h ${minutes % 60}m`
  }
  
  private formatAction(event: NormalisedEvent): string {
    switch (event.kind) {
      case 'file_create':
      case 'file_save':
        return 'wrote'
      case 'file_delete':
        return 'deleted'
      case 'ward_block':
        return '⚡ blocked'
      case 'ward_allow':
        return '✓ allowed'
      default:
        return event.kind || 'activity'
    }
  }
  
  public updateEvents(events: NormalisedEvent[]): void {
    this.events = events
  }
}
