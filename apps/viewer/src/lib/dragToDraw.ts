/**
 * Drag-to-draw ward interaction
 * User drags a chalk loop over rooms to select them
 */

import type { Room } from '../types'

export interface DragToDrawOptions {
  container: HTMLElement
  rooms: Room[]
  onLoopComplete: (selectedRooms: string[]) => void
  onDrawingChange?: (drawing: boolean) => void
  getRoomScreenRects?: () => Array<{ name: string; x: number; y: number; width: number; height: number }>
}

interface Point {
  x: number
  y: number
}

export class DragToDraw {
  private container: HTMLElement
  private rooms: Room[]
  private onLoopComplete: (selectedRooms: string[]) => void
  private onDrawingChange?: (drawing: boolean) => void
  private getRoomScreenRects?: () => Array<{ name: string; x: number; y: number; width: number; height: number }>
  
  private isDrawing = false
  private path: Point[] = []
  private svgOverlay: SVGSVGElement | null = null
  private pathElement: SVGPathElement | null = null
  private glowElement: SVGPathElement | null = null
  private sparkleContainer: HTMLDivElement | null = null
  private sparkleInterval: number | null = null
  
  constructor(options: DragToDrawOptions) {
    this.container = options.container
    this.rooms = options.rooms
    this.onLoopComplete = options.onLoopComplete
    this.onDrawingChange = options.onDrawingChange
    this.getRoomScreenRects = options.getRoomScreenRects
    
    this.createOverlay()
    this.attachListeners()
  }
  
  private createOverlay(): void {
    // Create SVG overlay for drawing
    this.svgOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svgOverlay.style.position = 'absolute'
    this.svgOverlay.style.top = '0'
    this.svgOverlay.style.left = '0'
    this.svgOverlay.style.width = '100%'
    this.svgOverlay.style.height = '100%'
    this.svgOverlay.style.pointerEvents = 'none'
    this.svgOverlay.style.zIndex = '100'
    
    // Create path element
    this.pathElement = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    this.pathElement.setAttribute('fill', 'none')
    this.pathElement.setAttribute('stroke', '#fff')
    this.pathElement.setAttribute('stroke-width', '3')
    this.pathElement.setAttribute('stroke-linecap', 'round')
    this.pathElement.setAttribute('stroke-linejoin', 'round')
    this.pathElement.setAttribute('opacity', '0.9')
    // Glow as a wide faint stroke underneath, not a CSS drop-shadow: a filter on this full-viewport overlay made
    // every frame repaint at ~120 ms while the chalk line was on screen
    this.glowElement = this.pathElement.cloneNode() as SVGPathElement
    this.glowElement.setAttribute('stroke-width', '10')
    this.glowElement.setAttribute('opacity', '0.22')

    this.svgOverlay.appendChild(this.glowElement)
    this.svgOverlay.appendChild(this.pathElement)
    this.container.appendChild(this.svgOverlay)
    
    // Create sparkle container for chalk sparkles
    this.sparkleContainer = document.createElement('div')
    this.sparkleContainer.style.position = 'absolute'
    this.sparkleContainer.style.top = '0'
    this.sparkleContainer.style.left = '0'
    this.sparkleContainer.style.width = '100%'
    this.sparkleContainer.style.height = '100%'
    this.sparkleContainer.style.pointerEvents = 'none'
    this.sparkleContainer.style.zIndex = '101'
    this.container.appendChild(this.sparkleContainer)
  }
  
  private attachListeners(): void {
    // Use Pointer Events for unified mouse/touch/pen support
    this.container.addEventListener('pointerdown', (e) => {
      this.handleStart(e)
    })
    
    document.addEventListener('pointermove', (e) => {
      this.handleMove(e)
    })
    
    document.addEventListener('pointerup', (e) => {
      this.handleEnd(e)
    })
    
    document.addEventListener('pointercancel', (e) => {
      this.handleEnd(e)
    })
    
    // Keyboard alternative: press Enter to select all visible rooms
    this.container.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.rooms.length > 0) {
        this.onLoopComplete(this.rooms.map(r => r.name))
      }
    })
  }
  
  private handleStart(e: PointerEvent): void {
    // Only start drawing if Shift is held or in ward drawing mode
    if (!e.shiftKey) {
      return
    }
    
    // Capture pointer to receive all events even if pointer leaves element
    this.container.setPointerCapture(e.pointerId)
    
    // Prevent page scroll on touch devices
    e.preventDefault()
    
    this.isDrawing = true
    this.path = []
    
    const point = this.getPoint(e)
    this.path.push(point)
    
    // Add wand cursor
    this.container.classList.add('wand-cursor')
    
    // Start sparkle trail
    this.startSparkles()
    
    this.onDrawingChange?.(true)
    this.updatePath()
  }
  
  private startSparkles(): void {
    // Create sparkles at regular intervals along the drawing path
    this.sparkleInterval = window.setInterval(() => {
      if (!this.isDrawing || this.path.length === 0) return
      
      const lastPoint = this.path[this.path.length - 1]
      this.createSparkle(lastPoint.x, lastPoint.y)
    }, 50) // Sparkle every 50ms
  }
  
  private stopSparkles(): void {
    if (this.sparkleInterval !== null) {
      clearInterval(this.sparkleInterval)
      this.sparkleInterval = null
    }
  }
  
  private createSparkle(x: number, y: number): void {
    if (!this.sparkleContainer) return
    
    const sparkle = document.createElement('div')
    sparkle.className = 'sparkle'
    sparkle.style.left = `${x}px`
    sparkle.style.top = `${y}px`
    
    // Slight random offset
    const offsetX = (Math.random() - 0.5) * 10
    const offsetY = (Math.random() - 0.5) * 10
    sparkle.style.transform = `translate(${offsetX}px, ${offsetY}px)`
    
    this.sparkleContainer.appendChild(sparkle)
    
    // Remove after animation completes
    setTimeout(() => sparkle.remove(), 600)
  }
  
  private handleMove(e: PointerEvent): void {
    if (!this.isDrawing) return
    
    const point = this.getPoint(e)
    this.path.push(point)
    
    this.updatePath()
  }
  
  private handleEnd(e: PointerEvent): void {
    if (!this.isDrawing) return
    
    // Release pointer capture
    if (this.container.hasPointerCapture(e.pointerId)) {
      this.container.releasePointerCapture(e.pointerId)
    }
    
    this.isDrawing = false
    
    // Remove wand cursor
    this.container.classList.remove('wand-cursor')
    
    // Stop sparkles
    this.stopSparkles()
    
    this.onDrawingChange?.(false)
    
    // Check if path forms a closed loop (first and last points are close)
    if (this.path.length > 10) {
      const first = this.path[0]
      const last = this.path[this.path.length - 1]
      const dist = Math.hypot(last.x - first.x, last.y - first.y)
      
      // Auto-close if endpoints are within 50px
      if (dist < 50) {
        this.path.push({ ...first })
      }
      
      // Find selected rooms
      const selectedRooms = this.findRoomsInLoop()
      
      if (selectedRooms.length > 0) {
        this.onLoopComplete(selectedRooms)
      }
    }
    
    // Clear the path
    setTimeout(() => {
      this.clearPath()
    }, 300)
  }
  
  private getPoint(e: PointerEvent): Point {
    const rect = this.container.getBoundingClientRect()
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    }
  }
  
  private updatePath(): void {
    if (!this.pathElement || this.path.length === 0) return
    
    // Build SVG path string
    let d = `M ${this.path[0].x} ${this.path[0].y}`
    
    for (let i = 1; i < this.path.length; i++) {
      d += ` L ${this.path[i].x} ${this.path[i].y}`
    }
    
    this.pathElement.setAttribute('d', d)
    this.glowElement?.setAttribute('d', d)
  }
  
  private clearPath(): void {
    this.path = []
    if (this.pathElement) {
      this.pathElement.setAttribute('d', '')
      this.glowElement?.setAttribute('d', '')
    }
  }
  
  /**
   * Find rooms where at least 60% of their floor area lies inside the drawn loop
   * Uses area-based selection instead of just center point
   */
  private findRoomsInLoop(): string[] {
    if (this.path.length < 3) return []
    
    const selected: string[] = []
    
    // Get container offset to convert viewport rects to container-relative coordinates
    const containerBounds = this.container.getBoundingClientRect()
    
    for (const room of this.rooms) {
      // Get room screen rect (in viewport coordinates)
      const viewportRect = this.getRoomScreenRect(room)
      if (!viewportRect) continue
      
      // Convert from viewport to container-relative coordinates (same frame as this.path)
      const containerRect = {
        x: viewportRect.x - containerBounds.left,
        y: viewportRect.y - containerBounds.top,
        width: viewportRect.width,
        height: viewportRect.height
      }
      
      // Sample the room area and count how many points are inside the loop
      const sampleCount = 25 // 5x5 grid
      const gridSize = Math.ceil(Math.sqrt(sampleCount))
      let insideCount = 0
      
      for (let gy = 0; gy < gridSize; gy++) {
        for (let gx = 0; gx < gridSize; gx++) {
          // Sample point within the room rect (in container-relative coordinates)
          const px = containerRect.x + (containerRect.width * (gx + 0.5)) / gridSize
          const py = containerRect.y + (containerRect.height * (gy + 0.5)) / gridSize
          
          if (this.pointInPolygon({ x: px, y: py }, this.path)) {
            insideCount++
          }
        }
      }
      
      // Select if at least 60% of samples are inside
      const coverage = insideCount / sampleCount
      if (coverage >= 0.60) {
        selected.push(room.name)
      }
    }
    
    return selected
  }
  
  /**
   * Get room screen rect in viewport coordinates
   */
  private getRoomScreenRect(room: Room): { x: number; y: number; width: number; height: number } | null {
    if (this.getRoomScreenRects) {
      const rects = this.getRoomScreenRects()
      const rect = rects.find(r => r.name === room.name)
      if (rect) {
        return rect
      }
    }
    
    // Fallback: simple mapping (should not be used in production)
    // Returns viewport coordinates (like getRoomScreenRects does)
    const containerRect = this.container.getBoundingClientRect()
    const totalWidth = 100
    const totalHeight = 100
    
    const containerX = (room.bounds.x) / totalWidth * containerRect.width
    const containerY = (room.bounds.z) / totalHeight * containerRect.height
    const width = (room.bounds.width) / totalWidth * containerRect.width
    const height = (room.bounds.height) / totalHeight * containerRect.height
    
    // Convert to viewport coordinates by adding container offset
    return { 
      x: containerX + containerRect.left, 
      y: containerY + containerRect.top, 
      width, 
      height 
    }
  }
  
  /**
   * Point-in-polygon test using ray-casting algorithm
   */
  private pointInPolygon(point: Point, polygon: Point[]): boolean {
    let inside = false
    
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x
      const yi = polygon[i].y
      const xj = polygon[j].x
      const yj = polygon[j].y
      
      const intersect = 
        yi > point.y !== yj > point.y &&
        point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi
      
      if (intersect) {
        inside = !inside
      }
    }
    
    return inside
  }
  
  updateRooms(rooms: Room[]): void {
    this.rooms = rooms
  }
  
  destroy(): void {
    this.stopSparkles()
    if (this.svgOverlay && this.svgOverlay.parentElement) {
      this.svgOverlay.remove()
    }
    if (this.sparkleContainer && this.sparkleContainer.parentElement) {
      this.sparkleContainer.remove()
    }
  }
}
