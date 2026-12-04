/**
 * Atmosphere effects: fog, clouds, creatures, flickering lights
 * All decoration that makes the haunting rich
 */

export interface AtmosphereOptions {
  container: HTMLElement
  reducedMotion: boolean
  enabled: boolean
}

export class Atmosphere {
  private container: HTMLElement
  private reducedMotion: boolean
  private enabled: boolean
  private svg: SVGSVGElement | null = null
  private fogLayer: SVGGElement | null = null
  private creatureLayer: SVGGElement | null = null
  private lightLayer: SVGGElement | null = null
  private animationFrame: number | null = null
  private fogElements: SVGElement[] = []
  private creatures: Array<{ element: SVGElement; path: { x: number; y: number }[]; index: number; speed: number }> = []
  private lights: SVGElement[] = []
  private lastTime = 0

  constructor(options: AtmosphereOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
    this.enabled = options.enabled

    if (this.enabled) {
      this.init()
    }
  }

  private init() {
    // Find the SVG element in the container
    this.svg = this.container.querySelector('svg')
    if (!this.svg) return

    // Create atmosphere layers
    this.fogLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    this.fogLayer.setAttribute('id', 'atmosphere-fog')
    this.fogLayer.style.pointerEvents = 'none'
    this.svg.appendChild(this.fogLayer)

    this.creatureLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    this.creatureLayer.setAttribute('id', 'atmosphere-creatures')
    this.creatureLayer.style.pointerEvents = 'none'
    this.svg.appendChild(this.creatureLayer)

    this.lightLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    this.lightLayer.setAttribute('id', 'atmosphere-lights')
    this.lightLayer.style.pointerEvents = 'none'
    // Insert light layer early so lights appear behind rooms
    const backgroundLayer = this.svg.querySelector('#layer-ground')
    if (backgroundLayer && backgroundLayer.nextSibling) {
      this.svg.insertBefore(this.lightLayer, backgroundLayer.nextSibling)
    } else {
      this.svg.appendChild(this.lightLayer)
    }

    this.createFog()
    this.createLights()
    this.createClouds()

    if (!this.reducedMotion) {
      this.startAnimation()
      this.scheduleCreatures()
    }
  }

  private createFog() {
    if (!this.fogLayer) return

    // Create defs for fog gradients if not exists
    let defs = this.svg!.querySelector('defs')
    if (!defs) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs')
      this.svg!.insertBefore(defs, this.svg!.firstChild)
    }

    // Fog gradient (subtle white mist)
    const fogGradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient')
    fogGradient.setAttribute('id', 'fog-layer-gradient')
    fogGradient.setAttribute('x1', '0')
    fogGradient.setAttribute('y1', '0')
    fogGradient.setAttribute('x2', '1')
    fogGradient.setAttribute('y2', '0')
    fogGradient.innerHTML = `
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
      <stop offset="30%" stop-color="#ffffff" stop-opacity="0.08" />
      <stop offset="70%" stop-color="#ffffff" stop-opacity="0.08" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
    `
    defs.appendChild(fogGradient)

    // Create 3 fog layers at different heights and speeds
    for (let i = 0; i < 3; i++) {
      const fog = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
      fog.setAttribute('cx', String(800 + i * 200))
      fog.setAttribute('cy', String(600 + i * 100))
      fog.setAttribute('rx', String(500 + i * 100))
      fog.setAttribute('ry', String(150 + i * 50))
      fog.setAttribute('fill', 'url(#fog-layer-gradient)')
      fog.setAttribute('class', `fog-layer fog-${i}`)
      fog.setAttribute('data-speed', String(0.5 + i * 0.3))
      fog.setAttribute('data-direction', i % 2 === 0 ? '1' : '-1')

      if (this.reducedMotion) {
        fog.setAttribute('opacity', '0.6')
      }

      this.fogLayer.appendChild(fog)
      this.fogElements.push(fog)
    }
  }

  private createClouds() {
    if (!this.svg) return

    // Find or create background layer
    let bgLayer = this.svg.querySelector('#layer-background') as SVGGElement
    if (!bgLayer) return

    // Add drifting clouds past the moon
    for (let i = 0; i < 3; i++) {
      const cloud = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      cloud.setAttribute('class', 'cloud')
      cloud.setAttribute('data-speed', String(1 + i * 0.5))

      // Cloud shape (3 circles for wisps)
      const x = 300 + i * 400
      const y = 150 + i * 80

      for (let j = 0; j < 3; j++) {
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        circle.setAttribute('cx', String(x + j * 30))
        circle.setAttribute('cy', String(y + (j === 1 ? -10 : 0)))
        circle.setAttribute('r', String(25 + (j === 1 ? 10 : 0)))
        circle.setAttribute('fill', '#1a1b2e')
        circle.setAttribute('opacity', '0.4')
        cloud.appendChild(circle)
      }

      bgLayer.appendChild(cloud)
      this.fogElements.push(cloud)
    }
  }

  private createLights() {
    if (!this.lightLayer) return

    // Create flickering candle/lantern light pools on the floor
    // Position them in a scattered pattern across the scene
    const positions = [
      { x: 400, y: 700 },
      { x: 650, y: 600 },
      { x: 900, y: 750 },
      { x: 550, y: 850 },
      { x: 850, y: 550 },
      { x: 1100, y: 650 },
      { x: 750, y: 900 },
      { x: 500, y: 550 }
    ]

    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]
      
      // Light pool (radial gradient)
      const lightId = `light-pool-${i}`
      let defs = this.svg!.querySelector('defs')
      if (!defs) {
        defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs')
        this.svg!.insertBefore(defs, this.svg!.firstChild)
      }

      const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'radialGradient')
      gradient.setAttribute('id', lightId)
      gradient.innerHTML = `
        <stop offset="0%" stop-color="#ffcf8a" stop-opacity="0.25" />
        <stop offset="60%" stop-color="#ffb86b" stop-opacity="0.08" />
        <stop offset="100%" stop-color="transparent" />
      `
      defs.appendChild(gradient)

      const light = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse')
      light.setAttribute('cx', String(pos.x))
      light.setAttribute('cy', String(pos.y))
      light.setAttribute('rx', '100')
      light.setAttribute('ry', '50')
      light.setAttribute('fill', `url(#${lightId})`)
      light.setAttribute('class', 'light-pool')
      light.setAttribute('data-phase', String(Math.random() * Math.PI * 2))

      this.lightLayer.appendChild(light)
      this.lights.push(light)
    }
  }

  private scheduleCreatures() {
    // Schedule random creature fly-bys
    const spawnCreature = () => {
      if (!this.enabled) return

      const type = Math.random() < 0.6 ? 'bat' : 'raven'
      this.createCreature(type)

      // Schedule next creature (5-15 seconds)
      const delay = 5000 + Math.random() * 10000
      setTimeout(spawnCreature, delay)
    }

    // Start first creature after 2 seconds
    setTimeout(spawnCreature, 2000)
  }

  private createCreature(type: 'bat' | 'raven') {
    if (!this.creatureLayer) return

    const creature = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    creature.setAttribute('class', type)

    // Simple silhouette shape
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    
    if (type === 'bat') {
      // Bat shape (small, erratic)
      path.setAttribute('d', 'M0,-2 Q2,-4 4,-2 L3,0 Q2,1 0,0 Q-2,1 -3,0 L-4,-2 Q-2,-4 0,-2 Z')
      path.setAttribute('fill', '#1a1a2a')
      path.setAttribute('opacity', '0.6')
    } else {
      // Raven shape (larger, smoother)
      path.setAttribute('d', 'M0,-3 Q3,-5 6,-3 L5,-1 Q3,0 0,-1 Q-3,0 -5,-1 L-6,-3 Q-3,-5 0,-3 Z M0,-1 L0,2')
      path.setAttribute('fill', '#0a0a1a')
      path.setAttribute('opacity', '0.7')
    }

    creature.appendChild(path)
    this.creatureLayer.appendChild(creature)

    // Create flight path (arc across the sky)
    const startX = Math.random() < 0.5 ? -50 : 1650
    const endX = startX < 100 ? 1650 : -50
    const arcY = 200 + Math.random() * 300
    const controlY = arcY - 100 - Math.random() * 100

    const flightPath: Array<{ x: number; y: number }> = []
    const steps = 50
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      // Quadratic bezier curve
      const x = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * ((startX + endX) / 2) + t * t * endX
      const y = (1 - t) * (1 - t) * arcY + 2 * (1 - t) * t * controlY + t * t * arcY
      flightPath.push({ x, y })
    }

    this.creatures.push({
      element: creature,
      path: flightPath,
      index: 0,
      speed: type === 'bat' ? 1.5 : 1.0
    })
  }

  private startAnimation() {
    const animate = (time: number) => {
      if (!this.enabled) return

      const dt = this.lastTime ? (time - this.lastTime) / 1000 : 0
      this.lastTime = time

      // Animate fog drift
      for (const fog of this.fogElements) {
        if (fog.classList.contains('cloud')) {
          const speed = parseFloat(fog.getAttribute('data-speed') || '1')
          const currentX = parseFloat(fog.getAttribute('transform')?.match(/translate\(([-\d.]+)/)?.[1] || '0')
          const newX = currentX + speed * dt * 10
          
          // Wrap around
          if (newX > 1700) {
            fog.setAttribute('transform', `translate(-200, 0)`)
          } else {
            fog.setAttribute('transform', `translate(${newX}, 0)`)
          }
        } else if (fog.classList.contains('fog-layer')) {
          const speed = parseFloat(fog.getAttribute('data-speed') || '0.5')
          const direction = parseFloat(fog.getAttribute('data-direction') || '1')
          const currentCx = parseFloat(fog.getAttribute('cx') || '0')
          const newCx = currentCx + direction * speed * dt * 20
          
          // Wrap around
          if (newCx > 1700) {
            fog.setAttribute('cx', '-100')
          } else if (newCx < -100) {
            fog.setAttribute('cx', '1700')
          } else {
            fog.setAttribute('cx', String(newCx))
          }
        }
      }

      // Animate creature flight
      this.creatures = this.creatures.filter(c => {
        c.index += c.speed
        const pathIndex = Math.floor(c.index)
        
        if (pathIndex >= c.path.length) {
          c.element.remove()
          return false
        }

        const pos = c.path[pathIndex]
        c.element.setAttribute('transform', `translate(${pos.x}, ${pos.y})`)
        
        // Wing flap animation (scale)
        const flapPhase = (time / 100) % 1
        const flapScale = 1 + Math.sin(flapPhase * Math.PI * 2) * 0.2
        c.element.setAttribute('transform', `translate(${pos.x}, ${pos.y}) scale(${flapScale}, 1)`)
        
        return true
      })

      // Animate light flicker (subtle opacity changes)
      for (const light of this.lights) {
        const phase = parseFloat(light.getAttribute('data-phase') || '0')
        const newPhase = phase + dt * 2
        light.setAttribute('data-phase', String(newPhase))
        
        // Flicker between 0.7 and 1.0 opacity
        const flicker = 0.85 + Math.sin(newPhase) * 0.15
        light.setAttribute('opacity', String(flicker))
      }

      this.animationFrame = requestAnimationFrame(animate)
    }

    this.animationFrame = requestAnimationFrame(animate)
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled

    if (this.fogLayer) {
      this.fogLayer.style.display = enabled ? 'block' : 'none'
    }
    if (this.creatureLayer) {
      this.creatureLayer.style.display = enabled ? 'block' : 'none'
    }
    if (this.lightLayer) {
      this.lightLayer.style.display = enabled ? 'block' : 'none'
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
    this.fogLayer?.remove()
    this.creatureLayer?.remove()
    this.lightLayer?.remove()
  }
}
