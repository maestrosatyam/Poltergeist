/**
 * Camera system for the haunted house
 * Handles zoom, pan, and auto-follow functionality
 */

export interface CameraState {
  scale: number  // Zoom level (1 = default)
  x: number      // Pan offset X
  y: number      // Pan offset Y
}

export interface CameraOptions {
  sceneWrapper: SVGGElement  // The wrapper element to transform
  container: HTMLElement
  viewBox: { x: number; y: number; width: number; height: number }
  onStateChange?: (state: CameraState) => void
  onFollowChange?: (following: boolean) => void
}

export class Camera {
  private sceneWrapper: SVGGElement
  private container: HTMLElement
  private viewBox: { x: number; y: number; width: number; height: number }
  private baseViewBox: { x: number; y: number; width: number; height: number }
  private onStateChange?: (state: CameraState) => void
  public onFollowChange?: (following: boolean) => void
  
  private scale = 1
  private panX = 0
  private panY = 0
  private targetScale = 1
  private targetPanX = 0
  private targetPanY = 0
  
  private isPanning = false
  private lastPanX = 0
  private lastPanY = 0
  
  private isAutoFollow = false
  private followTarget: { x: number; y: number } | null = null
  private lastEaseTime = 0
  private followScale: number | null = null  // Store desired scale during auto-follow
  
  private animationFrame: number | null = null
  
  // Pinch gesture state
  private initialPinchDistance = 0
  private initialPinchScale = 1
  private pinchCenter = { x: 0, y: 0 }
  private activePointers: Map<number, PointerEvent> = new Map()
  
  constructor(options: CameraOptions) {
    this.sceneWrapper = options.sceneWrapper
    this.container = options.container
    this.viewBox = { ...options.viewBox }
    this.baseViewBox = { ...options.viewBox }
    this.onStateChange = options.onStateChange
    this.onFollowChange = options.onFollowChange
    
    // Initialize pan from baseViewBox
    this.panX = this.baseViewBox.x
    this.panY = this.baseViewBox.y
    this.targetPanX = this.baseViewBox.x
    this.targetPanY = this.baseViewBox.y
    
    this.attachListeners()
    this.startAnimation()
  }
  
  private attachListeners(): void {
    // Mouse wheel for zoom (Ctrl+wheel) and pan (wheel without Ctrl)
    this.container.addEventListener('wheel', (e) => {
      const target = e.target as HTMLElement
      if (!this.container.contains(target)) return
      if ((target as Element).closest?.('.seance, .possess, .event-log, button, input, select')) return
      e.preventDefault()
      // A mouse wheel moves in whole lines or big integer steps with no sideways part; a trackpad sends small
      // fractional deltas. Pinch (ctrl+wheel) and the mouse wheel zoom about the cursor; two-finger scroll pans.
      const lineMode = e.deltaMode === 1
      const mouseWheel = lineMode || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY))
      if (e.ctrlKey || mouseWheel) {
        const dy = lineMode ? e.deltaY * 40 : e.deltaY
        this.zoomAt(this.targetScale * Math.exp(-Math.max(-60, Math.min(60, dy)) * (e.ctrlKey ? 0.004 : 0.0015)), e.clientX, e.clientY)
      } else {
        this.panBy(-e.deltaX, -e.deltaY)
      }
    }, { passive: false })
    
    // Pointer events for drag pan
    this.container.addEventListener('pointerdown', (e) => {
      this.handlePointerDown(e)
    })
    
    document.addEventListener('pointermove', (e) => {
      this.handlePointerMove(e)
    })
    
    document.addEventListener('pointerup', (e) => {
      this.handlePointerUp(e)
    })
    
    document.addEventListener('pointercancel', (e) => {
      this.handlePointerUp(e)
    })
    
    // Double-click to reset or zoom to room
    this.container.addEventListener('dblclick', (e) => {
      this.handleDoubleClick(e)
    })
  }
  
  // Screen pixels -> scene units. The SVG is letterboxed (preserveAspectRatio), so use its real screen matrix.
  private userPerPx(): number {
    const ctm = this.sceneWrapper.ownerSVGElement?.getScreenCTM()
    return ctm && ctm.a ? 1 / ctm.a : this.baseViewBox.width / Math.max(1, this.container.clientWidth)
  }

  private clientToUser(cx: number, cy: number): { x: number; y: number } {
    const svg = this.sceneWrapper.ownerSVGElement
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return { x: this.baseViewBox.width / 2, y: this.baseViewBox.height / 2 }
    const pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy
    const u = pt.matrixTransform(ctm.inverse())
    return { x: u.x, y: u.y }
  }

  // Zoom so the scene point under the cursor stays under the cursor
  private zoomAt(newScale: number, clientX: number, clientY: number): void {
    this.pauseAutoFollow()
    newScale = Math.max(0.5, Math.min(4, newScale))
    const u = this.clientToUser(clientX, clientY)
    const wx = u.x / this.targetScale + this.targetPanX
    const wy = u.y / this.targetScale + this.targetPanY
    this.targetScale = newScale
    this.targetPanX = wx - u.x / newScale
    this.targetPanY = wy - u.y / newScale
  }

  // Move the scene by a screen distance (drag right -> the house moves right with the pointer)
  private panBy(dxPx: number, dyPx: number): void {
    this.pauseAutoFollow()
    const k = this.userPerPx() / this.targetScale
    this.targetPanX -= dxPx * k
    this.targetPanY -= dyPx * k
    // keep the snappy feel of a drag: move the current view too
    this.panX -= dxPx * k
    this.panY -= dyPx * k
  }

  private handleZoom(delta: number, clientX: number, clientY: number): void {
    this.zoomAt(this.targetScale * (delta < 0 ? 1.1 : 0.9), clientX, clientY)
  }

  private handlePan(deltaX: number, deltaY: number): void {
    this.panBy(deltaX, deltaY)
  }

  private dragStart: { x: number; y: number } | null = null
  private dragged = false

  private handlePointerDown(e: PointerEvent): void {
    const target = e.target as Element
    if (target.closest?.('button, input, select, .seance, .possess, .world-creature, [data-ghost-id]')) return
    this.activePointers.set(e.pointerId, e)

    if (this.activePointers.size === 1 && !e.shiftKey && e.button === 0) {
      // Becomes a pan once the pointer moves more than 4 px; a plain click still reaches rooms
      this.isPanning = true
      this.dragged = false
      this.dragStart = { x: e.clientX, y: e.clientY }
      this.lastPanX = e.clientX
      this.lastPanY = e.clientY
    } else if (this.activePointers.size === 2) {
      this.isPanning = false
      const pointers = Array.from(this.activePointers.values())
      this.initialPinchDistance = this.getDistance(pointers[0], pointers[1])
      this.initialPinchScale = this.targetScale
      this.pinchCenter = this.getMidpoint(pointers[0], pointers[1])
      this.pauseAutoFollow()
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.activePointers.has(e.pointerId)) return
    this.activePointers.set(e.pointerId, e)

    if (this.activePointers.size === 2) {
      const pointers = Array.from(this.activePointers.values())
      const d = this.getDistance(pointers[0], pointers[1])
      const mid = this.getMidpoint(pointers[0], pointers[1])
      if (this.initialPinchDistance > 0) this.zoomAt(this.initialPinchScale * d / this.initialPinchDistance, mid.x, mid.y)
      this.panBy(mid.x - this.pinchCenter.x, mid.y - this.pinchCenter.y)
      this.pinchCenter = mid
    } else if (this.isPanning && this.activePointers.size === 1) {
      if (!this.dragged && this.dragStart && Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y) < 4) return
      if (!this.dragged) { this.dragged = true; this.container.style.cursor = 'grabbing' }
      this.panBy(e.clientX - this.lastPanX, e.clientY - this.lastPanY)
      this.lastPanX = e.clientX
      this.lastPanY = e.clientY
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.activePointers.has(e.pointerId)) return
    this.activePointers.delete(e.pointerId)
    if (this.dragged) {
      const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault() }
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50)
      this.dragged = false
    }
    
    if (this.activePointers.size === 0) {
      this.isPanning = false
      this.container.style.cursor = ''
    }
  }
  
  private handleDoubleClick(e: MouseEvent): void {
    // Check if clicking on a room
    const target = e.target as SVGElement
    const roomName = target.getAttribute?.('data-room')
    
    if (roomName) {
      // Zoom into room (handled by external code via onRoomDoubleClick)
      return
    }
    
    // Reset view on empty space double-click
    this.resetView()
  }
  
  private getDistance(p1: PointerEvent, p2: PointerEvent): number {
    const dx = p2.clientX - p1.clientX
    const dy = p2.clientY - p1.clientY
    return Math.sqrt(dx * dx + dy * dy)
  }
  
  private getMidpoint(p1: PointerEvent, p2: PointerEvent): { x: number; y: number } {
    return {
      x: (p1.clientX + p2.clientX) / 2,
      y: (p1.clientY + p2.clientY) / 2,
    }
  }
  
  private startAnimation(): void {
    const animate = () => {
      this.updateViewBox()
      this.animationFrame = requestAnimationFrame(animate)
    }
    this.animationFrame = requestAnimationFrame(animate)
  }
  
  private updateViewBox(): void {
    // Smooth easing
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t
    // Frame-rate independent: 0.15 per 60 Hz frame, so a slow frame does not leave the camera behind
    const now = performance.now()
    const dt = Math.min(100, this.lastEaseTime ? now - this.lastEaseTime : 16.7)
    this.lastEaseTime = now
    const easeFactor = 1 - Math.pow(0.85, dt / 16.7)
    
    // During auto-follow, maintain the follow scale
    if (this.isAutoFollow && this.followScale !== null) {
      this.targetScale = this.followScale
    }
    
    this.scale = lerp(this.scale, this.targetScale, easeFactor)
    this.panX = lerp(this.panX, this.targetPanX, easeFactor)
    this.panY = lerp(this.panY, this.targetPanY, easeFactor)
    
    // Apply auto-follow if active
    if (this.isAutoFollow && this.followTarget) {
      const targetX = this.followTarget.x - (this.baseViewBox.width / this.scale) / 2
      const targetY = this.followTarget.y - (this.baseViewBox.height / this.scale) / 2
      
      const followFactor = 1 - Math.pow(0.88, dt / 16.7)  // keeps a walking ghost near the centre
      this.targetPanX = lerp(this.targetPanX, targetX, followFactor)
      this.targetPanY = lerp(this.targetPanY, targetY, followFactor)
    }
    
    // Calculate new viewBox (for internal tracking and hit tests)
    const newWidth = this.baseViewBox.width / this.scale
    const newHeight = this.baseViewBox.height / this.scale
    
    this.viewBox = {
      x: this.panX,
      y: this.panY,
      width: newWidth,
      height: newHeight,
    }
    
    // Apply as SVG transform on the scene wrapper (compositor-friendly)
    // Use matrix transform for optimal performance
    this.sceneWrapper.setAttribute('transform', `matrix(${this.scale}, 0, 0, ${this.scale}, ${-this.panX * this.scale}, ${-this.panY * this.scale})`)
    
    this.onStateChange?.({
      scale: this.scale,
      x: this.panX,
      y: this.panY,
    })
  }
  
  // While following a ghost, + and - move closer to or further from that ghost (and keep following);
  // otherwise they zoom about the middle of the view
  public zoomIn(): void {
    this.zoomStep(1.3)
  }

  public zoomOut(): void {
    this.zoomStep(1 / 1.3)
  }

  private zoomStep(f: number): void {
    const newScale = Math.max(0.5, Math.min(4, this.targetScale * f))
    if (this.isAutoFollow) {
      this.followScale = newScale
      this.targetScale = newScale
      return
    }
    this.zoomAroundCentre(newScale)
  }

  // Buttons zoom about the middle of the view (zooming about the origin pushed what you were looking at off screen)
  private zoomAroundCentre(newScale: number): void {
    const cx = this.targetPanX + this.baseViewBox.width / this.targetScale / 2
    const cy = this.targetPanY + this.baseViewBox.height / this.targetScale / 2
    this.targetScale = newScale
    this.targetPanX = cx - this.baseViewBox.width / newScale / 2
    this.targetPanY = cy - this.baseViewBox.height / newScale / 2
  }
  
  public resetView(): void {
    this.pauseAutoFollow()
    this.targetScale = 1.0  // Always reset to exactly 1.0
    this.scale = 1.0  // Set immediately for instant reset
    this.targetPanX = this.baseViewBox.x
    this.targetPanY = this.baseViewBox.y
    this.panX = this.baseViewBox.x
    this.panY = this.baseViewBox.y
  }
  
  public zoomToRoom(roomBounds: { x: number; y?: number; z?: number; width: number; height: number }): void {
    this.pauseAutoFollow()
    
    // Bounds are in scene units (the room's projected box from IsoRenderer)
    const y = roomBounds.y ?? roomBounds.z ?? 0
    
    // Calculate scale to fit room with padding
    const padding = 1.3
    const scaleX = this.baseViewBox.width / (roomBounds.width * padding)
    const scaleY = this.baseViewBox.height / (roomBounds.height * padding)
    this.targetScale = Math.min(3, Math.min(scaleX, scaleY))
    
    // Center on room
    const centerX = roomBounds.x + roomBounds.width / 2
    const centerY = y + roomBounds.height / 2
    
    this.targetPanX = centerX - (this.baseViewBox.width / this.targetScale) / 2
    this.targetPanY = centerY - (this.baseViewBox.height / this.targetScale) / 2
  }
  
  public enableAutoFollow(defaultScale: number = 1.25): void {
    const was = this.isAutoFollow
    this.isAutoFollow = true
    if (!was) this.onFollowChange?.(true)
    const newScale = Math.max(1.15, defaultScale)
    this.scale = newScale
    this.targetScale = newScale
    
    // Store the follow scale to maintain it during follow mode
    this.followScale = newScale
  }
  
  public setFollowTarget(x: number, y: number): void {
    this.followTarget = { x, y }
  }
  
  public pauseAutoFollow(): void {
    const was = this.isAutoFollow
    this.isAutoFollow = false
    this.followScale = null
    if (was) this.onFollowChange?.(false)
  }

  public isFollowing(): boolean {
    return this.isAutoFollow
  }
  
  public resumeAutoFollow(): void {
    const was = this.isAutoFollow
    this.isAutoFollow = true
    if (!was) this.onFollowChange?.(true)
    if (this.followScale === null) this.followScale = Math.max(1.6, this.targetScale)  // closer when you ask to follow
    // Resume with previously stored scale if available
    if (this.followScale !== null) {
      this.targetScale = this.followScale
    }
  }
  
  public getState(): CameraState {
    return {
      scale: this.scale,
      x: this.panX,
      y: this.panY,
    }
  }
  
  public dispose(): void {
    if (this.animationFrame !== null) {
      cancelAnimationFrame(this.animationFrame)
    }
  }
}
