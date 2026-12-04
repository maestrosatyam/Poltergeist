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
}

export class InteractionController {
  private camera: Camera
  private seancePanel: SeancePanel
  private possessionPanel: PossessionPanel
  private events: NormalisedEvent[]
  private rooms: Room[]
  private onSeek?: (timestamp: number) => void
  private isAutoFollowEnabled = false
  
  constructor(options: InteractionControllerOptions) {
    this.events = options.events
    this.rooms = options.rooms
    this.onSeek = options.onSeek
    
    // Use provided camera from IsoRenderer
    this.camera = options.camera
    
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
        this.isAutoFollowEnabled = true
        follow.textContent = '⏸ Following'
        follow.setAttribute('aria-pressed', 'true')
      }
    })
  }
  
  public enableAutoFollow(ghostId?: string): void {
    this.isAutoFollowEnabled = true
    this.camera.enableAutoFollow(1.6)  // Use higher scale (> 1.15) to keep ghosts visible during replay
    
    const followBtn = document.getElementById('camera-follow')
    if (followBtn) {
      followBtn.style.display = 'inline-block'
      followBtn.textContent = '⏸ Following'
      followBtn.setAttribute('aria-pressed', 'true')
    }
  }
  
  public disableAutoFollow(): void {
    this.isAutoFollowEnabled = false
    this.camera.pauseAutoFollow()
    
    const followBtn = document.getElementById('camera-follow')
    if (followBtn) {
      followBtn.textContent = 'Follow'
      followBtn.setAttribute('aria-pressed', 'false')
    }
  }
  
  public updateFollowTarget(x: number, y: number): void {
    if (this.isAutoFollowEnabled) {
      this.camera.setFollowTarget(x, y)
    }
  }
  
  public openSeance(roomName: string, roomPath: string): void {
    this.seancePanel.open(roomName, roomPath)
  }
  
  public openPossession(ghostId: string, ghostData: any): void {
    this.possessionPanel.open(ghostId, ghostData)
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
