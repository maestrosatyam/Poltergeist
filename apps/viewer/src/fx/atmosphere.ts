/**
 * Atmosphere effects: fog, creatures, flickering lights
 * All decoration that makes the haunting rich
 * Uses HTML layers with CSS animations only - never touches SVG scene graph per frame
 */

export interface AtmosphereOptions {
  container: HTMLElement
  reducedMotion: boolean
  enabled: boolean
  onCreatureClick?: (type: string) => void
}

export class Atmosphere {
  private container: HTMLElement
  private reducedMotion: boolean
  private enabled: boolean
  private atmosphereContainer: HTMLDivElement | null = null
  private creatureSpawnTimer: number | null = null
  private witchTimer: number | null = null
  private onCreatureClick?: (type: string) => void

  constructor(options: AtmosphereOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
    this.enabled = options.enabled
    this.onCreatureClick = options.onCreatureClick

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

    this.createNeighbourhood()
    this.createFog()
    this.createLights()
    this.createClickableCreatures()

    if (!this.reducedMotion) {
      this.scheduleCreatures()
      this.scheduleWitch()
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

  private scheduleWitch() {
    const flyWitch = () => {
      if (!this.enabled || !this.atmosphereContainer) return
      
      const witch = this.atmosphereContainer.querySelector('.witch') as HTMLDivElement
      if (witch) {
        // Trigger witch crossing animation
        witch.style.animation = 'none'
        // Force reflow
        void witch.offsetWidth
        witch.style.animation = 'witch-fly 20s linear'
      }
      
      // Schedule next witch (every ~20 seconds)
      this.witchTimer = window.setTimeout(flyWitch, 20000)
    }
    
    // Start first witch after 3 seconds
    this.witchTimer = window.setTimeout(flyWitch, 3000)
  }

  private createNeighbourhood() {
    if (!this.atmosphereContainer) return

    // Single static backdrop layer: crooked houses, church tower, graveyard fence
    const backdrop = document.createElement('div')
    backdrop.className = 'neighbourhood-backdrop'
    backdrop.style.cssText = `
      position: absolute;
      bottom: 0;
      left: 0;
      width: 100%;
      height: 40%;
      pointer-events: none;
      z-index: 0;
    `

    // Create SVG for silhouettes
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 1600 480')
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    svg.style.cssText = 'display: block;'

    // House 1 (left)
    const house1 = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    house1.setAttribute('d', 'M 50 320 L 150 220 L 250 320 L 250 460 L 50 460 Z')
    house1.setAttribute('fill', '#0a0814')
    house1.setAttribute('opacity', '0.7')
    svg.appendChild(house1)

    // House 1 windows (flickering)
    for (let i = 0; i < 3; i++) {
      const window1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      window1.setAttribute('x', String(80 + i * 50))
      window1.setAttribute('y', '360')
      window1.setAttribute('width', '20')
      window1.setAttribute('height', '30')
      window1.setAttribute('fill', '#ffb866')
      window1.setAttribute('opacity', '0.8')
      window1.classList.add('flickering-window')
      window1.style.animationDelay = `${i * 0.7}s`
      svg.appendChild(window1)
    }

    // House 2 (right, taller)
    const house2 = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    house2.setAttribute('d', 'M 1350 280 L 1430 200 L 1510 280 L 1510 460 L 1350 460 Z')
    house2.setAttribute('fill', '#0a0814')
    house2.setAttribute('opacity', '0.7')
    svg.appendChild(house2)

    // House 2 windows
    for (let i = 0; i < 2; i++) {
      const window2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      window2.setAttribute('x', String(1370 + i * 50))
      window2.setAttribute('y', String(320 + i * 50))
      window2.setAttribute('width', '20')
      window2.setAttribute('height', '30')
      window2.setAttribute('fill', '#ffb866')
      window2.setAttribute('opacity', '0.8')
      window2.classList.add('flickering-window')
      window2.style.animationDelay = `${(i + 2) * 0.7}s`
      svg.appendChild(window2)
    }

    // Church tower (center-right)
    const tower = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    tower.setAttribute('d', 'M 900 150 L 920 120 L 940 150 L 940 460 L 900 460 Z')
    tower.setAttribute('fill', '#0a0814')
    tower.setAttribute('opacity', '0.75')
    svg.appendChild(tower)

    // Graveyard fence (center-left)
    for (let i = 0; i < 15; i++) {
      const post = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      post.setAttribute('x', String(300 + i * 25))
      post.setAttribute('y', '400')
      post.setAttribute('width', '3')
      post.setAttribute('height', '60')
      post.setAttribute('fill', '#0a0814')
      post.setAttribute('opacity', '0.6')
      svg.appendChild(post)
      
      // Post cap
      const cap = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      cap.setAttribute('cx', String(301.5 + i * 25))
      cap.setAttribute('cy', '400')
      cap.setAttribute('r', '4')
      cap.setAttribute('fill', '#0a0814')
      cap.setAttribute('opacity', '0.6')
      svg.appendChild(cap)
    }

    backdrop.appendChild(svg)
    this.atmosphereContainer.appendChild(backdrop)
  }

  private createClickableCreatures() {
    if (!this.atmosphereContainer) return

    // Witch on broom (crosses moon regularly)
    const witch = document.createElement('div')
    witch.className = 'witch'
    witch.style.cssText = `
      position: absolute;
      width: 60px;
      height: 60px;
      left: -100px;
      top: 15%;
      pointer-events: auto;
      cursor: pointer;
      z-index: 5;
      will-change: left;
    `
    witch.innerHTML = `
      <svg viewBox="0 0 60 60" width="60" height="60">
        <!-- Witch silhouette -->
        <path d="M 25 20 L 28 10 L 30 20 L 35 15 L 32 25 Q 35 30 30 35 L 25 50 L 20 35 Q 15 30 18 25 L 15 15 Z" fill="#1a1428" opacity="0.9"/>
        <!-- Broom -->
        <line x1="30" y1="45" x2="50" y2="55" stroke="#3a2820" stroke-width="2"/>
        <path d="M 48 52 L 52 54 L 54 56 L 50 58 L 46 56 Z" fill="#5a4830" opacity="0.8"/>
      </svg>
    `
    witch.addEventListener('click', (e) => {
      e.stopPropagation()
      witch.classList.add('witch-react')
      setTimeout(() => witch.classList.remove('witch-react'), 1000)
      this.onCreatureClick?.('witch')
    })
    this.atmosphereContainer.appendChild(witch)

    // Bubbling cauldron (at the Foyer - center-ish)
    const cauldron = document.createElement('div')
    cauldron.className = 'cauldron'
    cauldron.style.cssText = `
      position: absolute;
      width: 50px;
      height: 50px;
      left: 48%;
      top: 65%;
      pointer-events: auto;
      cursor: pointer;
      z-index: 3;
    `
    cauldron.innerHTML = `
      <svg viewBox="0 0 50 50" width="50" height="50">
        <!-- Cauldron pot -->
        <path d="M 10 20 Q 8 25 10 35 L 15 45 L 35 45 L 40 35 Q 42 25 40 20 Z" fill="#2a2832" opacity="0.9"/>
        <ellipse cx="25" cy="20" rx="15" ry="4" fill="#1a1824"/>
        <!-- Bubbles (CSS animated) -->
        <circle class="bubble bubble-1" cx="20" cy="30" r="2" fill="#7cff9b" opacity="0.6"/>
        <circle class="bubble bubble-2" cx="28" cy="32" r="2.5" fill="#7cff9b" opacity="0.6"/>
        <circle class="bubble bubble-3" cx="25" cy="28" r="1.5" fill="#7cff9b" opacity="0.6"/>
        <!-- Steam puff -->
        <ellipse class="steam-puff" cx="25" cy="10" rx="8" ry="4" fill="#7cff9b" opacity="0.3"/>
      </svg>
    `
    cauldron.addEventListener('click', (e) => {
      e.stopPropagation()
      cauldron.classList.add('cauldron-react')
      setTimeout(() => cauldron.classList.remove('cauldron-react'), 1000)
      this.onCreatureClick?.('cauldron')
    })
    this.atmosphereContainer.appendChild(cauldron)

    // Skeleton (leaning in a room, rattles on ward blocks)
    const skeleton = document.createElement('div')
    skeleton.className = 'skeleton'
    skeleton.style.cssText = `
      position: absolute;
      width: 40px;
      height: 60px;
      left: 70%;
      top: 55%;
      pointer-events: auto;
      cursor: pointer;
      z-index: 3;
    `
    skeleton.innerHTML = `
      <svg viewBox="0 0 40 60" width="40" height="60">
        <!-- Skeleton silhouette -->
        <circle cx="20" cy="10" r="8" fill="#e8e4d8" opacity="0.9"/>
        <rect x="17" y="18" width="6" height="20" fill="#e8e4d8" opacity="0.9"/>
        <rect x="17" y="38" width="6" height="12" fill="#e8e4d8" opacity="0.9"/>
        <rect x="12" y="22" width="8" height="3" fill="#e8e4d8" opacity="0.9"/>
        <rect x="20" y="22" width="8" height="3" fill="#e8e4d8" opacity="0.9"/>
        <rect x="14" y="50" width="5" height="8" fill="#e8e4d8" opacity="0.9"/>
        <rect x="21" y="50" width="5" height="8" fill="#e8e4d8" opacity="0.9"/>
      </svg>
    `
    skeleton.addEventListener('click', (e) => {
      e.stopPropagation()
      skeleton.classList.add('skeleton-react')
      setTimeout(() => skeleton.classList.remove('skeleton-react'), 1000)
      this.onCreatureClick?.('skeleton')
    })
    this.atmosphereContainer.appendChild(skeleton)

    // Bat flock (3 bats flapping across regularly)
    for (let i = 0; i < 3; i++) {
      const bat = document.createElement('div')
      bat.className = 'bat'
      bat.style.cssText = `
        position: absolute;
        width: 20px;
        height: 12px;
        left: ${10 + i * 5}%;
        top: ${20 + i * 8}%;
        pointer-events: auto;
        cursor: pointer;
        z-index: 4;
        animation: bat-fly-${i} ${8 + i * 2}s linear infinite;
        animation-delay: ${i * 2}s;
      `
      bat.innerHTML = `
        <svg viewBox="0 0 20 12" width="20" height="12">
          <path d="M 10 2 L 15 0 L 18 5 L 14 8 L 10 9 L 6 8 L 2 5 L 5 0 Z" fill="#1a1428" opacity="0.85" class="bat-wings"/>
        </svg>
      `
      bat.addEventListener('click', (e) => {
        e.stopPropagation()
        bat.classList.add('bat-react')
        setTimeout(() => bat.classList.remove('bat-react'), 1000)
        this.onCreatureClick?.('bat')
      })
      this.atmosphereContainer.appendChild(bat)
    }
  }

  public rattleSkeleton() {
    if (!this.atmosphereContainer) return
    const skeleton = this.atmosphereContainer.querySelector('.skeleton')
    if (skeleton) {
      skeleton.classList.add('skeleton-rattle')
      setTimeout(() => skeleton.classList.remove('skeleton-rattle'), 500)
    }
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

    if (!enabled) {
      if (this.creatureSpawnTimer !== null) {
        clearTimeout(this.creatureSpawnTimer)
        this.creatureSpawnTimer = null
      }
      if (this.witchTimer !== null) {
        clearTimeout(this.witchTimer)
        this.witchTimer = null
      }
    } else if (enabled && !this.reducedMotion) {
      if (this.creatureSpawnTimer === null) {
        this.scheduleCreatures()
      }
      if (this.witchTimer === null) {
        this.scheduleWitch()
      }
    }
  }

  public dispose() {
    if (this.creatureSpawnTimer !== null) {
      clearTimeout(this.creatureSpawnTimer)
    }
    if (this.witchTimer !== null) {
      clearTimeout(this.witchTimer)
    }
    this.atmosphereContainer?.remove()
  }
}
