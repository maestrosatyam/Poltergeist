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
    flash.style.transition = 'opacity 0.15s ease-out'

    this.container.appendChild(flash)

    // Fade out quickly (< 0.2s as required)
    requestAnimationFrame(() => {
      flash.style.opacity = '0'
      setTimeout(() => flash.remove(), 150)
    })

    // Scene shake (unless reduced motion)
    if (!this.reducedMotion) {
      this.shake()
    }
  }

  private shake() {
    const svg = this.container.querySelector('svg')
    if (!svg) return

    svg.classList.add('shake')
    
    // Add shake animation via CSS transform
    const originalTransform = svg.style.transform || ''
    
    const shakeKeyframes = [
      { transform: 'translate(0, 0)' },
      { transform: 'translate(-3px, 2px)' },
      { transform: 'translate(3px, -2px)' },
      { transform: 'translate(-2px, -1px)' },
      { transform: 'translate(2px, 1px)' },
      { transform: 'translate(0, 0)' }
    ]

    const animation = svg.animate(shakeKeyframes, {
      duration: 300,
      easing: 'ease-in-out'
    })

    animation.onfinish = () => {
      svg.classList.remove('shake')
      svg.style.transform = originalTransform
    }
  }
}
