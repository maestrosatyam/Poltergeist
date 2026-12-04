/**
 * Procedural audio with WebAudio API
 * No samples, no third-party music - all synthesized
 */

export type SoundCue = 'ambient' | 'thunder' | 'stinger' | 'whoosh' | 'bell' | 'bubble' | 'rattle' | 'squeak' | 'cackle' | 'motif'

interface AudioLog {
  kind: SoundCue
  t: number
  wall: number
  pan?: number
  gain?: number
}

export class ProceduralAudio {
  private context: AudioContext | null = null
  private state: 'off' | 'running' | 'muted' = 'off'
  private ambientNode: OscillatorNode | null = null
  private ambientGain: GainNode | null = null
  private windNode: OscillatorNode | null = null
  private windGain: GainNode | null = null
  private log: AudioLog[] = []
  private maxLogSize = 100

  constructor() {
    // Audio starts off - user must enable it
  }

  public async start() {
    if (this.state !== 'off') return

    try {
      this.context = new AudioContext()
      this.state = 'running'

      // Start ambient drone
      this.startAmbient()
    } catch (err) {
      console.error('Failed to start audio:', err)
      this.state = 'off'
    }
  }

  public stop() {
    if (this.context) {
      this.context.close()
      this.context = null
    }
    this.ambientNode = null
    this.ambientGain = null
    this.windNode = null
    this.windGain = null
    this.state = 'off'
  }

  public mute() {
    if (this.ambientGain) {
      this.ambientGain.gain.setValueAtTime(0, this.context!.currentTime)
    }
    if (this.windGain) {
      this.windGain.gain.setValueAtTime(0, this.context!.currentTime)
    }
    this.state = 'muted'
  }

  public unmute() {
    if (this.state === 'muted' && this.context) {
      this.state = 'running'
      if (this.ambientGain) {
        this.ambientGain.gain.setValueAtTime(0.03, this.context.currentTime)
      }
      if (this.windGain) {
        this.windGain.gain.setValueAtTime(0.015, this.context.currentTime)
      }
    }
  }

  public getState(): 'off' | 'running' | 'muted' {
    return this.state
  }

  public getLog(): AudioLog[] {
    return [...this.log]
  }

  // Where a sound sits: left/right from its place on screen, quieter when it is off screen or far away
  private spatialOut(pan: number, gain: number): AudioNode {
    const ctx = this.context!
    const g = ctx.createGain()
    g.gain.value = Math.max(0, Math.min(1.5, gain))
    const p = ctx.createStereoPanner()
    p.pan.value = Math.max(-1, Math.min(1, pan))
    g.connect(p)
    p.connect(ctx.destination)
    return g
  }

  private addLog(kind: SoundCue, pan?: number, gain?: number) {
    this.log.push({ kind, t: Date.now(), wall: performance.now(), pan, gain })
    if (this.log.length > this.maxLogSize) {
      this.log.shift()
    }
  }

  private startAmbient() {
    if (!this.context || this.state !== 'running') return

    // Low drone (sub-bass organ-like)
    this.ambientNode = this.context.createOscillator()
    this.ambientNode.type = 'sine'
    this.ambientNode.frequency.setValueAtTime(55, this.context.currentTime) // A1 note

    this.ambientGain = this.context.createGain()
    this.ambientGain.gain.setValueAtTime(0.03, this.context.currentTime)

    this.ambientNode.connect(this.ambientGain)
    this.ambientGain.connect(this.context.destination)
    this.ambientNode.start()

    this.addLog('ambient')

    // Wind bed (noise-like)
    this.windNode = this.context.createOscillator()
    this.windNode.type = 'sawtooth'
    this.windNode.frequency.setValueAtTime(80, this.context.currentTime)

    this.windGain = this.context.createGain()
    this.windGain.gain.setValueAtTime(0.015, this.context.currentTime)

    // LFO for wind variation
    const windLFO = this.context.createOscillator()
    windLFO.type = 'sine'
    windLFO.frequency.setValueAtTime(0.3, this.context.currentTime)
    
    const windLFOGain = this.context.createGain()
    windLFOGain.gain.setValueAtTime(0.01, this.context.currentTime)
    
    windLFO.connect(windLFOGain)
    windLFOGain.connect(this.windGain.gain)

    this.windNode.connect(this.windGain)
    this.windGain.connect(this.context.destination)
    
    this.windNode.start()
    windLFO.start()
  }

  public playThunder() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('thunder')

    // Thunder rumble (sweep down)
    const thunder = this.context.createOscillator()
    thunder.type = 'sawtooth'
    thunder.frequency.setValueAtTime(150, now)
    thunder.frequency.exponentialRampToValueAtTime(40, now + 0.8)

    const thunderGain = this.context.createGain()
    thunderGain.gain.setValueAtTime(0.08, now)
    thunderGain.gain.exponentialRampToValueAtTime(0.001, now + 0.8)

    // Add noise component with buffer
    const bufferSize = this.context.sampleRate * 0.8
    const buffer = this.context.createBuffer(1, bufferSize, this.context.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1
    }

    const noise = this.context.createBufferSource()
    noise.buffer = buffer
    
    const noiseGain = this.context.createGain()
    noiseGain.gain.setValueAtTime(0.03, now)
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.8)

    noise.connect(noiseGain)
    noiseGain.connect(this.context.destination)

    thunder.connect(thunderGain)
    thunderGain.connect(this.context.destination)

    thunder.start(now)
    thunder.stop(now + 0.8)
    noise.start(now)
    noise.stop(now + 0.8)
  }

  public playStinger() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('stinger')

    // Low organ stinger (ominous chord)
    const freqs = [65.41, 82.41, 98.00] // C2, E2, G2 (minor chord)

    for (const freq of freqs) {
      const osc = this.context.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now)

      const gain = this.context.createGain()
      gain.gain.setValueAtTime(0.04, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.5)

      osc.connect(gain)
      gain.connect(this.context.destination)

      osc.start(now)
      osc.stop(now + 1.5)
    }
  }

  public playWhoosh() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('whoosh')

    // Soft whoosh (sweep up and down)
    const whoosh = this.context.createOscillator()
    whoosh.type = 'sine'
    whoosh.frequency.setValueAtTime(200, now)
    whoosh.frequency.exponentialRampToValueAtTime(800, now + 0.15)
    whoosh.frequency.exponentialRampToValueAtTime(300, now + 0.4)

    const whooshGain = this.context.createGain()
    whooshGain.gain.setValueAtTime(0.02, now)
    whooshGain.gain.linearRampToValueAtTime(0.05, now + 0.1)
    whooshGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4)

    whoosh.connect(whooshGain)
    whooshGain.connect(this.context.destination)

    whoosh.start(now)
    whoosh.stop(now + 0.4)
  }

  public playBell() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('bell')

    // Small bell (high frequency with harmonics)
    const freqs = [800, 1200, 1600] // Bell harmonics

    for (let i = 0; i < freqs.length; i++) {
      const osc = this.context.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freqs[i], now)

      const gain = this.context.createGain()
      const vol = 0.03 / (i + 1) // Diminishing harmonics
      gain.gain.setValueAtTime(vol, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6)

      osc.connect(gain)
      gain.connect(this.context.destination)

      osc.start(now)
      osc.stop(now + 0.6)
    }
  }

  public playBubble(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('bubble', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Bubble pop (short burst with quick pitch drop)
    const bubble = this.context.createOscillator()
    bubble.type = 'sine'
    bubble.frequency.setValueAtTime(600, now)
    bubble.frequency.exponentialRampToValueAtTime(300, now + 0.1)

    const bubbleGain = this.context.createGain()
    bubbleGain.gain.setValueAtTime(0.04, now)
    bubbleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1)

    bubble.connect(bubbleGain)
    bubbleGain.connect(out)

    bubble.start(now)
    bubble.stop(now + 0.1)
  }

  public playRattle(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('rattle', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Skeleton rattle (rapid noise bursts)
    const bufferSize = this.context.sampleRate * 0.4
    const buffer = this.context.createBuffer(1, bufferSize, this.context.sampleRate)
    const data = buffer.getChannelData(0)
    
    // Create rattle pattern with gaps
    for (let i = 0; i < bufferSize; i++) {
      const segment = Math.floor(i / (this.context.sampleRate * 0.05))
      if (segment % 2 === 0) {
        data[i] = (Math.random() * 2 - 1) * 0.5
      } else {
        data[i] = 0
      }
    }

    const noise = this.context.createBufferSource()
    noise.buffer = buffer
    
    const noiseGain = this.context.createGain()
    noiseGain.gain.setValueAtTime(0.06, now)
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4)

    // Filter to make it more bone-like
    const filter = this.context.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.setValueAtTime(800, now)

    noise.connect(filter)
    filter.connect(noiseGain)
    noiseGain.connect(out)

    noise.start(now)
    noise.stop(now + 0.4)
  }

  public playSqueak(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('squeak', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Bat squeak (high pitch with vibrato)
    const squeak = this.context.createOscillator()
    squeak.type = 'sine'
    squeak.frequency.setValueAtTime(2000, now)
    squeak.frequency.exponentialRampToValueAtTime(2800, now + 0.08)

    // Vibrato
    const vibrato = this.context.createOscillator()
    vibrato.type = 'sine'
    vibrato.frequency.setValueAtTime(10, now)
    
    const vibratoGain = this.context.createGain()
    vibratoGain.gain.setValueAtTime(50, now)
    
    vibrato.connect(vibratoGain)
    vibratoGain.connect(squeak.frequency)

    const squeakGain = this.context.createGain()
    squeakGain.gain.setValueAtTime(0.03, now)
    squeakGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15)

    squeak.connect(squeakGain)
    squeakGain.connect(out)

    squeak.start(now)
    squeak.stop(now + 0.15)
    vibrato.start(now)
    vibrato.stop(now + 0.15)
  }

  public playCackle(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('cackle', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Witch cackle (descending pitch with warble)
    const cackle = this.context.createOscillator()
    cackle.type = 'sawtooth'
    cackle.frequency.setValueAtTime(400, now)
    cackle.frequency.exponentialRampToValueAtTime(250, now + 0.6)

    // Warble (fast vibrato)
    const warble = this.context.createOscillator()
    warble.type = 'sine'
    warble.frequency.setValueAtTime(8, now)
    
    const warbleGain = this.context.createGain()
    warbleGain.gain.setValueAtTime(30, now)
    
    warble.connect(warbleGain)
    warbleGain.connect(cackle.frequency)

    const cackleGain = this.context.createGain()
    cackleGain.gain.setValueAtTime(0.05, now)
    cackleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6)

    cackle.connect(cackleGain)
    cackleGain.connect(out)

    cackle.start(now)
    cackle.stop(now + 0.6)
    warble.start(now)
    warble.stop(now + 0.6)
  }

  public playMotif(hue: number, pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('motif', pan, gain)

    // Ghost motif: short original melody based on ghost color
    // Map hue (0-360) to base frequency (200-800 Hz)
    const baseFreq = 200 + (hue / 360) * 600
    
    // Simple 3-note motif
    const notes = [baseFreq, baseFreq * 1.25, baseFreq * 1.5]
    const duration = 0.15

    // Panner for spatial audio
    const panner = this.context.createStereoPanner()
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now)

    for (let i = 0; i < notes.length; i++) {
      const osc = this.context.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(notes[i], now + i * duration)

      const noteGain = this.context.createGain()
      const vol = 0.03 * gain
      noteGain.gain.setValueAtTime(vol, now + i * duration)
      noteGain.gain.exponentialRampToValueAtTime(0.001, now + i * duration + duration)

      osc.connect(noteGain)
      noteGain.connect(panner)
      panner.connect(this.context.destination)

      osc.start(now + i * duration)
      osc.stop(now + i * duration + duration)
    }
  }

  // Every replayed or live event (main.ts); pan/gain place it where its ghost is. Sound design: see session III.
  public onEvent(_e: { kind: string; tool?: string; op?: string; session?: string; hue: number; pan: number; gain: number }) {
    if (!this.context || this.state !== 'running') return
  }
}
