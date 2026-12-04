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
        <button type="button" class="ward-dialog-close" aria-label="Close and go back to the house">×</button>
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
    dialog.querySelector('.ward-dialog-close')?.addEventListener('click', () => this.closeDialog())
    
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

    // Each opening starts at the form (after a cast the form is hidden and the result shown)
    const form = this.dialog.querySelector('.ward-form') as HTMLDivElement | null
    if (form) form.style.display = ''
    const result = this.dialog.querySelector('#ward-result') as HTMLDivElement | null
    if (result) { result.innerHTML = ''; result.style.display = 'none' }

    this.dialog.showModal()
  }

  // After a cast the form is hidden, so the result needs its own way back to the house
  private addDoneButton(resultDiv: HTMLDivElement) {
    const done = document.createElement('button')
    done.type = 'button'
    done.className = 'btn btn-primary ward-done'
    done.textContent = 'Back to the house'
    done.addEventListener('click', () => this.closeDialog())
    resultDiv.appendChild(done)
    done.focus()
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
      resultDiv.innerHTML = '' // Clear first
      const container = document.createElement('div')
      container.className = 'ghost-voice success'
      
      const p1 = document.createElement('p')
      p1.textContent = '✨ Ward drawn! Agents can no longer write to '
      paths.forEach((p, idx) => {
        const code = document.createElement('code')
        code.textContent = p
        p1.appendChild(code)
        if (idx < paths.length - 1) {
          p1.appendChild(document.createTextNode(', '))
        }
      })
      p1.appendChild(document.createTextNode('.'))
      container.appendChild(p1)
      
      const p2 = document.createElement('p')
      p2.textContent = 'The salt circles have been cast, and the spirits obey.'
      container.appendChild(p2)
      
      resultDiv.appendChild(container)
      resultDiv.style.display = 'block'; this.addDoneButton(resultDiv)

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
      resultDiv.innerHTML = '' // Clear first
      const container = document.createElement('div')
      container.className = 'ghost-voice error'
      
      const p1 = document.createElement('p')
      p1.textContent = `❌ Failed to cast ward: ${err.message}`
      container.appendChild(p1)
      
      const p2 = document.createElement('p')
      p2.textContent = 'Ensure the watch server is running: '
      const code = document.createElement('code')
      code.textContent = 'poltergeist watch'
      p2.appendChild(code)
      container.appendChild(p2)
      
      resultDiv.appendChild(container)
      resultDiv.style.display = 'block'; this.addDoneButton(resultDiv)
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

    // Create downloadable content - using createElement for safety
    resultDiv.innerHTML = '' // Clear first
    
    const container = document.createElement('div')
    container.className = 'ghost-voice success'
    
    const intro = document.createElement('p')
    intro.textContent = 'Ward configuration ready! To activate protection for '
    const pathsList = paths.map(p => {
      const code = document.createElement('code')
      code.textContent = p
      return code.outerHTML
    }).join(', ')
    intro.innerHTML += pathsList + ':'
    container.appendChild(intro)
    
    const stepsDiv = document.createElement('div')
    stepsDiv.className = 'ward-install-steps'
    
    const stepsTitle = document.createElement('h3')
    stepsTitle.textContent = 'Installation Steps'
    stepsDiv.appendChild(stepsTitle)
    
    const stepsList = document.createElement('ol')
    
    // Step 1: Download ward configuration
    const step1 = document.createElement('li')
    const step1Title = document.createElement('strong')
    step1Title.textContent = 'Download ward configuration:'
    step1.appendChild(step1Title)
    
    const downloadDiv1 = document.createElement('div')
    downloadDiv1.className = 'ward-download'
    if (wardsUrl && hookUrl) {
      const link1 = document.createElement('a')
      link1.href = wardsUrl
      link1.download = 'wards.json'
      link1.className = 'download-link'
      link1.textContent = '⬇️ Download wards.json'
      downloadDiv1.appendChild(link1)
    }
    const copyBtn1 = document.createElement('button')
    copyBtn1.className = 'copy-btn'
    copyBtn1.dataset.copy = 'wards-json'
    copyBtn1.textContent = '📋 Copy'
    downloadDiv1.appendChild(copyBtn1)
    step1.appendChild(downloadDiv1)
    
    const details1 = document.createElement('details')
    const summary1 = document.createElement('summary')
    summary1.textContent = 'Show content'
    details1.appendChild(summary1)
    const pre1 = document.createElement('pre')
    pre1.id = 'wards-json-content'
    pre1.textContent = wardsJson
    details1.appendChild(pre1)
    step1.appendChild(details1)
    
    const pathNote1 = document.createElement('p')
    const pathCode1 = document.createElement('code')
    pathCode1.textContent = '.poltergeist/wards.json'
    pathNote1.textContent = 'Save to '
    pathNote1.appendChild(pathCode1)
    step1.appendChild(pathNote1)
    
    stepsList.appendChild(step1)
    
    // Step 2: Download hook file
    const step2 = document.createElement('li')
    const step2Title = document.createElement('strong')
    step2Title.textContent = 'Download hook file:'
    step2.appendChild(step2Title)
    
    const downloadDiv2 = document.createElement('div')
    downloadDiv2.className = 'ward-download'
    if (wardsUrl && hookUrl) {
      const link2 = document.createElement('a')
      link2.href = hookUrl
      link2.download = 'poltergeist-wards.json'
      link2.className = 'download-link'
      link2.textContent = '⬇️ Download poltergeist-wards.json'
      downloadDiv2.appendChild(link2)
    }
    const copyBtn2 = document.createElement('button')
    copyBtn2.className = 'copy-btn'
    copyBtn2.dataset.copy = 'hook-json'
    copyBtn2.textContent = '📋 Copy'
    downloadDiv2.appendChild(copyBtn2)
    step2.appendChild(downloadDiv2)
    
    const details2 = document.createElement('details')
    const summary2 = document.createElement('summary')
    summary2.textContent = 'Show content'
    details2.appendChild(summary2)
    const pre2 = document.createElement('pre')
    pre2.id = 'hook-json-content'
    pre2.textContent = hookJson
    details2.appendChild(pre2)
    step2.appendChild(details2)
    
    const pathNote2 = document.createElement('p')
    const pathCode2 = document.createElement('code')
    pathCode2.textContent = '.kiro/hooks/poltergeist-wards.json'
    pathNote2.textContent = 'Save to '
    pathNote2.appendChild(pathCode2)
    step2.appendChild(pathNote2)
    
    stepsList.appendChild(step2)
    
    // Step 3: Test your ward
    const step3 = document.createElement('li')
    const step3Title = document.createElement('strong')
    step3Title.textContent = 'Test your ward:'
    step3.appendChild(step3Title)
    
    const codeBlock = document.createElement('div')
    codeBlock.className = 'code-block'
    const copyBtn3 = document.createElement('button')
    copyBtn3.className = 'copy-btn'
    copyBtn3.dataset.copy = 'doctor-cmd'
    copyBtn3.textContent = '📋 Copy command'
    codeBlock.appendChild(copyBtn3)
    const pre3 = document.createElement('pre')
    pre3.id = 'doctor-cmd-content'
    pre3.textContent = 'node node_modules/@poltergeist/cli/dist/index.js doctor'
    codeBlock.appendChild(pre3)
    step3.appendChild(codeBlock)
    
    const verifyNote = document.createElement('p')
    verifyNote.textContent = 'Run this command to verify the ward is correctly installed.'
    step3.appendChild(verifyNote)
    
    stepsList.appendChild(step3)
    
    stepsDiv.appendChild(stepsList)
    container.appendChild(stepsDiv)
    
    const nextSteps = document.createElement('p')
    nextSteps.className = 'ward-next-steps'
    nextSteps.textContent = 'The ward will block agent writes on the next Kiro run.'
    container.appendChild(nextSteps)
    
    resultDiv.appendChild(container)
    resultDiv.style.display = 'block'; this.addDoneButton(resultDiv)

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
    
    const tooltip = document.createElement('div')
    tooltip.className = 'ghost-tooltip'
    
    const icon = document.createElement('span')
    icon.className = 'ghost-icon'
    icon.textContent = '👻'
    tooltip.appendChild(icon)
    
    const messageSpan = document.createElement('span')
    messageSpan.className = 'ghost-message'
    messageSpan.textContent = message
    tooltip.appendChild(messageSpan)
    
    const dismissBtn = document.createElement('button')
    dismissBtn.className = 'dismiss-nudge'
    dismissBtn.setAttribute('aria-label', 'Dismiss')
    dismissBtn.textContent = '×'
    tooltip.appendChild(dismissBtn)
    
    nudge.appendChild(tooltip)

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
