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
}

export class Camera {
  private sceneWrapper: SVGGElement
  private container: HTMLElement
  private viewBox: { x: number; y: number; width: number; height: number }
  private baseViewBox: { x: number; y: number; width: number; height: number }
  private onStateChange?: (state: CameraState) => void
  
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
      // Only intercept if the target is inside the canvas container
      const target = e.target as HTMLElement
      if (!this.container.contains(target)) return
      
      if (e.ctrlKey) {
        // Zoom with Ctrl+wheel (trackpad pinch)
        e.preventDefault()
        this.handleZoom(e.deltaY, e.clientX, e.clientY)
      } else if (e.shiftKey === false) {
        // Pan with wheel (trackpad two-finger scroll)
        e.preventDefault()
        this.handlePan(-e.deltaX, -e.deltaY)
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
  
  private handleZoom(delta: number, clientX: number, clientY: number): void {
    this.pauseAutoFollow()
    
    // Calculate zoom factor
    const zoomFactor = delta < 0 ? 1.1 : 0.9
    const newScale = Math.max(0.5, Math.min(4, this.scale * zoomFactor))
    
    // Calculate zoom center in SVG coordinates using cached container rect
    const rect = this.container.getBoundingClientRect()
    const relX = (clientX - rect.left) / rect.width
    const relY = (clientY - rect.top) / rect.height
    
    const svgX = this.viewBox.x + relX * this.viewBox.width
    const svgY = this.viewBox.y + relY * this.viewBox.height
    
    // Adjust pan to zoom toward cursor
    const scaleDiff = newScale / this.scale
    this.targetPanX = svgX - (svgX - this.viewBox.x) / scaleDiff
    this.targetPanY = svgY - (svgY - this.viewBox.y) / scaleDiff
    
    this.targetScale = newScale
  }
  
  private handlePan(deltaX: number, deltaY: number): void {
    this.pauseAutoFollow()
    
    // Convert screen delta to SVG delta (accounting for current zoom)
    const svgDeltaX = deltaX / this.scale
    const svgDeltaY = deltaY / this.scale
    
    this.targetPanX += svgDeltaX
    this.targetPanY += svgDeltaY
  }
  
  private handlePointerDown(e: PointerEvent): void {
    this.activePointers.set(e.pointerId, e)
    
    if (this.activePointers.size === 1 && !e.shiftKey) {
      // Single pointer: start panning (but only in empty space, not Shift+drag)
      const target = e.target as SVGElement
      const isEmptySpace = target.tagName === 'svg' || 
                          target.tagName === 'rect' && target.id.startsWith('layer-')
      
      if (isEmptySpace) {
        this.isPanning = true
        this.lastPanX = e.clientX
        this.lastPanY = e.clientY
        this.container.style.cursor = 'grabbing'
        this.pauseAutoFollow()
      }
    } else if (this.activePointers.size === 2) {
      // Two pointers: pinch gesture
      const pointers = Array.from(this.activePointers.values())
      this.initialPinchDistance = this.getDistance(pointers[0], pointers[1])
      this.initialPinchScale = this.scale
      this.pinchCenter = this.getMidpoint(pointers[0], pointers[1])
      this.pauseAutoFollow()
    }
  }
  
  private handlePointerMove(e: PointerEvent): void {
    this.activePointers.set(e.pointerId, e)
    
    if (this.activePointers.size === 2) {
      // Pinch gesture
      const pointers = Array.from(this.activePointers.values())
      const currentDistance = this.getDistance(pointers[0], pointers[1])
      const currentMidpoint = this.getMidpoint(pointers[0], pointers[1])
      
      // Calculate new scale
      const scaleFactor = currentDistance / this.initialPinchDistance
      const newScale = Math.max(0.5, Math.min(4, this.initialPinchScale * scaleFactor))
      
      // Zoom toward pinch center
      const rect = this.container.getBoundingClientRect()
      const relX = (this.pinchCenter.x - rect.left) / rect.width
      const relY = (this.pinchCenter.y - rect.top) / rect.height
      
      const svgX = this.viewBox.x + relX * this.viewBox.width
      const svgY = this.viewBox.y + relY * this.viewBox.height
      
      const scaleDiff = newScale / this.scale
      this.targetPanX = svgX - (svgX - this.viewBox.x) / scaleDiff
      this.targetPanY = svgY - (svgY - this.viewBox.y) / scaleDiff
      this.targetScale = newScale
      
      // Update pinch state for next frame
      this.initialPinchDistance = currentDistance
      this.initialPinchScale = newScale
      this.pinchCenter = currentMidpoint
    } else if (this.isPanning && this.activePointers.size === 1) {
      // Single pointer pan
      const deltaX = e.clientX - this.lastPanX
      const deltaY = e.clientY - this.lastPanY
      
      this.handlePan(deltaX, deltaY)
      
      this.lastPanX = e.clientX
      this.lastPanY = e.clientY
    }
  }
  
  private handlePointerUp(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId)
    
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
      
      const followFactor = 1 - Math.pow(0.95, dt / 16.7)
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
  
  public zoomIn(): void {
    this.pauseAutoFollow()
    this.zoomAroundCentre(Math.min(4, this.targetScale * 1.3))
  }
  
  public zoomOut(): void {
    this.pauseAutoFollow()
    this.zoomAroundCentre(Math.max(0.5, this.targetScale / 1.3))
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
    
    // Handle both y and z coordinate systems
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
    this.isAutoFollow = true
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
    this.isAutoFollow = false
    this.followScale = null
  }
  
  public resumeAutoFollow(): void {
    this.isAutoFollow = true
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
