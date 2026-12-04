/**
 * Procedural audio with WebAudio API
 * No samples, no third-party music - all synthesized
 */

export type SoundCue = 'ambient' | 'thunder' | 'stinger' | 'whoosh' | 'bell' | 'bubble' | 'rattle' | 'squeak' | 'cackle' | 'motif' | 
  'arrive' | 'read' | 'write' | 'shell' | 'subagent' | 'mcp' | 'ward_allow'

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
  private log: AudioLog[] = []
  private maxLogSize = 100

  // Master chain
  private masterGain: GainNode | null = null
  private compressor: DynamicsCompressorNode | null = null
  private bedBus: GainNode | null = null
  private fxBus: GainNode | null = null
  private lastWhooshMs = 0

  // Bed elements
  private bedCleanup: (() => void)[] = []

  // Rate limiting
  private eventTimestamps: number[] = []
  private sessionEventTimestamps: Map<string, number[]> = new Map()

  constructor() {
    // Audio starts off - user must enable it
  }

  public async start() {
    if (this.state !== 'off') return

    try {
      this.context = new AudioContext()
      this.state = 'running'

      // Build master chain: masterGain -> compressor -> destination
      this.masterGain = this.context.createGain()
      this.masterGain.gain.setValueAtTime(0.9, this.context.currentTime)

      this.compressor = this.context.createDynamicsCompressor()
      this.compressor.threshold.setValueAtTime(-18, this.context.currentTime)
      this.compressor.ratio.setValueAtTime(4, this.context.currentTime)
      this.compressor.attack.setValueAtTime(0.003, this.context.currentTime)
      this.compressor.release.setValueAtTime(0.25, this.context.currentTime)

      this.masterGain.connect(this.compressor)
      this.compressor.connect(this.context.destination)

      // Create buses
      this.bedBus = this.context.createGain()
      this.bedBus.gain.setValueAtTime(0.22, this.context.currentTime)  // bed under the events
      this.bedBus.connect(this.masterGain)

      this.fxBus = this.context.createGain()
      this.fxBus.gain.setValueAtTime(1.7, this.context.currentTime)  // events clearly above the bed
      this.fxBus.connect(this.masterGain)

      // Start living ambient bed
      this.startAmbient()
    } catch (err) {
      console.error('Failed to start audio:', err)
      this.state = 'off'
    }
  }

  public stop() {
    // Clean up bed
    for (const cleanup of this.bedCleanup) {
      cleanup()
    }
    this.bedCleanup = []

    if (this.context) {
      this.context.close()
      this.context = null
    }
    this.masterGain = null
    this.compressor = null
    this.bedBus = null
    this.fxBus = null
    this.state = 'off'
  }

  public mute() {
    if (this.masterGain && this.context) {
      const now = this.context.currentTime
      this.masterGain.gain.cancelScheduledValues(now)
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now)
      this.masterGain.gain.linearRampToValueAtTime(0, now + 0.15)
      this.state = 'muted'
    }
  }

  public unmute() {
    if (this.state === 'muted' && this.context && this.masterGain) {
      const now = this.context.currentTime
      this.masterGain.gain.cancelScheduledValues(now)
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now)
      this.masterGain.gain.linearRampToValueAtTime(0.9, now + 0.15)
      this.state = 'running'
    }
  }

  public getState(): 'off' | 'running' | 'muted' {
    return this.state
  }

  public getLog(): AudioLog[] {
    return [...this.log]
  }

  // Connect through fx bus with spatial positioning
  private spatialOut(pan: number, gain: number): AudioNode {
    const ctx = this.context!
    const g = ctx.createGain()
    g.gain.value = Math.max(0, Math.min(1.5, gain))
    const p = ctx.createStereoPanner()
    p.pan.value = Math.max(-1, Math.min(1, pan))
    g.connect(p)
    p.connect(this.fxBus!)
    return g
  }

  private addLog(kind: SoundCue, pan?: number, gain?: number) {
    this.log.push({ kind, t: Date.now(), wall: performance.now(), pan, gain })
    if (this.log.length > this.maxLogSize) {
      this.log.shift()
    }
  }

  private startAmbient() {
    if (!this.context || this.state !== 'running' || !this.bedBus) return

    this.addLog('ambient')

    // A minor pad with moving chords
    this.startPadVoices()

    // Wind with drifting parameters
    this.startWind()

    // Random atmospheric events
    this.scheduleAtmosphericEvent()
  }

  private startPadVoices() {
    const ctx = this.context!
    const now = ctx.currentTime

    // Three chord sequence: A minor -> F major -> E major -> back
    const chords = [
      { name: 'Am', freqs: [110, 130.81, 164.81] }, // A2, C3, E3
      { name: 'F', freqs: [87.31, 110, 130.81] },   // F2, A2, C3
      { name: 'E', freqs: [82.41, 103.83, 123.47] } // E2, G#2, B2
    ]

    let currentChordIndex = 0

    const createChord = () => {
      const chord = chords[currentChordIndex]
      const voices: Array<{ osc: OscillatorNode; gain: GainNode; filter: BiquadFilterNode; lfo: OscillatorNode; lfoGain: GainNode }> = []

      for (let i = 0; i < chord.freqs.length; i++) {
        const osc = ctx.createOscillator()
        osc.type = i === 0 ? 'triangle' : 'sine'
        osc.frequency.setValueAtTime(chord.freqs[i], now)

        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.setValueAtTime(800, now)
        filter.Q.setValueAtTime(1, now)

        // Slow LFO on filter cutoff
        const lfo = ctx.createOscillator()
        lfo.type = 'sine'
        lfo.frequency.setValueAtTime(0.05 + Math.random() * 0.05, now)
        const lfoGain = ctx.createGain()
        lfoGain.gain.setValueAtTime(200, now)
        lfo.connect(lfoGain)
        lfoGain.connect(filter.frequency)

        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0, now)
        gain.gain.linearRampToValueAtTime(0.08, now + 2)

        osc.connect(filter)
        filter.connect(gain)
        gain.connect(this.bedBus!)

        osc.start(now)
        lfo.start(now)

        voices.push({ osc, gain, filter, lfo, lfoGain })
      }

      return voices
    }

    let currentVoices = createChord()

    const transitionChord = () => {
      if (!this.context || this.state === 'off') return

      const now = this.context.currentTime
      
      // Fade out current
      for (const voice of currentVoices) {
        voice.gain.gain.cancelScheduledValues(now)
        voice.gain.gain.setValueAtTime(voice.gain.gain.value, now)
        voice.gain.gain.linearRampToValueAtTime(0, now + 2)
        voice.osc.stop(now + 2.1)
        voice.lfo.stop(now + 2.1)
      }

      // Move to next chord
      currentChordIndex = (currentChordIndex + 1) % chords.length

      // Fade in next
      currentVoices = createChord()

      // Schedule next transition
      setTimeout(transitionChord, 8000)
    }

    // Start chord transitions
    setTimeout(transitionChord, 8000)

    this.bedCleanup.push(() => {
      for (const voice of currentVoices) {
        try {
          voice.osc.stop()
          voice.lfo.stop()
        } catch {}
      }
    })
  }

  private startWind() {
    const ctx = this.context!
    const now = ctx.currentTime

    // White noise source
    const bufferSize = ctx.sampleRate * 2
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1
    }

    const noise = ctx.createBufferSource()
    noise.buffer = buffer
    noise.loop = true

    const bandpass = ctx.createBiquadFilter()
    bandpass.type = 'bandpass'
    bandpass.frequency.setValueAtTime(600, now)
    bandpass.Q.setValueAtTime(1, now)

    const windGain = ctx.createGain()
    windGain.gain.setValueAtTime(0.03, now)

    noise.connect(bandpass)
    bandpass.connect(windGain)
    windGain.connect(this.bedBus!)

    noise.start(now)

    // Drift parameters randomly
    const driftWind = () => {
      if (!this.context || this.state === 'off') return

      const now = this.context.currentTime
      const duration = 3 + Math.random() * 3

      const targetFreq = 400 + Math.random() * 600
      const targetGain = 0.02 + Math.random() * 0.04

      bandpass.frequency.cancelScheduledValues(now)
      bandpass.frequency.setValueAtTime(bandpass.frequency.value, now)
      bandpass.frequency.linearRampToValueAtTime(targetFreq, now + duration)

      windGain.gain.cancelScheduledValues(now)
      windGain.gain.setValueAtTime(windGain.gain.value, now)
      windGain.gain.linearRampToValueAtTime(targetGain, now + duration)

      setTimeout(driftWind, duration * 1000)
    }

    driftWind()

    this.bedCleanup.push(() => {
      try {
        noise.stop()
      } catch {}
    })
  }

  private scheduleAtmosphericEvent() {
    if (!this.context || this.state === 'off') return

    const delay = 10000 + Math.random() * 15000 // 10-25 seconds

    setTimeout(() => {
      if (!this.context || this.state === 'off') return

      const events = [
        () => this.playDistantBell(),
        () => this.playOwlHoot(),
        () => this.playCreakingFloor(),
        () => this.playDistantHowl()
      ]

      const event = events[Math.floor(Math.random() * events.length)]
      event()

      this.scheduleAtmosphericEvent()
    }, delay)
  }

  private playDistantBell() {
    const ctx = this.context!
    const now = ctx.currentTime

    // Church bell with inharmonic partials
    const partials = [220, 330.5, 457.3] // Inharmonic ratios

    for (const freq of partials) {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now)

      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0.05, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 4)

      // Feedback delay
      const delay = ctx.createDelay(1)
      delay.delayTime.setValueAtTime(0.3, now)
      const delayGain = ctx.createGain()
      delayGain.gain.setValueAtTime(0.3, now)

      osc.connect(gain)
      gain.connect(delay)
      delay.connect(delayGain)
      delayGain.connect(delay)
      gain.connect(this.bedBus!)
      delayGain.connect(this.bedBus!)

      osc.start(now)
      osc.stop(now + 4.1)
    }
  }

  private playOwlHoot() {
    const ctx = this.context!
    const now = ctx.currentTime

    // Two soft hoots
    for (let i = 0; i < 2; i++) {
      const hoot = ctx.createOscillator()
      hoot.type = 'sine'
      hoot.frequency.setValueAtTime(380, now + i * 0.6)

      // Vibrato
      const vibrato = ctx.createOscillator()
      vibrato.type = 'sine'
      vibrato.frequency.setValueAtTime(5, now + i * 0.6)
      const vibratoGain = ctx.createGain()
      vibratoGain.gain.setValueAtTime(10, now + i * 0.6)
      vibrato.connect(vibratoGain)
      vibratoGain.connect(hoot.frequency)

      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, now + i * 0.6)
      gain.gain.linearRampToValueAtTime(0.04, now + i * 0.6 + 0.05)
      gain.gain.linearRampToValueAtTime(0.04, now + i * 0.6 + 0.25)
      gain.gain.linearRampToValueAtTime(0, now + i * 0.6 + 0.35)

      hoot.connect(gain)
      gain.connect(this.bedBus!)

      hoot.start(now + i * 0.6)
      hoot.stop(now + i * 0.6 + 0.4)
      vibrato.start(now + i * 0.6)
      vibrato.stop(now + i * 0.6 + 0.4)
    }
  }

  private playCreakingFloor() {
    const ctx = this.context!
    const now = ctx.currentTime

    // Short pitched noise
    const bufferSize = ctx.sampleRate * 0.3
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1
    }

    const noise = ctx.createBufferSource()
    noise.buffer = buffer

    const bandpass = ctx.createBiquadFilter()
    bandpass.type = 'bandpass'
    bandpass.frequency.setValueAtTime(200, now)
    bandpass.frequency.linearRampToValueAtTime(350, now + 0.3)
    bandpass.Q.setValueAtTime(4, now)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.06, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3)

    noise.connect(bandpass)
    bandpass.connect(gain)
    gain.connect(this.bedBus!)

    noise.start(now)
  }

  private playDistantHowl() {
    const ctx = this.context!
    const now = ctx.currentTime

    // Sine glide with vibrato
    const howl = ctx.createOscillator()
    howl.type = 'sine'
    howl.frequency.setValueAtTime(300, now)
    howl.frequency.linearRampToValueAtTime(600, now + 0.8)
    howl.frequency.linearRampToValueAtTime(250, now + 1.6)

    const vibrato = ctx.createOscillator()
    vibrato.type = 'sine'
    vibrato.frequency.setValueAtTime(6, now)
    const vibratoGain = ctx.createGain()
    vibratoGain.gain.setValueAtTime(15, now)
    vibrato.connect(vibratoGain)
    vibratoGain.connect(howl.frequency)

    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.setValueAtTime(800, now)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.05, now + 0.3)
    gain.gain.linearRampToValueAtTime(0.05, now + 1.3)
    gain.gain.linearRampToValueAtTime(0, now + 1.6)

    howl.connect(lowpass)
    lowpass.connect(gain)
    gain.connect(this.bedBus!)

    howl.start(now)
    howl.stop(now + 1.7)
    vibrato.start(now)
    vibrato.stop(now + 1.7)
  }

  // Thunder: loud crack + rumble (ward block)
  public playThunder() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('thunder')
    const out = this.spatialOut(0, 1)

    // Initial crack: highpassed noise burst
    const crackBuffer = this.context.createBuffer(1, this.context.sampleRate * 0.05, this.context.sampleRate)
    const crackData = crackBuffer.getChannelData(0)
    for (let i = 0; i < crackData.length; i++) {
      crackData[i] = Math.random() * 2 - 1
    }

    const crack = this.context.createBufferSource()
    crack.buffer = crackBuffer

    const crackFilter = this.context.createBiquadFilter()
    crackFilter.type = 'highpass'
    crackFilter.frequency.setValueAtTime(1000, now)

    const crackGain = this.context.createGain()
    crackGain.gain.setValueAtTime(0.5, now)
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05)

    crack.connect(crackFilter)
    crackFilter.connect(crackGain)
    crackGain.connect(out)

    crack.start(now)

    // Rumble: brown noise lowpassed
    const rumbleBuffer = this.context.createBuffer(1, this.context.sampleRate * 2.5, this.context.sampleRate)
    const rumbleData = rumbleBuffer.getChannelData(0)
    let lastOut = 0
    for (let i = 0; i < rumbleData.length; i++) {
      const white = Math.random() * 2 - 1
      rumbleData[i] = lastOut = (lastOut + (0.02 * white)) / 1.02
      rumbleData[i] *= 3.5
    }

    const rumble = this.context.createBufferSource()
    rumble.buffer = rumbleBuffer

    const rumbleFilter = this.context.createBiquadFilter()
    rumbleFilter.type = 'lowpass'
    rumbleFilter.frequency.setValueAtTime(120, now)

    const rumbleGain = this.context.createGain()
    rumbleGain.gain.setValueAtTime(0.4, now + 0.05)
    rumbleGain.gain.exponentialRampToValueAtTime(0.001, now + 2.5)

    rumble.connect(rumbleFilter)
    rumbleFilter.connect(rumbleGain)
    rumbleGain.connect(out)

    rumble.start(now + 0.05)
  }

  // Stinger: dissonant organ chord (ward block)
  public playStinger() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('stinger')
    const out = this.spatialOut(0, 1)

    // A, C, D# - dissonant
    const freqs = [110, 130.81, 155.56]

    for (const freq of freqs) {
      const osc = this.context.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now)

      const gain = this.context.createGain()
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(0.25, now + 0.2)
      gain.gain.setValueAtTime(0.25, now + 1.6)
      gain.gain.linearRampToValueAtTime(0, now + 1.8)

      osc.connect(gain)
      gain.connect(out)

      osc.start(now)
      osc.stop(now + 1.9)
    }
  }

  public playWhoosh() {
    // at most one whoosh per 1.2 s (nine ghosts moving at once were a constant hiss)
    const nowMs = performance.now()
    if (nowMs - this.lastWhooshMs < 1200) return
    this.lastWhooshMs = nowMs
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('whoosh')
    const out = this.spatialOut(0, 0.8)

    // Airy whoosh
    const whoosh = this.context.createOscillator()
    whoosh.type = 'sine'
    whoosh.frequency.setValueAtTime(300, now)
    whoosh.frequency.exponentialRampToValueAtTime(900, now + 0.2)
    whoosh.frequency.exponentialRampToValueAtTime(400, now + 0.5)

    const whooshGain = this.context.createGain()
    whooshGain.gain.setValueAtTime(0, now)
    whooshGain.gain.linearRampToValueAtTime(0.15, now + 0.15)
    whooshGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5)

    whoosh.connect(whooshGain)
    whooshGain.connect(out)

    whoosh.start(now)
    whoosh.stop(now + 0.6)
  }

  public playBell() {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('bell')
    const out = this.spatialOut(0, 0.6)

    // Small bell with harmonics
    const freqs = [880, 1320, 1760]

    for (let i = 0; i < freqs.length; i++) {
      const osc = this.context.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freqs[i], now)

      const gain = this.context.createGain()
      const vol = 0.2 / (i + 1)
      gain.gain.setValueAtTime(vol, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8)

      osc.connect(gain)
      gain.connect(out)

      osc.start(now)
      osc.stop(now + 0.9)
    }
  }

  // Creature sounds - much louder and richer (3-5x)
  public playBubble(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('bubble', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Three-layer bubble
    for (let i = 0; i < 3; i++) {
      const bubble = this.context.createOscillator()
      bubble.type = 'sine'
      const baseFreq = 600 + i * 100
      bubble.frequency.setValueAtTime(baseFreq, now)
      bubble.frequency.exponentialRampToValueAtTime(baseFreq * 0.5, now + 0.12)

      const bubbleGain = this.context.createGain()
      bubbleGain.gain.setValueAtTime(0.15, now)
      bubbleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12)

      bubble.connect(bubbleGain)
      bubbleGain.connect(out)

      bubble.start(now)
      bubble.stop(now + 0.15)
    }
  }

  public playRattle(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('rattle', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Three-layer rattle: noise bursts + metallic clinks
    const bufferSize = this.context.sampleRate * 0.5
    const buffer = this.context.createBuffer(1, bufferSize, this.context.sampleRate)
    const data = buffer.getChannelData(0)
    
    for (let i = 0; i < bufferSize; i++) {
      const segment = Math.floor(i / (this.context.sampleRate * 0.03))
      if (segment % 3 === 0) {
        data[i] = (Math.random() * 2 - 1) * 0.8
      } else {
        data[i] = 0
      }
    }

    const noise = this.context.createBufferSource()
    noise.buffer = buffer
    
    const filter = this.context.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.setValueAtTime(1200, now)

    const noiseGain = this.context.createGain()
    noiseGain.gain.setValueAtTime(0.3, now)
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5)

    noise.connect(filter)
    filter.connect(noiseGain)
    noiseGain.connect(out)

    noise.start(now)

    // Metallic clinks
    for (let i = 0; i < 4; i++) {
      const clink = this.context.createOscillator()
      clink.type = 'sine'
      clink.frequency.setValueAtTime(2500 + Math.random() * 800, now + i * 0.08)

      const clinkGain = this.context.createGain()
      clinkGain.gain.setValueAtTime(0.12, now + i * 0.08)
      clinkGain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.06)

      clink.connect(clinkGain)
      clinkGain.connect(out)

      clink.start(now + i * 0.08)
      clink.stop(now + i * 0.08 + 0.08)
    }
  }

  public playSqueak(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('squeak', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Three-layer squeak with vibrato
    for (let i = 0; i < 3; i++) {
      const squeak = this.context.createOscillator()
      squeak.type = 'sine'
      const baseFreq = 2200 + i * 300
      squeak.frequency.setValueAtTime(baseFreq, now)
      squeak.frequency.exponentialRampToValueAtTime(baseFreq * 1.3, now + 0.1)

      const vibrato = this.context.createOscillator()
      vibrato.type = 'sine'
      vibrato.frequency.setValueAtTime(12, now)
      const vibratoGain = this.context.createGain()
      vibratoGain.gain.setValueAtTime(70, now)
      vibrato.connect(vibratoGain)
      vibratoGain.connect(squeak.frequency)

      const squeakGain = this.context.createGain()
      squeakGain.gain.setValueAtTime(0.12, now)
      squeakGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)

      squeak.connect(squeakGain)
      squeakGain.connect(out)

      squeak.start(now)
      squeak.stop(now + 0.2)
      vibrato.start(now)
      vibrato.stop(now + 0.2)
    }
  }

  public playCackle(pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('cackle', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Three-layer cackle with warble
    for (let i = 0; i < 3; i++) {
      const cackle = this.context.createOscillator()
      cackle.type = 'sawtooth'
      const baseFreq = 380 + i * 60
      cackle.frequency.setValueAtTime(baseFreq, now)
      cackle.frequency.exponentialRampToValueAtTime(baseFreq * 0.65, now + 0.7)

      const warble = this.context.createOscillator()
      warble.type = 'sine'
      warble.frequency.setValueAtTime(9, now)
      const warbleGain = this.context.createGain()
      warbleGain.gain.setValueAtTime(40, now)
      warble.connect(warbleGain)
      warbleGain.connect(cackle.frequency)

      const cackleGain = this.context.createGain()
      cackleGain.gain.setValueAtTime(0.15, now)
      cackleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7)

      cackle.connect(cackleGain)
      cackleGain.connect(out)

      cackle.start(now)
      cackle.stop(now + 0.75)
      warble.start(now)
      warble.stop(now + 0.75)
    }
  }

  public playMotif(hue: number, pan: number = 0, gain: number = 1) {
    if (!this.context || this.state !== 'running') return

    const now = this.context.currentTime
    this.addLog('motif', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Ghost motif based on hue - richer with 2 layers per note
    const baseFreq = 250 + (hue / 360) * 500
    const notes = [baseFreq, baseFreq * 1.25, baseFreq * 1.5]
    const duration = 0.18

    for (let i = 0; i < notes.length; i++) {
      // Two oscillators per note, slightly detuned
      for (let layer = 0; layer < 2; layer++) {
        const osc = this.context.createOscillator()
        osc.type = 'triangle'
        const freq = notes[i] * (layer === 0 ? 1.0 : 1.01)
        osc.frequency.setValueAtTime(freq, now + i * duration)

        const noteGain = this.context.createGain()
        noteGain.gain.setValueAtTime(0.15, now + i * duration)
        noteGain.gain.exponentialRampToValueAtTime(0.001, now + i * duration + duration)

        osc.connect(noteGain)
        noteGain.connect(out)

        osc.start(now + i * duration)
        osc.stop(now + i * duration + duration + 0.05)
      }
    }
  }

  // Rate limiting helpers
  private shouldPlayEvent(sessionId?: string): boolean {
    const now = performance.now()
    
    // Global rate limit: 6 cues per second
    this.eventTimestamps = this.eventTimestamps.filter(ts => now - ts < 1000)
    if (this.eventTimestamps.length >= 6) {
      return false
    }

    // Per-session rate limit: 2 per second
    if (sessionId) {
      const sessionTimestamps = this.sessionEventTimestamps.get(sessionId) || []
      const recentSessionTimestamps = sessionTimestamps.filter(ts => now - ts < 1000)
      this.sessionEventTimestamps.set(sessionId, recentSessionTimestamps)
      
      if (recentSessionTimestamps.length >= 2) {
        return false
      }
    }

    // Record this event
    this.eventTimestamps.push(now)
    if (sessionId) {
      const sessionTimestamps = this.sessionEventTimestamps.get(sessionId) || []
      sessionTimestamps.push(now)
      this.sessionEventTimestamps.set(sessionId, sessionTimestamps)
    }

    return true
  }

  // Track first event per session for ghost arrival
  private seenSessions = new Set<string>()

  // Every replayed or live event (main.ts); pan/gain place it where its ghost is
  public onEvent(e: { kind: string; tool?: string; op?: string; session?: string; hue: number; pan: number; gain: number }) {
    if (!this.context || this.state !== 'running') return

    // Rate limiting
    if (!this.shouldPlayEvent(e.session)) return

    const sessionId = e.session || 'unknown'

    // Session start or first event of a session: ghost arrives
    if (e.kind === 'session_start' || (!this.seenSessions.has(sessionId) && e.session)) {
      this.seenSessions.add(sessionId)
      this.playGhostArrive(e.hue, e.pan, e.gain)
      this.playWhoosh()
      return
    }

    // Ward events (handled by main.ts calling playThunder/playStinger, but log here)
    if (e.kind === 'ward_block') {
      return // main.ts plays thunder + stinger
    }

    if (e.kind === 'ward_allow') {
      this.playWardAllow(e.pan, e.gain)
      return
    }

    // Tool events: sound on tool_pre only (not tool_post)
    if (e.kind === 'tool_pre') {
      switch (e.op) {
        case 'read':
          this.playPageRustle(e.pan, e.gain)
          break
        case 'write':
          this.playQuillScratch(e.pan, e.gain)
          this.playMotif(e.hue, e.pan, e.gain)
          break
        case 'shell':
          this.playChains(e.pan, e.gain)
          break
        case 'subagent':
          this.playSubagentArrive(e.hue, e.pan, e.gain)
          break
      }
      return
    }

    // MCP events
    if (e.kind === 'mcp' || (e.tool && e.tool.includes('mcp'))) {
      this.playCrystalShimmer(e.pan, e.gain)
      return
    }
  }

  // Event-specific sounds
  private playGhostArrive(hue: number, pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('arrive', pan, gain)
    const out = this.spatialOut(pan, gain)

    // "ooOOoo" voice: two detuned sawtooths through formant filters, glide up a fifth and back
    const baseFreq = 200
    const targetFreq = baseFreq * 1.5 // Perfect fifth

    for (let i = 0; i < 2; i++) {
      const voice = ctx.createOscillator()
      voice.type = 'sawtooth'
      voice.frequency.setValueAtTime(baseFreq * (i === 0 ? 1.0 : 1.02), now)
      voice.frequency.linearRampToValueAtTime(targetFreq * (i === 0 ? 1.0 : 1.02), now + 0.6)
      voice.frequency.linearRampToValueAtTime(baseFreq * (i === 0 ? 1.0 : 1.02), now + 1.2)

      // Two formant filters
      const formant1 = ctx.createBiquadFilter()
      formant1.type = 'bandpass'
      formant1.frequency.setValueAtTime(500, now)
      formant1.Q.setValueAtTime(6, now)

      const formant2 = ctx.createBiquadFilter()
      formant2.type = 'bandpass'
      formant2.frequency.setValueAtTime(900, now)
      formant2.Q.setValueAtTime(6, now)

      const voiceGain = ctx.createGain()
      voiceGain.gain.setValueAtTime(0, now)
      voiceGain.gain.linearRampToValueAtTime(0.2, now + 0.3)
      voiceGain.gain.linearRampToValueAtTime(0.2, now + 0.9)
      voiceGain.gain.linearRampToValueAtTime(0, now + 1.2)

      voice.connect(formant1)
      formant1.connect(formant2)
      formant2.connect(voiceGain)
      voiceGain.connect(out)

      voice.start(now)
      voice.stop(now + 1.3)
    }
  }

  private playPageRustle(pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('read', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Highpassed noise with 3 quick amplitude flutters
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1
    }

    const noise = ctx.createBufferSource()
    noise.buffer = buffer

    const highpass = ctx.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.setValueAtTime(2000, now)

    const rustleGain = ctx.createGain()
    // Three flutters
    rustleGain.gain.setValueAtTime(0.25, now)
    rustleGain.gain.linearRampToValueAtTime(0.1, now + 0.05)
    rustleGain.gain.linearRampToValueAtTime(0.25, now + 0.1)
    rustleGain.gain.linearRampToValueAtTime(0.1, now + 0.15)
    rustleGain.gain.linearRampToValueAtTime(0.25, now + 0.2)
    rustleGain.gain.linearRampToValueAtTime(0, now + 0.25)

    noise.connect(highpass)
    highpass.connect(rustleGain)
    rustleGain.connect(out)

    noise.start(now)
  }

  private playQuillScratch(pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('write', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Bandpassed noise around 3 kHz with fast tremolo
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1
    }

    const noise = ctx.createBufferSource()
    noise.buffer = buffer

    const bandpass = ctx.createBiquadFilter()
    bandpass.type = 'bandpass'
    bandpass.frequency.setValueAtTime(3000, now)
    bandpass.Q.setValueAtTime(3, now)

    // Fast tremolo (AM)
    const tremolo = ctx.createOscillator()
    tremolo.type = 'sine'
    tremolo.frequency.setValueAtTime(15, now)
    const tremoloGain = ctx.createGain()
    tremoloGain.gain.setValueAtTime(0.1, now)
    tremolo.connect(tremoloGain)

    const scratchGain = ctx.createGain()
    scratchGain.gain.setValueAtTime(0.22, now)
    scratchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3)
    tremoloGain.connect(scratchGain.gain)

    noise.connect(bandpass)
    bandpass.connect(scratchGain)
    scratchGain.connect(out)

    noise.start(now)
    tremolo.start(now)
    tremolo.stop(now + 0.3)
  }

  private playChains(pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('shell', pan, gain)
    const out = this.spatialOut(pan, gain)

    // 6 metallic clinks
    for (let i = 0; i < 6; i++) {
      const clink = ctx.createOscillator()
      clink.type = 'sine'
      clink.frequency.setValueAtTime(2000 + Math.random() * 2000, now + i * 0.04)

      const clinkGain = ctx.createGain()
      clinkGain.gain.setValueAtTime(0.18, now + i * 0.04)
      clinkGain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.04 + 0.04)

      clink.connect(clinkGain)
      clinkGain.connect(out)

      clink.start(now + i * 0.04)
      clink.stop(now + i * 0.04 + 0.05)
    }

    // Low thud
    const thud = ctx.createOscillator()
    thud.type = 'sine'
    thud.frequency.setValueAtTime(80, now + 0.24)

    const thudGain = ctx.createGain()
    thudGain.gain.setValueAtTime(0.3, now + 0.24)
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5)

    thud.connect(thudGain)
    thudGain.connect(out)

    thud.start(now + 0.24)
    thud.stop(now + 0.6)
  }

  private playSubagentArrive(hue: number, pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('subagent', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Same as ghost arrive but an octave higher
    const baseFreq = 400
    const targetFreq = baseFreq * 1.5

    for (let i = 0; i < 2; i++) {
      const voice = ctx.createOscillator()
      voice.type = 'sawtooth'
      voice.frequency.setValueAtTime(baseFreq * (i === 0 ? 1.0 : 1.02), now)
      voice.frequency.linearRampToValueAtTime(targetFreq * (i === 0 ? 1.0 : 1.02), now + 0.6)
      voice.frequency.linearRampToValueAtTime(baseFreq * (i === 0 ? 1.0 : 1.02), now + 1.2)

      const formant1 = ctx.createBiquadFilter()
      formant1.type = 'bandpass'
      formant1.frequency.setValueAtTime(1000, now)
      formant1.Q.setValueAtTime(6, now)

      const formant2 = ctx.createBiquadFilter()
      formant2.type = 'bandpass'
      formant2.frequency.setValueAtTime(1800, now)
      formant2.Q.setValueAtTime(6, now)

      const voiceGain = ctx.createGain()
      voiceGain.gain.setValueAtTime(0, now)
      voiceGain.gain.linearRampToValueAtTime(0.18, now + 0.3)
      voiceGain.gain.linearRampToValueAtTime(0.18, now + 0.9)
      voiceGain.gain.linearRampToValueAtTime(0, now + 1.2)

      voice.connect(formant1)
      formant1.connect(formant2)
      formant2.connect(voiceGain)
      voiceGain.connect(out)

      voice.start(now)
      voice.stop(now + 1.3)
    }
  }

  private playCrystalShimmer(pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('mcp', pan, gain)
    const out = this.spatialOut(pan, gain)

    // 4 sine partials with chorus (detuned pair)
    const freqs = [1200, 1600, 2200, 3000]

    for (const freq of freqs) {
      for (let det = 0; det < 2; det++) {
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq * (det === 0 ? 1.0 : 1.005), now)

        const oscGain = ctx.createGain()
        oscGain.gain.setValueAtTime(0, now)
        oscGain.gain.linearRampToValueAtTime(0.08, now + 0.3)
        oscGain.gain.linearRampToValueAtTime(0.08, now + 0.7)
        oscGain.gain.linearRampToValueAtTime(0, now + 1.0)

        osc.connect(oscGain)
        oscGain.connect(out)

        osc.start(now)
        osc.stop(now + 1.1)
      }
    }
  }

  private playWardAllow(pan: number, gain: number) {
    const ctx = this.context!
    const now = ctx.currentTime
    this.addLog('ward_allow', pan, gain)
    const out = this.spatialOut(pan, gain)

    // Three rising chime notes: E5, G5, B5
    const freqs = [659.25, 783.99, 987.77]

    for (let i = 0; i < freqs.length; i++) {
      const chime = ctx.createOscillator()
      chime.type = 'sine'
      chime.frequency.setValueAtTime(freqs[i], now + i * 0.12)

      const chimeGain = ctx.createGain()
      chimeGain.gain.setValueAtTime(0.18, now + i * 0.12)
      chimeGain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.5)

      chime.connect(chimeGain)
      chime.connect(out)

      chime.start(now + i * 0.12)
      chime.stop(now + i * 0.12 + 0.6)
    }
  }
}
