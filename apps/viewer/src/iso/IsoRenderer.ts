/**
 * Isometric 2.5D SVG renderer for Poltergeist
 * Renders the haunted mansion in a crisp, accessible isometric view
 */

import type { SceneState, Room } from '../types/index'
import { formatGhostLabel } from '../lib/ghostLabel'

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
}

interface IsoPoint {
  x: number
  y: number
}

interface GhostState {
  element: SVGGElement
  label: SVGTextElement
  trail: SVGGElement
  x: number
  y: number
  trailPoints: Array<{ x: number; y: number; opacity: number }>
}

interface WardState {
  circle: SVGElement
  flaring: boolean
  selfProtection?: boolean
}

// Ghost colors (session-based hue rotation)
const GHOST_HUES = [0, 60, 120, 180, 240, 300]

export class IsoRenderer {
  private container: HTMLElement
  private svg: SVGSVGElement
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

  private onRoomClick?: (roomName: string) => void

  constructor(options: IsoOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
    this.onRoomClick = options.onRoomClick

    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.setAttribute('viewBox', `${this.viewBox.x} ${this.viewBox.y} ${this.viewBox.width} ${this.viewBox.height}`)
    this.svg.setAttribute('width', '100%')
    this.svg.setAttribute('height', '100%')
    this.svg.style.display = 'block'
    this.svg.style.background = '#0a0b15'

    // Create defs for filters and gradients
    this.defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs')
    this.svg.appendChild(this.defs)
    this.createFilters()
    this.createPatterns()

    // Create layers (back to front)
    this.backgroundLayer = this.createLayer('background')
    this.groundLayer = this.createLayer('ground')
    this.floorLayer = this.createLayer('floors')
    this.wallLayer = this.createLayer('walls')
    this.propLayer = this.createLayer('props')
    this.ghostLayer = this.createLayer('ghosts')
    this.uiLayer = this.createLayer('ui')

    this.container.appendChild(this.svg)

    // Load sprites
    this.loadSprites()

    // Draw static background
    this.drawBackground()

    // Start animation loop
    if (!this.reducedMotion) {
      this.startAnimation()
    }
  }

  private createLayer(id: string): SVGGElement {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    g.setAttribute('id', `layer-${id}`)
    this.svg.appendChild(g)
    return g
  }

  private createFilters() {
    // Ectoplasm glow (green, written files)
    const ectoGlow = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
    ectoGlow.setAttribute('id', 'ecto-glow')
    ectoGlow.innerHTML = `
      <feGaussianBlur stdDeviation="2.5" result="blur" />
      <feFlood flood-color="#7cff9b" flood-opacity="0.7" />
      <feComposite in2="blur" operator="in" result="glow" />
      <feMerge>
        <feMergeNode in="glow" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    `
    this.defs.appendChild(ectoGlow)

    // Ghost glow (dynamic, per ghost)
    const ghostGlow = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
    ghostGlow.setAttribute('id', 'ghost-glow')
    ghostGlow.innerHTML = `
      <feGaussianBlur stdDeviation="4" result="blur" />
      <feFlood flood-color="#ffffff" flood-opacity="0.5" />
      <feComposite in2="blur" operator="in" result="glow" />
      <feMerge>
        <feMergeNode in="glow" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    `
    this.defs.appendChild(ghostGlow)

    // Ward flare (red sparks)
    const wardFlare = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
    wardFlare.setAttribute('id', 'ward-flare')
    wardFlare.innerHTML = `
      <feGaussianBlur stdDeviation="3" result="blur" />
      <feFlood flood-color="#ff4d4d" flood-opacity="0.9" />
      <feComposite in2="blur" operator="in" result="glow" />
      <feMerge>
        <feMergeNode in="glow" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    `
    this.defs.appendChild(wardFlare)

    // Contact shadow (small dark blur under props)
    const contactShadow = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
    contactShadow.setAttribute('id', 'contact-shadow')
    contactShadow.innerHTML = `
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.5" />
      <feOffset dx="0" dy="2" result="offsetBlur" />
      <feFlood flood-color="#000" flood-opacity="0.5" />
      <feComposite in2="offsetBlur" operator="in" />
      <feMerge>
        <feMergeNode />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    `
    this.defs.appendChild(contactShadow)

    // Soft vignette filter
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
      
      // Add lightpost halos (smaller, softer, anchored to lightpost sprite)
      if (item.key === 'lightpost-single') {
        // Draw lightpost sprite first
        const spriteGroup = this.drawSprite(item.key, pos.x, pos.y, this.groundLayer, 0.8, item.scale)
        
        // Then add halo on top at the lamp position (smaller and softer)
        // Position halo slightly above the sprite origin to match the lamp
        const halo = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        halo.setAttribute('cx', String(pos.x))
        halo.setAttribute('cy', String(pos.y - 35 * item.scale)) // Adjusted to match lamp height
        halo.setAttribute('r', String(18 * item.scale))
        halo.setAttribute('fill', '#ffcf8a')
        halo.setAttribute('opacity', '0.15')
        halo.setAttribute('filter', 'blur(8px)')
        if (spriteGroup) {
          spriteGroup.appendChild(halo)
        } else {
          this.groundLayer.appendChild(halo)
        }
      }
      // Add orange glow to pumpkins (smaller and softer)
      else if (item.key === 'pumpkin-carved') {
        // Draw pumpkin sprite first
        const spriteGroup = this.drawSprite(item.key, pos.x, pos.y, this.groundLayer, 0.8, item.scale)
        
        // Then add glow
        const pumpkinGlow = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        pumpkinGlow.setAttribute('cx', String(pos.x))
        pumpkinGlow.setAttribute('cy', String(pos.y - 10 * item.scale))
        pumpkinGlow.setAttribute('r', String(15 * item.scale))
        pumpkinGlow.setAttribute('fill', '#ff8c00')
        pumpkinGlow.setAttribute('opacity', '0.2')
        pumpkinGlow.setAttribute('filter', 'blur(6px)')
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

    // Clear and redraw rooms
    this.drawRooms(state.rooms)

    // Update wards
    this.updateWards(state.wards, state.blocks)

    // Update props (written files)
    this.updateProps(state.writes, state.rooms)

    // Update ghosts
    this.updateGhosts(state.ghosts)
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
    this.defs.appendChild(floorGradient)

    // Floor with flagstone pattern
    const floor = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    floor.setAttribute('d', this.drawIsoRect(x, z, width, height))
    floor.setAttribute('fill', 'url(#flagstone)')
    floor.setAttribute('stroke', '#191722')
    floor.setAttribute('stroke-width', '1.5')
    floor.setAttribute('class', 'room-floor')
    floor.setAttribute('data-room', room.name)
    
    if (this.onRoomClick) {
      floor.style.cursor = 'pointer'
      floor.addEventListener('click', () => this.onRoomClick!(room.name))
    }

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
    const area = width * height
    
    // Calculate font size with minimum of 14px (required), max 20px
    let fontSize = Math.max(14, Math.min(20, Math.sqrt(area) * 2.4))
    
    // Check if full name fits, calculate abbreviation if needed
    let displayName = room.name
    const estimatedWidth = displayName.length * fontSize * 0.6
    const floorWidth = Math.min(width, height) * this.scale * 0.9 // 90% of smallest dimension
    
    if (estimatedWidth > floorWidth && room.name.length > 10) {
      // Abbreviate to fit
      const maxChars = Math.floor(floorWidth / (fontSize * 0.6)) - 1
      displayName = room.name.substring(0, maxChars) + '…'
    }

    // Dark plaque background with 4x8px padding
    const plaquePadding = { x: 8, y: 4 }
    const plaqueWidth = displayName.length * fontSize * 0.6 + plaquePadding.x * 2
    const plaqueHeight = fontSize + plaquePadding.y * 2
    
    const plaque = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    plaque.setAttribute('x', String(plaqueCenter.x - plaqueWidth / 2))
    plaque.setAttribute('y', String(plaqueCenter.y - plaqueHeight / 2))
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
    label.setAttribute('x', String(plaqueCenter.x))
    label.setAttribute('y', String(plaqueCenter.y))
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

  private updateWards(wards: any[], blocks: any[]) {
    // Remove old wards not in current list
    const currentWardIds = new Set(wards.map(w => w.roomName))
    for (const [id, _] of this.currentWards) {
      if (!currentWardIds.has(id)) {
        this.currentWards.delete(id)
      }
    }

    // Clear and redraw wards
    this.propLayer.querySelectorAll('.ward-circle, .ward-rune, .ward-spark').forEach(el => el.remove())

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

      this.currentWards.set(ward.roomName, { circle, flaring: false, selfProtection: isSelfProtection })
    }

    // Check for recent blocks (flare effect with sparks)
    const now = Date.now()
    for (const block of blocks) {
      const ward = this.currentWards.get(block.roomName)
      if (ward && now - block.ts < 3000) {
        if (!ward.flaring) {
          ward.flaring = true
          ward.circle.setAttribute('stroke', '#ff4d4d')
          ward.circle.setAttribute('opacity', '1')
          ward.circle.setAttribute('stroke-width', '3.5')
          ward.circle.setAttribute('filter', 'url(#ward-flare)')
          
          // Spark particles
          const room = this.currentRooms.find(r => r.name === block.roomName)
          if (room) {
            const center = this.worldToIso(
              room.bounds.x + room.bounds.width / 2,
              room.bounds.z + room.bounds.height / 2
            )
            const radius = Math.min(room.bounds.width, room.bounds.height) * this.scale * 0.4

            const numSparks = 10 + Math.floor(Math.random() * 5)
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
              spark.setAttribute('filter', 'url(#ward-flare)')
              spark.setAttribute('class', 'ward-spark')
              this.propLayer.appendChild(spark)

              // Fade and remove sparks
              setTimeout(() => spark.remove(), 600)
            }
          }

          if (!this.reducedMotion) {
            ward.circle.style.animation = 'pulse 0.6s ease-in-out'
          }

          // Reset after 3 seconds
          setTimeout(() => {
            ward.flaring = false
            ward.circle.setAttribute('stroke', ward.selfProtection ? '#c9b6ff' : '#ffffff')
            ward.circle.setAttribute('opacity', '0.75')
            ward.circle.setAttribute('stroke-width', '2.5')
            ward.circle.removeAttribute('filter')
            ward.circle.style.animation = ''
          }, 3000)
        }
      }
    }
  }

  private updateProps(writes: any[], rooms: Room[]) {
    this.propLayer.querySelectorAll('.prop-marker, .prop-shadow').forEach(el => el.remove())

    // Choose sprite for each write based on file path
    const propSprites = ['coffin', 'urn-round', 'candle-multiple', 'bench', 'altar-stone', 'coffin-old']
    
    const now = Date.now()
    for (const write of writes) {
      const room = rooms.find(r => r.name === write.roomName)
      if (!room) continue

      // Position props semi-randomly but consistently based on filename
      const hash = write.path.split('').reduce((acc: number, c: string) => acc + c.charCodeAt(0), 0)
      const offsetX = ((hash % 100) / 100 - 0.5) * room.bounds.width * 0.6
      const offsetZ = ((hash % 73) / 73 - 0.5) * room.bounds.height * 0.6

      const pos = this.worldToIso(
        room.bounds.x + room.bounds.width / 2 + offsetX,
        room.bounds.z + room.bounds.height / 2 + offsetZ
      )

      // Pick sprite based on hash
      const spriteKey = propSprites[hash % propSprites.length]
      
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

      // Draw sprite at 1.6x size with glow
      const spriteElem = this.drawSprite(spriteKey, pos.x, pos.y, this.propLayer, 1, 1.6)
      if (spriteElem) {
        spriteElem.setAttribute('class', 'prop-marker')
        
        if (isNew) {
          spriteElem.setAttribute('filter', 'url(#ecto-glow)')
        } else {
          // Faint green rim
          const rimFilter = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
          const filterId = `prop-rim-${hash}`
          rimFilter.setAttribute('id', filterId)
          rimFilter.innerHTML = `
            <feGaussianBlur stdDeviation="1" result="blur" />
            <feFlood flood-color="#7cff9b" flood-opacity="0.3" />
            <feComposite in2="blur" operator="in" result="glow" />
            <feMerge>
              <feMergeNode in="glow" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          `
          this.defs.appendChild(rimFilter)
          spriteElem.setAttribute('filter', `url(#${filterId})`)
        }
        
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
        title.textContent = write.path
        spriteElem.appendChild(title)
      }
    }
  }

  /**
   * Draw a sprite at the given screen position
   */
  private drawSprite(
    spriteKey: string,
    x: number,
    y: number,
    layer: SVGGElement,
    opacity = 1,
    scale = 1
  ): SVGImageElement | null {
    const sprite = this.sprites[spriteKey]
    if (!sprite) return null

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

    layer.appendChild(img)
    return img
  }

  private updateGhosts(ghosts: any[]) {
    // Remove ghosts that are gone
    const currentIds = new Set(ghosts.map(g => g.id))
    for (const [id, ghost] of this.currentGhosts) {
      if (!currentIds.has(id)) {
        ghost.element.remove()
        ghost.label.remove()
        ghost.trail.remove()
        this.currentGhosts.delete(id)
        this.ghostTargets.delete(id)
      }
    }

    // Update or create ghosts
    for (let i = 0; i < ghosts.length; i++) {
      const ghost = ghosts[i]
      const existing = this.currentGhosts.get(ghost.id)

      if (!existing) {
        // Create new ghost
        this.createGhost(ghost, i)
      } else {
        // Update target position
        const targetRoom = this.currentRooms.find(r => r.name === ghost.targetRoom)
        if (targetRoom) {
          const target = this.worldToIso(
            targetRoom.bounds.x + targetRoom.bounds.width / 2,
            targetRoom.bounds.z + targetRoom.bounds.height / 2,
            0.3 // Slight elevation (floating)
          )
          this.ghostTargets.set(ghost.id, target)
        }

        // Update label
        if (existing.label) {
          const ghostLabel = formatGhostLabel({ id: ghost.id, name: ghost.id })
          existing.label.textContent = ghostLabel
        }
      }
    }
  }

  private createGhost(ghost: any, index: number) {
    const room = this.currentRooms.find(r => r.name === ghost.targetRoom)
    if (!room) return

    const pos = this.worldToIso(
      room.bounds.x + room.bounds.width / 2,
      room.bounds.z + room.bounds.height / 2,
      0.3
    )

    // Ghost sprite with session-based tinting and glow
    const ghostGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    ghostGroup.setAttribute('class', 'ghost')

    // Trail group (wisp trail)
    const trailGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    trailGroup.setAttribute('class', 'ghost-trail')
    this.ghostLayer.appendChild(trailGroup)

    // Use character-ghost sprite
    const sprite = this.sprites['character-ghost']
    if (sprite) {
      // Create a filter for this ghost's tint and glow
      const hue = GHOST_HUES[index % GHOST_HUES.length]
      const filterId = `ghost-tint-${ghost.id}`
      
      const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
      filter.setAttribute('id', filterId)
      filter.innerHTML = `
        <feColorMatrix type="hueRotate" values="${hue}" />
        <feGaussianBlur stdDeviation="4" result="blur" />
        <feFlood flood-color="hsl(${hue}, 70%, 70%)" flood-opacity="0.6" />
        <feComposite in2="blur" operator="in" result="glow" />
        <feMerge>
          <feMergeNode in="glow" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      `
      this.defs.appendChild(filter)

      const ghostSize = 48 * 2.2 // 2.2x current size
      const img = document.createElementNS('http://www.w3.org/2000/svg', 'image')
      img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', `/assets/sprites/${sprite.file}`)
      img.setAttribute('href', `/assets/sprites/${sprite.file}`)
      img.setAttribute('width', String(ghostSize))
      img.setAttribute('height', String(ghostSize))
      img.setAttribute('x', String(pos.x - ghostSize / 2))
      img.setAttribute('y', String(pos.y - sprite.anchor.y * 0.188 * 2.2)) // Scale anchor
      img.setAttribute('opacity', '0.9')
      img.setAttribute('filter', `url(#${filterId})`)

      if (!this.reducedMotion) {
        img.style.animation = 'float 2.5s ease-in-out infinite'
        img.style.animationDelay = `${index * 0.3}s`
      }

      ghostGroup.appendChild(img)
    }

    // Label below ghost (dark pill with formatted ghost label)
    const ghostLabel = formatGhostLabel({ id: ghost.id, name: ghost.id })
    
    const labelBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    labelBg.setAttribute('x', String(pos.x - 35))
    labelBg.setAttribute('y', String(pos.y + 50))
    labelBg.setAttribute('width', '70')
    labelBg.setAttribute('height', '18')
    labelBg.setAttribute('rx', '9')
    labelBg.setAttribute('fill', '#1a1722')
    labelBg.setAttribute('opacity', '0.85')
    ghostGroup.appendChild(labelBg)

    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    label.setAttribute('x', String(pos.x))
    label.setAttribute('y', String(pos.y + 61))
    label.setAttribute('text-anchor', 'middle')
    label.setAttribute('font-size', '11')
    label.setAttribute('fill', '#ffffff')
    label.setAttribute('opacity', '0.95')
    label.setAttribute('font-family', 'monospace')
    label.textContent = ghostLabel

    this.ghostLayer.appendChild(ghostGroup)
    this.ghostLayer.appendChild(label)

    this.currentGhosts.set(ghost.id, {
      element: ghostGroup,
      label,
      trail: trailGroup,
      x: pos.x,
      y: pos.y,
      trailPoints: [],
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

        // Update group position
        const img = ghost.element.querySelector('image')
        if (img) {
          const ghostSize = parseFloat(img.getAttribute('width') || '0')
          ghost.element.setAttribute('transform', `translate(${ghost.x - prevX}, ${ghost.y - prevY})`)
        }
        
        ghost.label.setAttribute('x', String(ghost.x))
        ghost.label.setAttribute('y', String(ghost.y + 61))
        
        const labelBg = ghost.element.querySelector('rect')
        if (labelBg) {
          labelBg.setAttribute('x', String(ghost.x - 35))
          labelBg.setAttribute('y', String(ghost.y + 50))
        }

        // Update wisp trail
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

  public dispose() {
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame)
    }
    this.svg.remove()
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
