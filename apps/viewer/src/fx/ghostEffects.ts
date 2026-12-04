/**
 * Ghost visual effects: materialization, dissipation, trails
 */

export interface GhostEffectsOptions {
  svg: SVGSVGElement
  reducedMotion: boolean
  enabled: boolean
}

export class GhostEffects {
  private svg: SVGSVGElement
  private reducedMotion: boolean
  private enabled: boolean
  private trailLayer: SVGGElement | null = null
  private activeTrails: Map<string, SVGElement[]> = new Map()
  private animationFrame: number | null = null
  private lastTime = 0

  constructor(options: GhostEffectsOptions) {
    this.svg = options.svg
    this.reducedMotion = options.reducedMotion
    this.enabled = options.enabled

    if (this.enabled) {
      this.init()
    }
  }

  private init() {
    // Create trail layer behind ghosts
    this.trailLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    this.trailLayer.setAttribute('id', 'ghost-trails')
    this.trailLayer.style.pointerEvents = 'none'

    // Insert trail layer before ghost layer
    const ghostLayer = this.svg.querySelector('#layer-ghosts')
    if (ghostLayer) {
      this.svg.insertBefore(this.trailLayer, ghostLayer)
    } else {
      this.svg.appendChild(this.trailLayer)
    }

    if (!this.reducedMotion) {
      this.startAnimation()
    }
  }

  /**
   * Add materialization effect when ghost first appears
   */
  public materialize(ghostElement: SVGGElement, color: string) {
    if (!this.enabled || this.reducedMotion) {
      ghostElement.style.opacity = '1'
      return
    }

    ghostElement.classList.add('materialise')

    // Fade in with scale and glow
    ghostElement.style.opacity = '0'
    ghostElement.style.transform = 'scale(0.5)'
    
    requestAnimationFrame(() => {
      ghostElement.style.transition = 'opacity 0.6s ease-out, transform 0.6s ease-out'
      ghostElement.style.opacity = '1'
      ghostElement.style.transform = 'scale(1)'

      // Add glow effect temporarily
      const glow = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      const bbox = ghostElement.getBBox()
      const cx = parseFloat(ghostElement.getAttribute('data-cx') || String(bbox.x + bbox.width / 2))
      const cy = parseFloat(ghostElement.getAttribute('data-cy') || String(bbox.y + bbox.height / 2))
      
      glow.setAttribute('cx', String(cx))
      glow.setAttribute('cy', String(cy))
      glow.setAttribute('r', '50')
      glow.setAttribute('fill', color)
      glow.setAttribute('opacity', '0.4')
      glow.style.transition = 'opacity 0.6s ease-out'
      
      ghostElement.insertBefore(glow, ghostElement.firstChild)

      setTimeout(() => {
        glow.style.opacity = '0'
        setTimeout(() => glow.remove(), 600)
      }, 50)

      setTimeout(() => {
        ghostElement.classList.remove('materialise')
        ghostElement.style.transition = ''
      }, 600)
    })
  }

  /**
   * Add dissipation effect when ghost stops/leaves
   */
  public dissipate(ghostElement: SVGGElement) {
    if (!this.enabled || this.reducedMotion) {
      ghostElement.remove()
      return
    }

    ghostElement.style.transition = 'opacity 0.5s ease-in, transform 0.5s ease-in'
    ghostElement.style.opacity = '0'
    ghostElement.style.transform = 'scale(0.8)'

    setTimeout(() => {
      ghostElement.remove()
    }, 500)
  }

  /**
   * Add wispy trail elements as ghost moves
   */
  public addTrailPoint(ghostId: string, x: number, y: number, color: string) {
    if (!this.enabled || !this.trailLayer) return

    const trails = this.activeTrails.get(ghostId) || []
    
    // Keep only last 5 trail points
    if (trails.length >= 5) {
      const oldest = trails.shift()
      oldest?.remove()
    }

    // Create trail element
    const trail = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
    trail.setAttribute('cx', String(x))
    trail.setAttribute('cy', String(y))
    trail.setAttribute('rx', '20')
    trail.setAttribute('ry', '30')
    trail.setAttribute('fill', color)
    trail.setAttribute('opacity', '0.3')
    trail.setAttribute('class', 'trail')
    trail.setAttribute('data-time', String(Date.now()))

    this.trailLayer.appendChild(trail)
    trails.push(trail)
    this.activeTrails.set(ghostId, trails)
  }

  /**
   * Clear all trails for a ghost
   */
  public clearTrails(ghostId: string) {
    const trails = this.activeTrails.get(ghostId)
    if (trails) {
      trails.forEach(t => t.remove())
      this.activeTrails.delete(ghostId)
    }
  }

  private startAnimation() {
    const animate = (time: number) => {
      if (!this.enabled) return

      const dt = this.lastTime ? (time - this.lastTime) / 1000 : 0
      this.lastTime = time

      // Fade out all trails over time
      for (const trails of this.activeTrails.values()) {
        for (const trail of trails) {
          const age = Date.now() - parseFloat(trail.getAttribute('data-time') || '0')
          const opacity = Math.max(0, 0.3 - (age / 1000) * 0.3)
          trail.setAttribute('opacity', String(opacity))

          if (opacity <= 0) {
            trail.remove()
          }
        }
      }

      this.animationFrame = requestAnimationFrame(animate)
    }

    this.animationFrame = requestAnimationFrame(animate)
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled

    if (this.trailLayer) {
      this.trailLayer.style.display = enabled ? 'block' : 'none'
    }

    if (enabled && !this.reducedMotion && !this.animationFrame) {
      this.startAnimation()
    } else if (!enabled && this.animationFrame) {
      cancelAnimationFrame(this.animationFrame)
      this.animationFrame = null
    }
  }

  public dispose() {
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame)
    }
    this.trailLayer?.remove()
    this.activeTrails.clear()
  }
}
