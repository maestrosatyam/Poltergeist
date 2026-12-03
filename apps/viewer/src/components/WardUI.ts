import { compileAllWards, type Ward } from '@poltergeist/compiler/browser'

/**
 * Generate a valid ward ID slug from a user-provided name.
 * Ward ID must match: ^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$|^([a-z0-9])$
 */
function wardIdFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 40)
  
  // Ensure it starts and ends with alphanumeric (not hyphen)
  return slug.replace(/^-+|-+$/g, '') || 'ward'
}

export interface WardUIOptions {
  rooms: Array<{ name: string; path: string; bounds: any }>
  onWardDrawn: (roomNames: string[]) => void
  isLiveMode: boolean
  liveToken?: string
  onWardCast?: () => void | Promise<void>
}

export class WardUI {
  private selectedRooms = new Set<string>()
  private dialog: HTMLDialogElement | null = null
  private wardDrawnCallback: ((roomNames: string[]) => void) | null = null
  private rooms: Array<{ name: string; path: string; bounds: any }> = []
  private isLiveMode = false
  private liveToken?: string
  public firstTimeNudgeShown = false

  constructor(private options: WardUIOptions) {
    this.rooms = options.rooms
    this.wardDrawnCallback = options.onWardDrawn
    this.isLiveMode = options.isLiveMode
    this.liveToken = options.liveToken
    
    this.createUI()
    this.checkFirstTimeNudge()
  }

  private createUI() {
    // Add "Draw a ward" button to control bar
    const controlsDiv = document.querySelector('.playback-controls')
    if (!controlsDiv) return

    const drawButton = document.createElement('button')
    drawButton.id = 'draw-ward-btn'
    drawButton.className = 'btn'
    drawButton.textContent = '🛡️ Draw a ward'
    drawButton.addEventListener('click', () => this.openWardDialog())
    
    controlsDiv.appendChild(drawButton)

    // Create the dialog
    this.createDialog()

    // Add room selection panel to sidebar
    this.createRoomSelectionPanel()
  }

  private createDialog() {
    const dialog = document.createElement('dialog')
    dialog.id = 'ward-dialog'
    dialog.className = 'ward-dialog'
    dialog.setAttribute('aria-labelledby', 'ward-dialog-title')
    
    dialog.innerHTML = `
      <div class="ward-dialog-content">
        <h2 id="ward-dialog-title">Draw a Protective Ward</h2>
        <p class="ghost-voice">Select the rooms you wish to protect, and I shall weave a protective circle...</p>
        
        <div class="ward-form">
          <label for="ward-name">Ward name:</label>
          <input type="text" id="ward-name" name="ward-name" required placeholder="e.g., Protect infrastructure" />
          
          <div class="selected-paths">
            <strong>Protected paths:</strong>
            <ul id="selected-paths-list"></ul>
          </div>
          
          <div class="ward-actions">
            <button type="button" id="ward-confirm" class="btn btn-primary">Cast Ward</button>
            <button type="button" id="ward-cancel" class="btn">Cancel</button>
          </div>
        </div>
        
        <div class="ward-result" id="ward-result" style="display: none;"></div>
      </div>
    `

    document.body.appendChild(dialog)
    this.dialog = dialog

    // Event listeners
    const confirmBtn = dialog.querySelector('#ward-confirm') as HTMLButtonElement
    const cancelBtn = dialog.querySelector('#ward-cancel') as HTMLButtonElement
    const nameInput = dialog.querySelector('#ward-name') as HTMLInputElement

    confirmBtn.addEventListener('click', () => this.confirmWard())
    cancelBtn.addEventListener('click', () => this.closeDialog())
    
    // Escape key closes dialog
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeDialog()
      }
    })

    // Focus trap
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        const focusableElements = dialog.querySelectorAll<HTMLElement>(
          'button, input, [tabindex]:not([tabindex="-1"])'
        )
        const firstElement = focusableElements[0]
        const lastElement = focusableElements[focusableElements.length - 1]

        if (e.shiftKey && document.activeElement === firstElement) {
          e.preventDefault()
          lastElement.focus()
        } else if (!e.shiftKey && document.activeElement === lastElement) {
          e.preventDefault()
          firstElement.focus()
        }
      }
    })

    // Auto-focus name input when dialog opens
    dialog.addEventListener('open', () => {
      nameInput.focus()
    })
  }

  private createRoomSelectionPanel() {
    const eventLog = document.getElementById('event-log')
    if (!eventLog) return

    const panel = document.createElement('div')
    panel.className = 'room-selection-panel'
    panel.innerHTML = `
      <h3>Rooms</h3>
      <div class="room-list" id="room-list" role="list"></div>
    `

    // Insert before event log header
    const logHeader = eventLog.querySelector('.event-log-header')
    if (logHeader) {
      eventLog.insertBefore(panel, logHeader)
    }

    this.updateRoomList()
  }

  private updateRoomList() {
    const roomList = document.getElementById('room-list')
    if (!roomList) return

    roomList.innerHTML = ''

    for (const room of this.rooms) {
      const item = document.createElement('label')
      item.className = 'room-item'
      item.setAttribute('role', 'listitem')

      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.name = `room-${room.name}`
      checkbox.value = room.name
      checkbox.checked = this.selectedRooms.has(room.name)
      checkbox.addEventListener('change', (e) => {
        const target = e.target as HTMLInputElement
        if (target.checked) {
          this.selectRoom(room.name)
        } else {
          this.deselectRoom(room.name)
        }
      })

      const span = document.createElement('span')
      span.textContent = room.name

      item.appendChild(checkbox)
      item.appendChild(span)
      roomList.appendChild(item)
    }
  }

  selectRoom(name: string) {
    this.selectedRooms.add(name)
    this.updateRoomList()
    // Notify scene manager to highlight the room
    if (this.wardDrawnCallback) {
      // This is a temporary selection, not a ward yet
    }
  }

  deselectRoom(name: string) {
    this.selectedRooms.delete(name)
    this.updateRoomList()
  }

  getSelectedRooms(): string[] {
    return Array.from(this.selectedRooms)
  }

  private openWardDialog() {
    if (!this.dialog) return

    if (this.selectedRooms.size === 0) {
      this.showGhostVoiceMessage('Please select at least one room to protect first.')
      return
    }

    // Check if Foyer (repo root) is selected
    const foyerRoom = this.rooms.find(r => r.path === '.')
    if (foyerRoom && this.selectedRooms.has(foyerRoom.name)) {
      this.showGhostVoiceMessage('Warding the whole repo would block every write; ward specific folders instead.')
      return
    }

    // Update selected paths list - use actual paths, not display names
    const pathsList = this.dialog.querySelector('#selected-paths-list') as HTMLUListElement
    pathsList.innerHTML = ''

    // Map selected room names to their paths
    const selectedPaths: string[] = []
    for (const roomName of this.selectedRooms) {
      const room = this.rooms.find(r => r.name === roomName)
      if (room) {
        const li = document.createElement('li')
        // Create checkbox for each path so user can deselect
        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        checkbox.checked = true
        checkbox.dataset.path = room.path
        
        const label = document.createElement('label')
        label.style.display = 'flex'
        label.style.alignItems = 'center'
        label.style.gap = '8px'
        label.appendChild(checkbox)
        
        const pathText = document.createElement('span')
        pathText.textContent = `${room.path}/`
        label.appendChild(pathText)
        
        li.appendChild(label)
        pathsList.appendChild(li)
        
        selectedPaths.push(room.path)
      }
    }

    // Suggest a ward name based on selected rooms
    const nameInput = this.dialog.querySelector('#ward-name') as HTMLInputElement
    if (this.selectedRooms.size === 1) {
      const roomName = Array.from(this.selectedRooms)[0]
      nameInput.value = `Protect ${roomName}`
    } else {
      nameInput.value = `Protect ${this.selectedRooms.size} rooms`
    }

    this.dialog.showModal()
  }

  private closeDialog() {
    if (this.dialog) {
      this.dialog.close()
    }
  }

  private async confirmWard() {
    const nameInput = this.dialog?.querySelector('#ward-name') as HTMLInputElement
    const wardName = nameInput?.value.trim()

    if (!wardName) {
      this.showGhostVoiceMessage('A ward must have a name, dear visitor.')
      return
    }

    if (this.selectedRooms.size === 0) {
      this.showGhostVoiceMessage('No rooms selected. Please select rooms to protect.')
      return
    }

    // Collect checked paths from the dialog
    const pathsList = this.dialog?.querySelector('#selected-paths-list') as HTMLUListElement
    const checkboxes = pathsList.querySelectorAll('input[type="checkbox"]:checked') as NodeListOf<HTMLInputElement>
    
    const paths: string[] = []
    for (const checkbox of checkboxes) {
      const path = checkbox.dataset.path
      if (path && path !== '.') {  // Skip repo root
        paths.push(path)
      }
    }

    if (paths.length === 0) {
      this.showGhostVoiceMessage('No valid paths selected. Repo root cannot be warded.')
      return
    }

    if (this.isLiveMode) {
      await this.drawWardLive(wardName, paths)
    } else {
      this.drawWardHosted(wardName, paths)
    }
  }

  private async drawWardLive(name: string, paths: string[]) {
    const resultDiv = this.dialog?.querySelector('#ward-result') as HTMLDivElement
    if (!resultDiv) return

    try {
      const response = await fetch('/api/wards', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Poltergeist-Token': this.liveToken || '',
        },
        body: JSON.stringify({ name, paths }),
      })

      if (!response.ok) {
        throw new Error(`Server returned ${response.status}: ${await response.text()}`)
      }

      // Success!
      const pathsList = paths.map(p => `<code>${p}</code>`).join(', ')
      resultDiv.innerHTML = `
        <div class="ghost-voice success">
          <p>✨ Ward drawn! Agents can no longer write to ${pathsList}.</p>
          <p>The salt circles have been cast, and the spirits obey.</p>
        </div>
      `
      resultDiv.style.display = 'block'

      // Hide form
      const form = this.dialog?.querySelector('.ward-form') as HTMLDivElement
      if (form) form.style.display = 'none'

      // Notify callback
      if (this.wardDrawnCallback) {
        this.wardDrawnCallback(Array.from(this.selectedRooms))
      }
      
      // Notify parent that ward was cast (for refreshing ward manifest)
      if (this.options.onWardCast) {
        await this.options.onWardCast()
      }

      // Auto-close after 3 seconds
      setTimeout(() => {
        this.closeDialog()
        // Reset dialog state
        if (form) form.style.display = 'block'
        resultDiv.style.display = 'none'
        resultDiv.innerHTML = ''
      }, 3000)

    } catch (err: any) {
      resultDiv.innerHTML = `
        <div class="ghost-voice error">
          <p>❌ Failed to cast ward: ${err.message}</p>
          <p>Ensure the watch server is running: <code>poltergeist watch</code></p>
        </div>
      `
      resultDiv.style.display = 'block'
    }
  }

  private drawWardHosted(name: string, paths: string[]) {
    const resultDiv = this.dialog?.querySelector('#ward-result') as HTMLDivElement
    if (!resultDiv) return

    // Generate ward ID using the shared helper
    const wardId = wardIdFromName(name)

    const ward: Ward = { id: wardId, name, paths }

    // Build wards.json content with correct format: { "version": 1, "wards": [...] }
    const wardsJson = JSON.stringify({ version: 1, wards: [ward] }, null, 2)

    // Build hook file content using shared compiler (produces the correct command)
    const hookFile = compileAllWards([ward])
    const hookJson = JSON.stringify(hookFile, null, 2)

    // Create downloadable blobs (only in browser environment)
    let wardsUrl = ''
    let hookUrl = ''
    
    if (typeof URL.createObjectURL === 'function') {
      const wardsBlob = new Blob([wardsJson], { type: 'application/json' })
      const hookBlob = new Blob([hookJson], { type: 'application/json' })
      wardsUrl = URL.createObjectURL(wardsBlob)
      hookUrl = URL.createObjectURL(hookBlob)
    }

    // Create downloadable content
    const pathsList = paths.map(p => `<code>${p}</code>`).join(', ')
    
    const downloadLinks = wardsUrl && hookUrl ? `
      <div class="ward-download">
        <a href="${wardsUrl}" download="wards.json" class="download-link">⬇️ Download wards.json</a>
        <button class="copy-btn" data-copy="wards-json">📋 Copy</button>
      </div>
    ` : `<button class="copy-btn" data-copy="wards-json">📋 Copy wards.json</button>`
    
    const hookDownloadLinks = wardsUrl && hookUrl ? `
      <div class="ward-download">
        <a href="${hookUrl}" download="poltergeist-wards.json" class="download-link">⬇️ Download poltergeist-wards.json</a>
        <button class="copy-btn" data-copy="hook-json">📋 Copy</button>
      </div>
    ` : `<button class="copy-btn" data-copy="hook-json">📋 Copy hook JSON</button>`
    
    resultDiv.innerHTML = `
      <div class="ghost-voice success">
        <p>✨ Ward configuration ready! To activate protection for ${pathsList}:</p>
        
        <div class="ward-install-steps">
          <h3>Installation Steps</h3>
          <ol>
            <li>
              <strong>Download ward configuration:</strong>
              ${downloadLinks}
              <details>
                <summary>Show content</summary>
                <pre id="wards-json-content">${this.escapeHtml(wardsJson)}</pre>
              </details>
              <p>Save to <code>.poltergeist/wards.json</code></p>
            </li>
            <li>
              <strong>Download hook file:</strong>
              ${hookDownloadLinks}
              <details>
                <summary>Show content</summary>
                <pre id="hook-json-content">${this.escapeHtml(hookJson)}</pre>
              </details>
              <p>Save to <code>.kiro/hooks/poltergeist-wards.json</code></p>
            </li>
            <li>
              <strong>Test your ward:</strong>
              <div class="code-block">
                <button class="copy-btn" data-copy="doctor-cmd">📋 Copy command</button>
                <pre id="doctor-cmd-content">node node_modules/@poltergeist/cli/dist/index.js doctor</pre>
              </div>
              <p>Run this command to verify the ward is correctly installed.</p>
            </li>
          </ol>
        </div>
        
        <p class="ward-next-steps">The ward will block agent writes on the next Kiro run.</p>
      </div>
    `
    resultDiv.style.display = 'block'

    // Hide form
    const form = this.dialog?.querySelector('.ward-form') as HTMLDivElement
    if (form) form.style.display = 'none'

    // Set up copy buttons
    this.setupCopyButtons()

    // Notify callback (for visual feedback in scene)
    if (this.wardDrawnCallback) {
      this.wardDrawnCallback(Array.from(this.selectedRooms))
    }
  }

  private setupCopyButtons() {
    const copyButtons = this.dialog?.querySelectorAll('.copy-btn') as NodeListOf<HTMLButtonElement>
    
    for (const btn of copyButtons) {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-copy')
        const contentElement = document.getElementById(`${targetId}-content`)
        
        if (!contentElement) return

        const text = contentElement.textContent || ''

        try {
          await navigator.clipboard.writeText(text)
          const originalText = btn.textContent
          btn.textContent = '✅ Copied!'
          setTimeout(() => {
            btn.textContent = originalText
          }, 2000)
        } catch (err) {
          console.error('Failed to copy:', err)
          btn.textContent = '❌ Failed'
          setTimeout(() => {
            btn.textContent = '📋 Copy'
          }, 2000)
        }
      })
    }
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div')
    div.textContent = text
    return div.innerHTML
  }

  private showGhostVoiceMessage(message: string) {
    // Show a temporary toast-style message
    const toast = document.createElement('div')
    toast.className = 'ghost-voice-toast'
    toast.textContent = message
    toast.setAttribute('role', 'alert')
    toast.setAttribute('aria-live', 'polite')
    
    document.body.appendChild(toast)

    setTimeout(() => {
      toast.classList.add('visible')
    }, 10)

    setTimeout(() => {
      toast.classList.remove('visible')
      setTimeout(() => {
        toast.remove()
      }, 300)
    }, 3000)
  }

  private checkFirstTimeNudge() {
    // Check if user has seen the ward drawing nudge before
    const hasSeenNudge = localStorage.getItem('poltergeist-ward-nudge-seen')
    
    if (!hasSeenNudge) {
      this.firstTimeNudgeShown = false
    } else {
      this.firstTimeNudgeShown = true
    }
  }

  showFirstTimeNudge() {
    if (this.firstTimeNudgeShown) return

    const drawButton = document.getElementById('draw-ward-btn')
    if (!drawButton) return

    // Check if there's a deploy room (using path, not display name)
    const hasDeployRoom = this.rooms.some(r => 
      r.path.toLowerCase().includes('deploy') || 
      r.path.toLowerCase().includes('infra') ||
      r.path.toLowerCase().includes('infrastructure')
    )
    
    const message = hasDeployRoom 
      ? "Don't want ghosts in deploy/? Draw a ward."
      : "Don't want ghosts in infra/? Draw a ward."

    const nudge = document.createElement('div')
    nudge.className = 'ward-nudge'
    nudge.innerHTML = `
      <div class="ghost-tooltip">
        <span class="ghost-icon">👻</span>
        <span class="ghost-message">${message}</span>
        <button class="dismiss-nudge" aria-label="Dismiss">×</button>
      </div>
    `

    // Position above the draw button without covering other controls
    const rect = drawButton.getBoundingClientRect()
    const controlsBar = drawButton.closest('.bottom-controls')
    const controlsRect = controlsBar?.getBoundingClientRect()
    
    nudge.style.position = 'absolute'
    
    // Check viewport width for mobile
    const isMobile = window.innerWidth <= 768
    
    if (isMobile) {
      // On mobile, position above the button with more clearance
      nudge.style.bottom = `${window.innerHeight - rect.top + 12}px`
      nudge.style.left = '50%'
      nudge.style.transform = 'translateX(-50%)'
    } else {
      // On desktop, position to the left of the button
      nudge.style.bottom = `${window.innerHeight - (controlsRect?.top || rect.top) + 8}px`
      nudge.style.left = `${rect.left}px`
    }

    document.body.appendChild(nudge)

    // Dismiss handler
    const dismissBtn = nudge.querySelector('.dismiss-nudge') as HTMLButtonElement
    dismissBtn.addEventListener('click', () => {
      nudge.remove()
      localStorage.setItem('poltergeist-ward-nudge-seen', 'true')
      this.firstTimeNudgeShown = true
    })

    // Auto-dismiss after 10 seconds
    setTimeout(() => {
      if (nudge.parentElement) {
        nudge.remove()
        localStorage.setItem('poltergeist-ward-nudge-seen', 'true')
        this.firstTimeNudgeShown = true
      }
    }, 10000)
  }

  updateRooms(rooms: Array<{ name: string; path: string; bounds: any }>) {
    this.rooms = rooms
    this.updateRoomList()
  }

  destroy() {
    if (this.dialog) {
      this.dialog.remove()
    }
    
    const drawButton = document.getElementById('draw-ward-btn')
    if (drawButton) {
      drawButton.remove()
    }

    const panel = document.querySelector('.room-selection-panel')
    if (panel) {
      panel.remove()
    }
  }
}
