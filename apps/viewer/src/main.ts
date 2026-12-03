import './style.css'
import { SceneManager } from './lib/sceneManager'
import { IsoRenderer } from './iso/IsoRenderer'
import { loadManifest, loadReplayEntry, parseDroppedFile, deriveRoomsFromEvents } from './lib/replayLoader'
import { computeRoomLayout, mapEventsToScene, precomputeKeyframes } from './lib/sceneMapper'
import { formatEvent, generateLog } from './lib/eventLogger'
import { WardUI } from './components/WardUI'
import { LiveClient } from './lib/liveClient'
import { DragToDraw } from './lib/dragToDraw'
import type { ReplayData, ReplayEntry } from './types'
import type { NormalisedEvent } from '@poltergeist/schema'

interface ViewerState {
  loaded: boolean
  playing: boolean
  t: number
  duration: number
  eventsApplied: number
  logCount: number
  rooms: number
  ghosts: number
  modelsLoaded: number
  fallbackUsed: boolean
  webgl: boolean
  wardBlocksShown: number
  fps?: number
  qualityLevel?: string
}

class PoltergeistViewer {
  private sceneManager: SceneManager | null = null
  private isoRenderer: IsoRenderer | null = null
  private viewMode: 'iso' | '3d' = 'iso'
  private currentReplay: ReplayData | null = null
  private currentTime = 0
  private playing = false
  private playbackSpeed = 1
  private animationFrame: number | null = null
  private manifest: ReplayEntry[] = []
  private keyframes: Map<number, any> = new Map()
  private roomLayout: any[] = []
  private minTs = 0
  private maxTs = 0
  private eventsApplied = 0
  private webglAvailable = true
  private fallbackMode = false
  private modelsLoaded = 0
  private modelsFailed = 0
  private wardBlocksShown = 0
  private lastLoggedEventIndex = -1

  private wardManifestMap: Map<string, string> = new Map()
  private showInternalEvents = false
  private sceneUpdateInProgress = false
  private wardUI: WardUI | null = null
  
  // Live mode
  private isLiveMode = false
  private liveClient: LiveClient | null = null
  private liveToken: string | null = null
  private liveConnectionStatus: 'connected' | 'disconnected' | 'reconnecting' = 'disconnected'
  private dragToDraw: DragToDraw | null = null

  constructor() {
    // Load view preference
    this.viewMode = (localStorage.getItem('poltergeist-view-mode') as 'iso' | '3d') || 'iso'
    this.init()
  }

  private async init() {
    // Check WebGL availability
    this.webglAvailable = this.checkWebGL()
    
    // Check if live mode is enabled via meta tag
    const liveMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-live"]')
    this.isLiveMode = liveMeta?.content === '1'
    if (this.isLiveMode) {
      const tokenMeta = document.querySelector<HTMLMetaElement>('meta[name="poltergeist-token"]')
      this.liveToken = tokenMeta?.content || null
    }
    
    this.createUI()
    
    if (this.isLiveMode) {
      await this.initLiveMode()
    } else {
      await this.loadBundledReplays()
      
      // Auto-load first replay if available
      if (this.manifest.length > 0) {
        await this.loadReplay(this.manifest[0])
      }
    }
    
    this.setupEventListeners();

    // Expose debug hook
    (window as any).__POLTERGEIST__ = {
      state: (): ViewerState => ({
        loaded: this.currentReplay !== null,
        playing: this.playing,
        t: this.currentTime - this.minTs,
        duration: this.maxTs - this.minTs,
        eventsApplied: this.eventsApplied,
        logCount: this.lastLoggedEventIndex + 1,
        rooms: this.roomLayout.length,
        ghosts: ((this.sceneManager as any)?.getGhostCount?.() || (this.isoRenderer as any)?.getGhostCount?.()) || 0,
        modelsLoaded: this.modelsLoaded,
        fallbackUsed: this.fallbackMode,
        webgl: this.webglAvailable,
        wardBlocksShown: this.wardBlocksShown,
        fps: ((this.sceneManager as any)?.getAverageFPS?.() || (this.isoRenderer as any)?.getAverageFPS?.()) || 60,
        qualityLevel: (this.sceneManager as any)?.getQualityLevel?.(),
      }),
      rings: () => (this.sceneManager as any)?.getWardRings?.() || [],
      roomRects: () => {
        if (this.isoRenderer) {
          return this.isoRenderer.getRoomScreenRects()
        } else if (this.sceneManager) {
          return this.sceneManager.getRoomScreenRects()
        }
        return []
      }
    }
  }

  private switchView(mode: 'iso' | '3d') {
    this.viewMode = mode
    localStorage.setItem('poltergeist-view-mode', mode)
    
    // Hide view menu
    const dropdown = document.getElementById('view-menu-dropdown')
    if (dropdown) dropdown.style.display = 'none'
    
    // Re-display current replay if loaded
    if (this.currentReplay) {
      this.displayReplay(this.currentReplay)
    }
  }

  private async loadReplay(entry: ReplayEntry) {
    try {
      const data = await loadReplayEntry(entry)
      await this.displayReplay(data)
      
      // Auto-play after display is complete
      if (this.currentReplay) {
        this.autoPlay()
      }
    } catch (err) {
      this.showError('Failed to load replay', err)
    }
  }

  private async initLiveMode(): Promise<void> {
    // Fetch initial tree and events
    try {
      // Get tree structure
      const treeRes = await fetch('/api/tree')
      const tree = await treeRes.json()
      
      // Compute room layout
      this.roomLayout = computeRoomLayout(tree.folders)
      
      // Get all existing events
      const eventsRes = await fetch('/api/events')
      const eventsText = await eventsRes.text()
      const lines = eventsText.split('\n').filter(l => l.trim().length > 0)
      
      const events: NormalisedEvent[] = []
      for (const line of lines) {
        try {
          const event = JSON.parse(line)
          // Filter out self-test events (bug fix: self-test pollution)
          if (event.session !== 'test-session') {
            events.push(event)
          }
        } catch (err) {
          console.warn('Failed to parse event:', err)
        }
      }
      
      // Create a replay data object for display
      this.currentReplay = {
        events,
        tree,
        meta: {
          session: 'live',
          date: new Date().toISOString().split('T')[0],
          description: 'Live session',
        }
      }
      
      // Set time bounds
      if (events.length > 0) {
        this.minTs = events[0].ts
        this.maxTs = events[events.length - 1].ts
        this.currentTime = this.maxTs
      }
      
      // Initialize scene
      await this.initScene()
      
      // Render all history instantly (no animation)
      this.updateScene()
      this.updateLog()
      this.updateTimeDisplay()
      
      // Start WebSocket connection
      if (this.liveToken) {
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        const wsUrl = `${wsProtocol}//${window.location.host}/ws`
        
        this.liveClient = new LiveClient({
          wsUrl,
          token: this.liveToken,
          onEvent: (event) => this.handleLiveEvent(event),
          onConnected: () => this.updateConnectionStatus('connected'),
          onDisconnected: () => this.updateConnectionStatus('disconnected'),
          onReconnecting: (delay) => {
            this.updateConnectionStatus('reconnecting')
            console.log(`Reconnecting in ${delay}ms...`)
          },
        })
        
        await this.liveClient.connect()
      }
      
      // Update UI
      const caption = document.getElementById('replay-caption')!
      caption.textContent = `Live mode · ${tree.root || 'repository'}`
      caption.style.display = 'block'
      
      const emptyState = document.getElementById('empty-state')!
      emptyState.style.display = 'none'
      
      // Hide replay picker in live mode
      const replayPicker = document.querySelector('.replay-picker') as HTMLElement
      if (replayPicker) {
        replayPicker.style.display = 'none'
      }
      
      // Disable timeline controls (live follows head)
      const timeline = document.getElementById('timeline') as HTMLInputElement
      timeline.disabled = true
      
      const playPause = document.getElementById('play-pause') as HTMLButtonElement
      playPause.disabled = true
      playPause.style.display = 'none'
      
      const speedToggle = document.getElementById('speed-toggle') as HTMLButtonElement
      speedToggle.disabled = true
      speedToggle.style.display = 'none'
      
      // Show connection status pill
      this.createConnectionStatusPill()
      
      // Fetch initial ward manifest
      await this.refreshWardManifest()
      
    } catch (err) {
      console.error('Failed to initialize live mode:', err)
      this.showError('Failed to connect to live session', err)
    }
  }

  private handleLiveEvent(event: NormalisedEvent): void {
    if (!this.currentReplay) return
    
    // Filter out self-test events (bug fix: self-test pollution)
    if (event.session === 'test-session') {
      return
    }
    
    // Append event to replay
    this.currentReplay.events.push(event)
    
    // Update time bounds
    if (this.minTs === 0 || event.ts < this.minTs) {
      this.minTs = event.ts
    }
    this.maxTs = event.ts
    this.currentTime = event.ts
    
    // If this is a ward_block event with an unknown ward ID, refresh ward manifest
    if (event.kind === 'ward_block' && event.detail) {
      const match = event.detail.match(/ward:\s*([^,]+)/)
      const wardId = match ? match[1].trim() : undefined
      if (wardId && !this.wardManifestMap.has(wardId)) {
        // Unknown ward - refresh manifest
        this.refreshWardManifest().catch(err => {
          console.warn('Failed to refresh ward manifest:', err)
        })
      }
    }
    
    // Update scene and log
    this.updateScene()
    this.updateLog()
    this.updateTimeDisplay()
  }
  
  private async refreshWardManifest(): Promise<void> {
    if (!this.isLiveMode) return
    
    try {
      const response = await fetch('/api/wards')
      if (!response.ok) {
        console.warn('Failed to fetch wards:', response.status)
        return
      }
      
      const data = await response.json()
      if (data.wards && Array.isArray(data.wards)) {
        // Update manifest map
        this.wardManifestMap.clear()
        for (const ward of data.wards) {
          this.wardManifestMap.set(ward.id, ward.name)
        }
        
        // Re-render log to show updated ward names
        this.updateLog()
      }
    } catch (err) {
      console.warn('Failed to refresh ward manifest:', err)
    }
  }

  private createConnectionStatusPill(): void {
    const topBar = document.querySelector('.top-bar')
    if (!topBar) return
    
    const pill = document.createElement('div')
    pill.id = 'live-status-pill'
    pill.className = 'live-status-pill'
    
    topBar.appendChild(pill)
    
    this.updateConnectionStatus(this.liveConnectionStatus)
  }

  private updateConnectionStatus(status: 'connected' | 'disconnected' | 'reconnecting'): void {
    this.liveConnectionStatus = status
    
    const pill = document.getElementById('live-status-pill')
    if (!pill) return
    
    pill.className = 'live-status-pill'
    
    if (status === 'connected') {
      pill.classList.add('connected')
      pill.textContent = '● Live · connected'
    } else if (status === 'reconnecting') {
      pill.classList.add('reconnecting')
      pill.textContent = '○ Live · reconnecting'
    } else {
      pill.classList.add('disconnected')
      pill.textContent = '○ Live · disconnected'
    }
  }

  private async initScene(): Promise<void> {
    const container = document.getElementById('canvas-container')!
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    
    // Dispose existing renderers
    if (this.sceneManager) {
      this.sceneManager.dispose()
      this.sceneManager = null
    }
    if (this.isoRenderer) {
      this.isoRenderer.dispose()
      this.isoRenderer = null
    }
    
    // Create the appropriate renderer
    try {
      if (this.viewMode === 'iso') {
        this.isoRenderer = new IsoRenderer({
          container,
          reducedMotion,
          onRoomClick: (roomName) => {
            console.log('Clicked room:', roomName)
            if (this.wardUI) {
              if (this.wardUI.getSelectedRooms().includes(roomName)) {
                this.wardUI.deselectRoom(roomName)
              } else {
                this.wardUI.selectRoom(roomName)
              }
            }
          }
        })
      } else if (this.webglAvailable) {
        this.sceneManager = new SceneManager({ 
          container, 
          reducedMotion,
          wardManifest: this.currentReplay?.meta.wardManifest,
          onModelLoaded: () => { this.modelsLoaded++ },
          onModelFailed: () => { 
            this.modelsFailed++
            this.fallbackMode = true
          }
        })

        // Create rooms
        for (const room of this.roomLayout) {
          await this.sceneManager.createRoom(room)
        }
      } else {
        this.webglAvailable = false
        this.showFallback()
      }
    } catch (err) {
      console.error('Failed to initialize renderer:', err)
      if (this.viewMode === '3d') {
        this.webglAvailable = false
        this.showFallback()
      }
    }
    
    // Initialize Ward UI
    if (this.wardUI) {
      this.wardUI.destroy()
    }
    
    this.wardUI = new WardUI({
      rooms: this.roomLayout,
      isLiveMode: this.isLiveMode,
      liveToken: this.liveToken || undefined,
      onWardDrawn: (roomNames) => {
        // Show salt circles on selected rooms
        for (const roomName of roomNames) {
          const room = this.roomLayout.find(r => r.name === roomName)
          if (room && this.sceneManager) {
            this.sceneManager.createWard(roomName, room)
          }
        }
      },
      onWardCast: async () => {
        // Refresh ward manifest after casting in live mode
        if (this.isLiveMode) {
          await this.refreshWardManifest()
        }
      }
    })
    
    // Initialize drag-to-draw if in live mode
    if (this.isLiveMode && container) {
      this.dragToDraw = new DragToDraw({
        container,
        rooms: this.roomLayout,
        getRoomScreenRects: () => {
          if (this.isoRenderer) {
            return this.isoRenderer.getRoomScreenRects()
          } else if (this.sceneManager) {
            return this.sceneManager.getRoomScreenRects()
          }
          return []
        },
        onLoopComplete: (selectedRooms) => {
          // Select rooms in ward UI
          if (this.wardUI) {
            for (const roomName of selectedRooms) {
              this.wardUI.selectRoom(roomName)
            }
            
            // Auto-open ward dialog after drawing
            setTimeout(() => {
              const drawButton = document.getElementById('draw-ward-btn') as HTMLButtonElement
              drawButton?.click()
            }, 100)
          }
        },
        onDrawingChange: (drawing) => {
          if (container) {
            container.style.cursor = drawing ? 'crosshair' : 'default'
          }
        }
      })
    }
  }

  private checkWebGL(): boolean {
    try {
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
      return !!gl
    } catch (e) {
      return false
    }
  }

  private autoPlay(): void {
    if (!this.currentReplay) return
    
    // Calculate auto speed to fit replay into ~60 seconds
    const duration = this.maxTs - this.minTs
    const targetDuration = 60000 // 60 seconds in ms
    const autoSpeed = Math.max(1, Math.min(256, duration / targetDuration))
    this.playbackSpeed = Math.round(autoSpeed)
    
    const speedToggle = document.getElementById('speed-toggle')!
    speedToggle.textContent = `${this.playbackSpeed}×`
    
    // Start playing
    this.playing = true
    const playPause = document.getElementById('play-pause')!
    playPause.textContent = '⏸'
    playPause.setAttribute('aria-label', 'Pause')
    this.startPlayback()
  }

  private createUI() {
    const app = document.getElementById('app')!
    
    app.innerHTML = `
      <div class="top-bar">
        <h1>Poltergeist</h1>
        <div id="replay-caption" class="replay-caption" style="display: none;"></div>
        <div id="ward-banner" class="ward-banner" style="display: none;"></div>
        <div class="replay-picker-group">
          <button id="parallel-promo" class="btn btn-promo" style="display: none;" aria-label="Watch 9 agents build this app">
            <span class="btn-promo-full">Watch 9 agents build this app</span>
            <span class="btn-promo-short">Watch 9 agents</span>
          </button>
          <div class="replay-picker">
            <label for="replay-select" class="visually-hidden">Select replay</label>
            <select id="replay-select">
              <option value="">Select a replay...</option>
            </select>
          </div>
        </div>
        <label for="file-input" class="btn">Drop a log</label>
        <input type="file" id="file-input" accept=".jsonl" style="display: none" />
        <div class="view-menu">
          <button id="view-menu-toggle" class="btn">View</button>
          <div id="view-menu-dropdown" class="view-menu-dropdown" style="display: none;">
            <button id="view-3d" class="menu-item">3D view (beta)</button>
          </div>
        </div>
        <button id="legend-toggle" class="btn">Legend</button>
      </div>
      
      <div class="main-content">
        <div class="scene-container">
          <div id="canvas-container"></div>
          <div id="onboarding-card" class="onboarding-card" style="display: none;">
            <div class="onboarding-content">
              <button class="onboarding-dismiss" aria-label="Dismiss" title="Dismiss">×</button>
              <p class="ghost-whisper">Each ghost is a Kiro agent at work. Each room is a folder of this repo. Salt circles are wards: Kiro cannot write inside them.</p>
              <button id="jump-to-ward" class="btn btn-primary">Watch it try to edit deploy/ →</button>
            </div>
          </div>
          <div id="fallback-notice" class="fallback-notice" style="display: none;">
            <h3>3D view unavailable in this browser</h3>
            <p>WebGL is not available. Here's the text replay instead:</p>
          </div>
          <div id="legend" class="legend hidden">
            <h3>Legend</h3>
            <div id="legend-items"></div>
          </div>
          <div id="empty-state" class="empty-state">
            <h2>👻 Welcome to Poltergeist</h2>
            <p>Loading the haunted mansion...</p>
          </div>
        </div>
        
        <div class="event-log" id="event-log">
          <div class="event-log-header">
            <h2>Event Log</h2>
            <label class="toggle-label">
              <input type="checkbox" id="show-internal-toggle" />
              Show internal events
            </label>
            <button id="log-toggle" class="btn">Hide</button>
          </div>
          <div class="event-log-content" id="log-content" role="log" aria-live="polite" aria-atomic="false"></div>
        </div>
      </div>
      
      <div class="bottom-controls">
        <div class="timeline-controls">
          <button id="play-pause" class="btn" disabled aria-label="Play">▶</button>
          <input type="range" id="timeline" class="timeline-scrubber" min="0" max="100" value="0" disabled aria-label="Timeline" />
        </div>
        <div class="playback-controls">
          <button id="speed-toggle" class="btn" disabled>1×</button>
        </div>
        <div class="time-display" id="time-display">00:00 / 00:00</div>
        <div class="event-counter" id="event-counter">0 events</div>
      </div>
    `
  }

  private async loadBundledReplays() {
    try {
      const manifest = await loadManifest()
      this.manifest = manifest.replays
      
      const select = document.getElementById('replay-select') as HTMLSelectElement
      manifest.replays.forEach((replay, index) => {
        const option = document.createElement('option')
        option.value = String(index)
        
        // Handle both single-session and multi-session replays
        if (replay.sessions && replay.sessions.length > 1) {
          const fullText = `${replay.description} (${replay.sessions.length} parallel sessions)`
          option.textContent = fullText
          option.title = fullText
          
          // Show promo button for the 9-session replay (index 1 assumed)
          if (index === 1) {
            const promoBtn = document.getElementById('parallel-promo') as HTMLButtonElement
            if (promoBtn) {
              promoBtn.style.display = 'inline-block'
              promoBtn.addEventListener('click', () => {
                select.value = String(index)
                select.dispatchEvent(new Event('change'))
              })
            }
          }
        } else {
          const fullText = `${replay.description} (${replay.date})`
          option.textContent = fullText
          option.title = fullText
        }
        
        select.appendChild(option)
      })
      
      // Update select's title when selection changes
      select.addEventListener('change', () => {
        const selectedOption = select.options[select.selectedIndex]
        select.title = selectedOption?.title || selectedOption?.textContent || ''
      })
    } catch (err) {
      console.warn('No bundled replays found:', err)
    }
  }

  private setupEventListeners() {
    // View menu toggle
    const viewMenuToggle = document.getElementById('view-menu-toggle')
    const viewMenuDropdown = document.getElementById('view-menu-dropdown')
    const view3D = document.getElementById('view-3d')
    
    if (viewMenuToggle && viewMenuDropdown) {
      viewMenuToggle.addEventListener('click', (e) => {
        e.stopPropagation()
        const isHidden = viewMenuDropdown.style.display === 'none'
        viewMenuDropdown.style.display = isHidden ? 'block' : 'none'
      })
      
      // Close menu when clicking outside
      document.addEventListener('click', () => {
        viewMenuDropdown.style.display = 'none'
      })
    }
    
    if (view3D) {
      view3D.addEventListener('click', () => {
        this.switchView('3d')
      })
    }

    // Replay selection
    const select = document.getElementById('replay-select') as HTMLSelectElement
    select.addEventListener('change', async (e) => {
      const index = parseInt((e.target as HTMLSelectElement).value)
      if (!isNaN(index) && this.manifest[index]) {
        await this.loadReplay(this.manifest[index])
      }
    })

    // File drop
    const fileInput = document.getElementById('file-input') as HTMLInputElement
    fileInput.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (file) {
        const data = await parseDroppedFile(file)
        await this.displayReplay(data)
      }
    })

    // Drag and drop
    const app = document.getElementById('app')!
    app.addEventListener('dragover', (e) => {
      e.preventDefault()
    })
    app.addEventListener('drop', async (e) => {
      e.preventDefault()
      const file = e.dataTransfer?.files[0]
      if (file && file.name.endsWith('.jsonl')) {
        const data = await parseDroppedFile(file)
        await this.displayReplay(data)
      }
    })

    // Legend toggle
    const legendToggle = document.getElementById('legend-toggle')!
    legendToggle.addEventListener('click', () => {
      const legend = document.getElementById('legend')!
      legend.classList.toggle('hidden')
      
      // Regenerate legend content based on current replay
      if (!legend.classList.contains('hidden') && this.currentReplay) {
        this.updateLegend()
      }
    })
    
    // Onboarding
    const onboardingCard = document.getElementById('onboarding-card')
    const onboardingDismiss = document.querySelector('.onboarding-dismiss')
    const jumpToWardBtn = document.getElementById('jump-to-ward')
    
    if (onboardingDismiss) {
      onboardingDismiss.addEventListener('click', () => {
        if (onboardingCard) {
          onboardingCard.style.display = 'none'
          localStorage.setItem('poltergeist-onboarding-seen', 'true')
        }
      })
    }
    
    if (jumpToWardBtn) {
      jumpToWardBtn.addEventListener('click', () => {
        // Find first user ward block event
        if (this.currentReplay) {
          const firstUserWardBlock = this.currentReplay.events.find(e => {
            if (e.kind !== 'ward_block') return false
            // Check if it's NOT a self-protection block
            return !e.paths.some(p => p.startsWith('.kiro/') || p.startsWith('.poltergeist/'))
          })
          
          if (firstUserWardBlock && this.minTs && this.maxTs) {
            // Jump to 3 seconds before the block
            const targetTs = Math.max(this.minTs, firstUserWardBlock.ts - 3000)
            const percentage = ((targetTs - this.minTs) / (this.maxTs - this.minTs)) * 100
            this.seekTo(percentage)
            
            // Start playing
            if (!this.playing) {
              this.togglePlayback()
            }
          }
        }
        
        // Dismiss onboarding
        if (onboardingCard) {
          onboardingCard.style.display = 'none'
          localStorage.setItem('poltergeist-onboarding-seen', 'true'  )
        }
      })
    }

    // Log toggle
    const logToggle = document.getElementById('log-toggle')!
    const eventLog = document.getElementById('event-log')!
    logToggle.addEventListener('click', () => {
      eventLog.classList.toggle('collapsed')
      logToggle.textContent = eventLog.classList.contains('collapsed') ? 'Show' : 'Hide'
    })

    // Internal events toggle
    const showInternalToggle = document.getElementById('show-internal-toggle') as HTMLInputElement
    showInternalToggle.addEventListener('change', () => {
      this.showInternalEvents = showInternalToggle.checked
      // Clear and rebuild log
      const logContent = document.getElementById('log-content')!
      logContent.innerHTML = ''
      this.lastLoggedEventIndex = -1
      this.updateLog()
    })

    // Play/pause
    const playPause = document.getElementById('play-pause')!
    playPause.addEventListener('click', () => {
      this.togglePlayback()
    })

    // Speed toggle
    const speedToggle = document.getElementById('speed-toggle')!
    speedToggle.addEventListener('click', () => {
      this.cycleSpeed()
    })

    // Timeline scrubber
    const timeline = document.getElementById('timeline') as HTMLInputElement
    timeline.addEventListener('input', (e) => {
      const value = parseFloat((e.target as HTMLInputElement).value)
      this.seekTo(value)
    })

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault()
        this.togglePlayback()
      } else if (e.key === 'Home') {
        this.seekTo(0)
      } else if (e.key === 'End') {
        this.seekTo(100)
      } else if (e.key === 'PageUp') {
        const timeline = document.getElementById('timeline') as HTMLInputElement
        const current = parseFloat(timeline.value)
        this.seekTo(Math.max(0, current - 10))
      } else if (e.key === 'PageDown') {
        const timeline = document.getElementById('timeline') as HTMLInputElement
        const current = parseFloat(timeline.value)
        this.seekTo(Math.min(100, current + 10))
      } else if (e.key === 'ArrowLeft') {
        const timeline = document.getElementById('timeline') as HTMLInputElement
        const current = parseFloat(timeline.value)
        this.seekTo(Math.max(0, current - 1))
      } else if (e.key === 'ArrowRight') {
        const timeline = document.getElementById('timeline') as HTMLInputElement
        const current = parseFloat(timeline.value)
        this.seekTo(Math.min(100, current + 1))
      }
    })
  }

  private async displayReplay(data: ReplayData) {
    this.currentReplay = data
    
    // Build ward manifest map
    this.wardManifestMap.clear()
    if (data.meta.wardManifest) {
      for (const ward of data.meta.wardManifest) {
        this.wardManifestMap.set(ward.id, ward.name)
      }
    }
    
    // Hide empty state
    const emptyState = document.getElementById('empty-state')!
    emptyState.style.display = 'none'

    // Show replay caption
    const caption = document.getElementById('replay-caption')!
    // Handle both single session and multi-session replays
    if (data.meta.sessions && data.meta.sessions.length > 1) {
      // Multi-session: show count
      caption.textContent = `Replaying ${data.meta.sessions.length} parallel Kiro sessions (${data.meta.date})`
    } else {
      // Single session: show Kiro ·xxxx format
      const sessionId = data.meta.session || (data.meta as any).sessions?.[0] || 'unknown'
      const sessionSuffix = sessionId.startsWith('sess_') ? sessionId.slice(-4) : sessionId.slice(-4)
      const dateFormatted = new Date(data.meta.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      caption.textContent = `Replaying a real Kiro session (Kiro ·${sessionSuffix}, ${dateFormatted})`
    }
    caption.style.display = 'block'
    
    // Update replay picker to show current replay
    const select = document.getElementById('replay-select') as HTMLSelectElement
    const currentIndex = this.manifest.findIndex(entry => {
      if (data.meta.sessions && entry.sessions) {
        // Match by first session or description
        return entry.sessions[0] === data.meta.sessions[0] || entry.description === data.meta.description
      } else if (data.meta.session && entry.session) {
        return entry.session === data.meta.session
      }
      return false
    })
    if (currentIndex >= 0) {
      select.value = String(currentIndex)
    }

    // Compute room layout
    const folders = data.tree?.folders || deriveRoomsFromEvents(data.events)
    this.roomLayout = computeRoomLayout(folders)

    // Precompute keyframes
    this.keyframes = precomputeKeyframes(data.events, this.roomLayout)

    // Set time bounds
    if (data.events.length > 0) {
      this.minTs = data.events[0].ts
      this.maxTs = data.events[data.events.length - 1].ts
      this.currentTime = this.minTs
    }

    // Initialize scene
    const container = document.getElementById('canvas-container')!
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    
    // Dispose existing renderers
    if (this.sceneManager) {
      this.sceneManager.dispose()
      this.sceneManager = null
    }
    if (this.isoRenderer) {
      this.isoRenderer.dispose()
      this.isoRenderer = null
    }
    
    // Dispose existing drag-to-draw
    if (this.dragToDraw) {
      this.dragToDraw.destroy()
      this.dragToDraw = null
    }
    
    // Create the appropriate renderer
    try {
      if (this.viewMode === 'iso') {
        this.isoRenderer = new IsoRenderer({
          container,
          reducedMotion,
          onRoomClick: (roomName) => {
            console.log('Clicked room:', roomName)
            if (this.wardUI) {
              if (this.wardUI.getSelectedRooms().includes(roomName)) {
                this.wardUI.deselectRoom(roomName)
              } else {
                this.wardUI.selectRoom(roomName)
              }
            }
          }
        })
        
        // Create rooms
        for (const room of this.roomLayout) {
          // IsoRenderer draws rooms in updateState
        }
      } else if (this.webglAvailable) {
        this.sceneManager = new SceneManager({ 
          container, 
          reducedMotion,
          wardManifest: data.meta.wardManifest,
          onModelLoaded: () => { this.modelsLoaded++ },
          onModelFailed: () => { 
            this.modelsFailed++
            this.fallbackMode = true
          }
        })

        // Create rooms
        for (const room of this.roomLayout) {
          await this.sceneManager.createRoom(room)
        }
      } else {
        this.webglAvailable = false
        this.showFallback()
      }
    } catch (err) {
      console.error('Failed to initialize renderer:', err)
      if (this.viewMode === '3d') {
        this.webglAvailable = false
        this.showFallback()
      }
    }

    // Reset timeline
    this.eventsApplied = 0
    this.lastLoggedEventIndex = -1
    this.playing = false
    
    const timeline = document.getElementById('timeline') as HTMLInputElement
    timeline.disabled = false
    timeline.value = '0'
    
    const playPause = document.getElementById('play-pause') as HTMLButtonElement
    playPause.disabled = false
    playPause.textContent = '▶'
    
    const speedToggle = document.getElementById('speed-toggle') as HTMLButtonElement
    speedToggle.disabled = false

    // Update event counter
    const eventCounter = document.getElementById('event-counter')!
    eventCounter.textContent = `${data.events.length} events`

    // Clear log
    const logContent = document.getElementById('log-content')!
    logContent.innerHTML = ''
    
    // Initialize Ward UI
    if (this.wardUI) {
      this.wardUI.destroy()
    }
    
    // Check if live mode (window.__POLTERGEIST_LIVE__ or /api/health responds)
    const isLiveMode = this.isLiveMode
    const liveToken = this.liveToken
    
    this.wardUI = new WardUI({
      rooms: this.roomLayout,
      isLiveMode,
      liveToken: liveToken || undefined,
      onWardDrawn: (roomNames) => {
        // Show salt circles on selected rooms
        for (const roomName of roomNames) {
          const room = this.roomLayout.find(r => r.name === roomName)
          if (room && this.sceneManager) {
            this.sceneManager.createWard(roomName, room)
          }
        }
      },
      onWardCast: async () => {
        // Refresh ward manifest after casting in live mode
        if (this.isLiveMode) {
          await this.refreshWardManifest()
        }
      }
    })
    
    // Initialize drag-to-draw (available in both live and replay modes)
    if (container) {
      this.dragToDraw = new DragToDraw({
        container,
        rooms: this.roomLayout,
        getRoomScreenRects: () => {
          if (this.isoRenderer) {
            return this.isoRenderer.getRoomScreenRects()
          } else if (this.sceneManager) {
            return this.sceneManager.getRoomScreenRects()
          }
          return []
        },
        onLoopComplete: (selectedRooms) => {
          // Select rooms in ward UI
          if (this.wardUI) {
            for (const roomName of selectedRooms) {
              this.wardUI.selectRoom(roomName)
            }
            
            // Auto-open ward dialog after drawing
            setTimeout(() => {
              const drawButton = document.getElementById('draw-ward-btn') as HTMLButtonElement
              drawButton?.click()
            }, 100)
          }
        },
        onDrawingChange: (drawing) => {
          if (container) {
            container.style.cursor = drawing ? 'crosshair' : 'default'
          }
        }
      })
    }
    
    // Render initial state
    this.updateScene()
    
    // Show onboarding if first visit
    const onboardingSeen = localStorage.getItem('poltergeist-onboarding-seen')
    if (!onboardingSeen && !this.isLiveMode) {
      const onboardingCard = document.getElementById('onboarding-card')
      if (onboardingCard) {
        onboardingCard.style.display = 'flex'
      }
    }
    
    // Update legend with actual event types
    this.updateLegend()
  }
  
  private updateLegend() {
    if (!this.currentReplay) return
    
    const legendItems = document.getElementById('legend-items')
    if (!legendItems) return
    
    // Analyze events to find what actually appears
    const eventKinds = new Set(this.currentReplay.events.map(e => e.kind))
    const hasUserWardBlocks = this.currentReplay.events.some(e => 
      e.kind === 'ward_block' && !e.paths.some(p => p.startsWith('.kiro/') || p.startsWith('.poltergeist/'))
    )
    const hasSelfProtection = this.currentReplay.events.some(e =>
      e.kind === 'ward_block' && e.paths.some(p => p.startsWith('.kiro/') || p.startsWith('.poltergeist/'))
    )
    const hasWrites = this.currentReplay.events.some(e => e.op === 'write')
    const hasDeletes = eventKinds.has('file_delete')
    const hasTasks = eventKinds.has('task_pre') || eventKinds.has('task_post')
    
    // Determine actual ghost color from first event
    let ghostColor = '#7cff9b' // default
    if (this.currentReplay.events.length > 0) {
      const firstEvent = this.currentReplay.events[0]
      const ghostKey = firstEvent.agent.id || firstEvent.agent.name || firstEvent.session
      ghostColor = this.computeGhostColour(ghostKey)
    }
    
    legendItems.innerHTML = ''
    
    // Always show ghost
    legendItems.innerHTML += `
      <div class="legend-item">
        <div class="legend-icon" style="background: ${ghostColor}; border-radius: 50%; opacity: 0.7;"></div>
        <span>Ghost (agent)</span>
      </div>
    `
    
    // Show ectoplasm if writes exist
    if (hasWrites) {
      legendItems.innerHTML += `
        <div class="legend-item">
          <div class="legend-icon" style="background: #7cff9b;"></div>
          <span>Ectoplasm (written file)</span>
        </div>
      `
    }
    
    // Show user wards if they exist
    if (hasUserWardBlocks) {
      legendItems.innerHTML += `
        <div class="legend-item">
          <div class="legend-icon" style="background: transparent; border: 2px solid #fff; border-radius: 50%;"></div>
          <span>User ward (salt circle)</span>
        </div>
        <div class="legend-item">
          <div class="legend-icon" style="background: #ff4d4d;"></div>
          <span>Sparks (ward block)</span>
        </div>
      `
    }
    
    // Show self-protection if it appears
    if (hasSelfProtection) {
      legendItems.innerHTML += `
        <div class="legend-item">
          <div class="legend-icon" style="background: transparent; border: 2px solid #c9b6ff; border-radius: 50%;"></div>
          <span>Self-protection (.kiro/ &amp; .poltergeist/)</span>
        </div>
      `
    }
    
    // Show candles if tasks exist
    if (hasTasks) {
      legendItems.innerHTML += `
        <div class="legend-item">
          <div class="legend-icon" style="background: #ffa500;"></div>
          <span>Candle (spec task)</span>
        </div>
      `
    }
    
    // Show gravestones if deletes exist
    if (hasDeletes) {
      legendItems.innerHTML += `
        <div class="legend-item">
          <div class="legend-icon" style="background: #666;"></div>
          <span>Gravestone (deleted file)</span>
        </div>
      `
    }
  }
  
  private computeGhostColour(id: string): string {
    let hash = 0
    for (let i = 0; i < id.length; i++) {
      hash = id.charCodeAt(i) + ((hash << 5) - hash)
    }
    
    const goldenRatio = 0.618033988749895
    const hue = Math.abs(hash * goldenRatio % 1)
    const degrees = Math.floor(hue * 360)
    
    // Exclude red hues (0-20 and 340-360 degrees)
    let safeDegrees = degrees
    if (degrees < 20) {
      safeDegrees = 30
    } else if (degrees > 340) {
      safeDegrees = 330
    }
    
    return `hsl(${safeDegrees}, 70%, 60%)`
  }

  private showFallback(): void {
    const fallbackNotice = document.getElementById('fallback-notice')!
    fallbackNotice.style.display = 'flex'
    
    const canvasContainer = document.getElementById('canvas-container')!
    canvasContainer.style.display = 'none'
    
    // Make log panel full width
    const eventLog = document.getElementById('event-log')!
    eventLog.style.width = '100%'
  }

  private togglePlayback() {
    this.playing = !this.playing
    const playPause = document.getElementById('play-pause')!
    playPause.textContent = this.playing ? '⏸' : '▶'
    playPause.setAttribute('aria-label', this.playing ? 'Pause' : 'Play')

    if (this.playing) {
      this.startPlayback()
    }
  }

  private cycleSpeed() {
    const speeds = [1, 4, 16, 64, 256]
    const currentIndex = speeds.indexOf(this.playbackSpeed)
    this.playbackSpeed = speeds[(currentIndex + 1) % speeds.length]
    
    const speedToggle = document.getElementById('speed-toggle')!
    speedToggle.textContent = `${this.playbackSpeed}×`
  }

  private seekTo(percentage: number) {
    if (!this.currentReplay) return

    const timeline = document.getElementById('timeline') as HTMLInputElement
    timeline.value = String(percentage)

    const events = this.currentReplay.events
    if (events.length === 0) return

    const minTs = events[0].ts
    const maxTs = events[events.length - 1].ts
    this.currentTime = minTs + (maxTs - minTs) * (percentage / 100)

    this.updateScene()
    this.updateLog()
  }

  private startPlayback() {
    if (!this.currentReplay || !this.playing) return

    const events = this.currentReplay.events
    if (events.length === 0) return

    const minTs = events[0].ts
    const maxTs = events[events.length - 1].ts
    const duration = maxTs - minTs

    let lastTime = Date.now()

    const animate = () => {
      if (!this.playing) return

      const now = Date.now()
      const delta = (now - lastTime) * this.playbackSpeed
      lastTime = now

      this.currentTime += delta

      if (this.currentTime >= maxTs) {
        this.currentTime = maxTs
        this.playing = false
        const playPause = document.getElementById('play-pause')!
        playPause.textContent = '▶'
        
        // Show first-time ward nudge after replay finishes
        if (this.wardUI && !this.wardUI.firstTimeNudgeShown) {
          setTimeout(() => {
            this.wardUI?.showFirstTimeNudge()
          }, 500)
        }
      }

      const percentage = ((this.currentTime - minTs) / duration) * 100
      const timeline = document.getElementById('timeline') as HTMLInputElement
      timeline.value = String(percentage)

      this.updateScene()
      this.updateLog()

      if (this.playing) {
        this.animationFrame = requestAnimationFrame(animate)
      }
    }

    this.animationFrame = requestAnimationFrame(animate)
  }

  private async updateScene() {
    if (!this.currentReplay) return
    if (this.sceneUpdateInProgress) return // Skip if update already in progress

    this.sceneUpdateInProgress = true

    try {
      const state = mapEventsToScene(
        this.currentReplay.events,
        this.currentTime,
        this.roomLayout
      )

      // Count events applied
      this.eventsApplied = this.currentReplay.events.filter(e => e.ts <= this.currentTime).length

      if (this.sceneManager) {
        await this.sceneManager.updateState(state)
      }
      if (this.isoRenderer) {
        await this.isoRenderer.updateState(state)
      }
      this.updateTimeDisplay()
    } finally {
      this.sceneUpdateInProgress = false
    }
  }

  private updateLog() {
    if (!this.currentReplay) return

    const logContent = document.getElementById('log-content')!
    const events = this.currentReplay.events

    // Find events that have just crossed the playhead
    const newEventIndex = events.findIndex(e => e.ts > this.currentTime)
    const lastVisibleIndex = newEventIndex === -1 ? events.length - 1 : newEventIndex - 1

    // If seeking backwards, clear log entries after the playhead
    if (lastVisibleIndex < this.lastLoggedEventIndex) {
      // Remove entries after lastVisibleIndex
      const entries = logContent.querySelectorAll('.log-entry')
      for (let i = entries.length - 1; i > lastVisibleIndex; i--) {
        entries[i]?.remove()
      }
      this.lastLoggedEventIndex = lastVisibleIndex
      return
    }

    // Append new log entries
    for (let i = this.lastLoggedEventIndex + 1; i <= lastVisibleIndex; i++) {
      const entry = formatEvent(events[i], this.wardManifestMap)
      
      // Skip if internal and not showing internal
      if (entry.isInternal && !this.showInternalEvents) continue
      
      // Skip empty entries
      if (!entry.action) continue

      const entryDiv = document.createElement('div')
      entryDiv.className = entry.isWardBlock ? 'log-entry ward-block' : 'log-entry'
      entryDiv.tabIndex = 0
      entryDiv.setAttribute('data-index', String(i))
      entryDiv.setAttribute('data-ts', String(entry.event.ts))

      const timeSpan = document.createElement('div')
      timeSpan.className = 'log-time'
      timeSpan.textContent = entry.time

      const textDiv = document.createElement('div')
      if (entry.isWardBlock) {
        // Check if this is a self-protection block
        const isSelfProtection = entry.wardName === 'self-protection'
        
        if (isSelfProtection) {
          // Self-protection: show in log with violet shield, no banner
          const icon = document.createElement('span')
          icon.textContent = '🛡️ '
          icon.style.marginRight = '4px'
          icon.style.color = '#c9b6ff'
          textDiv.appendChild(icon)

          const text = document.createElement('span')
          text.textContent = entry.action
          text.style.color = '#c9b6ff'
          textDiv.appendChild(text)

          entryDiv.style.borderLeftColor = '#c9b6ff'
        } else {
          // User ward block: show in log with red formatting AND banner
          const icon = document.createElement('span')
          icon.textContent = '🛡️ '
          icon.style.marginRight = '4px'
          textDiv.appendChild(icon)

          const text = document.createElement('span')
          text.textContent = entry.action
          text.style.color = '#ff4d4d'
          text.style.fontWeight = 'bold'
          textDiv.appendChild(text)

          // Flash effect
          entryDiv.style.animation = 'flash-once 0.5s ease-out'

          // Show ward banner (only for user wards)
          this.showWardBanner(entry.action)
        }
      } else {
        textDiv.innerHTML = `<span class="log-ghost" style="color: ${entry.ghostColor}">${entry.ghost}</span> <span class="log-action">${entry.action}</span>`
      }

      entryDiv.appendChild(timeSpan)
      entryDiv.appendChild(textDiv)
      
      // Click handler for seeking
      entryDiv.addEventListener('click', () => {
        const ts = parseInt(entryDiv.getAttribute('data-ts') || '0')
        if (ts && this.minTs && this.maxTs) {
          const percentage = ((ts - this.minTs) / (this.maxTs - this.minTs)) * 100
          this.seekTo(percentage)
        }
      })

      logContent.appendChild(entryDiv)
    }

    this.lastLoggedEventIndex = lastVisibleIndex

    // Auto-scroll to bottom unless user has scrolled up
    const shouldScroll = logContent.scrollHeight - logContent.scrollTop - logContent.clientHeight < 50
    if (shouldScroll) {
      logContent.scrollTop = logContent.scrollHeight
    }
  }

  private showWardBanner(message: string) {
    const banner = document.getElementById('ward-banner')!
    banner.textContent = message
    banner.style.display = 'block'
    this.wardBlocksShown++

    // Hide after 3 seconds
    setTimeout(() => {
      banner.style.display = 'none'
    }, 3000)
  }

  private updateTimeDisplay() {
    if (!this.currentReplay) return

    const timeDisplay = document.getElementById('time-display')!
    const eventCounter = document.getElementById('event-counter')!
    
    if (this.isLiveMode) {
      // Live mode: show uptime and event count
      const uptime = this.maxTs > 0 ? this.maxTs - this.minTs : 0
      const uptimeSeconds = Math.floor(uptime / 1000)
      const minutes = Math.floor(uptimeSeconds / 60)
      const seconds = uptimeSeconds % 60
      const uptimeStr = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
      
      timeDisplay.textContent = `LIVE`
      eventCounter.textContent = `${this.currentReplay.events.length} events · ${uptimeStr} uptime`
    } else {
      // Replay mode: show elapsed / duration
      const elapsed = this.currentTime - this.minTs
      const duration = this.maxTs - this.minTs

      const formatTime = (ms: number): string => {
        const totalSeconds = Math.floor(ms / 1000)
        const minutes = Math.floor(totalSeconds / 60)
        const seconds = totalSeconds % 60
        return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
      }

      timeDisplay.textContent = `${formatTime(elapsed)} / ${formatTime(duration)}`
      eventCounter.textContent = `${this.currentReplay.events.length} events`
    }
  }

  private showError(message: string, error: any) {
    console.error(message, error)
    const app = document.getElementById('app')!
    const errorDiv = document.createElement('div')
    errorDiv.className = 'error-state'
    errorDiv.innerHTML = `
      <h3>${message}</h3>
      <p>${error?.message || String(error)}</p>
      <button class="btn" onclick="location.reload()">Reload</button>
    `
    app.insertBefore(errorDiv, app.firstChild)
  }
}

// Initialize the viewer
new PoltergeistViewer()
