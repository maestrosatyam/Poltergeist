/**
 * Atmosphere effects: fog, creatures, flickering lights
 * All decoration that makes the haunting rich
 * Uses HTML layers with CSS animations only - never touches SVG scene graph per frame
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
  private atmosphereContainer: HTMLDivElement | null = null
  private creatureSpawnTimer: number | null = null

  constructor(options: AtmosphereOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
    this.enabled = options.enabled

    if (this.enabled) {
      this.init()
    }
  }

  private init() {
    // Create HTML atmosphere container as a sibling to SVG, not inside it
    // This prevents any pointer-event issues
    this.atmosphereContainer = document.createElement('div')
    this.atmosphereContainer.className = 'atmosphere-layer'
    this.atmosphereContainer.style.cssText = `
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 2;
      overflow: hidden;
    `
    
    // Insert before the SVG so it's behind interactive elements
    const svg = this.container.querySelector('svg')
    if (svg && svg.parentNode) {
      svg.parentNode.insertBefore(this.atmosphereContainer, svg)
    } else {
      this.container.appendChild(this.atmosphereContainer)
    }

    this.createFog()
    this.createLights()

    if (!this.reducedMotion) {
      this.scheduleCreatures()
    }
  }

  private createFog() {
    if (!this.atmosphereContainer) return

    // Create 3 fog banks with radial gradients, animated with CSS only
    for (let i = 0; i < 3; i++) {
      const fog = document.createElement('div')
      fog.className = `fog fog-${i}`
      fog.style.cssText = `
        position: absolute;
        width: ${800 + i * 200}px;
        height: ${300 + i * 100}px;
        left: ${10 + i * 20}%;
        top: ${40 + i * 15}%;
        background: radial-gradient(ellipse at center, rgba(255, 255, 255, 0.08) 0%, rgba(255, 255, 255, 0.04) 50%, transparent 100%);
        border-radius: 50%;
        animation: fog-drift-${i % 2} ${20 + i * 10}s linear infinite;
        opacity: 0.7;
        will-change: transform;
      `
      
      this.atmosphereContainer.appendChild(fog)
    }
  }

  private createLights() {
    if (!this.atmosphereContainer) return

    // Create 8 flickering light pools positioned over candles/lanterns
    const positions = [
      { left: '25%', top: '60%' },
      { left: '40%', top: '50%' },
      { left: '56%', top: '65%' },
      { left: '34%', top: '75%' },
      { left: '53%', top: '45%' },
      { left: '69%', top: '55%' },
      { left: '47%', top: '80%' },
      { left: '31%', top: '45%' }
    ]

    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]
      const light = document.createElement('div')
      light.className = `light-pool light-pool-${i}`
      light.style.cssText = `
        position: absolute;
        width: 200px;
        height: 100px;
        left: ${pos.left};
        top: ${pos.top};
        transform: translate(-50%, -50%);
        background: radial-gradient(ellipse at center, rgba(255, 207, 138, 0.25) 0%, rgba(255, 184, 107, 0.08) 60%, transparent 100%);
        border-radius: 50%;
        animation: light-flicker ${1 + (i % 3) * 0.5}s ease-in-out infinite;
        animation-delay: ${(i * 0.3) % 2}s;
        will-change: opacity;
      `
      
      this.atmosphereContainer.appendChild(light)
    }
  }

  private scheduleCreatures() {
    const spawnCreature = () => {
      if (!this.enabled || !this.atmosphereContainer) return

      const type = Math.random() < 0.6 ? 'bat' : 'raven'
      this.createCreature(type)

      // Schedule next creature (5-15 seconds)
      const delay = 5000 + Math.random() * 10000
      this.creatureSpawnTimer = window.setTimeout(spawnCreature, delay)
    }

    // Start first creature after 2 seconds
    this.creatureSpawnTimer = window.setTimeout(spawnCreature, 2000)
  }

  private createCreature(type: 'bat' | 'raven') {
    if (!this.atmosphereContainer) return

    const creature = document.createElement('div')
    creature.className = `creature-silhouette ${type}`
    
    const startLeft = Math.random() < 0.5 ? -5 : 105
    const endLeft = startLeft === -5 ? 105 : -5
    const topPos = 15 + Math.random() * 30 // 15-45% from top
    const duration = type === 'bat' ? 8 : 12 // Bats faster, ravens slower
    
    creature.style.cssText = `
      position: absolute;
      width: ${type === 'bat' ? '20px' : '30px'};
      height: ${type === 'bat' ? '12px' : '18px'};
      left: ${startLeft}%;
      top: ${topPos}%;
      background: rgba(10, 10, 26, 0.7);
      clip-path: ${type === 'bat' 
        ? 'polygon(50% 20%, 80% 0%, 90% 40%, 70% 60%, 50% 70%, 30% 60%, 10% 40%, 20% 0%)' 
        : 'polygon(50% 0%, 80% 20%, 70% 60%, 50% 90%, 30% 60%, 20% 20%)'
      };
      will-change: left, transform;
      --start-left: ${startLeft}%;
      --end-left: ${endLeft}%;
    `
    
    // Use CSS animations set via style to avoid keyframe name collisions
    const keyframesFly = `@keyframes creature-fly-${Date.now()} {
      from { left: ${startLeft}%; }
      to { left: ${endLeft}%; }
    }`
    const keyframesFlap = `@keyframes creature-flap-${Date.now()} {
      0%, 100% { transform: scaleX(1); }
      50% { transform: scaleX(1.2); }
    }`
    
    // Inject keyframes
    const style = document.createElement('style')
    style.textContent = keyframesFly + keyframesFlap
    document.head.appendChild(style)
    
    creature.style.animation = `creature-fly-${Date.now()} ${duration}s linear forwards, creature-flap-${Date.now()} 0.3s ease-in-out infinite`
    
    this.atmosphereContainer.appendChild(creature)
    
    // Remove after animation
    setTimeout(() => {
      creature.remove()
      style.remove()
    }, duration * 1000 + 100)
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled

    if (this.atmosphereContainer) {
      this.atmosphereContainer.style.display = enabled ? 'block' : 'none'
    }

    if (!enabled && this.creatureSpawnTimer !== null) {
      clearTimeout(this.creatureSpawnTimer)
      this.creatureSpawnTimer = null
    } else if (enabled && !this.reducedMotion && this.creatureSpawnTimer === null) {
      this.scheduleCreatures()
    }
  }

  public dispose() {
    if (this.creatureSpawnTimer !== null) {
      clearTimeout(this.creatureSpawnTimer)
    }
    this.atmosphereContainer?.remove()
  }
}
