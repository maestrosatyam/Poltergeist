import './style.css'
import { SceneManager } from './lib/sceneManager'
import { IsoRenderer } from './iso/IsoRenderer'
import { loadManifest, loadReplayEntry, parseDroppedFile, deriveRoomsFromEvents } from './lib/replayLoader'
import { computeRoomLayout, mapEventsToScene, precomputeKeyframes } from './lib/sceneMapper'
import { formatEvent, generateLog } from './lib/eventLogger'
import { WardUI } from './components/WardUI'
import { LiveClient } from './lib/liveClient'
import { DragToDraw } from './lib/dragToDraw'
import { ProceduralAudio } from './fx/audio'
import { InteractionController } from './lib/interactionController'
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
  private wardBlocksSeenInSession: Set<string> = new Set()  // Track which blocks we've shown dialog for
  private lastLoggedEventIndex = -1
  private lastActiveSession: string | null = null
  private sessionLastTs = new Map<string, number>()
  private followSticky: string | null = null

  private wardManifestMap: Map<string, string> = new Map()
  private showInternalEvents = false
  private sceneUpdateInProgress = false
  private wardUI: WardUI | null = null
  private userScrolledUp = false
  private lastAutoScrollCheck = 0
  private blockMomentPaused = false  // Track if paused due to block moment
  private lastProcessedEventForActivity = -1  // Track last event processed for activity captions
  private initialAutoPlayComplete = false  // Track if initial auto-play has finished
  private ctaTriggeredPlay = false  // Track if playback was triggered by CTA button
  private inAutoPlay = false  // Track if currently in auto-play mode
  
  // Live mode
  private isLiveMode = false
  private lastBlockedWrite: { session: string; path: string } | null = null
  private liveClient: LiveClient | null = null
  private liveToken: string | null = null
  private liveConnectionStatus: 'connected' | 'disconnected' | 'reconnecting' = 'disconnected'
  private dragToDraw: DragToDraw | null = null

  // Effects and audio
  private audio: ProceduralAudio | null = null
  private effectsEnabled = true
  private interactionController: any = null  // InteractionController instance

  constructor() {
    // Load view preference
    this.viewMode = (localStorage.getItem('poltergeist-view-mode') as 'iso' | '3d') || 'iso'
    
    // Load effects preference (default on, except on phones)
    const isPhone = window.innerWidth <= 480
    const savedEffects = localStorage.getItem('poltergeist-effects-enabled')
    this.effectsEnabled = savedEffects ? savedEffects === 'true' : !isPhone
    
    // Add fx-lite class on phones
    if (isPhone) {
      document.body.classList.add('fx-lite')
    }
    
    // Initialize audio (may fail in headless, that's ok)
    try {
      this.audio = new ProceduralAudio()
    } catch (err) {
      console.warn('Failed to initialize audio:', err)
      this.audio = null
    }
    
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
      },
      audio: {
        state: () => this.audio?.getState() || 'off',
        log: () => this.audio?.getLog() || []
      },
      camera: () => {
        const camera = this.interactionController?.getCamera?.() || this.isoRenderer?.getCamera?.() || null
        if (camera) {
          return camera.getState()
        }
        return { scale: 1, x: 0, y: 0 }
      }
    }
  }

  private markViewMenu() {
    for (const [id, mode] of [['view-iso', 'iso'], ['view-3d', '3d']] as const) {
      const item = document.getElementById(id)
      if (!item) continue
      item.setAttribute('aria-checked', String(this.viewMode === mode))
      item.textContent = (this.viewMode === mode ? '✓ ' : '') + (mode === 'iso' ? 'Haunted house (default)' : '3D view (beta)')
    }
  }

  private switchView(mode: 'iso' | '3d') {
    this.viewMode = mode
    localStorage.setItem('poltergeist-view-mode', mode)
    this.markViewMenu()
    
    // Hide view menu
    const dropdown = document.getElementById('view-menu-dropdown')
    if (dropdown) dropdown.style.display = 'none'
    
    // Re-display current replay if loaded
    if (this.currentReplay) {
      this.displayReplay(this.currentReplay)
    }
  }
  
  /**
   * Unified room click handler: Opens séance panel in replay mode
   * Ward selection is done via Shift+click, Rooms panel, or Draw a ward mode
   */
  private handleRoomClick(roomName: string): void {
    console.log('Clicked room:', roomName)
    
    // Open séance panel if in replay mode and interaction controller is ready
    if (this.interactionController && !this.isLiveMode) {
      const room = this.roomLayout.find(r => r.name === roomName)
      if (room) {
        console.log('Opening séance for', roomName, room.path)
        this.interactionController.openSeance(roomName, room.path)
      }
    } else {
      console.log('Séance not opened:', { hasController: !!this.interactionController, isLiveMode: this.isLiveMode })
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
          onRoomClick: (roomName) => this.handleRoomClick(roomName)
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
    
    // Mark that we're in auto-play mode
    this.inAutoPlay = true
    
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
            <button id="view-iso" class="menu-item" role="menuitemradio">Haunted house (default)</button>
            <button id="view-3d" class="menu-item" role="menuitemradio">3D view (beta)</button>
          </div>
        </div>
        <button id="sound-toggle" class="btn btn-compact" aria-pressed="false" aria-label="Sound">🔇</button>
        <button id="effects-toggle" class="btn btn-compact" aria-pressed="${this.effectsEnabled}" aria-label="Effects">✨</button>
        <button id="legend-toggle" class="btn">Legend</button>
      </div>
      
      <div class="main-content">
        <div class="scene-container">
          <div id="ward-banner" class="ward-banner" style="display: none;"></div>
          <div id="canvas-container"></div>
          <div class="map-controls">
            <button id="camera-zoom-in" class="btn-map-control" aria-label="Zoom in" title="Zoom in">+</button>
            <button id="camera-zoom-out" class="btn-map-control" aria-label="Zoom out" title="Zoom out">−</button>
            <button id="camera-reset" class="btn-map-control" aria-label="Reset view" title="Show the whole house">⌂</button>
            <button id="camera-follow" class="btn-map-control btn-follow" aria-pressed="false" aria-label="Follow the ghost" title="Follow the active ghost">◎ Follow</button>
          </div>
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
          <button id="jump-to-latest" class="btn btn-jump-to-latest" style="display: none;">↓ Jump to latest</button>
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
      
      <div id="block-moment-dialog" class="block-moment-dialog" role="dialog" aria-modal="false" style="display: none;">
        <div class="block-moment-content">
          <h3>⚡ Ward Blocked!</h3>
          <p id="block-moment-message"></p>
          <div class="block-moment-actions">
            <button id="continue-replay-btn" class="btn btn-primary">Continue replay</button>
            <button id="how-wards-work-btn" class="btn">How wards work</button>
          </div>
        </div>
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
          
          // Show promo button for the multi-session replay
          const promoBtn = document.getElementById('parallel-promo') as HTMLButtonElement
          if (promoBtn) {
            promoBtn.style.display = 'inline-block'
            promoBtn.addEventListener('click', () => {
              // Dismiss onboarding card when promo is clicked
              const onboardingCard = document.getElementById('onboarding-card')
              if (onboardingCard) {
                onboardingCard.style.display = 'none'
                localStorage.setItem('poltergeist-onboarding-seen', 'true')
              }
              
              select.value = String(index)
              select.dispatchEvent(new Event('change'))
            })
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
      viewMenuToggle.setAttribute('aria-expanded', 'false')
      viewMenuToggle.setAttribute('aria-controls', 'view-menu-dropdown')
      
      viewMenuToggle.addEventListener('click', (e) => {
        e.stopPropagation()
        const isHidden = viewMenuDropdown.style.display === 'none'
        viewMenuDropdown.style.display = isHidden ? 'block' : 'none'
        viewMenuToggle.setAttribute('aria-expanded', isHidden ? 'true' : 'false')
      })
      
      // Close menu when clicking outside
      document.addEventListener('click', () => {
        viewMenuDropdown.style.display = 'none'
        viewMenuToggle.setAttribute('aria-expanded', 'false')
      })
    }
    
    if (view3D) {
      view3D.addEventListener('click', () => {
        this.switchView('3d')
      })
    }
    // The way back from the 3D beta (the choice is remembered, so without this a visitor stayed in 3D)
    const viewIso = document.getElementById('view-iso')
    if (viewIso) {
      viewIso.addEventListener('click', () => {
        this.switchView('iso')
      })
    }
    this.markViewMenu()

    // Replay selection
    const select = document.getElementById('replay-select') as HTMLSelectElement
    select.addEventListener('change', async (e) => {
      const index = parseInt((e.target as HTMLSelectElement).value)
      if (!isNaN(index) && this.manifest[index]) {
        // Dismiss onboarding card when selecting a replay
        const onboardingCard = document.getElementById('onboarding-card')
        if (onboardingCard) {
          onboardingCard.style.display = 'none'
          localStorage.setItem('poltergeist-onboarding-seen', 'true')
        }
        
        await this.loadReplay(this.manifest[index])
      }
    })

    // File drop
    const fileInput = document.getElementById('file-input') as HTMLInputElement
    fileInput.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (file) {
        // Dismiss onboarding card when dropping a file
        const onboardingCard = document.getElementById('onboarding-card')
        if (onboardingCard) {
          onboardingCard.style.display = 'none'
          localStorage.setItem('poltergeist-onboarding-seen', 'true')
        }
        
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
        // Dismiss onboarding card when dropping a file
        const onboardingCard = document.getElementById('onboarding-card')
        if (onboardingCard) {
          onboardingCard.style.display = 'none'
          localStorage.setItem('poltergeist-onboarding-seen', 'true')
        }
        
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

    // Sound toggle - handle click (keyboard is native for <button>)
    const soundToggle = document.getElementById('sound-toggle')!
    const handleSoundToggle = async () => {
      if (!this.audio) return
      
      const currentState = this.audio.getState()
      
      if (currentState === 'off') {
        await this.audio.start()
        soundToggle.setAttribute('aria-pressed', 'true')
        soundToggle.textContent = '🔊'
        localStorage.setItem('poltergeist-sound-enabled', 'true')
      } else if (currentState === 'running') {
        this.audio.mute()
        soundToggle.setAttribute('aria-pressed', 'false')
        soundToggle.textContent = '🔇'
        localStorage.setItem('poltergeist-sound-enabled', 'false')
      } else if (currentState === 'muted') {
        this.audio.unmute()
        soundToggle.setAttribute('aria-pressed', 'true')
        soundToggle.textContent = '🔊'
        localStorage.setItem('poltergeist-sound-enabled', 'true')
      }
    }
    soundToggle.addEventListener('click', handleSoundToggle)
    
    // Restore sound state from localStorage
    const savedSoundEnabled = localStorage.getItem('poltergeist-sound-enabled')
    if (savedSoundEnabled === 'true' && this.audio) {
      // Auto-start sound if previously enabled
      this.audio.start().then(() => {
        soundToggle.setAttribute('aria-pressed', 'true')
        soundToggle.textContent = '🔊'
      }).catch(err => {
        console.warn('Failed to auto-start audio:', err)
      })
    }

    // Effects toggle
    const effectsToggle = document.getElementById('effects-toggle')!
    effectsToggle.addEventListener('click', () => {
      this.effectsEnabled = !this.effectsEnabled
      effectsToggle.setAttribute('aria-pressed', String(this.effectsEnabled))
      
      // Update renderer
      if (this.isoRenderer) {
        this.isoRenderer.setEffectsEnabled(this.effectsEnabled)
      }
      
      // Save preference
      localStorage.setItem('poltergeist-effects-enabled', String(this.effectsEnabled))
      
      // Update body class
      if (this.effectsEnabled) {
        document.body.classList.remove('fx-lite')
      } else {
        document.body.classList.add('fx-lite')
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
            // Mark this as a CTA-triggered play so block dialog will show
            this.ctaTriggeredPlay = true
            
            // Clear seen blocks so the upcoming block will show its dialog
            this.wardBlocksSeenInSession.clear()
            
            // Re-enable auto-follow for the block sequence (the camera swoops to the ghost: a soft whoosh)
            if (this.interactionController) {
              this.interactionController.enableAutoFollow()
            }
            this.audio?.playWhoosh()
            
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
      
      // Update button visibility based on current replay
      this.updateJumpToWardButton()
    }

    // Log toggle
    const logToggle = document.getElementById('log-toggle')!
    const eventLog = document.getElementById('event-log')!
    logToggle.addEventListener('click', () => {
      eventLog.classList.toggle('collapsed')
      logToggle.textContent = eventLog.classList.contains('collapsed') ? 'Show' : 'Hide'
    })
    
    // Log content scroll tracking
    const logContent = document.getElementById('log-content')!
    logContent.addEventListener('scroll', () => {
      const isAtBottom = logContent.scrollHeight - logContent.scrollTop - logContent.clientHeight < 50
      this.userScrolledUp = !isAtBottom
      
      // Show/hide jump to latest button
      const jumpButton = document.getElementById('jump-to-latest')
      if (jumpButton) {
        jumpButton.style.display = this.userScrolledUp ? 'block' : 'none'
      }
    })
    
    // Jump to latest button
    const jumpToLatest = document.getElementById('jump-to-latest')
    if (jumpToLatest) {
      jumpToLatest.addEventListener('click', () => {
        logContent.scrollTop = logContent.scrollHeight
        this.userScrolledUp = false
        jumpToLatest.style.display = 'none'
      })
    }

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

    // Block moment dialog buttons
    const continueReplayBtn = document.getElementById('continue-replay-btn')
    const howWardsWorkBtn = document.getElementById('how-wards-work-btn')
    
    if (continueReplayBtn) {
      continueReplayBtn.addEventListener('click', () => {
        this.hideBlockMomentDialog()
        if (!this.playing) {
          this.togglePlayback()
        }
      })
    }
    
    if (howWardsWorkBtn) {
      howWardsWorkBtn.addEventListener('click', () => {
        // Open legend with wards section
        const legend = document.getElementById('legend')!
        legend.classList.remove('hidden')
        this.updateLegend()
        this.hideBlockMomentDialog()
      })
    }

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
      // Ignore shortcuts when focus is in an interactive element
      const target = e.target as HTMLElement
      const tagName = target.tagName.toLowerCase()
      const isEditable = target.isContentEditable
      const isInteractive = 
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        tagName === 'button' ||
        tagName === 'a' ||
        isEditable ||
        target.closest('dialog')
      
      if (isInteractive) {
        return
      }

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
    
    // Reset all per-replay state
    this.wardBlocksShown = 0
    this.wardBlocksSeenInSession.clear()
    this.eventsApplied = 0
    this.lastLoggedEventIndex = -1
    this.playing = false
    
    // Hide ward banner
    const banner = document.getElementById('ward-banner')
    if (banner) {
      banner.style.display = 'none'
    }
    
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
    this.keyframes = precomputeKeyframes(data.events, this.roomLayout, data.meta.wardManifest)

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
    
    // Dispose existing interaction controller
    if (this.interactionController) {
      this.interactionController.dispose()
      this.interactionController = null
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
          effectsEnabled: this.effectsEnabled,
          events: data.events,
          onRoomClick: (roomName) => this.handleRoomClick(roomName),
          onRoomDoubleClick: (roomName, bounds) => {
            // IsoRenderer already flies the camera into the room (in scene units)
            void roomName; void bounds
          },
          onGhostEvent: (kind, ghostId, data) => {
            if (kind === 'move') {
              this.audio?.playWhoosh()
            } else if (kind === 'write' && ghostId) {
              // Play ghost motif based on its color (session hash)
              const ghostIndex = data?.ghostIndex || 0
              const hue = [30, 90, 150, 210, 270, 330][ghostIndex % 6]
              this.audio?.playMotif(hue, data?.pan ?? 0, data?.gain ?? 1)
            }
          },
          onInteraction: (type, data) => {
            if (type === 'creature-click' && data?.type) {
              // place the sound where the creature is on screen (stereo pan; quieter at zoom-out)
              const el = document.querySelector(`.${data.type}`)
              let pan = 0, gain = 1
              if (el) {
                const b = el.getBoundingClientRect()
                pan = Math.max(-1, Math.min(1, (b.x + b.width / 2 - window.innerWidth / 2) / (window.innerWidth / 2)))
                const scale = this.isoRenderer?.getCamera?.()?.getState?.()?.scale ?? 1
                gain = Math.max(0.4, Math.min(1.3, 0.6 + 0.4 * scale))
              }
              const soundMap: Record<string, () => void> = {
                witch: () => this.audio?.playCackle(pan, gain),
                cauldron: () => this.audio?.playBubble(pan, gain),
                skeleton: () => this.audio?.playRattle(pan, gain),
                bat: () => this.audio?.playSqueak(pan, gain)
              }
              soundMap[data.type]?.()
            }
          },
          onGhostClick: (ghostId, ghostData) => {
            // Open possession panel
            if (this.interactionController) {
              this.interactionController.openPossession(ghostId, ghostData)
            }
          }
        })
        
        // Create rooms
        for (const room of this.roomLayout) {
          // IsoRenderer draws rooms in updateState
        }
        
        // Initialize InteractionController for iso mode
        this.interactionController = new InteractionController({
          camera: this.isoRenderer.getCamera()!,
          events: data.events,
          rooms: this.roomLayout,
          getFollowPosition: (ghostId) => {
            const id = ghostId ?? this.lastActiveSession
            return (id && this.isoRenderer?.getGhostPosition(id)) || this.isoRenderer?.getActiveGhostPosition() || null
          },
          onSeek: (ts) => {
            if (this.minTs && this.maxTs) {
              const percentage = ((ts - this.minTs) / (this.maxTs - this.minTs)) * 100
              this.seekTo(percentage)
            }
          }
        })
        
        // Start auto-follow by default
        this.interactionController.enableAutoFollow()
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
    this.lastProcessedEventForActivity = -1
    this.playing = false
    this.wardBlocksShown = 0
    this.blockMomentPaused = false
    this.initialAutoPlayComplete = false
    this.ctaTriggeredPlay = false
    this.inAutoPlay = false
    
    const timeline = document.getElementById('timeline') as HTMLInputElement
    timeline.disabled = false
    timeline.value = '0'
    
    const playPause = document.getElementById('play-pause') as HTMLButtonElement
    playPause.disabled = false
    playPause.textContent = '▶'
    playPause.setAttribute('aria-label', 'Play')
    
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
        this.positionOnboardingCard()
        onboardingCard.style.display = 'flex'
      }
    }
    
    // Update jump-to-ward button visibility
    this.updateJumpToWardButton()
    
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
    
    const createLegendItem = (iconStyle: string, text: string) => {
      const item = document.createElement('div')
      item.className = 'legend-item'
      
      const icon = document.createElement('div')
      icon.className = 'legend-icon'
      icon.style.cssText = iconStyle
      
      const span = document.createElement('span')
      span.textContent = text
      
      item.appendChild(icon)
      item.appendChild(span)
      return item
    }
    
    // Always show ghost
    legendItems.appendChild(createLegendItem(
      `background: ${ghostColor}; border-radius: 50%; opacity: 0.7;`,
      'Ghost (agent)'
    ))
    
    // Show ectoplasm if writes exist
    if (hasWrites) {
      legendItems.appendChild(createLegendItem(
        'background: #7cff9b;',
        'Ectoplasm (written file)'
      ))
    }
    
    // Show user wards if they exist
    if (hasUserWardBlocks) {
      legendItems.appendChild(createLegendItem(
        'background: transparent; border: 2px solid #fff; border-radius: 50%;',
        'User ward (salt circle)'
      ))
      legendItems.appendChild(createLegendItem(
        'background: #ff4d4d;',
        'Sparks (ward block)'
      ))
    }
    
    // Show self-protection if it appears
    if (hasSelfProtection) {
      legendItems.appendChild(createLegendItem(
        'background: transparent; border: 2px solid #c9b6ff; border-radius: 50%;',
        'Self-protection (.kiro/ & .poltergeist/)'
      ))
    }
    
    // Show candles if tasks exist
    if (hasTasks) {
      legendItems.appendChild(createLegendItem(
        'background: #ffa500;',
        'Candle (spec task)'
      ))
    }
    
    // Show gravestones if deletes exist
    if (hasDeletes) {
      legendItems.appendChild(createLegendItem(
        'background: #666;',
        'Gravestone (deleted file)'
      ))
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
    // Dismiss onboarding card when play is pressed
    const onboardingCard = document.getElementById('onboarding-card')
    if (onboardingCard && onboardingCard.style.display !== 'none') {
      onboardingCard.style.display = 'none'
      localStorage.setItem('poltergeist-onboarding-seen', 'true')
    }
    
    if (this.blockMomentPaused) {
      // If paused by block moment, hide dialog and resume
      this.hideBlockMomentDialog()
    }
    
    // Mark initial auto-play as complete and exit auto-play mode when user manually interacts
    if (this.inAutoPlay) {
      this.inAutoPlay = false
      this.initialAutoPlayComplete = true
    }
    // Clear CTA flag when user manually controls playback
    this.ctaTriggeredPlay = false
    
    this.playing = !this.playing
    const playPause = document.getElementById('play-pause')!
    
    if (this.playing) {
      playPause.textContent = '⏸'
      playPause.setAttribute('aria-label', 'Pause')
      this.startPlayback()
    } else {
      playPause.textContent = '▶'
      playPause.setAttribute('aria-label', 'Play')
    }
  }

  private showBlockMomentDialog(tool: string, path: string, wardName: string) {
    const dialog = document.getElementById('block-moment-dialog')
    const message = document.getElementById('block-moment-message')
    
    if (!dialog || !message) return
    
    // Only show ONCE per unique ward block event (by path+ward combo)
    const blockKey = `${path}:${wardName}`
    if (this.wardBlocksSeenInSession.has(blockKey)) {
      return  // Already shown this block
    }
    
    // Don't show during initial auto-play (only after user interaction or CTA)
    if (this.inAutoPlay && !this.ctaTriggeredPlay) {
      return
    }
    
    this.wardBlocksSeenInSession.add(blockKey)
    
    // Pause playback
    this.playing = false
    this.blockMomentPaused = true
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame)
      this.animationFrame = null
    }
    
    // Update play button
    const playPause = document.getElementById('play-pause')!
    playPause.textContent = '▶'
    playPause.setAttribute('aria-label', 'Play')
    
    // Set message (safely escape HTML)
    const escapePath = document.createTextNode(path)
    const escapeTool = document.createTextNode(tool)
    const escapeWard = document.createTextNode(wardName)
    
    message.textContent = ''
    message.appendChild(document.createTextNode('Kiro tried to edit '))
    const pathCode = document.createElement('code')
    pathCode.appendChild(escapePath)
    message.appendChild(pathCode)
    message.appendChild(document.createTextNode(' ('))
    const toolCode = document.createElement('code')
    toolCode.appendChild(escapeTool)
    message.appendChild(toolCode)
    message.appendChild(document.createTextNode('). The ward "'))
    const wardStrong = document.createElement('strong')
    wardStrong.appendChild(escapeWard)
    message.appendChild(wardStrong)
    message.appendChild(document.createTextNode('" blocked it before the file changed. Kiro was told why.'))
    
    // Show dialog
    dialog.style.display = 'flex'
    
    // Auto-dismiss after 8 seconds to unblock UI
    setTimeout(() => {
      if (dialog.style.display === 'flex') {
        this.hideBlockMomentDialog()
        // Resume playback automatically after auto-dismiss
        if (!this.playing && !this.blockMomentPaused) {
          this.togglePlayback()
        }
      }
    }, 8000)
    
    // Focus the continue button
    const continueBtn = document.getElementById('continue-replay-btn')
    if (continueBtn) {
      setTimeout(() => continueBtn.focus(), 100)
    }
  }

  // 3 s before the replay's first user-ward block (the CTA seeks to the same point); null if there is none
  private welcomeHoldCache: { replay: unknown; ts: number | null } | null = null
  private welcomeHoldTs(): number | null {
    if (!this.currentReplay) return null
    if (this.welcomeHoldCache?.replay !== this.currentReplay) {
      const block = this.currentReplay.events.find(e => e.kind === 'ward_block' &&
        !e.paths.some(p => p.startsWith('.kiro/') || p.startsWith('.poltergeist/')))
      this.welcomeHoldCache = { replay: this.currentReplay, ts: block && this.minTs ? Math.max(this.minTs, block.ts - 3000) : null }
    }
    return this.welcomeHoldCache.ts
  }

  private hideBlockMomentDialog() {
    const dialog = document.getElementById('block-moment-dialog')
    if (dialog) {
      dialog.style.display = 'none'
    }
    this.blockMomentPaused = false
  }

  private positionOnboardingCard() {
    // Position onboarding card to avoid intersecting the deploy room
    const card = document.getElementById('onboarding-card')
    if (!card) return
    
    // Get deploy room screen rect (if available)
    const roomRects = (window as any).__POLTERGEIST__?.roomRects?.() || []
    const deployRoom = roomRects.find((r: any) => r.name === 'deploy')
    
    if (deployRoom) {
      // Position card in top-left corner to avoid deploy room (which is typically bottom-center)
      card.style.position = 'absolute'
      card.style.top = '32px'
      card.style.left = '32px'
      card.style.transform = 'none'
    }
    // Otherwise keep default centered position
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

    // Reset activity tracking when seeking
    const newEventIndex = events.findIndex(e => e.ts > this.currentTime)
    this.lastProcessedEventForActivity = newEventIndex === -1 ? events.length - 1 : newEventIndex - 1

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

      // While the welcome card is still open, the first autoplay holds 3 s before the first ward block, so
      // "Watch it try to edit deploy/" always plays into the full block moment instead of the visitor missing it
      if (this.inAutoPlay && !this.ctaTriggeredPlay) {
        const holdTs = this.welcomeHoldTs()
        const card = document.getElementById('onboarding-card')
        if (holdTs !== null && this.currentTime >= holdTs && card && getComputedStyle(card).display !== 'none') {
          this.currentTime = holdTs
        }
      }

      if (this.currentTime >= maxTs) {
        this.currentTime = maxTs
        this.playing = false
        const playPause = document.getElementById('play-pause')!
        playPause.textContent = '▶'
        playPause.setAttribute('aria-label', 'Play')
        
        // Mark initial auto-play as complete and exit auto-play mode
        this.inAutoPlay = false
        this.initialAutoPlayComplete = true
        // Note: don't clear ctaTriggeredPlay here - let it persist for the full CTA flow
        
        // Show first-time ward nudge after replay finishes
        if (this.wardUI && !this.wardUI.firstTimeNudgeShown) {
          setTimeout(() => {
            this.wardUI?.showFirstTimeNudge()
          }, 500)
        }
        return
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
        this.roomLayout,
        this.currentReplay.meta.wardManifest
      )

      // Count events applied
      this.eventsApplied = this.currentReplay.events.filter(e => e.ts <= this.currentTime).length

      if (this.sceneManager) {
        await this.sceneManager.updateState(state)
      }
      if (this.isoRenderer) {
        await this.isoRenderer.updateState(state)
        
        // Update ghost activities for new events
        this.updateGhostActivities()
        
        // Update camera follow target
        if (this.interactionController) {
          // Follow one ghost at a time: the clicked one, else stay with the current ghost until it has been idle for
          // 6 s of replay time (jumping to whichever ghost acted last sent the camera darting between nine ghosts)
          let followId = this.interactionController.getFollowGhostId()
          if (!followId) {
            const cur = this.followSticky
            const idle = cur ? this.currentTime - (this.sessionLastTs.get(cur) ?? 0) : Infinity
            if (!cur || !this.isoRenderer.getGhostPosition(cur) || idle > 6000) this.followSticky = this.lastActiveSession
            followId = this.followSticky
          }
          const ghostPos = (followId && this.isoRenderer.getGhostPosition(followId)) || this.isoRenderer.getActiveGhostPosition()
          if (ghostPos) {
            this.interactionController.updateFollowTarget(ghostPos.x, ghostPos.y)
          }
        }
      }
      this.updateTimeDisplay()
    } finally {
      this.sceneUpdateInProgress = false
    }
  }

  /**
   * Process new events and show ghost activity captions
   */
  private updateGhostActivities() {
    if (!this.currentReplay || !this.isoRenderer) return

    const events = this.currentReplay.events
    const newEventIndex = events.findIndex(e => e.ts > this.currentTime)
    const lastVisibleIndex = newEventIndex === -1 ? events.length - 1 : newEventIndex - 1

    // Process events we haven't processed for activities yet
    for (let i = Math.max(0, this.lastProcessedEventForActivity + 1); i <= lastVisibleIndex; i++) {
      const event = events[i]
      
      // Determine which ghost performed this action
      const ghostId = event.session || event.agent?.id || event.agent?.name || 'main'
      
      // Generate activity text based on event
      let activityText = ''
      
      if (event.kind === 'file_save' || event.kind === 'file_create') {
        const filename = event.paths[0]?.split('/').pop() || 'file'
        activityText = `writing ${filename}`
      } else if (event.kind === 'tool_post' && event.tool === 'fs_write') {
        const filename = event.paths[0]?.split('/').pop() || 'file'
        activityText = `writing ${filename}`
      } else if (event.kind === 'tool_post' && event.tool === 'read_file') {
        const filename = event.paths[0]?.split('/').pop() || 'file'
        activityText = `reading ${filename}`
      } else if (event.kind === 'tool_post' && event.tool === 'execute_bash') {
        activityText = 'running shell'
      } else if (event.kind === 'tool_post' && event.tool === 'invoke_sub_agent') {
        activityText = 'spawning sub-agent'
      } else if (event.kind === 'ward_block') {
        activityText = 'blocked'
        // Rattle skeleton on ward blocks
        if (this.isoRenderer) {
          this.isoRenderer.rattleSkeletonOnBlock()
        }
      } else if (event.tool && event.kind === 'tool_pre') {
        // Show upcoming action
        if (event.tool === 'fs_write' || event.tool === 'str_replace') {
          const filename = event.paths[0]?.split('/').pop() || 'file'
          activityText = `editing ${filename}`
        } else if (event.tool === 'read_file') {
          const filename = event.paths[0]?.split('/').pop() || 'file'
          activityText = `reading ${filename}`
        } else if (event.tool === 'execute_bash') {
          activityText = 'running shell'
        }
      }
      
      // Show activity if we have text
      if (activityText) {
        this.isoRenderer.updateGhostActivity(ghostId, activityText)
      }
    }

    this.lastProcessedEventForActivity = lastVisibleIndex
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

    // Every event that crosses the playhead in normal playback (not a big seek) is heard, placed where its ghost is
    const freshCount = lastVisibleIndex - this.lastLoggedEventIndex
    for (let i = this.lastLoggedEventIndex + 1; i <= lastVisibleIndex; i++) {
      const ev = events[i]
      if (ev.session) { this.lastActiveSession = ev.session; this.sessionLastTs.set(ev.session, ev.ts) }
      if (this.audio && freshCount <= 8 && ev.kind !== 'tool_post') {  // a tool call is heard once (its tool_pre)
        const place = this.isoRenderer?.getGhostAudioPlacement(ev.session) ?? { pan: 0, gain: 1 }
        this.audio.onEvent({ kind: ev.kind, tool: ev.tool, op: ev.op, session: ev.session, hue: this.isoRenderer?.getGhostHue(ev.session) ?? 200, pan: place.pan, gain: place.gain })
      }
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
      if (entry.isWardAllow) {
        // Ward allow (pass used): show with green checkmark
        const text = document.createElement('span')
        text.textContent = entry.action
        text.style.color = '#7cff9b'
        text.style.fontWeight = '500'
        textDiv.appendChild(text)
        
        entryDiv.style.borderLeftColor = '#7cff9b'
      } else if (entry.isWardBlock) {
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
          
          // No banner, no dialog for self-protection blocks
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
          entryDiv.classList.add('highlighted-block')

          // Show ward banner (only for user wards)
          this.showWardBanner(entry.action, entry.event)
          
          // Play thunder and stinger (audio cues for ward block)
          if (this.audio) {
            this.audio.playThunder()
            this.audio.playStinger()
          }
          
          // Show block moment dialog
          const tool = entry.event.tool || 'unknown'
          const path = entry.event.paths[0] || 'unknown'
          this.showBlockMomentDialog(tool, path, entry.wardName || 'unknown')
        }
      } else {
        const ghostSpan = document.createElement('span')
        ghostSpan.className = 'log-ghost'
        ghostSpan.style.color = entry.ghostColor
        ghostSpan.textContent = entry.ghost
        textDiv.appendChild(ghostSpan)

        textDiv.appendChild(document.createTextNode(' '))

        const actionSpan = document.createElement('span')
        actionSpan.className = 'log-action'
        actionSpan.textContent = entry.action
        textDiv.appendChild(actionSpan)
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

    // Auto-scroll to bottom while playing, unless user has scrolled up
    if (this.playing && !this.userScrolledUp) {
      logContent.scrollTop = logContent.scrollHeight
    }
  }

  private showWardBanner(message: string, blockEvent?: NormalisedEvent) {
    const banner = document.getElementById('ward-banner')!
    banner.innerHTML = '' // Clear first
    
    const messageSpan = document.createElement('span')
    messageSpan.textContent = message
    banner.appendChild(messageSpan)
    
    // If in live mode and we have block event details, add allow button
    if (this.isLiveMode && blockEvent && blockEvent.paths.length > 0) {
      // Approve the write the agent was stopped from making. A blocked shell command often reports only the warded
      // folder (e.g. "deploy"); a pass for the folder does not cover the file, so after a blocked file write in that
      // folder, the button approves that file instead (one write, as the CLI's `allow <path>` does).
      let path = blockEvent.paths[0]
      if (blockEvent.op === 'write') {
        this.lastBlockedWrite = { session: blockEvent.session, path }
      } else if (this.lastBlockedWrite && this.lastBlockedWrite.session === blockEvent.session &&
                 (this.lastBlockedWrite.path === path || this.lastBlockedWrite.path.startsWith(path.replace(/\/$/, '') + '/'))) {
        path = this.lastBlockedWrite.path
      }
      
      const allowBtn = document.createElement('button')
      allowBtn.className = 'btn btn-allow-once'
      allowBtn.textContent = 'Allow this write once'
      allowBtn.style.marginLeft = '12px'
      
      allowBtn.addEventListener('click', async () => {
        try {
          const response = await fetch('/api/allow', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Poltergeist-Token': this.liveToken || '',
            },
            body: JSON.stringify({ path }),
          })
          
          if (!response.ok) {
            if (response.status === 404) {
              // /api/allow not implemented yet - show fallback message
              const errorText = document.createElement('span')
              errorText.textContent = ' (Server does not support /api/allow yet)'
              errorText.style.color = '#ff4d4d'
              errorText.style.fontSize = '12px'
              banner.appendChild(errorText)
            } else {
              throw new Error(`Server returned ${response.status}`)
            }
          } else {
            // Success - show confirmation
            allowBtn.textContent = '✓ Approved'
            allowBtn.disabled = true
            allowBtn.style.background = '#7cff9b'
            allowBtn.style.color = '#0a0a1a'
          }
        } catch (err: any) {
          const errorText = document.createElement('span')
          errorText.textContent = ` (Error: ${err.message})`
          errorText.style.color = '#ff4d4d'
          errorText.style.fontSize = '12px'
          banner.appendChild(errorText)
        }
      })
      
      banner.appendChild(allowBtn)
      
      // Add dismiss button for live mode
      const dismissBtn = document.createElement('button')
      dismissBtn.textContent = '✕'
      dismissBtn.className = 'btn'
      dismissBtn.style.marginLeft = '8px'
      dismissBtn.style.padding = '2px 8px'
      dismissBtn.style.fontSize = '14px'
      dismissBtn.title = 'Dismiss'
      dismissBtn.addEventListener('click', () => {
        banner.style.display = 'none'
      })
      banner.appendChild(dismissBtn)
      
    } else if (!this.isLiveMode && blockEvent && blockEvent.paths.length > 0) {
      // Hosted mode: show command
      const path = blockEvent.paths[0]
      const cmdSpan = document.createElement('span')
      cmdSpan.style.marginLeft = '12px'
      cmdSpan.style.fontSize = '12px'
      cmdSpan.style.fontFamily = 'monospace'
      cmdSpan.textContent = `  Run: npx poltergeist allow ${path}`
      banner.appendChild(cmdSpan)
    }
    
    banner.style.display = 'flex'
    banner.style.alignItems = 'center'
    banner.style.gap = '8px'
    this.wardBlocksShown++

    // In live mode, keep the banner visible until user dismisses or a new block arrives
    // In replay mode, hide after 5 seconds
    if (!this.isLiveMode) {
      setTimeout(() => {
        banner.style.display = 'none'
      }, 5000)
    }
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

  private updateJumpToWardButton() {
    if (!this.currentReplay) return
    
    const jumpButton = document.getElementById('jump-to-ward')
    if (!jumpButton) return
    
    // Check if current replay has any user ward blocks
    const hasUserWardBlock = this.currentReplay.events.some(e => {
      if (e.kind !== 'ward_block') return false
      return !e.paths.some(p => p.startsWith('.kiro/') || p.startsWith('.poltergeist/'))
    })
    
    jumpButton.style.display = hasUserWardBlock ? 'block' : 'none'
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
