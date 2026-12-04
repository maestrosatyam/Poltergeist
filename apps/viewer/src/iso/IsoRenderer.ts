/**
 * Isometric 2.5D SVG renderer for Poltergeist
 * Renders the haunted mansion in a crisp, accessible isometric view
 */

import type { SceneState, Room } from '../types/index'
import { formatGhostLabel } from '../lib/ghostLabel'
import { Atmosphere } from '../fx/atmosphere'
import { GhostEffects } from '../fx/ghostEffects'
import { Lightning } from '../fx/lightning'
import { Camera } from '../fx/camera'
import type { NormalisedEvent } from '@poltergeist/schema'

interface SpriteManifest {
  [key: string]: {
    file: string
    anchor: { x: number; y: number }
  }
}

interface IsoOptions {
  container: HTMLElement
  reducedMotion: boolean
  onRoomClick?: (roomName: string) => void
  onRoomDoubleClick?: (roomName: string, bounds: { x: number; z: number; width: number; height: number }) => void
  onGhostClick?: (ghostId: string, ghostData: any) => void
  // A ghost moved to another room ('move') or wrote a file ('write'); main.ts turns this into sound cues
  onGhostEvent?: (kind: 'move' | 'write', ghostId: string, data?: any) => void
  onInteraction?: (type: string, data: any) => void
  effectsEnabled?: boolean
  events?: NormalisedEvent[]  // For séance queries
}

interface IsoPoint {
  x: number
  y: number
}

interface GhostState {
  element: SVGGElement
  label: SVGTextElement
  activity: SVGGElement | null  // Activity caption element
  trail: SVGGElement
  x: number
  y: number
  slot: number  // Position slot within room (for multiple ghosts)
  slotOffsetX: number  // Persistent slot offset from room center
  slotOffsetY: number  // Persistent slot offset from room center
  trailPoints: Array<{ x: number; y: number; opacity: number }>
  lastActivity: { text: string; ts: number } | null
}

interface WardState {
  circle: SVGElement
  flaring: boolean
  selfProtection?: boolean
}

// Ghost colors (session-based hue rotation) - more vibrant and spaced
const GHOST_HUES = [30, 90, 150, 210, 270, 330] // Avoid red (0/360) for ward blocks

export class IsoRenderer {
  private container: HTMLElement
  private svg: SVGSVGElement
  private sceneWrapper: SVGGElement  // Compositor-only transform wrapper
  private defs: SVGDefsElement
  private backgroundLayer: SVGGElement
  private groundLayer: SVGGElement
  private floorLayer: SVGGElement
  private wallLayer: SVGGElement
  private propLayer: SVGGElement
  private ghostLayer: SVGGElement
  private uiLayer: SVGGElement

  private sprites: SpriteManifest = {}
  private reducedMotion: boolean
  private roomBounds = { minX: -12, minZ: -8, maxX: 12, maxZ: 8 }
  private viewBox = { x: 0, y: 0, width: 1600, height: 1200 }
  private scale = 40 // pixels per world unit
  private centerX = 700 // Shifted left to use more of the left side
  private centerY = 600

  private currentRooms: Room[] = []
  private currentGhosts: Map<string, GhostState> = new Map()
  private currentWards: Map<string, WardState> = new Map()
  private currentProps: Map<string, any> = new Map()
  private ghostTargets: Map<string, IsoPoint> = new Map()
  private roomActiveTimers: Map<string, number> = new Map()
  private animationFrame: number | null = null
  private lastTime = 0
  private ghostIndexMap: Map<string, number> = new Map() // Map ghostId to index for colors/motifs
  private lastWriteCounts = new Map<string, number>()

  private onRoomClick?: (roomName: string) => void
  private onRoomDoubleClick?: (roomName: string, bounds: { x: number; z: number; width: number; height: number }) => void
  private onGhostClick?: (ghostId: string, ghostData: any) => void
  private onGhostEvent?: (kind: 'move' | 'write', ghostId: string, data?: any) => void
  private ghostRooms = new Map<string, string>()
  private roomsSignature = ''
  private roomClickTimer: number | undefined
  private interactionCallback?: (type: string, data: any) => void
  
  private atmosphere: Atmosphere | null = null
  private ghostEffects: GhostEffects | null = null
  private lightning: Lightning | null = null
  private camera: Camera | null = null
  private effectsEnabled: boolean
  private lastBlockFlash = 0
  
  // Click detection (screen coordinates, not scene)
  // Ghost clicks are decided from the element under pointerdown and the screen movement to pointerup, so a click still
  // lands while follow moves the camera or the ghost is redrawn between down and up
  private ghostPointerDown: { id: string; x: number; y: number } | null = null
  private ghostClickData = new Map<string, any>()
  
  private events: NormalisedEvent[] = []
  private autoFollowEnabled = false
  private followingGhostId: string | null = null

  constructor(options: IsoOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
    this.onRoomClick = options.onRoomClick
    this.onRoomDoubleClick = options.onRoomDoubleClick
    this.onGhostClick = options.onGhostClick
    this.onGhostEvent = options.onGhostEvent
    this.interactionCallback = options.onInteraction
    this.effectsEnabled = options.effectsEnabled !== false
    this.events = options.events || []

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.setAttribute('viewBox', `${this.viewBox.x} ${this.viewBox.y} ${this.viewBox.width} ${this.viewBox.height}`)
    this.svg.setAttribute('width', '100%')
    this.svg.setAttribute('height', '100%')
    this.svg.style.display = 'block'
    this.svg.style.background = '#0a0b15'
    this.svg.addEventListener('pointerdown', (e) => {
      const g = (e.target as Element | null)?.closest?.('[data-ghost-id]')
      this.ghostPointerDown = g && e.button === 0 ? { id: g.getAttribute('data-ghost-id')!, x: e.clientX, y: e.clientY } : null
    })
    document.addEventListener('pointerup', (e) => {
      const down = this.ghostPointerDown
      this.ghostPointerDown = null
      if (!down || !this.onGhostClick) return
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 5) return  // a drag, not a click
      const data = this.ghostClickData.get(down.id)
      if (data) this.onGhostClick(down.id, data)
    })

    // Create defs for filters and gradients
    this.defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs')
    this.svg.appendChild(this.defs)
    this.createFilters()
    this.createPatterns()

    // Create compositor-only transform wrapper
    this.sceneWrapper = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    this.sceneWrapper.setAttribute('id', 'scene-wrapper')
    this.sceneWrapper.style.willChange = 'transform'
    this.svg.appendChild(this.sceneWrapper)

    // Create layers (back to front) inside the scene wrapper
    this.backgroundLayer = this.createLayer('background')
    this.groundLayer = this.createLayer('ground')
    this.floorLayer = this.createLayer('floors')
    this.wallLayer = this.createLayer('walls')
    this.propLayer = this.createLayer('props')
    this.ghostLayer = this.createLayer('ghosts')
    this.uiLayer = this.createLayer('ui')

    this.container.appendChild(this.svg)
    
    // Initialize camera
    this.camera = new Camera({
      sceneWrapper: this.sceneWrapper,
      container: this.container,
      viewBox: this.viewBox
    })
    
    // Add touch-action for mobile
    this.container.style.touchAction = 'none'

    // Listen for resize to update label sizes on phone
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => this.updateLabelSizes())
    }

    // Load sprites async, then draw background and start animation
    this.init()
  }

  private async init() {
    // Load sprites first
    await this.loadSprites()

    // Draw static background (depends on sprites)
    this.drawBackground()

    // Initialize effects after SVG is ready
    this.atmosphere = new Atmosphere({
      container: this.container,
      reducedMotion: this.reducedMotion,
      enabled: this.effectsEnabled,
      onCreatureClick: (type) => this.handleCreatureClick(type)
    })

    this.ghostEffects = new GhostEffects({
      svg: this.svg,
      reducedMotion: this.reducedMotion,
      enabled: this.effectsEnabled
    })

    this.lightning = new Lightning({
      container: this.container,
      reducedMotion: this.reducedMotion
    })

    // Start animation loop
    if (!this.reducedMotion) {
      this.startAnimation()
    }
  }

  private createLayer(id: string): SVGGElement {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    g.setAttribute('id', `layer-${id}`)
    this.sceneWrapper.appendChild(g)
    return g
  }

  private createFilters() {
    // No SVG filters - use CSS drop-shadow on hero elements only for performance
    // Soft vignette gradient
    const vignette = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
    vignette.setAttribute('id', 'vignette')
    vignette.innerHTML = `
      <stop offset="0%" stop-color="#000" stop-opacity="0" />
      <stop offset="70%" stop-color="#000" stop-opacity="0" />
      <stop offset="100%" stop-color="#000" stop-opacity="0.6" />
    `
    this.defs.appendChild(vignette)
  }

  private createPatterns() {
    // Flagstone floor pattern (dark, irregular stones)
    const flagstone = document.createElementNS('http://www.w3.org/2000/svg', 'pattern')
    flagstone.setAttribute('id', 'flagstone')
    flagstone.setAttribute('x', '0')
    flagstone.setAttribute('y', '0')
    flagstone.setAttribute('width', '80')
    flagstone.setAttribute('height', '80')
    flagstone.setAttribute('patternUnits', 'userSpaceOnUse')
    
    flagstone.innerHTML = `
      <rect width="80" height="80" fill="#24222e" />
      <path d="M0,0 L35,0 L35,30 L0,30 Z" fill="#2e2b3a" stroke="#191722" stroke-width="1" />
      <path d="M37,0 L80,0 L80,32 L37,32 Z" fill="#2a2735" stroke="#191722" stroke-width="1" />
      <path d="M0,32 L38,32 L38,52 L0,52 Z" fill="#2b2836" stroke="#191722" stroke-width="1" />
      <path d="M40,34 L80,34 L80,55 L40,55 Z" fill="#2d2a38" stroke="#191722" stroke-width="1" />
      <path d="M0,54 L33,54 L33,80 L0,80 Z" fill="#2c2937" stroke="#191722" stroke-width="1" />
      <path d="M35,57 L80,57 L80,80 L35,80 Z" fill="#2a2735" stroke="#191722" stroke-width="1" />
    `
    this.defs.appendChild(flagstone)

    // Stone block pattern for walls
    const stoneWall = document.createElementNS('http://www.w3.org/2000/svg', 'pattern')
    stoneWall.setAttribute('id', 'stone-wall-pattern')
    stoneWall.setAttribute('x', '0')
    stoneWall.setAttribute('y', '0')
    stoneWall.setAttribute('width', '60')
    stoneWall.setAttribute('height', '40')
    stoneWall.setAttribute('patternUnits', 'userSpaceOnUse')
    
    stoneWall.innerHTML = `
      <rect width="60" height="40" fill="#3a3647" />
      <rect x="0" y="0" width="29" height="19" fill="#2f2c3b" stroke="#2a2735" stroke-width="1" />
      <rect x="31" y="0" width="29" height="19" fill="#312d3c" stroke="#2a2735" stroke-width="1" />
      <rect x="0" y="21" width="29" height="19" fill="#2f2c3b" stroke="#2a2735" stroke-width="1" />
      <rect x="31" y="21" width="29" height="19" fill="#332f3d" stroke="#2a2735" stroke-width="1" />
    `
    this.defs.appendChild(stoneWall)
  }

  private async loadSprites() {
    try {
      const response = await fetch('/assets/sprites/sprites.json')
      this.sprites = await response.json()
    } catch (err) {
      console.error('Failed to load sprite manifest:', err)
    }
  }

  private drawBackground() {
    // Night sky gradient
    const skyGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient')
    skyGradient.setAttribute('id', 'sky-gradient')
    skyGradient.setAttribute('x1', '0')
    skyGradient.setAttribute('y1', '0')
    skyGradient.setAttribute('x2', '0')
    skyGradient.setAttribute('y2', '1')
    skyGradient.innerHTML = `
      <stop offset="0%" stop-color="#0a0b15" />
      <stop offset="100%" stop-color="#1a1b2e" />
    `
    this.defs.appendChild(skyGradient)

    const sky = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    sky.setAttribute('width', '100%')
    sky.setAttribute('height', '100%')
    sky.setAttribute('fill', 'url(#sky-gradient)')
    this.backgroundLayer.appendChild(sky)

    // Moon with halo and clouds
    const moonGlow = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    moonGlow.setAttribute('cx', '1200')
    moonGlow.setAttribute('cy', '200')
    moonGlow.setAttribute('r', '140')
    moonGlow.setAttribute('fill', '#ffd97d')
    moonGlow.setAttribute('opacity', '0.15')
    this.backgroundLayer.appendChild(moonGlow)

    const moon = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    moon.setAttribute('cx', '1200')
    moon.setAttribute('cy', '200')
    moon.setAttribute('r', '55')
    moon.setAttribute('fill', '#ffd97d')
    moon.setAttribute('opacity', '0.95')
    this.backgroundLayer.appendChild(moon)

    // No cloud wisps - keep the moon plain

    // Stars (small random dots)
    for (let i = 0; i < 80; i++) {
      const star = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      star.setAttribute('cx', String(Math.random() * 1600))
      star.setAttribute('cy', String(Math.random() * 500))
      star.setAttribute('r', String(0.5 + Math.random() * 1.5))
      star.setAttribute('fill', '#ffffff')
      star.setAttribute('opacity', String(0.3 + Math.random() * 0.5))
      this.backgroundLayer.appendChild(star)
    }

    // Ground ellipse (dark grass with radial gradient)
    const grassGradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
    grassGradient.setAttribute('id', 'grass-gradient')
    grassGradient.innerHTML = `
      <stop offset="0%" stop-color="#13201a" />
      <stop offset="100%" stop-color="#0c1410" />
    `
    this.defs.appendChild(grassGradient)

    const ground = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
    ground.setAttribute('cx', String(this.centerX))
    ground.setAttribute('cy', String(this.centerY + 200))
    ground.setAttribute('rx', '650')
    ground.setAttribute('ry', '220')
    ground.setAttribute('fill', 'url(#grass-gradient)')
    ground.setAttribute('opacity', '0.95')
    this.groundLayer.appendChild(ground)

    // Low fog band
    const fogGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient')
    fogGradient.setAttribute('id', 'fog-gradient')
    fogGradient.setAttribute('x1', '0')
    fogGradient.setAttribute('y1', '0')
    fogGradient.setAttribute('x2', '0')
    fogGradient.setAttribute('y2', '1')
    fogGradient.innerHTML = `
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.08" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
    `
    this.defs.appendChild(fogGradient)

    const fog = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    fog.setAttribute('x', '0')
    fog.setAttribute('y', String(this.centerY + 100))
    fog.setAttribute('width', '1600')
    fog.setAttribute('height', '400')
    fog.setAttribute('fill', 'url(#fog-gradient)')
    this.groundLayer.appendChild(fog)

    // Garden sprites around the mansion
    this.addGardenSprites()

    // Vignette overlay
    const vignetteRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    vignetteRect.setAttribute('width', '100%')
    vignetteRect.setAttribute('height', '100%')
    vignetteRect.setAttribute('fill', 'url(#vignette)')
    vignetteRect.setAttribute('pointer-events', 'none')
    this.uiLayer.appendChild(vignetteRect)
  }

  private addGardenSprites() {
    const gardenSprites = [
      { key: 'pine-crooked', x: -15, z: -10, scale: 1.4 },
      { key: 'pine-crooked', x: 15, z: -10, scale: 1.5 },
      { key: 'pine-crooked', x: -18, z: 2, scale: 1.2 },
      { key: 'pine-crooked', x: 18, z: 3, scale: 1.3 },
      { key: 'gravestone-round', x: -11, z: 12, scale: 1.0 },
      { key: 'gravestone-cross', x: -7, z: 13, scale: 1.1 },
      { key: 'gravestone-decorative', x: -3, z: 12.5, scale: 1.0 },
      { key: 'gravestone-round', x: 1, z: 13, scale: 1.0 },
      { key: 'pumpkin-carved', x: 11, z: 11, scale: 1.2 },
      { key: 'pumpkin-carved', x: 8, z: 12, scale: 1.1 },
      { key: 'pumpkin-carved', x: 5, z: 12.5, scale: 1.0 },
      { key: 'pumpkin-carved', x: -9, z: 11, scale: 1.15 },
      { key: 'lightpost-single', x: -14, z: 1, scale: 1.2 },
      { key: 'lightpost-single', x: 14, z: 1, scale: 1.2 },
      { key: 'lightpost-single', x: -14, z: -6, scale: 1.2 },
      { key: 'lightpost-single', x: 14, z: -6, scale: 1.2 },
      { key: 'iron-fence', x: -10, z: -11.5, scale: 0.8 },
      { key: 'iron-fence', x: -3, z: -11.5, scale: 0.8 },
      { key: 'iron-fence-border-gate', x: 4, z: -11.5, scale: 0.8 },
      { key: 'iron-fence', x: 11, z: -11.5, scale: 0.8 },
      { key: 'rocks', x: 13, z: 10, scale: 0.5 },
      { key: 'rocks', x: -13, z: 9, scale: 0.5 },
    ]

    // Sort by depth (z coordinate) for proper rendering
    const sorted = [...gardenSprites].sort((a, b) => a.z - b.z)

    for (const item of sorted) {
      const pos = this.worldToIso(item.x, item.z)
      
      // Add lightpost halos (baked gradient, no filter)
      if (item.key === 'lightpost-single') {
        // Draw lightpost sprite first
        const spriteGroup = this.drawSprite(item.key, pos.x, pos.y, this.groundLayer, 0.8, item.scale)
        
        // Then add halo with radial gradient (no filter)
        const haloGradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
        const haloId = `lightpost-halo-${item.x}-${item.z}`
        haloGradient.setAttribute('id', haloId)
        haloGradient.innerHTML = `
          <stop offset="0%" stop-color="#ffcf8a" stop-opacity="0.3" />
          <stop offset="50%" stop-color="#ffcf8a" stop-opacity="0.1" />
          <stop offset="100%" stop-color="#ffcf8a" stop-opacity="0" />
        `
        this.defs.appendChild(haloGradient)
        
        const halo = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        halo.setAttribute('cx', String(pos.x))
        halo.setAttribute('cy', String(pos.y - 35 * item.scale))
        halo.setAttribute('r', String(25 * item.scale))
        halo.setAttribute('fill', `url(#${haloId})`)
        if (spriteGroup) {
          spriteGroup.appendChild(halo)
        } else {
          this.groundLayer.appendChild(halo)
        }
      }
      // Add orange glow to pumpkins (baked gradient, no filter)
      else if (item.key === 'pumpkin-carved') {
        // Draw pumpkin sprite first
        const spriteGroup = this.drawSprite(item.key, pos.x, pos.y, this.groundLayer, 0.8, item.scale)
        
        // Then add glow with radial gradient (no filter)
        const glowGradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
        const glowId = `pumpkin-glow-${item.x}-${item.z}`
        glowGradient.setAttribute('id', glowId)
        glowGradient.innerHTML = `
          <stop offset="0%" stop-color="#ff8c00" stop-opacity="0.35" />
          <stop offset="60%" stop-color="#ff8c00" stop-opacity="0.15" />
          <stop offset="100%" stop-color="#ff8c00" stop-opacity="0" />
        `
        this.putDef(glowGradient)
        
        const pumpkinGlow = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        pumpkinGlow.setAttribute('cx', String(pos.x))
        pumpkinGlow.setAttribute('cy', String(pos.y - 10 * item.scale))
        pumpkinGlow.setAttribute('r', String(20 * item.scale))
        pumpkinGlow.setAttribute('fill', `url(#${glowId})`)
        if (spriteGroup) {
          spriteGroup.appendChild(pumpkinGlow)
        } else {
          this.groundLayer.appendChild(pumpkinGlow)
        }
      }
      else {
        // Draw other sprites normally
        this.drawSprite(item.key, pos.x, pos.y, this.groundLayer, 0.8, item.scale)
      }
    }
  }

  /**
   * Convert world (x, z) to isometric screen (x, y)
   */
  private worldToIso(wx: number, wz: number, wy = 0): IsoPoint {
    // Isometric projection: 45° rotation around Y axis
    const isoX = (wx - wz) * this.scale * 0.866
    const isoY = (wx + wz) * this.scale * 0.5 - wy * this.scale
    return {
      x: this.centerX + isoX,
      y: this.centerY + isoY,
    }
  }

  /**
   * Draw an isometric rectangle (for room floors)
   */
  private drawIsoRect(x: number, z: number, width: number, height: number): string {
    const topLeft = this.worldToIso(x, z)
    const topRight = this.worldToIso(x + width, z)
    const bottomRight = this.worldToIso(x + width, z + height)
    const bottomLeft = this.worldToIso(x, z + height)

    return `M ${topLeft.x},${topLeft.y} L ${topRight.x},${topRight.y} L ${bottomRight.x},${bottomRight.y} L ${bottomLeft.x},${bottomLeft.y} Z`
  }

  /**
   * Hash a string to a stable number (for per-room colors)
   */
  private hashString(str: string): number {
    let hash = 0
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i)
      hash = hash & hash
    }
    return Math.abs(hash)
  }

  /**
   * Calculate the current screen scale factor (SVG viewBox units to screen pixels)
   */
  private getScreenScale(): number {
    const svgRect = this.svg.getBoundingClientRect()
    // SVG viewBox width is 1600, calculate how many screen pixels per viewBox unit
    return svgRect.width / this.viewBox.width
  }

  /**
   * Calculate font size in viewBox units to achieve minimum screen pixels
   */
  private getFontSizeForMinScreenPx(minScreenPx: number): number {
    const screenScale = this.getScreenScale()
    // Convert minimum screen pixels to viewBox units
    return minScreenPx / screenScale
  }

  /**
   * Update all label sizes based on current screen dimensions
   */
  private updateLabelSizes() {
    // Update room labels
    const roomLabels = this.floorLayer.querySelectorAll('text')
    for (const label of roomLabels) {
      const fontSize = this.getFontSizeForMinScreenPx(12) // Min 12px on screen
      label.setAttribute('font-size', String(Math.max(15, fontSize))) // Never smaller than base 15
      
      // Also update the background plaque
      const prevSibling = label.previousElementSibling
      if (prevSibling && prevSibling.tagName === 'rect') {
        const displayName = label.textContent || ''
        const plaquePadding = { x: 8, y: 4 }
        const plaqueWidth = displayName.length * parseFloat(label.getAttribute('font-size') || '15') * 0.6 + plaquePadding.x * 2
        const plaqueHeight = parseFloat(label.getAttribute('font-size') || '15') + plaquePadding.y * 2
        const x = parseFloat(label.getAttribute('x') || '0')
        const y = parseFloat(label.getAttribute('y') || '0')
        
        prevSibling.setAttribute('width', String(plaqueWidth))
        prevSibling.setAttribute('height', String(plaqueHeight))
        prevSibling.setAttribute('x', String(x - plaqueWidth / 2))
        prevSibling.setAttribute('y', String(y - plaqueHeight / 2))
      }
    }

    // Update ghost labels
    const ghostLabels = this.ghostLayer.querySelectorAll('text')
    for (const label of ghostLabels) {
      const fontSize = this.getFontSizeForMinScreenPx(11) // Min 11px on screen
      label.setAttribute('font-size', String(Math.max(12, fontSize))) // Never smaller than base 12
      
      // Also update the background pill
      const prevSibling = label.previousElementSibling
      if (prevSibling && prevSibling.tagName === 'rect') {
        const displayName = label.textContent || ''
        const labelWidth = Math.max(70, displayName.length * parseFloat(label.getAttribute('font-size') || '12') * 0.6 + 12)
        const x = parseFloat(label.getAttribute('x') || '0')
        
        prevSibling.setAttribute('width', String(labelWidth))
        prevSibling.setAttribute('x', String(x - labelWidth / 2))
      }
    }
  }

  /**
   * Update the scene with new state
   */
  public async updateState(state: SceneState) {
    this.currentRooms = state.rooms

    // Update room bounds
    if (state.rooms.length > 0) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const room of state.rooms) {
        minX = Math.min(minX, room.bounds.x)
        maxX = Math.max(maxX, room.bounds.x + room.bounds.width)
        minZ = Math.min(minZ, room.bounds.z)
        maxZ = Math.max(maxZ, room.bounds.z + room.bounds.height)
      }
      this.roomBounds = { minX, maxX, minZ, maxZ }
    }

    // Update room activity timers (for light pools)
    const now = Date.now()
    for (const ghost of state.ghosts) {
      if (ghost.targetRoom) {
        this.roomActiveTimers.set(ghost.targetRoom, now)
      }
    }

    // Redraw rooms only when the layout or a room's lit state changes (redrawing every replay tick repainted the
    // whole house and leaked a floor gradient per room per tick)
    const roomsSignature = state.rooms.map(r => `${r.name}:${r.bounds.x},${r.bounds.z},${r.bounds.width},${r.bounds.height}:${now - (this.roomActiveTimers.get(r.name) || 0) < 10000 ? 1 : 0}`).join('|') + `|${typeof window !== 'undefined' ? window.innerWidth : 0}`
    if (roomsSignature !== this.roomsSignature) {
      this.roomsSignature = roomsSignature
      this.drawRooms(state.rooms)
    }

    // Update wards (pass the current replay time for recency checks)
    this.updateWards(state.wards, state.blocks, state.currentTime)

    // Update props (written files)
    this.updateProps(state.writes, state.rooms)

    // Update ghosts
    this.updateGhosts(state.ghosts)
  }

  // Add a gradient to <defs>, replacing any earlier one with the same id (re-renders reuse ids)
  private putDef(el: Element) {
    if (el.id) this.defs.querySelector(`[id="${el.id}"]`)?.remove()
    this.defs.appendChild(el)
  }

  private drawRooms(rooms: Room[]) {
    this.floorLayer.innerHTML = ''
    this.wallLayer.innerHTML = ''

    // Sort rooms by depth (back to front)
    const sorted = [...rooms].sort((a, b) => {
      const aDepth = a.bounds.z + a.bounds.height / 2
      const bDepth = b.bounds.z + b.bounds.height / 2
      return aDepth - bDepth
    })

    for (const room of sorted) {
      this.drawRoom(room)
    }
    this.drawWorldDecor(rooms)
  }

  // Scenery that belongs to the world, so it zooms and pans with the house: the neighbourhood around the mansion
  // (drawn behind it in the background layer), a bubbling cauldron in the Foyer and a skeleton leaning in a room.
  // Redrawn only with the rooms (layout or lit-state change), never per frame.
  private drawWorldDecor(rooms: Room[]) {
    const NS = 'http://www.w3.org/2000/svg'
    this.backgroundLayer.querySelector('.neighbourhood')?.remove()
    this.propLayer.querySelectorAll('.world-creature').forEach(e => e.remove())
    if (!rooms.length) return
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const r of rooms) {
      const { x, z, width, height } = r.bounds
      for (const [wx, wz] of [[x, z], [x + width, z], [x, z + height], [x + width, z + height]]) {
        const p = this.worldToIso(wx, wz)
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
      }
    }
    const midY = (minY + maxY) / 2
    const hood = document.createElementNS(NS, 'g')
    hood.setAttribute('class', 'neighbourhood')
    hood.setAttribute('pointer-events', 'none')
    const shape = (d: string, fill = '#0b0916', opacity = '0.95') => { const e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); e.setAttribute('fill', fill); e.setAttribute('opacity', opacity); hood.appendChild(e) }
    const lit = (x: number, y: number, w: number, h: number, delay: number) => { const e = document.createElementNS(NS, 'rect'); e.setAttribute('x', String(x)); e.setAttribute('y', String(y)); e.setAttribute('width', String(w)); e.setAttribute('height', String(h)); e.setAttribute('fill', '#ffb866'); e.setAttribute('class', 'flickering-window'); e.style.animationDelay = `${delay}s`; hood.appendChild(e) }
    // crooked house, left of the mansion
    const lx = minX - 40, ly = midY + 40
    shape(`M ${lx - 170} ${ly} L ${lx - 170} ${ly - 120} L ${lx - 95} ${ly - 205} L ${lx - 15} ${ly - 112} L ${lx} ${ly} Z`)
    shape(`M ${lx - 60} ${ly - 150} L ${lx - 60} ${ly - 190} L ${lx - 40} ${ly - 190} L ${lx - 40} ${ly - 128} Z`)
    lit(lx - 140, ly - 100, 18, 26, 0); lit(lx - 95, ly - 100, 18, 26, 0.7); lit(lx - 118, ly - 50, 18, 26, 1.4)
    // taller house, right of the mansion
    const rx = maxX + 40, ry = midY + 20
    shape(`M ${rx} ${ry} L ${rx + 8} ${ry - 150} L ${rx + 85} ${ry - 250} L ${rx + 160} ${ry - 145} L ${rx + 150} ${ry} Z`)
    lit(rx + 40, ry - 140, 16, 24, 2.1); lit(rx + 95, ry - 90, 16, 24, 2.8)
    // church tower behind the roofline
    const tx = (minX + maxX) / 2 + (maxX - minX) * 0.3, ty = minY + 40
    shape(`M ${tx - 28} ${ty} L ${tx - 28} ${ty - 200} L ${tx} ${ty - 290} L ${tx + 28} ${ty - 200} L ${tx + 28} ${ty} Z`)
    shape(`M ${tx - 3} ${ty - 330} L ${tx + 3} ${ty - 330} L ${tx + 3} ${ty - 290} L ${tx - 3} ${ty - 290} Z M ${tx - 14} ${ty - 316} L ${tx + 14} ${ty - 316} L ${tx + 14} ${ty - 310} L ${tx - 14} ${ty - 310} Z`)
    lit(tx - 8, ty - 180, 16, 30, 3.3)
    // graveyard fence in front, lower left
    let fence = ''
    for (let i = 0; i < 16; i++) { const fx = minX + 20 + i * 22, fy = maxY - 10 + i * 6; fence += `M ${fx} ${fy} L ${fx} ${fy - 44} L ${fx + 3} ${fy - 52} L ${fx + 6} ${fy - 44} L ${fx + 6} ${fy} Z ` }
    shape(fence, '#0b0916', '0.8')
    this.backgroundLayer.appendChild(hood)

    // creatures in rooms (clickable; main.ts plays their sounds)
    const pick = (pred: (r: Room) => boolean, fallback: Room) => rooms.find(pred) ?? fallback
    const foyer = pick(r => /foyer/i.test(r.name), rooms[0])
    const skelRoom = pick(r => r.name === 'tools', rooms[rooms.length - 1])
    const place = (cls: string, room: Room, fx: number, fz: number, w: number, h: number, inner: string) => {
      const p = this.worldToIso(room.bounds.x + room.bounds.width * fx, room.bounds.z + room.bounds.height * fz)
      const g = document.createElementNS(NS, 'g')
      g.setAttribute('class', `${cls} world-creature`)
      g.setAttribute('role', 'button')
      g.setAttribute('aria-label', cls)
      g.setAttribute('transform', `translate(${p.x - w / 2} ${p.y - h})`)
      const inner2 = document.createElementNS(NS, 'g')
      inner2.setAttribute('class', 'creature-body')
      inner2.innerHTML = inner
      g.appendChild(inner2)
      g.addEventListener('click', (e) => {
        e.stopPropagation()
        // animate the inner body: a CSS transform on the outer group would replace its placement
        inner2.classList.add(`${cls}-react`)
        setTimeout(() => inner2.classList.remove(`${cls}-react`), 1000)
        this.handleCreatureClick(cls)
      })
      this.propLayer.appendChild(g)
    }
    place('cauldron', foyer, 0.25, 0.75, 60, 60, `
      <ellipse cx="30" cy="56" rx="24" ry="5" fill="#000" opacity="0.4"/>
      <path d="M 12 24 Q 9 30 12 42 L 18 54 L 42 54 L 48 42 Q 51 30 48 24 Z" fill="#2a2832"/>
      <ellipse cx="30" cy="24" rx="18" ry="5" fill="#3d8f55"/>
      <circle class="bubble bubble-1" cx="24" cy="22" r="2.5" fill="#7cff9b"/>
      <circle class="bubble bubble-2" cx="34" cy="23" r="3" fill="#7cff9b"/>
      <circle class="bubble bubble-3" cx="30" cy="21" r="2" fill="#7cff9b"/>
      <ellipse class="steam-puff" cx="30" cy="10" rx="10" ry="5" fill="#7cff9b" opacity="0.3"/>`)
    place('skeleton', skelRoom, 0.8, 0.25, 40, 64, `
      <g fill="#e8e4d8">
        <circle cx="20" cy="9" r="8"/><rect x="17" y="17" width="6" height="22"/><rect x="9" y="21" width="22" height="3"/>
        <rect x="11" y="27" width="18" height="2"/><rect x="11" y="31" width="18" height="2"/>
        <rect x="9" y="21" width="3" height="16"/><rect x="28" y="21" width="3" height="16"/>
        <rect x="14" y="39" width="4" height="22"/><rect x="22" y="39" width="4" height="22"/>
      </g>
      <circle cx="17" cy="8" r="2" fill="#1a1722"/><circle cx="23" cy="8" r="2" fill="#1a1722"/>`)
  }

  private drawRoom(room: Room) {
    const { x, z, width, height } = room.bounds
    const now = Date.now()
    const lastActive = this.roomActiveTimers.get(room.name) || 0
    const isActive = now - lastActive < 10000 // Active in last 10 seconds

    // Create a unique gradient for this room's floor (flagstone + tint + light pool)
    const roomHash = this.hashString(room.name)
    const roomHue = roomHash % 360
    const tintOpacity = 0.08 + (roomHash % 5) / 100 // 8-12%

    const floorGradientId = `floor-${room.name.replace(/[^a-zA-Z0-9]/g, '')}`
    const floorGradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
    floorGradient.setAttribute('id', floorGradientId)
    
    const center = this.worldToIso(x + width / 2, z + height / 2)
    floorGradient.setAttribute('cx', String((center.x - this.viewBox.x) / this.viewBox.width))
    floorGradient.setAttribute('cy', String((center.y - this.viewBox.y) / this.viewBox.height))
    floorGradient.setAttribute('r', '0.5')
    
    if (isActive) {
      // Warm light pool when ghost is or was recently here
      floorGradient.innerHTML = `
        <stop offset="0%" stop-color="#ffb86b" stop-opacity="0.25" />
        <stop offset="60%" stop-color="#ffb86b" stop-opacity="0.08" />
        <stop offset="100%" stop-color="transparent" />
      `
    } else {
      // Cool moonlight sheen on back-left
      floorGradient.innerHTML = `
        <stop offset="0%" stop-color="transparent" />
        <stop offset="100%" stop-color="transparent" />
      `
    }
    this.putDef(floorGradient)

    // Floor with flagstone pattern
    const floor = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    floor.setAttribute('d', this.drawIsoRect(x, z, width, height))
    floor.setAttribute('fill', 'url(#flagstone)')
    floor.setAttribute('stroke', '#191722')
    floor.setAttribute('stroke-width', '1.5')
    floor.setAttribute('class', 'room-floor')
    floor.setAttribute('data-room', room.name)
    
    // Click: séance for the room (after a short wait, so a double-click only zooms). Double-click: fly into the room.
    if (this.onRoomClick) {
      floor.style.cursor = 'pointer'
      floor.addEventListener('click', (e) => {
        if (e.detail > 1) return
        clearTimeout(this.roomClickTimer)
        this.roomClickTimer = window.setTimeout(() => this.onRoomClick!(room.name), 260)
      })
    }
    floor.addEventListener('dblclick', () => {
      clearTimeout(this.roomClickTimer)
      if (this.camera) {
        // the room's projected box, in the scene units the camera pans in
        const { x, z, width, height } = room.bounds
        const pts = [[x, z], [x + width, z], [x, z + height], [x + width, z + height]].map(([wx, wz]) => this.worldToIso(wx, wz))
        const minX = Math.min(...pts.map(p => p.x)), maxX = Math.max(...pts.map(p => p.x))
        const minY = Math.min(...pts.map(p => p.y)), maxY = Math.max(...pts.map(p => p.y))
        this.camera.zoomToRoom({ x: minX, y: minY, width: maxX - minX, height: maxY - minY })
      }
      this.onRoomDoubleClick?.(room.name, room.bounds)
    })

    this.floorLayer.appendChild(floor)

    // Overlay tint for room color
    const tint = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    tint.setAttribute('d', this.drawIsoRect(x, z, width, height))
    tint.setAttribute('fill', `hsl(${roomHue}, 40%, 40%)`)
    tint.setAttribute('opacity', String(tintOpacity))
    tint.setAttribute('pointer-events', 'none')
    this.floorLayer.appendChild(tint)

    // Light pool overlay
    const lightPool = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    lightPool.setAttribute('d', this.drawIsoRect(x, z, width, height))
    lightPool.setAttribute('fill', `url(#${floorGradientId})`)
    lightPool.setAttribute('pointer-events', 'none')
    this.floorLayer.appendChild(lightPool)

    // Moonlight sheen on back-left corner
    const topLeft = this.worldToIso(x, z)
    const moonSheen = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    moonSheen.setAttribute('cx', String(topLeft.x))
    moonSheen.setAttribute('cy', String(topLeft.y))
    moonSheen.setAttribute('r', String(Math.min(width, height) * this.scale * 0.3))
    moonSheen.setAttribute('fill', '#a0b8d0')
    moonSheen.setAttribute('opacity', '0.06')
    moonSheen.setAttribute('pointer-events', 'none')
    this.floorLayer.appendChild(moonSheen)

    // Engraved plaque for room name
    const plaqueCenter = this.worldToIso(x + width / 2, z + height / 2)
    
    // Calculate screen dimensions of the room
    const roomTopLeft = this.worldToIso(x, z)
    const bottomRight = this.worldToIso(x + width, z + height)
    const screenWidth = Math.abs(bottomRight.x - roomTopLeft.x)
    const screenHeight = Math.abs(bottomRight.y - roomTopLeft.y)
    const screenArea = screenWidth * screenHeight
    
    // Calculate font size with responsive minimum based on screen scale
    const minFontSizeOnScreen = 12 // Gate requirement: >= 12px on screen (originally 11, using 12 for margin)
    const baseFontSizeInViewBox = this.getFontSizeForMinScreenPx(minFontSizeOnScreen)
    const baseSize = Math.sqrt(screenArea) * 0.12
    let fontSize = Math.max(baseFontSizeInViewBox, Math.min(20, baseSize))
    
    // Always place small room labels outside if the room is narrow
    let plaqueCenterX = plaqueCenter.x
    let plaqueCenterY = plaqueCenter.y
    const minScreenDimension = Math.min(screenWidth, screenHeight)
    
    if (minScreenDimension < 120 || baseSize < 15) {
      // Room too small - place label below the room
      const bottomCenter = this.worldToIso(x + width / 2, z + height)
      plaqueCenterX = bottomCenter.x
      plaqueCenterY = bottomCenter.y + 16 // Below the room
    }
    
    // Check if full name fits, calculate abbreviation if needed
    let displayName = room.name
    const estimatedWidth = displayName.length * fontSize * 0.6
    const maxLabelWidth = minScreenDimension < 120 ? 300 : (minScreenDimension * 0.9)
    
    if (estimatedWidth > maxLabelWidth && room.name.length > 10) {
      // Abbreviate but ensure the first 6 characters are visible (gate requirement)
      const maxChars = Math.max(6, Math.floor(maxLabelWidth / (fontSize * 0.6)) - 1)
      displayName = room.name.substring(0, maxChars) + '…'
    }

    // Dark plaque background with 4x8px padding
    const plaquePadding = { x: 8, y: 4 }
    const plaqueWidth = displayName.length * fontSize * 0.6 + plaquePadding.x * 2
    const plaqueHeight = fontSize + plaquePadding.y * 2
    
    const plaque = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    plaque.setAttribute('x', String(plaqueCenterX - plaqueWidth / 2))
    plaque.setAttribute('y', String(plaqueCenterY - plaqueHeight / 2))
    plaque.setAttribute('width', String(plaqueWidth))
    plaque.setAttribute('height', String(plaqueHeight))
    plaque.setAttribute('fill', '#1a1722')
    plaque.setAttribute('stroke', '#3a3647')
    plaque.setAttribute('stroke-width', '1')
    plaque.setAttribute('rx', '3')
    plaque.setAttribute('opacity', '0.9')
    plaque.setAttribute('pointer-events', 'none')
    this.floorLayer.appendChild(plaque)

    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    label.setAttribute('x', String(plaqueCenterX))
    label.setAttribute('y', String(plaqueCenterY))
    label.setAttribute('text-anchor', 'middle')
    label.setAttribute('dominant-baseline', 'middle')
    label.setAttribute('font-size', String(fontSize))
    label.setAttribute('fill', '#d0d8e0')
    label.setAttribute('font-family', 'Georgia, serif')
    label.setAttribute('pointer-events', 'none')
    label.textContent = displayName

    // Add title for full name
    if (displayName !== room.name) {
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
      title.textContent = room.name
      label.appendChild(title)
    }

    this.floorLayer.appendChild(label)

    // Draw walls (back and right edges, front ledges)
    this.drawWalls(room, isActive)
  }

  private drawWalls(room: Room, isActive: boolean) {
    const { x, z, width, height } = room.bounds
    const wallHeight = 1.1

    // Back wall (top edge)
    const backWallPath = this.createWallPath(x, z, x + width, z, wallHeight)
    const backWall = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    backWall.setAttribute('d', backWallPath)
    backWall.setAttribute('fill', 'url(#stone-wall-pattern)')
    backWall.setAttribute('stroke', '#2a2735')
    backWall.setAttribute('stroke-width', '1')
    this.wallLayer.appendChild(backWall)

    // Top cap for back wall
    const backCapPath = this.createCapPath(x, z, x + width, z, wallHeight, 0.08)
    const backCap = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    backCap.setAttribute('d', backCapPath)
    backCap.setAttribute('fill', '#25222f')
    this.wallLayer.appendChild(backCap)

    // Add gothic windows to back wall
    this.addGothicWindows(x, z, width, true, isActive)

    // Right wall (right edge)
    const rightWallPath = this.createWallPath(x + width, z, x + width, z + height, wallHeight)
    const rightWall = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    rightWall.setAttribute('d', rightWallPath)
    rightWall.setAttribute('fill', 'url(#stone-wall-pattern)')
    rightWall.setAttribute('stroke', '#2a2735')
    rightWall.setAttribute('stroke-width', '1')
    this.wallLayer.appendChild(rightWall)

    // Top cap for right wall
    const rightCapPath = this.createCapPath(x + width, z, x + width, z + height, wallHeight, 0.08)
    const rightCap = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    rightCap.setAttribute('d', rightCapPath)
    rightCap.setAttribute('fill', '#25222f')
    this.wallLayer.appendChild(rightCap)

    // Add gothic windows to right wall
    this.addGothicWindows(x + width, z, height, false, isActive)

    // Front ledges (low, 0.25 units for cutaway)
    const ledgeHeight = 0.25

    // Left front ledge
    const leftLedgePath = this.createWallPath(x, z + height, x, z + height, ledgeHeight)
    const leftLedge = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    leftLedge.setAttribute('d', this.createWallPath(x, z + height, x + width * 0.15, z + height, ledgeHeight))
    leftLedge.setAttribute('fill', '#3a3647')
    leftLedge.setAttribute('stroke', '#2a2735')
    leftLedge.setAttribute('stroke-width', '0.5')
    this.wallLayer.appendChild(leftLedge)

    // Right front ledge
    const rightLedge = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    rightLedge.setAttribute('d', this.createWallPath(x + width * 0.85, z + height, x + width, z + height, ledgeHeight))
    rightLedge.setAttribute('fill', '#3a3647')
    rightLedge.setAttribute('stroke', '#2a2735')
    rightLedge.setAttribute('stroke-width', '0.5')
    this.wallLayer.appendChild(rightLedge)

    // Corner pillars with lighter caps
    this.addCornerPillar(x, z, wallHeight)
    this.addCornerPillar(x + width, z, wallHeight)
  }

  private createWallPath(x1: number, z1: number, x2: number, z2: number, height: number): string {
    const bottom1 = this.worldToIso(x1, z1, 0)
    const bottom2 = this.worldToIso(x2, z2, 0)
    const top1 = this.worldToIso(x1, z1, height)
    const top2 = this.worldToIso(x2, z2, height)

    return `M ${bottom1.x},${bottom1.y} L ${bottom2.x},${bottom2.y} L ${top2.x},${top2.y} L ${top1.x},${top1.y} Z`
  }

  private createCapPath(x1: number, z1: number, x2: number, z2: number, height: number, capHeight: number): string {
    const top1 = this.worldToIso(x1, z1, height)
    const top2 = this.worldToIso(x2, z2, height)
    const cap1 = this.worldToIso(x1, z1, height + capHeight)
    const cap2 = this.worldToIso(x2, z2, height + capHeight)

    return `M ${top1.x},${top1.y} L ${top2.x},${top2.y} L ${cap2.x},${cap2.y} L ${cap1.x},${cap1.y} Z`
  }

  private addGothicWindows(x: number, z: number, length: number, isHorizontal: boolean, isActive: boolean) {
    const numWindows = Math.min(3, Math.max(1, Math.floor(length / 3)))
    
    for (let i = 0; i < numWindows; i++) {
      const offset = (i + 1) * (length / (numWindows + 1))
      
      let wx: number, wz: number
      if (isHorizontal) {
        wx = x + offset
        wz = z
      } else {
        wx = x
        wz = z + offset
      }
      
      const windowPos = this.worldToIso(wx, wz, 0.6) // Mid-wall height
      
      // Window glow (warm when active, dim otherwise)
      const windowGlow = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
      windowGlow.setAttribute('cx', String(windowPos.x))
      windowGlow.setAttribute('cy', String(windowPos.y))
      windowGlow.setAttribute('rx', '8')
      windowGlow.setAttribute('ry', '12')
      windowGlow.setAttribute('fill', isActive ? '#ffcf8a' : '#6a5d4a')
      windowGlow.setAttribute('opacity', isActive ? '0.8' : '0.3')
      this.wallLayer.appendChild(windowGlow)

      // Gothic arch outline
      const windowOutline = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      const archPath = `M ${windowPos.x - 6},${windowPos.y + 10} L ${windowPos.x - 6},${windowPos.y} Q ${windowPos.x},${windowPos.y - 8} ${windowPos.x + 6},${windowPos.y} L ${windowPos.x + 6},${windowPos.y + 10} Z`
      windowOutline.setAttribute('d', archPath)
      windowOutline.setAttribute('fill', 'none')
      windowOutline.setAttribute('stroke', '#2a2735')
      windowOutline.setAttribute('stroke-width', '1')
      this.wallLayer.appendChild(windowOutline)
    }
  }

  private addCornerPillar(x: number, z: number, height: number) {
    const pillarWidth = 0.15
    const pillarPath = this.createWallPath(x - pillarWidth / 2, z - pillarWidth / 2, x + pillarWidth / 2, z + pillarWidth / 2, height)
    
    const pillar = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    pillar.setAttribute('d', pillarPath)
    pillar.setAttribute('fill', '#3a3647')
    pillar.setAttribute('stroke', '#2a2735')
    pillar.setAttribute('stroke-width', '1')
    this.wallLayer.appendChild(pillar)

    // Lighter cap
    const capPath = this.createCapPath(x - pillarWidth / 2, z - pillarWidth / 2, x + pillarWidth / 2, z + pillarWidth / 2, height, 0.1)
    const cap = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    cap.setAttribute('d', capPath)
    cap.setAttribute('fill', '#4a4555')
    this.wallLayer.appendChild(cap)
  }

  private updateWards(wards: any[], blocks: any[], currentTime?: number) {
    // Remove old wards not in current list
    const currentWardIds = new Set(wards.map(w => w.roomName))
    for (const [id, _] of this.currentWards) {
      if (!currentWardIds.has(id)) {
        this.currentWards.delete(id)
      }
    }

    // Clear and redraw wards (but keep sparks that are still animating)
    this.propLayer.querySelectorAll('.ward-circle, .ward-rune').forEach(el => el.remove())

    // Draw ward circles
    for (const ward of wards) {
      const room = this.currentRooms.find(r => r.name === ward.roomName)
      if (!room) continue

      const center = this.worldToIso(
        room.bounds.x + room.bounds.width / 2,
        room.bounds.z + room.bounds.height / 2,
        0.01 // Slightly above floor
      )

      const radius = Math.min(room.bounds.width, room.bounds.height) * this.scale * 0.4
      const isSelfProtection = ward.wardId === 'self-protection'

      // Salt circle (isometric ellipse with dashed ring)
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
      circle.setAttribute('cx', String(center.x))
      circle.setAttribute('cy', String(center.y))
      circle.setAttribute('rx', String(radius))
      circle.setAttribute('ry', String(radius * 0.5)) // Isometric ellipse
      circle.setAttribute('fill', 'none')
      circle.setAttribute('stroke', isSelfProtection ? '#c9b6ff' : '#ffffff')
      circle.setAttribute('stroke-width', '2.5')
      circle.setAttribute('stroke-dasharray', '8 4')
      circle.setAttribute('opacity', '0.75')
      circle.setAttribute('class', 'ward-circle')

      this.propLayer.appendChild(circle)

      // Rune glyphs around the circle
      const numRunes = 6
      for (let i = 0; i < numRunes; i++) {
        const angle = (i / numRunes) * Math.PI * 2
        const runeX = center.x + Math.cos(angle) * radius * 0.9
        const runeY = center.y + Math.sin(angle) * radius * 0.5 * 0.9 // Isometric y
        
        const rune = document.createElementNS('http://www.w3.org/2000/svg', 'text')
        rune.setAttribute('x', String(runeX))
        rune.setAttribute('y', String(runeY))
        rune.setAttribute('text-anchor', 'middle')
        rune.setAttribute('dominant-baseline', 'middle')
        rune.setAttribute('font-size', '10')
        rune.setAttribute('fill', isSelfProtection ? '#c9b6ff' : '#ffffff')
        rune.setAttribute('opacity', '0.6')
        rune.setAttribute('class', 'ward-rune')
        rune.textContent = ['ᚱ', 'ᚦ', 'ᚨ', 'ᛊ', 'ᛏ', 'ᛚ'][i] // Norse runes
        this.propLayer.appendChild(rune)
      }

      // Keep the flare state across redraws so a block flares (sparks, lightning) once, not on every render
      const wasFlaring = this.currentWards.get(ward.roomName)?.flaring === true
      if (wasFlaring) {
        circle.setAttribute('stroke', '#ff4d4d')
        circle.setAttribute('opacity', '1')
        circle.setAttribute('stroke-width', '3.5')
      }
      this.currentWards.set(ward.roomName, { circle, flaring: wasFlaring, selfProtection: isSelfProtection })
    }

    // Check for recent blocks (flare effect with sparks): only the latest block per room decides
    const replayNow = currentTime || Date.now()
    const latestBlocks = new Map<string, any>()
    for (const block of blocks) {
      const prev = latestBlocks.get(block.roomName)
      if (!prev || block.ts > prev.ts) latestBlocks.set(block.roomName, block)
    }
    for (const block of latestBlocks.values()) {
      const ward = this.currentWards.get(block.roomName)
      // Use replay time for recency check (while block is recent, keep it flaring)
      const isRecentBlock = replayNow - block.ts < 3000
      
      if (ward) {
        if (isRecentBlock && !ward.flaring) {
          // Start flaring - use solid colors and gradients only, no filters
          ward.flaring = true
          ward.circle.setAttribute('stroke', '#ff4d4d')
          ward.circle.setAttribute('opacity', '1')
          ward.circle.setAttribute('stroke-width', '3.5')
          
          // Trigger lightning flash (once per block, rate-limited)
          if (this.lightning && this.effectsEnabled && block.ts !== this.lastBlockFlash) {
            this.lastBlockFlash = block.ts
            this.lightning.flash()
          }
          
          // Spark particles - draw them with class "spark" for visibility (no filter)
          const room = this.currentRooms.find(r => r.name === block.roomName)
          if (room) {
            const center = this.worldToIso(
              room.bounds.x + room.bounds.width / 2,
              room.bounds.z + room.bounds.height / 2
            )
            const radius = Math.min(room.bounds.width, room.bounds.height) * this.scale * 0.4

            const numSparks = this.reducedMotion ? 8 : 10 + Math.floor(Math.random() * 5)
            for (let i = 0; i < numSparks; i++) {
              const angle = Math.random() * Math.PI * 2
              const dist = radius * (0.9 + Math.random() * 0.3)
              const sparkX = center.x + Math.cos(angle) * dist
              const sparkY = center.y + Math.sin(angle) * dist * 0.5

              const spark = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
              spark.setAttribute('cx', String(sparkX))
              spark.setAttribute('cy', String(sparkY))
              spark.setAttribute('r', String(1.5 + Math.random() * 2))
              spark.setAttribute('fill', '#ff4d4d')
              spark.setAttribute('opacity', String(0.8 + Math.random() * 0.2))
              spark.setAttribute('class', `spark ward-spark block-${block.roomName}`)
              spark.setAttribute('data-block-room', block.roomName)
              this.propLayer.appendChild(spark)
            }
          }

          if (!this.reducedMotion) {
            ward.circle.style.animation = 'pulse 0.6s ease-in-out'
          }
        } else if (!isRecentBlock && ward.flaring) {
          // Block is no longer recent - stop flaring
          ward.flaring = false
          ward.circle.setAttribute('stroke', ward.selfProtection ? '#c9b6ff' : '#ffffff')
          ward.circle.setAttribute('opacity', '0.75')
          ward.circle.setAttribute('stroke-width', '2.5')
          ward.circle.style.animation = ''
          // Remove sparks for this specific ward
          this.propLayer.querySelectorAll(`.ward-spark.block-${block.roomName}`).forEach(el => el.remove())
        }
      }
    }
  }

  private updateProps(writes: any[], rooms: Room[]) {
    this.propLayer.querySelectorAll('.prop-marker, .prop-shadow, .prop-glow').forEach(el => el.remove())

    // Choose sprite for each write based on file path/extension
    const getPropsSprite = (path: string): string => {
      const ext = path.split('.').pop()?.toLowerCase() || ''
      
      // Source files -> coffin
      if (['ts', 'tsx', 'js', 'jsx', 'py', 'java', 'cpp', 'c', 'go', 'rs'].includes(ext)) {
        return 'coffin'
      }
      // Docs -> gravestone
      if (['md', 'txt', 'rst', 'adoc'].includes(ext)) {
        return 'gravestone-round'
      }
      // Config -> urn
      if (['json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'xml'].includes(ext)) {
        return 'urn-round'
      }
      // Tests -> candle
      if (path.includes('test') || path.includes('spec') || ext === 'test') {
        return 'candle-multiple'
      }
      // Default -> bench
      return 'bench'
    }
    
    const now = Date.now()
    
    // Track writes per ghost to fire write events
    const ghostWrites = new Map<string, number>()
    for (const write of writes) {
      if (write.ghostId) {
        ghostWrites.set(write.ghostId, (ghostWrites.get(write.ghostId) || 0) + 1)
      }
    }
    
    // Fire a write event only when a ghost's write count grows (not on every tick; a seek back just resets the count).
    // pan/gain place the cue where the ghost is on screen (left/right of the view centre, quieter when off screen)
    for (const [ghostId, count] of ghostWrites) {
      const last = this.lastWriteCounts.get(ghostId) ?? 0
      this.lastWriteCounts.set(ghostId, count)
      if (count <= last) continue
      const ghostIndex = this.ghostIndexMap.get(ghostId) || 0
      let pan = 0, gain = 1
      const el = this.currentGhosts.get(ghostId)?.element
      if (el) {
        const b = el.getBoundingClientRect(), c = this.container.getBoundingClientRect()
        const rel = (b.x + b.width / 2 - (c.x + c.width / 2)) / (c.width / 2)
        pan = Math.max(-1, Math.min(1, rel))
        gain = Math.abs(rel) > 1 ? 0.5 : 1
      }
      this.onGhostEvent?.('write', ghostId, { writeCount: count, ghostIndex, pan, gain })
    }
    for (const id of [...this.lastWriteCounts.keys()]) if (!ghostWrites.has(id)) this.lastWriteCounts.delete(id)
    
    // Aggregate writes by room (cap at 8 props per room)
    const roomWrites = new Map<string, typeof writes>()
    for (const write of writes) {
      if (!roomWrites.has(write.roomName)) {
        roomWrites.set(write.roomName, [])
      }
      roomWrites.get(write.roomName)!.push(write)
    }
    
    for (const [roomName, roomWritesList] of roomWrites) {
      const room = rooms.find(r => r.name === roomName)
      if (!room) continue
      
      // Sort by timestamp (newest first) and take up to 8
      const sorted = [...roomWritesList].sort((a, b) => b.ts - a.ts).slice(0, 8)
      
      // Arrange props in a grid within the room
      const gridCols = Math.min(4, Math.ceil(Math.sqrt(sorted.length)))
      const gridRows = Math.ceil(sorted.length / gridCols)
      
      sorted.forEach((write, index) => {
        const col = index % gridCols
        const row = Math.floor(index / gridCols)
        
        // Position in grid (centered in room, with spacing)
        const cellWidth = room.bounds.width / (gridCols + 1)
        const cellHeight = room.bounds.height / (gridRows + 1)
        const offsetX = (col - (gridCols - 1) / 2) * cellWidth
        const offsetZ = (row - (gridRows - 1) / 2) * cellHeight
        
        const pos = this.worldToIso(
          room.bounds.x + room.bounds.width / 2 + offsetX,
          room.bounds.z + room.bounds.height / 2 + offsetZ
        )

        // Pick sprite based on file type
        const spriteKey = getPropsSprite(write.path)
        
        // Age-based glow (bright green for 3s, then faint rim)
        const age = now - write.ts
        const isNew = age < 3000
        
        // Contact shadow
        const shadow = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
        shadow.setAttribute('cx', String(pos.x))
        shadow.setAttribute('cy', String(pos.y + 2))
        shadow.setAttribute('rx', '20')
        shadow.setAttribute('ry', '8')
        shadow.setAttribute('fill', '#000000')
        shadow.setAttribute('opacity', '0.3')
        shadow.setAttribute('class', 'prop-shadow')
        this.propLayer.appendChild(shadow)

        // Draw sprite at 1.3x size
        const spriteScale = 1.3
        const spriteElem = this.drawSprite(spriteKey, pos.x, pos.y, this.propLayer, 1, spriteScale)
        if (spriteElem) {
          spriteElem.setAttribute('class', 'prop-marker')
          
          if (isNew) {
            // Add animated glow circle behind sprite (no filter, pure gradient)
            const glowGradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
            const glowId = `prop-glow-${write.path.split('').reduce((acc: number, c: string) => acc + c.charCodeAt(0), 0)}`
            glowGradient.setAttribute('id', glowId)
            glowGradient.innerHTML = `
              <stop offset="0%" stop-color="#7cff9b" stop-opacity="${0.5 - (age / 3000) * 0.35}" />
              <stop offset="50%" stop-color="#7cff9b" stop-opacity="${0.25 - (age / 3000) * 0.2}" />
              <stop offset="100%" stop-color="#7cff9b" stop-opacity="0" />
            `
            this.putDef(glowGradient)
            
            const glowCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
            glowCircle.setAttribute('cx', String(pos.x))
            glowCircle.setAttribute('cy', String(pos.y - 15 * spriteScale))
            glowCircle.setAttribute('r', '30')
            glowCircle.setAttribute('fill', `url(#${glowId})`)
            glowCircle.setAttribute('class', 'prop-glow')
            this.propLayer.insertBefore(glowCircle, spriteElem)
          }
          
          const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
          title.textContent = write.path
          spriteElem.appendChild(title)
        }
      })
    }
  }

  /**
   * Draw a sprite at the given screen position
   * Returns a group containing the image if sprite exists
   */
  private drawSprite(
    spriteKey: string,
    x: number,
    y: number,
    layer: SVGGElement,
    opacity = 1,
    scale = 1
  ): SVGGElement | null {
    const sprite = this.sprites[spriteKey]
    if (!sprite) return null

    // Create a group for the sprite
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    
    const size = 64 * scale // Scale from base 64
    const img = document.createElementNS('http://www.w3.org/2000/svg', 'image')
    img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', `/assets/sprites/${sprite.file}`)
    img.setAttribute('href', `/assets/sprites/${sprite.file}`)
    img.setAttribute('width', String(size))
    img.setAttribute('height', String(size))
    img.setAttribute('x', String(x - size / 2)) // Center horizontally
    img.setAttribute('y', String(y - sprite.anchor.y * 0.25 * scale)) // Anchor at bottom, scaled
    img.setAttribute('opacity', String(opacity))
    img.style.pointerEvents = 'none'

    group.appendChild(img)
    layer.appendChild(group)
    return group
  }

  private updateGhosts(ghosts: any[]) {
    // Remove ghosts that are gone
    const currentIds = new Set(ghosts.map(g => g.id))
    for (const [id, ghost] of this.currentGhosts) {
      if (!currentIds.has(id)) {
        this.ghostRooms.delete(id)  // a ghost that returns flies in again (whoosh)
        // Dissipate effect
        if (this.ghostEffects) {
          this.ghostEffects.dissipate(ghost.element)
          this.ghostEffects.clearTrails(id)
        } else {
          ghost.element.remove()
        }
        
        ghost.label.remove()
        ghost.trail.remove()
        if (ghost.activity) ghost.activity.remove()
        this.currentGhosts.delete(id)
        this.ghostTargets.delete(id)
      }
    }

    // Calculate slots for ghosts in each room (all ghosts, to avoid overlaps)
    const roomSlots = new Map<string, number>()
    for (const ghost of ghosts) {
      const room = ghost.targetRoom || ''
      const currentSlot = roomSlots.get(room) || 0
      roomSlots.set(room, currentSlot + 1)
    }
    
    // Reset slots counter for assignment
    const roomSlotAssignments = new Map<string, number>()
    
    // Update or create ghosts
    for (let i = 0; i < ghosts.length; i++) {
      const ghost = ghosts[i]
      const existing = this.currentGhosts.get(ghost.id)
      const lastRoom = this.ghostRooms.get(ghost.id)
      if (ghost.targetRoom && lastRoom !== ghost.targetRoom) {
        this.ghostRooms.set(ghost.id, ghost.targetRoom)
        // a ghost flying in or moving to another room
        this.onGhostEvent?.('move', ghost.id)
      }

      // Assign slot based on order in this room
      const room = ghost.targetRoom || ''
      const slot = roomSlotAssignments.get(room) || 0
      roomSlotAssignments.set(room, slot + 1)

      if (!existing) {
        // Create new ghost with assigned slot
        this.ghostIndexMap.set(ghost.id, i) // Store index for motif
        this.createGhost(ghost, i, slot)
        
        // Materialize effect
        const newGhost = this.currentGhosts.get(ghost.id)
        if (newGhost && this.ghostEffects) {
          const hue = GHOST_HUES[i % GHOST_HUES.length]
          const color = `hsl(${hue}, 80%, 65%)`
          this.ghostEffects.materialize(newGhost.element, color)
        }
      } else {
        // Update existing ghost's slot and target position
        existing.slot = slot
        
        // Update target position with slot offset (spread more for many ghosts and avoid overlap)
        const targetRoom = this.currentRooms.find(r => r.name === ghost.targetRoom)
        if (targetRoom) {
          const ghostsInRoom = roomSlotAssignments.get(room) || 1
          
          // Calculate offset to avoid overlap - use very aggressive spread
          // Ghost images are 69px wide, with glow effects extend to ~80px
          // For guaranteed separation, use large spread factors
          const spreadFactor = Math.min(0.9, 0.65 + ghostsInRoom * 0.12)
          
          // Grid-based positioning: slot 0 = center, then spiral outward
          let slotOffsetX = 0
          let slotOffsetZ = 0
          
          if (ghostsInRoom > 1) {
            // Use a 3-column grid, offset from center
            const col = slot % 3
            const row = Math.floor(slot / 3)
            slotOffsetX = (col - 1) * targetRoom.bounds.width * spreadFactor
            slotOffsetZ = row * targetRoom.bounds.height * spreadFactor
          }
          
          // Also check neighboring rooms and adjust position if near shared walls
          // This prevents ghosts in adjacent rooms from overlapping visually
          const neighbors = this.getNeighboringRooms(targetRoom)
          for (const neighbor of neighbors) {
            // Count ghosts in neighboring room
            const neighborGhosts = ghosts.filter(g => g.targetRoom === neighbor.name).length
            if (neighborGhosts > 0) {
              // If neighbor on the right or bottom, shift this ghost significantly away
              if (neighbor.bounds.x > targetRoom.bounds.x) {
                slotOffsetX -= targetRoom.bounds.width * 0.3
              }
              if (neighbor.bounds.z > targetRoom.bounds.z) {
                slotOffsetZ -= targetRoom.bounds.height * 0.3
              }
            }
          }
          
          // Convert to screen coordinates and store the offsets
          const roomCenter = this.worldToIso(
            targetRoom.bounds.x + targetRoom.bounds.width / 2,
            targetRoom.bounds.z + targetRoom.bounds.height / 2,
            0.3
          )
          const slotPosition = this.worldToIso(
            targetRoom.bounds.x + targetRoom.bounds.width / 2 + slotOffsetX,
            targetRoom.bounds.z + targetRoom.bounds.height / 2 + slotOffsetZ,
            0.3
          )
          
          // Store slot offset from room center
          existing.slotOffsetX = slotPosition.x - roomCenter.x
          existing.slotOffsetY = slotPosition.y - roomCenter.y
          
          // Check for screen-space overlaps with other ghosts and push apart if too close
          const minSeparation = 85 // Ghost images are 69px, need >80px separation
          for (const [otherGhostId, otherGhost] of this.currentGhosts) {
            if (otherGhostId === ghost.id) continue
            const otherTarget = this.ghostTargets.get(otherGhostId)
            if (!otherTarget) continue
            
            const candidateX = roomCenter.x + existing.slotOffsetX
            const candidateY = roomCenter.y + existing.slotOffsetY
            const dx = candidateX - otherTarget.x
            const dy = candidateY - otherTarget.y
            const dist = Math.sqrt(dx * dx + dy * dy)
            
            if (dist < minSeparation && dist > 0) {
              // Push this ghost away from the other ghost
              const pushX = (dx / dist) * (minSeparation - dist)
              const pushY = (dy / dist) * (minSeparation - dist)
              existing.slotOffsetX += pushX
              existing.slotOffsetY += pushY
            }
          }
          
          const target = {
            x: roomCenter.x + existing.slotOffsetX,
            y: roomCenter.y + existing.slotOffsetY
          }
          this.ghostTargets.set(ghost.id, target)
        }

        // Update label
        if (existing.label) {
          const ghostLabel = formatGhostLabel({ id: ghost.id, name: ghost.id })
          existing.label.textContent = ghostLabel
        }
      }
    }
    
    // Global separation pass: push any overlapping ghosts apart until they're separated by at least 25% overlap threshold
    this.globalGhostSeparation()
  }

  /**
   * Global separation pass to ensure no two ghosts overlap by more than 25%
   */
  private globalGhostSeparation() {
    const ghostSize = 69 // Ghost image width in pixels
    const maxOverlapRatio = 0.25
    const minSeparation = ghostSize * (1 - maxOverlapRatio) // ~52px for 25% overlap
    
    // Collect all current ghost targets
    const ghostIds = Array.from(this.currentGhosts.keys())
    
    // Run multiple passes to ensure all pairs are separated
    for (let pass = 0; pass < 10; pass++) {
      let hadCollision = false
      
      for (let i = 0; i < ghostIds.length; i++) {
        for (let j = i + 1; j < ghostIds.length; j++) {
          const id1 = ghostIds[i]
          const id2 = ghostIds[j]
          
          const target1 = this.ghostTargets.get(id1)
          const target2 = this.ghostTargets.get(id2)
          
          if (!target1 || !target2) continue
          
          const dx = target2.x - target1.x
          const dy = target2.y - target1.y
          const dist = Math.sqrt(dx * dx + dy * dy)
          
          if (dist < minSeparation && dist > 0) {
            hadCollision = true
            
            // Push both ghosts apart equally
            const pushDist = (minSeparation - dist) / 2
            const pushX = (dx / dist) * pushDist
            const pushY = (dy / dist) * pushDist
            
            // Update targets
            target1.x -= pushX
            target1.y -= pushY
            target2.x += pushX
            target2.y += pushY
            
            // Also update the ghost's slot offsets (if they have room centers)
            const ghost1 = this.currentGhosts.get(id1)
            const ghost2 = this.currentGhosts.get(id2)
            
            if (ghost1) {
              const room1 = this.currentRooms.find(r => r.name === ghostIds[i])
              if (room1) {
                const roomCenter1 = this.worldToIso(
                  room1.bounds.x + room1.bounds.width / 2,
                  room1.bounds.z + room1.bounds.height / 2,
                  0.3
                )
                ghost1.slotOffsetX = target1.x - roomCenter1.x
                ghost1.slotOffsetY = target1.y - roomCenter1.y
              }
            }
            
            if (ghost2) {
              const room2 = this.currentRooms.find(r => r.name === ghostIds[j])
              if (room2) {
                const roomCenter2 = this.worldToIso(
                  room2.bounds.x + room2.bounds.width / 2,
                  room2.bounds.z + room2.bounds.height / 2,
                  0.3
                )
                ghost2.slotOffsetX = target2.x - roomCenter2.x
                ghost2.slotOffsetY = target2.y - roomCenter2.y
              }
            }
          }
        }
      }
      
      // If no collisions in this pass, we're done
      if (!hadCollision) break
    }
  }

  /**
   * Update ghost activity caption
   */
  public updateGhostActivity(ghostId: string, activityText: string) {
    const ghost = this.currentGhosts.get(ghostId)
    if (!ghost || !ghost.activity) return

    const now = Date.now()
    ghost.lastActivity = { text: activityText, ts: now }

    // Show activity caption
    ghost.activity.style.display = 'block'
    ghost.activity.innerHTML = ''

    // Position below ghost label
    const captionY = ghost.y + 75

    // Caption background
    const captionWidth = Math.max(120, activityText.length * 7 + 16)
    const captionBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    captionBg.setAttribute('x', String(ghost.x - captionWidth / 2))
    captionBg.setAttribute('y', String(captionY))
    captionBg.setAttribute('width', String(captionWidth))
    captionBg.setAttribute('height', '18')
    captionBg.setAttribute('rx', '9')
    captionBg.setAttribute('fill', '#2a2735')
    captionBg.setAttribute('opacity', '0.9')
    ghost.activity.appendChild(captionBg)

    // Caption text
    const captionText = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    captionText.setAttribute('x', String(ghost.x))
    captionText.setAttribute('y', String(captionY + 12))
    captionText.setAttribute('text-anchor', 'middle')
    captionText.setAttribute('font-size', '11')
    captionText.setAttribute('fill', '#d0d8e0')
    captionText.setAttribute('font-family', 'monospace')
    captionText.textContent = activityText
    ghost.activity.appendChild(captionText)

    // Hide after 3 seconds of WALL-CLOCK time
    setTimeout(() => {
      if (ghost.lastActivity && ghost.lastActivity.ts === now) {
        ghost.activity!.style.display = 'none'
      }
    }, 3000)
  }

  private createGhost(ghost: any, index: number, slot: number) {
    const room = this.currentRooms.find(r => r.name === ghost.targetRoom)
    if (!room) return

    // Calculate position with the same logic as updateGhosts
    // This ensures consistent positioning when ghosts are created vs updated
    let slotOffsetX = 0
    let slotOffsetZ = 0
    
    // Count total ghosts in this room (approximate from slot number)
    const ghostsInRoom = slot + 1
    
    if (ghostsInRoom > 1) {
      const spreadFactor = Math.min(0.9, 0.65 + ghostsInRoom * 0.12)
      const col = slot % 3
      const row = Math.floor(slot / 3)
      slotOffsetX = (col - 1) * room.bounds.width * spreadFactor
      slotOffsetZ = row * room.bounds.height * spreadFactor
    }
    
    const roomCenter = this.worldToIso(
      room.bounds.x + room.bounds.width / 2,
      room.bounds.z + room.bounds.height / 2,
      0.3
    )
    const pos = this.worldToIso(
      room.bounds.x + room.bounds.width / 2 + slotOffsetX,
      room.bounds.z + room.bounds.height / 2 + slotOffsetZ,
      0.3
    )

    // Ghost sprite with session-based tinting and glow
    const ghostGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    ghostGroup.setAttribute('class', 'ghost')
    ghostGroup.setAttribute('data-ghost-id', ghost.id)

    // Calculate hue for this ghost
    const hue = GHOST_HUES[index % GHOST_HUES.length]
    ghostGroup.setAttribute('data-hue', String(hue))

    // Trail group (wisp trail)
    const trailGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    trailGroup.setAttribute('class', 'ghost-trail')
    this.ghostLayer.appendChild(trailGroup)

    // Use character-ghost sprite
    const sprite = this.sprites['character-ghost']
    if (sprite) {
      // Add a colored glow circle behind the ghost (static gradient, no filter)
      const glowGradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
      const glowId = `ghost-glow-${ghost.id}`
      glowGradient.setAttribute('id', glowId)
      glowGradient.innerHTML = `
        <stop offset="0%" stop-color="hsl(${hue}, 80%, 65%)" stop-opacity="0.4" />
        <stop offset="60%" stop-color="hsl(${hue}, 80%, 65%)" stop-opacity="0.15" />
        <stop offset="100%" stop-color="hsl(${hue}, 80%, 65%)" stop-opacity="0" />
      `
      this.putDef(glowGradient)
      
      const glowCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      glowCircle.setAttribute('cx', String(pos.x))
      glowCircle.setAttribute('cy', String(pos.y))
      glowCircle.setAttribute('r', '50')
      glowCircle.setAttribute('fill', `url(#${glowId})`)
      glowCircle.style.pointerEvents = 'none'  // Don't block clicks
      ghostGroup.appendChild(glowCircle)
      
      const ghostSize = 48 * 2.2 // 2.2x current size
      const img = document.createElementNS('http://www.w3.org/2000/svg', 'image')
      img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', `/assets/sprites/${sprite.file}`)
      img.setAttribute('href', `/assets/sprites/${sprite.file}`)
      img.setAttribute('width', String(ghostSize))
      img.setAttribute('height', String(ghostSize))
      img.setAttribute('x', String(pos.x - ghostSize / 2))
      img.setAttribute('y', String(pos.y - sprite.anchor.y * 0.188 * 2.2)) // Scale anchor
      img.setAttribute('opacity', '0.9')
      img.style.pointerEvents = 'auto'  // Enable clicks on the image
      
      // No filters on animated ghosts - keep them compositor-fast

      if (!this.reducedMotion) {
        img.style.animation = 'float 2.5s ease-in-out infinite'
        img.style.animationDelay = `${index * 0.3}s`
      }

      ghostGroup.appendChild(img)
    }

    // Label below ghost (dark pill with formatted ghost label, minimum 11px on screen)
    const ghostLabel = formatGhostLabel({ id: ghost.id, name: ghost.id })
    
    const minGhostLabelScreenPx = 11 // Gate requirement
    const labelFontSize = Math.max(12, this.getFontSizeForMinScreenPx(minGhostLabelScreenPx))
    const labelWidth = Math.max(70, ghostLabel.length * labelFontSize * 0.6 + 12)
    
    const labelBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    labelBg.setAttribute('x', String(pos.x - labelWidth / 2))
    labelBg.setAttribute('y', String(pos.y + 50))
    labelBg.setAttribute('width', String(labelWidth))
    labelBg.setAttribute('height', '20')
    labelBg.setAttribute('rx', '10')
    labelBg.setAttribute('fill', '#1a1722')
    labelBg.setAttribute('opacity', '0.9')
    ghostGroup.appendChild(labelBg)

    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    label.setAttribute('x', String(pos.x))
    label.setAttribute('y', String(pos.y + 61))
    label.setAttribute('text-anchor', 'middle')
    label.setAttribute('font-size', String(labelFontSize))
    label.setAttribute('fill', '#ffffff')
    label.setAttribute('opacity', '0.95')
    label.setAttribute('font-family', 'monospace')
    label.textContent = ghostLabel

    this.ghostLayer.appendChild(ghostGroup)
    this.ghostLayer.appendChild(label)

    // Create activity caption group (initially hidden)
    const activityGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    activityGroup.setAttribute('class', 'ghost-activity')
    activityGroup.style.display = 'none'
    this.ghostLayer.appendChild(activityGroup)
    
    // Click detection: delegated (see ghostPointerDown); the group only carries its id and the panel data
    if (this.onGhostClick) {
      ghostGroup.style.cursor = 'pointer'
      ghostGroup.setAttribute('data-ghost-id', ghost.id)
      this.ghostClickData.set(ghost.id, {
        id: ghost.id,
        session: ghost.id,
        name: ghostLabel,
        colour: `hsl(${hue}, 60%, 65%)`
      })
    }

    this.currentGhosts.set(ghost.id, {
      element: ghostGroup,
      label,
      activity: activityGroup,
      trail: trailGroup,
      x: pos.x,
      y: pos.y,
      slot,
      slotOffsetX: pos.x - roomCenter.x,
      slotOffsetY: pos.y - roomCenter.y,
      trailPoints: [],
      lastActivity: null,
    })

    this.ghostTargets.set(ghost.id, pos)
  }

  private startAnimation() {
    const animate = (time: number) => {
      const delta = this.lastTime ? time - this.lastTime : 0
      this.lastTime = time

      this.animateGhosts(delta / 1000) // Convert to seconds

      this.animationFrame = requestAnimationFrame(animate)
    }

    this.animationFrame = requestAnimationFrame(animate)
  }

  private animateGhosts(delta: number) {
    for (const [id, ghost] of this.currentGhosts) {
      const target = this.ghostTargets.get(id)
      if (!target) continue

      const dx = target.x - ghost.x
      const dy = target.y - ghost.y
      const dist = Math.sqrt(dx * dx + dy * dy)

      if (dist > 1) {
        // Ease towards target
        const speed = 100 // pixels per second
        const move = Math.min(speed * delta, dist)
        const prevX = ghost.x
        const prevY = ghost.y
        ghost.x += (dx / dist) * move
        ghost.y += (dy / dist) * move

        // Update group position - use absolute positioning
        const img = ghost.element.querySelector('image')
        if (img) {
          const ghostSize = parseFloat(img.getAttribute('width') || '0')
          const sprite = this.sprites['character-ghost']
          if (sprite) {
            img.setAttribute('x', String(ghost.x - ghostSize / 2))
            img.setAttribute('y', String(ghost.y - sprite.anchor.y * 0.188 * 2.2))
          }
        }
        
        // Update glow circle position
        const glowCircle = ghost.element.querySelector('circle')
        if (glowCircle) {
          glowCircle.setAttribute('cx', String(ghost.x))
          glowCircle.setAttribute('cy', String(ghost.y))
        }
        
        // Update label position
        ghost.label.setAttribute('x', String(ghost.x))
        ghost.label.setAttribute('y', String(ghost.y + 61))
        
        const labelBg = ghost.element.querySelector('rect')
        if (labelBg) {
          const labelWidth = parseFloat(labelBg.getAttribute('width') || '70')
          labelBg.setAttribute('x', String(ghost.x - labelWidth / 2))
          labelBg.setAttribute('y', String(ghost.y + 50))
        }

        // Update activity caption position if visible
        if (ghost.activity && ghost.activity.style.display !== 'none') {
          const captionBg = ghost.activity.querySelector('rect')
          const captionText = ghost.activity.querySelector('text')
          if (captionBg && captionText) {
            const captionWidth = parseFloat(captionBg.getAttribute('width') || '120')
            const captionY = ghost.y + 75
            captionBg.setAttribute('x', String(ghost.x - captionWidth / 2))
            captionBg.setAttribute('y', String(captionY))
            captionText.setAttribute('x', String(ghost.x))
            captionText.setAttribute('y', String(captionY + 12))
          }
        }

        // Update wisp trail (using GhostEffects if enabled, otherwise fall back to built-in trail)
        if (this.ghostEffects && this.effectsEnabled) {
          const hue = parseFloat(ghost.element.getAttribute('data-hue') || '0')
          const color = `hsl(${hue}, 80%, 65%)`
          this.ghostEffects.addTrailPoint(id, prevX, prevY, color)
        } else {
          ghost.trailPoints.unshift({ x: prevX, y: prevY, opacity: 1 })
          if (ghost.trailPoints.length > 4) {
            ghost.trailPoints.pop()
          }

          // Redraw trail
          ghost.trail.innerHTML = ''
          for (let i = 0; i < ghost.trailPoints.length; i++) {
            const point = ghost.trailPoints[i]
            const trailOpacity = point.opacity * (1 - i / ghost.trailPoints.length) * 0.4
            const trailSize = 8 - i * 1.5

            const trailCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
            trailCircle.setAttribute('cx', String(point.x))
            trailCircle.setAttribute('cy', String(point.y))
            trailCircle.setAttribute('r', String(trailSize))
            trailCircle.setAttribute('fill', '#ffffff')
            trailCircle.setAttribute('opacity', String(trailOpacity))
            ghost.trail.appendChild(trailCircle)

            // Fade trail point
            ghost.trailPoints[i].opacity *= 0.95
          }
        }
      }
    }
  }

  /**
   * Get rooms that are neighbors (share a boundary) with the given room
   */
  private getNeighboringRooms(room: Room): Room[] {
    const neighbors: Room[] = []
    const tolerance = 0.5 // Small tolerance for floating point comparison
    
    for (const other of this.currentRooms) {
      if (other.name === room.name) continue
      
      // Check if rooms share a wall (adjacent)
      const shareVertical = 
        Math.abs(other.bounds.x + other.bounds.width - room.bounds.x) < tolerance ||
        Math.abs(room.bounds.x + room.bounds.width - other.bounds.x) < tolerance
      
      const shareHorizontal = 
        Math.abs(other.bounds.z + other.bounds.height - room.bounds.z) < tolerance ||
        Math.abs(room.bounds.z + room.bounds.height - other.bounds.z) < tolerance
      
      // Check if they overlap in the perpendicular direction
      const overlapX = !(other.bounds.x + other.bounds.width < room.bounds.x - tolerance || 
                        other.bounds.x > room.bounds.x + room.bounds.width + tolerance)
      const overlapZ = !(other.bounds.z + other.bounds.height < room.bounds.z - tolerance || 
                        other.bounds.z > room.bounds.z + room.bounds.height + tolerance)
      
      if ((shareVertical && overlapZ) || (shareHorizontal && overlapX)) {
        neighbors.push(other)
      }
    }
    
    return neighbors
  }

  public setEffectsEnabled(enabled: boolean) {
    this.effectsEnabled = enabled
    
    if (this.atmosphere) {
      this.atmosphere.setEnabled(enabled)
    }
    if (this.ghostEffects) {
      this.ghostEffects.setEnabled(enabled)
    }
  }

  private handleCreatureClick(type: string) {
    // Notify interaction callback (which will play sound in main.ts)
    this.interactionCallback?.('creature-click', { type })
  }

  public rattleSkeletonOnBlock() {
    const skeleton = this.propLayer.querySelector('.skeleton .creature-body')
    if (skeleton && !this.reducedMotion) {
      skeleton.classList.add('skeleton-rattle')
      setTimeout(() => skeleton.classList.remove('skeleton-rattle'), 500)
    }
  }

  public dispose() {
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame)
    }
    
    if (this.atmosphere) {
      this.atmosphere.dispose()
    }
    if (this.ghostEffects) {
      this.ghostEffects.dispose()
    }
    
    if (this.camera) {
      this.camera.dispose()
    }
    
    this.svg.remove()
  }

  public getGhostPosition(id: string): { x: number; y: number } | null {
    const g = this.currentGhosts.get(id)
    return g ? { x: g.x, y: g.y } : null
  }

  // Where a ghost's sound sits: pan from its place left/right of the view centre; louder when it is on screen and the
  // camera is zoomed in on it, quieter when it is off screen
  public getGhostAudioPlacement(id: string | undefined): { pan: number; gain: number } {
    const el = id ? this.currentGhosts.get(id)?.element : undefined
    if (!el) return { pan: 0, gain: 0.8 }
    const b = el.getBoundingClientRect(), c = this.container.getBoundingClientRect()
    const rx = (b.x + b.width / 2 - (c.x + c.width / 2)) / (c.width / 2)
    const ry = (b.y + b.height / 2 - (c.y + c.height / 2)) / (c.height / 2)
    const dist = Math.hypot(rx, ry)
    const zoom = this.camera?.getState().scale ?? 1
    const gain = Math.max(0.25, Math.min(1.4, (dist > 1.1 ? 0.45 : 1 - dist * 0.35) * (0.7 + 0.3 * zoom)))
    return { pan: Math.max(-1, Math.min(1, rx)), gain }
  }

  public getGhostHue(id: string | undefined): number {
    const el = id ? this.currentGhosts.get(id)?.element : undefined
    return el ? Number(el.getAttribute('data-hue') || 200) : 200
  }

  public getActiveGhostPosition(): { x: number; y: number } | null {
    // Return position of first ghost (or could be most active ghost)
    if (this.currentGhosts.size === 0) return null
    
    const firstGhost = Array.from(this.currentGhosts.values())[0]
    return { x: firstGhost.x, y: firstGhost.y }
  }

  public getSVG(): SVGSVGElement {
    return this.svg
  }

  public getViewBox(): { x: number; y: number; width: number; height: number } {
    return this.viewBox
  }

  public getCamera(): Camera | null {
    return this.camera
  }

  public getAverageFPS(): number {
    // Not tracking FPS in SVG mode, return high value
    return 60
  }

  public getGhostCount(): number {
    return this.currentGhosts.size
  }
  
  public getRoomScreenRects(): Array<{ name: string; x: number; y: number; width: number; height: number }> {
    const rects: Array<{ name: string; x: number; y: number; width: number; height: number }> = []
    
    for (const room of this.currentRooms) {
      // Find the floor element for this room
      const floorElement = this.floorLayer.querySelector(`[data-room="${room.name}"]`)
      if (!floorElement) continue
      
      // Get the actual bounding box in viewport coordinates (accounts for viewBox and transforms)
      const bbox = (floorElement as SVGPathElement).getBoundingClientRect()
      
      rects.push({
        name: room.name,
        x: bbox.left,
        y: bbox.top,
        width: bbox.width,
        height: bbox.height
      })
    }
    
    return rects
  }
}
