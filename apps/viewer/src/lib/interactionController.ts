/**
 * Interaction Controller - Manages camera, panels, and interactive features
 */

import { Camera } from '../fx/camera'
import { SeancePanel } from '../components/SeancePanel'
import { PossessionPanel } from '../components/PossessionPanel'
import type { NormalisedEvent } from '@poltergeist/schema'
import type { Room } from '../types'

export interface InteractionControllerOptions {
  camera: Camera  // Use existing camera from IsoRenderer
  events: NormalisedEvent[]
  rooms: Room[]
  onSeek?: (timestamp: number) => void
  // Where the ghost to follow is now (seeds the camera when following starts, also while the replay is paused)
  getFollowPosition?: (ghostId: string | null) => { x: number; y: number } | null
}

export class InteractionController {
  private camera: Camera
  private seancePanel: SeancePanel
  private possessionPanel: PossessionPanel
  private events: NormalisedEvent[]
  private rooms: Room[]
  private onSeek?: (timestamp: number) => void
  private isAutoFollowEnabled = false
  private getFollowPosition?: (ghostId: string | null) => { x: number; y: number } | null
  
  constructor(options: InteractionControllerOptions) {
    this.events = options.events
    this.rooms = options.rooms
    this.onSeek = options.onSeek
    this.getFollowPosition = options.getFollowPosition
    
    // Use provided camera from IsoRenderer
    this.camera = options.camera
    // The Follow button always shows what the camera is really doing (dragging or zooming stops following)
    this.camera.onFollowChange = (following) => this.syncFollowButton(following)
    
    // Initialize panels
    this.seancePanel = new SeancePanel({
      events: options.events,
      onSeek: (ts) => {
        this.onSeek?.(ts)
      }
    })
    
    this.possessionPanel = new PossessionPanel({
      events: options.events,
      onSeek: (ts) => {
        this.onSeek?.(ts)
      },
      onFollow: (ghostId) => {
        this.enableAutoFollow(ghostId)
      }
    })
    
    // Setup camera controls
    this.setupCameraControls()
  }
  
  private setupCameraControls(): void {
    const zoomIn = document.getElementById('camera-zoom-in')
    const zoomOut = document.getElementById('camera-zoom-out')
    const reset = document.getElementById('camera-reset')
    const follow = document.getElementById('camera-follow')
    
    zoomIn?.addEventListener('click', () => {
      this.camera.zoomIn()
    })
    
    zoomOut?.addEventListener('click', () => {
      this.camera.zoomOut()
    })
    
    reset?.addEventListener('click', () => {
      this.camera.resetView()
      this.disableAutoFollow()
    })
    
    follow?.addEventListener('click', () => {
      if (this.isAutoFollowEnabled) {
        this.disableAutoFollow()
      } else {
        this.camera.resumeAutoFollow()
        this.syncFollowButton(true)
      }
    })
  }
  
  private syncFollowButton(following: boolean): void {
    this.isAutoFollowEnabled = following
    if (following) {
      const pos = this.getFollowPosition?.(this.followGhostId)
      if (pos) this.camera.setFollowTarget(pos.x, pos.y)
    }
    const btn = document.getElementById('camera-follow')
    if (!btn) return
    btn.style.display = 'flex'
    btn.textContent = following ? '◉ Following' : '◎ Follow'
    btn.classList.toggle('following', following)
    btn.setAttribute('aria-pressed', String(following))
    btn.setAttribute('aria-label', following ? 'Following the ghost (click to stop)' : 'Follow the ghost')
    btn.setAttribute('title', following ? 'Following the ghost: click to stop (or just drag or zoom)' : 'Follow the active ghost')
  }

  public enableAutoFollow(ghostId?: string): void {
    if (ghostId) this.followGhostId = ghostId
    this.camera.enableAutoFollow(1.25)  // Start at 1.25 so the whole house is mostly visible
    this.syncFollowButton(true)
  }
  
  public disableAutoFollow(): void {
    this.camera.pauseAutoFollow()
    this.syncFollowButton(false)
  }
  
  public updateFollowTarget(x: number, y: number): void {
    if (this.isAutoFollowEnabled) {
      this.camera.setFollowTarget(x, y)
    }
  }
  
  public openSeance(roomName: string, roomPath: string): void {
    this.seancePanel.open(roomName, roomPath)
  }
  
  // Clicking a ghost possesses it: its panel opens and the camera follows that ghost
  private followGhostId: string | null = null
  public getFollowGhostId(): string | null {
    return this.isAutoFollowEnabled ? this.followGhostId : null
  }

  public openPossession(ghostId: string, ghostData: any): void {
    this.possessionPanel.open(ghostId, ghostData)
    this.followGhostId = ghostId
    if (!this.isAutoFollowEnabled) { this.camera.enableAutoFollow(1.6); this.syncFollowButton(true) }  // closer on the ghost you clicked
    else this.syncFollowButton(true)  // switch the camera to this ghost
  }
  
  public zoomToRoom(bounds: { x: number; y: number; width: number; height: number }): void {
    this.camera.zoomToRoom(bounds)
  }
  
  public updateEvents(events: NormalisedEvent[]): void {
    this.events = events
    this.seancePanel.updateEvents(events)
    this.possessionPanel.updateEvents(events)
  }
  
  public getCamera(): Camera {
    return this.camera
  }
  
  public dispose(): void {
    // Camera is owned by IsoRenderer, don't dispose it here
    this.seancePanel.close()
    this.possessionPanel.close()
  }
}
