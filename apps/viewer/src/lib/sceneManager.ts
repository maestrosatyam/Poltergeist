import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { SceneState, Room } from '../types'

export interface SceneOptions {
  container: HTMLElement
  reducedMotion: boolean
  wardManifest?: { id: string; name: string; paths: string[] }[]
  onModelLoaded?: () => void
  onModelFailed?: () => void
}

type QualityLevel = 'full' | 'no-bloom' | 'no-shadows' | 'low'

export class SceneManager {
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private labelRenderer: CSS2DRenderer
  private controls: OrbitControls
  private composer: EffectComposer
  private renderPass: RenderPass
  private bloomPass: UnrealBloomPass | null = null
  private loader: GLTFLoader
  
  private rooms: Map<string, THREE.Group> = new Map()
  private roomData: Map<string, Room> = new Map()
  private ghosts: Map<string, THREE.Group> = new Map()
  private ghostLights: Map<string, THREE.PointLight> = new Map()
  private wards: Map<string, THREE.Mesh> = new Map()
  private props: Map<string, THREE.Group> = new Map()
  private labels: Map<string, CSS2DObject> = new Map()
  private roomLabels: Map<string, CSS2DObject> = new Map()
  private modelCache: Map<string, THREE.Group> = new Map()
  
  private animationFrame: number | null = null
  private container: HTMLElement
  private reducedMotion: boolean
  private timer = new THREE.Timer()
  private onModelLoaded: () => void
  private onModelFailed: () => void
  private roomBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null
  private wardManifest: Map<string, string> = new Map()
  private roomPriorities: Map<string, number> = new Map()
  
  // Performance monitoring
  private qualityLevel: QualityLevel = 'full'
  private fpsHistory: number[] = []
  private lastFrameTime = 0
  private frameCounter = 0
  private qualityAdaptTimer = 0
  
  // Lighting budget
  private activeLights: THREE.Light[] = []
  private maxLights = 8
  private moonLight: THREE.DirectionalLight | null = null

  constructor(options: SceneOptions) {
    this.container = options.container
    this.reducedMotion = options.reducedMotion
    this.onModelLoaded = options.onModelLoaded || (() => {})
    this.onModelFailed = options.onModelFailed || (() => {})

    if (options.wardManifest) {
      for (const ward of options.wardManifest) {
        this.wardManifest.set(ward.id, ward.name)
      }
    }

    // Scene setup
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x0a0b15)
    this.scene.fog = new THREE.FogExp2(0x0a0b15, 0.012)

    // Camera setup
    this.camera = new THREE.PerspectiveCamera(
      50,
      this.container.clientWidth / this.container.clientHeight,
      0.1,
      1000
    )
    this.camera.position.set(60, 80, 60)
    this.camera.lookAt(0, 0, 0)

    // Renderer setup with conservative pixel ratio
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.8
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.container.appendChild(this.renderer.domElement)

    // CSS2D Label renderer
    this.labelRenderer = new CSS2DRenderer()
    this.labelRenderer.setSize(this.container.clientWidth, this.container.clientHeight)
    this.labelRenderer.domElement.style.position = 'absolute'
    this.labelRenderer.domElement.style.top = '0'
    this.labelRenderer.domElement.style.pointerEvents = 'none'
    this.container.appendChild(this.labelRenderer.domElement)

    // Controls setup
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.minDistance = 20
    this.controls.maxDistance = 200
    this.controls.maxPolarAngle = Math.PI / 2.1
    this.controls.minPolarAngle = Math.PI / 6
    this.controls.target.set(0, 0, 0)

    // Post-processing
    this.composer = new EffectComposer(this.renderer)
    this.renderPass = new RenderPass(this.scene, this.camera)
    this.composer.addPass(this.renderPass)

    // Bloom at half resolution
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.floor(this.container.clientWidth / 2),
        Math.floor(this.container.clientHeight / 2)
      ),
      0.3,
      0.4,
      0.88
    )
    this.composer.addPass(this.bloomPass)

    // Loader
    this.loader = new GLTFLoader()

    // Lighting
    this.setupLighting()

    // Ground
    this.createGround()

    // Handle resize
    window.addEventListener('resize', this.handleResize)

    // Start animation loop
    this.animate()
  }

  private setupLighting(): void {
    // Large soft moon (no light, just decoration)
    const moonGeometry = new THREE.CircleGeometry(15, 32)
    const moonMaterial = new THREE.MeshBasicMaterial({
      color: 0xf0e68c,
      transparent: true,
      opacity: 0.9,
    })
    const moon = new THREE.Mesh(moonGeometry, moonMaterial)
    moon.position.set(-60, 50, -40)
    moon.lookAt(0, 0, 0)
    this.scene.add(moon)

    // Moon glow
    const glowGeometry = new THREE.CircleGeometry(20, 32)
    const glowMaterial = new THREE.MeshBasicMaterial({
      color: 0xf0e68c,
      transparent: true,
      opacity: 0.2,
    })
    const glow = new THREE.Mesh(glowGeometry, glowMaterial)
    glow.position.copy(moon.position)
    glow.lookAt(0, 0, 0)
    this.scene.add(glow)

    // Faint stars
    const starsGeometry = new THREE.BufferGeometry()
    const starPositions = []
    for (let i = 0; i < 300; i++) {
      const theta = Math.random() * Math.PI * 2
      const phi = Math.random() * Math.PI / 2.5
      const radius = 100 + Math.random() * 50
      starPositions.push(
        Math.sin(phi) * Math.cos(theta) * radius,
        Math.cos(phi) * radius,
        Math.sin(phi) * Math.sin(theta) * radius
      )
    }
    starsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3))
    const starsMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.3,
      transparent: true,
      opacity: 0.6,
    })
    const stars = new THREE.Points(starsGeometry, starsMaterial)
    this.scene.add(stars)

    // ONLY the moonlight casts shadows - 1024 shadow map
    this.moonLight = new THREE.DirectionalLight(0xa0b0cc, 2.0)
    this.moonLight.position.set(-60, 50, -40)
    this.moonLight.castShadow = true
    this.moonLight.shadow.camera.left = -60
    this.moonLight.shadow.camera.right = 60
    this.moonLight.shadow.camera.top = 60
    this.moonLight.shadow.camera.bottom = -60
    this.moonLight.shadow.mapSize.width = 1024
    this.moonLight.shadow.mapSize.height = 1024
    this.moonLight.shadow.bias = -0.0001
    this.scene.add(this.moonLight)
    this.activeLights.push(this.moonLight)

    // Ambient to keep scene visible
    const ambient = new THREE.AmbientLight(0x404555, 1.8)
    this.scene.add(ambient)
    this.activeLights.push(ambient)

    // Soft hemisphere for fill
    const hemiLight = new THREE.HemisphereLight(0x5a6070, 0x2a2d3a, 1.4)
    this.scene.add(hemiLight)
    this.activeLights.push(hemiLight)

    // We now have 3 lights. Leaves room for up to 5 ghost lights.
  }

  private createGround(): void {
    const geometry = new THREE.CircleGeometry(50, 64)
    const material = new THREE.MeshStandardMaterial({
      color: 0x0d1a0d,
      roughness: 0.95,
      metalness: 0.0,
    })
    const ground = new THREE.Mesh(geometry, material)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    ground.name = 'ground'
    this.scene.add(ground)
  }

  private async createGardenBorder(): Promise<void> {
    if (!this.roomBounds) return

    const centerX = (this.roomBounds.minX + this.roomBounds.maxX) / 2
    const centerZ = (this.roomBounds.minZ + this.roomBounds.maxZ) / 2
    const sizeX = this.roomBounds.maxX - this.roomBounds.minX
    const sizeZ = this.roomBounds.maxZ - this.roomBounds.minZ
    const radius = Math.max(sizeX, sizeZ) * 0.7

    // Update ground size
    const ground = this.scene.getObjectByName('ground') as THREE.Mesh
    if (ground) {
      ground.geometry.dispose()
      ground.geometry = new THREE.CircleGeometry(radius * 1.3, 64)
      ground.position.set(centerX, 0, centerZ)
    }

    // Place garden decorations in a ring (no lights, just decorative)
    const gardenModels = [
      'pine-crooked.glb',
      'pumpkin-carved.glb',
      'lightpost-single.glb',
      'gravestone-round.glb',
      'gravestone-cross.glb',
    ]

    const decorCount = 16
    for (let i = 0; i < decorCount; i++) {
      const angle = (i / decorCount) * Math.PI * 2
      const posX = centerX + Math.cos(angle) * radius
      const posZ = centerZ + Math.sin(angle) * radius
      
      const modelName = gardenModels[i % gardenModels.length]
      try {
        const model = await this.loadModel(modelName)
        model.position.set(posX, 0, posZ)
        model.rotation.y = Math.random() * Math.PI * 2
        model.scale.setScalar(0.8)
        model.castShadow = true
        model.traverse(child => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true
            child.receiveShadow = true
          }
        })
        this.scene.add(model)
      } catch (err) {
        // Skip failed models
      }
    }
  }

  private handleResize = (): void => {
    const width = this.container.clientWidth
    const height = this.container.clientHeight

    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()

    this.renderer.setSize(width, height)
    this.composer.setSize(width, height)
    
    if (this.bloomPass) {
      this.bloomPass.setSize(Math.floor(width / 2), Math.floor(height / 2))
    }
  }

  private measureFPS(): void {
    const now = performance.now()
    if (this.lastFrameTime > 0) {
      const delta = now - this.lastFrameTime
      const fps = 1000 / delta
      this.fpsHistory.push(fps)
      if (this.fpsHistory.length > 60) {
        this.fpsHistory.shift()
      }
    }
    this.lastFrameTime = now
    this.frameCounter++
  }

  private adaptQuality(): void {
    // Check every 2 seconds
    if (this.frameCounter < 120) return
    
    if (this.fpsHistory.length < 30) return
    
    const avgFPS = this.fpsHistory.reduce((a, b) => a + b, 0) / this.fpsHistory.length
    
    if (avgFPS < 30 && this.qualityLevel === 'full') {
      // Drop bloom first
      this.qualityLevel = 'no-bloom'
      if (this.bloomPass) {
        this.bloomPass.enabled = false
      }
      console.log('[Poltergeist] Low FPS detected, disabling bloom')
    } else if (avgFPS < 20 && this.qualityLevel === 'no-bloom') {
      // Drop shadows next
      this.qualityLevel = 'no-shadows'
      this.renderer.shadowMap.enabled = false
      if (this.moonLight) {
        this.moonLight.castShadow = false
      }
      console.log('[Poltergeist] Very low FPS, disabling shadows')
    } else if (avgFPS < 15 && this.qualityLevel === 'no-shadows') {
      // Drop pixel ratio to 1
      this.qualityLevel = 'low'
      this.renderer.setPixelRatio(1)
      console.log('[Poltergeist] Critical FPS, reducing pixel ratio')
    }
    
    this.frameCounter = 0
    this.fpsHistory = []
  }

  private animate = (): void => {
    this.animationFrame = requestAnimationFrame(this.animate)

    this.measureFPS()
    this.adaptQuality()

    this.timer.update()
    const delta = this.timer.getDelta()

    this.controls.update()

    // Ghost bobbing animation
    if (!this.reducedMotion) {
      const time = this.timer.getElapsed()
      for (const ghost of this.ghosts.values()) {
        if (ghost.userData.bob) {
          const bobData = ghost.userData.bob
          ghost.position.y += Math.sin(time * 2 + bobData.phase) * 0.002
        }
      }
    }

    // De-collide room labels every frame
    this.deCollideLabels()

    // Render
    this.composer.render()
    this.labelRenderer.render(this.scene, this.camera)
    
    if ((window as any).__POLTERGEIST_DEBUG_RENDER) {
      this.renderer.render(this.scene, this.camera)
    }
  }

  private deCollideLabels(): void {
    interface LabelInfo {
      label: CSS2DObject
      element: HTMLElement
      roomName: string
      priority: number
      baseY: number
      rect: { x: number; y: number; width: number; height: number }
    }

    const labels: LabelInfo[] = []
    const containerRect = this.container.getBoundingClientRect()
    const padding = 4 // Minimum spacing between labels
    
    for (const [roomName, label] of this.roomLabels) {
      const element = label.element as HTMLElement
      if (!element.offsetParent) continue

      // Get element bounding box
      const rect = element.getBoundingClientRect()
      
      // Skip if rect is invalid
      if (rect.width === 0 || rect.height === 0) continue
      
      labels.push({
        label,
        element,
        roomName,
        priority: this.roomPriorities.get(roomName) || 0,
        baseY: label.userData.baseY || 3.5,
        rect: {
          x: rect.left - containerRect.left - padding,
          y: rect.top - containerRect.top - padding,
          width: rect.width + padding * 2,
          height: rect.height + padding * 2
        }
      })
    }

    // Sort by priority (touched files first, then alphabetically)
    labels.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority
      return a.roomName.localeCompare(b.roomName)
    })

    // Greedy placement with vertical offsets
    const placed: LabelInfo[] = []
    
    for (const current of labels) {
      let offsetY = 0
      let maxIterations = 15
      let collided = true

      while (collided && maxIterations > 0) {
        collided = false
        const testRect = {
          x: current.rect.x,
          y: current.rect.y + offsetY,
          width: current.rect.width,
          height: current.rect.height
        }

        for (const other of placed) {
          if (this.rectsIntersect(testRect, other.rect)) {
            collided = true
            offsetY -= 28 // Move up (larger offset for better spacing)
            break
          }
        }

        maxIterations--
      }

      // If we couldn't find a non-colliding position, hide the label
      if (collided || maxIterations === 0) {
        current.element.style.opacity = '0'
        current.element.style.pointerEvents = 'none'
        current.element.setAttribute('aria-hidden', 'true')
      } else {
        current.element.style.opacity = '1'
        current.element.style.pointerEvents = 'auto'
        current.element.removeAttribute('aria-hidden')
        
        // Store the offset rect for collision checking
        current.rect.y += offsetY
        placed.push(current)
        
        // Update 3D position to match screen offset
        if (offsetY !== 0) {
          const offsetWorld = offsetY * 0.08 // Slightly larger world offset
          current.label.position.y = current.baseY - offsetWorld
        } else {
          current.label.position.y = current.baseY
        }
      }
    }
  }

  private rectsIntersect(
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number }
  ): boolean {
    return !(a.x + a.width < b.x || b.x + b.width < a.x || a.y + a.height < b.y || b.y + b.height < a.y)
  }

  async loadModel(path: string): Promise<THREE.Group> {
    if (this.modelCache.has(path)) {
      return this.modelCache.get(path)!.clone()
    }

    try {
      const fullPath = `/assets/kenney/graveyard/${path}`
      const gltf = await this.loader.loadAsync(fullPath)
      this.modelCache.set(path, gltf.scene)
      this.onModelLoaded()
      return gltf.scene.clone()
    } catch (err) {
      console.warn(`Failed to load model ${path}, using fallback`, err)
      this.onModelFailed()
      return this.createFallbackGeometry(path)
    }
  }

  private createFallbackGeometry(path: string): THREE.Group {
    const group = new THREE.Group()
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const material = new THREE.MeshStandardMaterial({ color: 0x666666 })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    return group
  }

  async createRoom(room: Room): Promise<void> {
    const group = new THREE.Group()
    group.name = room.name
    
    // Store room data for later use
    this.roomData.set(room.name, room)

    this.updateRoomBounds(room)

    // Create floor with emissive glow instead of real-time lights
    const roomHash = room.name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0)
    const hue = (roomHash % 360) / 360
    const floorColor = new THREE.Color().setHSL(hue, 0.18, 0.11)
    
    const floorGeometry = new THREE.PlaneGeometry(room.bounds.width, room.bounds.height)
    const floorMaterial = new THREE.MeshStandardMaterial({
      color: floorColor,
      roughness: 0.85,
      metalness: 0.0,
      emissive: new THREE.Color().setHSL(hue, 0.3, 0.05), // Subtle emissive glow
      emissiveIntensity: 0.3,
    })
    const floor = new THREE.Mesh(floorGeometry, floorMaterial)
    floor.rotation.x = -Math.PI / 2
    floor.position.set(
      room.bounds.x + room.bounds.width / 2,
      0.01,
      room.bounds.z + room.bounds.height / 2
    )
    floor.receiveShadow = true
    group.add(floor)

    // Create walls
    await this.createWalls(group, room)

    // Create props
    await this.createRoomProps(group, room)

    // Create room label
    this.createRoomLabel(room, group)

    // No per-room lights anymore! Ghosts will add lights when present.

    group.position.set(0, 0, 0)
    this.scene.add(group)
    this.rooms.set(room.name, group)
  }

  private updateRoomBounds(room: Room): void {
    const { x, z, width, height } = room.bounds
    
    if (!this.roomBounds) {
      this.roomBounds = {
        minX: x,
        maxX: x + width,
        minZ: z,
        maxZ: z + height
      }
    } else {
      this.roomBounds.minX = Math.min(this.roomBounds.minX, x)
      this.roomBounds.maxX = Math.max(this.roomBounds.maxX, x + width)
      this.roomBounds.minZ = Math.min(this.roomBounds.minZ, z)
      this.roomBounds.maxZ = Math.max(this.roomBounds.maxZ, z + height)
    }

    if (this.roomBounds) {
      const centerX = (this.roomBounds.minX + this.roomBounds.maxX) / 2
      const centerZ = (this.roomBounds.minZ + this.roomBounds.maxZ) / 2
      const sizeX = this.roomBounds.maxX - this.roomBounds.minX
      const sizeZ = this.roomBounds.maxZ - this.roomBounds.minZ
      const maxSize = Math.max(sizeX, sizeZ)
      
      const distance = maxSize * 1.33
      this.camera.position.set(centerX + distance * 0.65, distance * 0.85, centerZ + distance * 0.65)
      this.controls.target.set(centerX, 0, centerZ)
      this.controls.update()
    }
  }

  private async createWalls(group: THREE.Group, room: Room): Promise<void> {
    const { x, z, width, height } = room.bounds
    const wallHeight = 1.2
    const wallWidth = 1.0

    const createWallSegment = (posX: number, posZ: number, rotationY: number) => {
      const geometry = new THREE.BoxGeometry(wallWidth, wallHeight, 0.6)
      const material = new THREE.MeshStandardMaterial({
        color: 0x4a4552,
        roughness: 0.95,
        metalness: 0.0,
      })
      const wall = new THREE.Mesh(geometry, material)
      wall.position.set(posX, wallHeight / 2, posZ)
      wall.rotation.y = rotationY
      wall.castShadow = true
      wall.receiveShadow = true
      group.add(wall)
    }

    const createPillar = (posX: number, posZ: number) => {
      const geometry = new THREE.BoxGeometry(0.6, wallHeight, 0.6)
      const material = new THREE.MeshStandardMaterial({
        color: 0x3a3542,
        roughness: 0.9,
        metalness: 0.0,
      })
      const pillar = new THREE.Mesh(geometry, material)
      pillar.position.set(posX, wallHeight / 2, posZ)
      pillar.castShadow = true
      pillar.receiveShadow = true
      group.add(pillar)
    }

    const doorwayWidth = 2.0
    const northDoorCenter = x + width / 2
    const southDoorCenter = x + width / 2
    const westDoorCenter = z + height / 2
    const eastDoorCenter = z + height / 2

    // North wall
    for (let wx = x; wx < x + width; wx += wallWidth) {
      const segmentCenter = wx + wallWidth / 2
      if (Math.abs(segmentCenter - northDoorCenter) < doorwayWidth / 2) continue
      createWallSegment(segmentCenter, z, 0)
    }

    // South wall
    for (let wx = x; wx < x + width; wx += wallWidth) {
      const segmentCenter = wx + wallWidth / 2
      if (Math.abs(segmentCenter - southDoorCenter) < doorwayWidth / 2) continue
      createWallSegment(segmentCenter, z + height, 0)
    }

    // West wall
    for (let wz = z; wz < z + height; wz += wallWidth) {
      const segmentCenter = wz + wallWidth / 2
      if (Math.abs(segmentCenter - westDoorCenter) < doorwayWidth / 2) continue
      createWallSegment(x, segmentCenter, Math.PI / 2)
    }

    // East wall
    for (let wz = z; wz < z + height; wz += wallWidth) {
      const segmentCenter = wz + wallWidth / 2
      if (Math.abs(segmentCenter - eastDoorCenter) < doorwayWidth / 2) continue
      createWallSegment(x + width, segmentCenter, Math.PI / 2)
    }

    // Corner pillars
    createPillar(x, z)
    createPillar(x + width, z)
    createPillar(x, z + height)
    createPillar(x + width, z + height)
  }

  private async createRoomProps(group: THREE.Group, room: Room): Promise<void> {
    const propCount = Math.min(room.fileCount, 8)
    const { x, z, width, height } = room.bounds

    const propModels = [
      'coffin.glb',
      'urn-round.glb', 
      'bench.glb',
      'candle-multiple.glb',
      'altar-stone.glb',
      'coffin-old.glb',
      'urn-square.glb',
      'bench-damaged.glb'
    ]
    
    for (let i = 0; i < propCount; i++) {
      const propX = x + width * (0.2 + Math.random() * 0.6)
      const propZ = z + height * (0.2 + Math.random() * 0.6)
      
      const modelName = propModels[i % propModels.length]
      try {
        const model = await this.loadModel(modelName)
        model.position.set(propX, 0, propZ)
        model.scale.setScalar(0.9)
        model.castShadow = true
        model.traverse(child => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true
            child.receiveShadow = true
          }
        })
        group.add(model)
      } catch (err) {
        const geometry = new THREE.CylinderGeometry(0.3, 0.3, 1, 8)
        const material = new THREE.MeshStandardMaterial({ color: 0x3a3a4a })
        const prop = new THREE.Mesh(geometry, material)
        prop.position.set(propX, 0.5, propZ)
        prop.castShadow = true
        group.add(prop)
      }
    }
  }

  private createRoomLabel(room: Room, group: THREE.Group): void {
    const labelDiv = document.createElement('div')
    labelDiv.textContent = room.name
    labelDiv.className = 'room-label-css2d'
    labelDiv.style.cssText = `
      background: rgba(0, 0, 0, 0.7);
      color: #fff;
      padding: 4px 12px;
      border-radius: 4px;
      font-size: 14px;
      font-family: system-ui;
      border: 1px solid #7cff9b;
      white-space: nowrap;
      pointer-events: auto;
      cursor: pointer;
    `
    
    const label = new CSS2DObject(labelDiv)
    label.position.set(
      room.bounds.x + room.bounds.width / 2,
      3.5,
      room.bounds.z + room.bounds.height / 2
    )
    label.name = `room-label-${room.name}`
    label.userData.roomName = room.name
    label.userData.baseY = 3.5
    group.add(label)
    this.roomLabels.set(room.name, label)
    this.labels.set(room.name, label)
  }

  async createGhost(id: string, name: string, colour: string): Promise<void> {
    if (this.ghosts.has(id)) {
      console.warn(`Ghost ${id} already exists, skipping creation`)
      return
    }

    const group = new THREE.Group()
    group.name = `ghost-${id}`

    try {
      const ghostModel = await this.loadModel('character-ghost.glb')
      ghostModel.scale.set(1.2, 1.2, 1.2)
      
      ghostModel.traverse(child => {
        if (child instanceof THREE.Mesh) {
          const mat = child.material as THREE.MeshStandardMaterial
          mat.color.set(colour)
          mat.transparent = true
          mat.opacity = 0.7
          mat.emissive.set(colour)
          mat.emissiveIntensity = 0.2
        }
      })
      
      group.add(ghostModel)

      const haloGeometry = new THREE.CircleGeometry(1.2, 16)
      const haloMaterial = new THREE.MeshBasicMaterial({
        color: colour,
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      })
      const halo = new THREE.Mesh(haloGeometry, haloMaterial)
      halo.position.set(0, 0.8, -0.5)
      group.add(halo)

      if (!this.reducedMotion) {
        const bobData = { phase: Math.random() * Math.PI * 2 }
        group.userData.bob = bobData
      }
    } catch (err) {
      const geometry = new THREE.SphereGeometry(0.5, 16, 16)
      const material = new THREE.MeshStandardMaterial({
        color: colour,
        transparent: true,
        opacity: 0.7,
        emissive: colour,
        emissiveIntensity: 0.2,
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = true
      group.add(mesh)

      const haloGeometry = new THREE.CircleGeometry(0.8, 16)
      const haloMaterial = new THREE.MeshBasicMaterial({
        color: colour,
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
      })
      const halo = new THREE.Mesh(haloGeometry, haloMaterial)
      halo.position.set(0, 0, -0.3)
      group.add(halo)
    }

    // Add ghost light only if we're under budget (8 lights total, 3 ambient/base used)
    if (this.activeLights.length < this.maxLights) {
      const light = new THREE.PointLight(colour, 1.5, 10)
      light.position.set(0, 1.5, 0)
      light.castShadow = false // Only moonlight casts shadows
      group.add(light)
      this.ghostLights.set(id, light)
      this.activeLights.push(light)
    }

    // Add name label
    const labelDiv = document.createElement('div')
    labelDiv.textContent = name
    labelDiv.className = 'ghost-label'
    labelDiv.style.cssText = `
      background: rgba(0, 0, 0, 0.85);
      color: ${colour};
      padding: 2px 8px;
      border-radius: 3px;
      font-size: 11px;
      font-family: system-ui;
      white-space: nowrap;
      border: 1px solid ${colour};
    `
    const label = new CSS2DObject(labelDiv)
    label.position.set(0, 2.2, 0)
    label.name = `label-${id}`
    group.add(label)

    this.scene.add(group)
    this.ghosts.set(id, group)
    this.labels.set(id, label)
  }

  private removeGhost(id: string): void {
    const ghost = this.ghosts.get(id)
    if (ghost) {
      const css2dObjects: CSS2DObject[] = []
      ghost.traverse((obj) => {
        if (obj instanceof CSS2DObject) {
          css2dObjects.push(obj)
        }
      })
      
      for (const obj of css2dObjects) {
        obj.removeFromParent()
        obj.element.remove()
      }
      
      this.scene.remove(ghost)
      this.ghosts.delete(id)
    }
    
    // Remove ghost light from budget
    const light = this.ghostLights.get(id)
    if (light) {
      const idx = this.activeLights.indexOf(light)
      if (idx !== -1) {
        this.activeLights.splice(idx, 1)
      }
      this.ghostLights.delete(id)
    }
    
    this.labels.delete(id)
  }

  moveGhost(id: string, position: { x: number; y: number; z: number }, duration: number): void {
    const ghost = this.ghosts.get(id)
    if (!ghost) return

    if (this.reducedMotion) {
      ghost.position.set(position.x, position.y, position.z)
    } else {
      const startPos = ghost.position.clone()
      const endPos = new THREE.Vector3(position.x, position.y, position.z)
      const startTime = performance.now()

      const animate = () => {
        const elapsed = performance.now() - startTime
        const t = Math.min(elapsed / duration, 1)
        ghost.position.lerpVectors(startPos, endPos, t)

        if (t < 1) {
          requestAnimationFrame(animate)
        }
      }
      animate()
    }
  }

  getGhostCount(): number {
    return this.ghosts.size
  }
  
  getRoomScreenRects(): Array<{ name: string; x: number; y: number; width: number; height: number }> {
    const rects: Array<{ name: string; x: number; y: number; width: number; height: number }> = []
    const canvas = this.renderer.domElement
    const canvasRect = canvas.getBoundingClientRect()
    
    for (const [roomName, roomMesh] of this.rooms.entries()) {
      // Convert 3D world position to screen coordinates
      const worldPos = new THREE.Vector3()
      roomMesh.getWorldPosition(worldPos)
      
      // Project to screen space
      const screenPos = worldPos.clone().project(this.camera)
      
      // Convert to viewport coordinates
      const screenX = canvasRect.left + (screenPos.x + 1) / 2 * canvasRect.width
      const screenY = canvasRect.top + (1 - screenPos.y) / 2 * canvasRect.height
      
      // Approximate size based on room bounds
      const roomInfo = this.roomData.get(roomName)
      if (roomInfo) {
        const size = Math.max(roomInfo.bounds.width, roomInfo.bounds.height)
        const screenSize = size * 2 // rough approximation
        
        rects.push({
          name: roomName,
          x: screenX - screenSize / 2,
          y: screenY - screenSize / 2,
          width: screenSize,
          height: screenSize
        })
      }
    }
    
    return rects
  }

  createWard(roomName: string, room: Room): void {
    const minDimension = Math.min(room.bounds.width, room.bounds.height)
    const radius = 0.42 * minDimension
    const ringThickness = 0.08
    
    const geometry = new THREE.RingGeometry(
      radius - ringThickness / 2,
      radius + ringThickness / 2,
      64
    )
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
    })
    const circle = new THREE.Mesh(geometry, material)
    circle.rotation.x = -Math.PI / 2
    circle.position.set(
      room.bounds.x + room.bounds.width / 2,
      0.02,
      room.bounds.z + room.bounds.height / 2
    )
    circle.userData.radius = radius
    circle.userData.roomHalfMin = minDimension / 2
    circle.userData.roomName = roomName
    this.scene.add(circle)
    this.wards.set(roomName, circle)
  }

  getWardRings(): { room: string; radius: number; roomHalfMin: number }[] {
    const rings: { room: string; radius: number; roomHalfMin: number }[] = []
    for (const [roomName, ward] of this.wards) {
      rings.push({
        room: ward.userData.roomName || roomName,
        radius: ward.userData.radius || 0,
        roomHalfMin: ward.userData.roomHalfMin || 0,
      })
    }
    return rings
  }

  showWardBlock(roomName: string): void {
    const ward = this.wards.get(roomName)
    if (!ward) return

    const material = ward.material as THREE.MeshBasicMaterial
    const originalColor = material.color.clone()
    material.color.set(0xff4d4d)

    setTimeout(() => {
      material.color.copy(originalColor)
    }, 300)
  }

  addEctoplasmGlow(roomName: string, path: string): void {
    const room = this.rooms.get(roomName)
    if (!room) return

    const geometry = new THREE.SphereGeometry(0.2, 8, 8)
    const material = new THREE.MeshBasicMaterial({
      color: 0x7cff9b,
      transparent: true,
      opacity: 0.8,
    })
    const particle = new THREE.Mesh(geometry, material)
    
    const roomData = Array.from(this.rooms.entries()).find(([k]) => k === roomName)
    if (roomData) {
      particle.position.set(
        Math.random() * 5 - 2.5,
        0.5,
        Math.random() * 5 - 2.5
      )
      room.add(particle)
    }
  }

  dispose(): void {
    if (this.animationFrame !== null) {
      cancelAnimationFrame(this.animationFrame)
    }

    window.removeEventListener('resize', this.handleResize)

    this.controls.dispose()
    this.renderer.dispose()
    this.composer.dispose()
    this.labelRenderer.domElement.remove()

    this.container.removeChild(this.renderer.domElement)
  }

  async updateState(state: SceneState): Promise<void> {
    if (this.roomBounds && !this.scene.getObjectByName('garden-border-created')) {
      await this.createGardenBorder()
      const marker = new THREE.Group()
      marker.name = 'garden-border-created'
      this.scene.add(marker)
    }

    // Update room priorities
    for (const write of state.writes) {
      const current = this.roomPriorities.get(write.roomName) || 0
      this.roomPriorities.set(write.roomName, current + 1)
    }

    // Track active ghosts
    const activeGhostIds = new Set(state.ghosts.filter(g => g.active).map(g => g.id))

    // Create new ghosts
    for (const ghost of state.ghosts) {
      if (ghost.active && !this.ghosts.has(ghost.id)) {
        await this.createGhost(ghost.id, ghost.name, ghost.colour)
      }
      
      if (this.ghosts.has(ghost.id)) {
        this.moveGhost(ghost.id, ghost.position, 1000)
      }
    }

    // Remove inactive ghosts
    for (const id of this.ghosts.keys()) {
      if (!activeGhostIds.has(id)) {
        this.removeGhost(id)
      }
    }

    // Update wards
    for (const ward of state.wards) {
      if (!this.wards.has(ward.roomName)) {
        const room = state.rooms.find(r => r.name === ward.roomName)
        if (room) {
          this.createWard(ward.roomName, room)
        }
      }
    }

    // Handle ward blocks
    for (const block of state.blocks) {
      this.showWardBlock(block.roomName)
    }

    // Handle ectoplasm glows
    for (const write of state.writes) {
      this.addEctoplasmGlow(write.roomName, write.path)
    }
  }

  // Expose quality and FPS for debugging
  getQualityLevel(): QualityLevel {
    return this.qualityLevel
  }

  getAverageFPS(): number {
    if (this.fpsHistory.length === 0) return 0
    return this.fpsHistory.reduce((a, b) => a + b, 0) / this.fpsHistory.length
  }
}
