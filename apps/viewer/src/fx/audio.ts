/**
 * Procedural audio with WebAudio API
 * No samples, no third-party music - all synthesized
 */

export type SoundCue = 'ambient' | 'thunder' | 'stinger' | 'whoosh' | 'bell'

interface AudioLog {
  kind: SoundCue
  t: number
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

  private addLog(kind: SoundCue) {
    this.log.push({ kind, t: Date.now() })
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
}
