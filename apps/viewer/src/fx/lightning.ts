/**
 * Lightning flash and scene shake on ward blocks
 * Photosensitivity-safe: max 3 flashes per second, brief duration
 */

export interface LightningOptions {
  container: HTMLElement
  reducedMotion: boolean
}

export class Lightning {
  private container: HTMLElement
  private reducedMotion: boolean
  private lastFlashTime = 0
  private flashCount = 0
  private flashWindow = 1000 // 1 second window for counting flashes

  constructor(options: LightningOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
  }

  /**
   * Trigger lightning flash and shake on ward block
   * Rate-limited to max 3 flashes per second for photosensitivity
   */
  public flash() {
    // No flash for people who asked for reduced motion
    if (this.reducedMotion) return
    const now = Date.now()

    // Reset flash count if outside window
    if (now - this.lastFlashTime > this.flashWindow) {
      this.flashCount = 0
    }

    // Rate limit: max 3 flashes per second
    if (this.flashCount >= 3) {
      console.warn('Lightning rate limit: max 3 flashes per second')
      return
    }

    this.flashCount++
    this.lastFlashTime = now

    // Start the flash on the next frame, after the block's own DOM work, so its whole 0.12 s fade is on screen and
    // a long task cannot stretch it
    requestAnimationFrame(() => this.showFlash())

    // Scene shake (unless reduced motion)
    if (!this.reducedMotion) {
      this.shake()
    }
  }

  private showFlash() {
    // Create lightning flash overlay
    const flash = document.createElement('div')
    flash.className = 'lightning'
    flash.style.position = 'absolute'
    flash.style.top = '0'
    flash.style.left = '0'
    flash.style.width = '100%'
    flash.style.height = '100%'
    flash.style.background = 'rgba(255, 255, 255, 0.4)'
    flash.style.pointerEvents = 'none'
    flash.style.zIndex = '9999'
    flash.style.opacity = '1'
    flash.style.transition = 'opacity 0.1s ease-out'
    flash.style.willChange = 'opacity'  // own compositor layer: the flash does not repaint the house

    this.container.appendChild(flash)

    // Fade out quickly (< 0.2s as required)
    requestAnimationFrame(() => {
      flash.style.opacity = '0'
      setTimeout(() => flash.remove(), 110)
    })
  }

  private shake() {
    // The renderer's container is usually #canvas-container itself
    const sceneContainer = this.container.id === 'canvas-container' ? this.container : this.container.querySelector('#canvas-container') ?? this.container

    const elem = sceneContainer as HTMLElement
    elem.classList.add('shake')
    
    // CSS animation duration is 0.3s
    setTimeout(() => {
      elem.classList.remove('shake')
    }, 300)
  }
}
