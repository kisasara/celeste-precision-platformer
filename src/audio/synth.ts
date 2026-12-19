// Procedural Web Audio API synthesizer for Celeste-grade SFX, tactile foley, and mountain wind drone.
// Includes DynamicsCompressorNode limiting, click-free attack ramps, pitch variety, rising crystal chains,
// and completely safe no-ops in headless environments or when AudioContext is unavailable.

import type { JumpKind, SimEvent } from '../sim/types';

const MUTE_STORAGE_KEY = 'celeste_platformer_muted';

type AudioCtxCtor = typeof AudioContext;

function getAudioContextCtor(): AudioCtxCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioCtxCtor;
    webkitAudioContext?: AudioCtxCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function jitter(base: number, pct = 0.05): number {
  return base * (1 + (Math.random() * 2 - 1) * pct);
}

export class SoundSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private windSrc: AudioBufferSourceNode | null = null;
  private windLfo: OscillatorNode | null = null;
  private windGain: GainNode | null = null;

  private wallSlideSrc: AudioBufferSourceNode | null = null;
  private wallSlideGain: GainNode | null = null;
  private wallSlideActive = false;

  private crystalChain = 0;
  private muted = false;

  constructor() {
    try {
      if (typeof localStorage !== 'undefined') {
        this.muted = localStorage.getItem(MUTE_STORAGE_KEY) === '1';
      }
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
      }
    } catch {
      // ignore storage errors
    }
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.48, now, 0.015);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;

    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.48;

        // Soft limiter to prevent clipping when dash + crystal + death stack
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -12;
        this.compressor.knee.value = 12;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = 0.003;
        this.compressor.release.value = 0.12;

        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);

        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.0);
        this.startWindDrone();
        this.initWallSlideLoop();
      } catch {
        this.ctx = null;
        this.masterGain = null;
        this.compressor = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
    }
    return buffer;
  }

  private startWindDrone(): void {
    if (this.windSrc || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 340;
      filter.Q.value = 2.6;

      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 155;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      const gain = this.ctx.createGain();
      gain.gain.value = 0.04;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      src.start();
      lfo.start();
      this.windSrc = src;
      this.windLfo = lfo;
      this.windGain = gain;
    } catch {
      // ignore audio graph errors
    }
  }

  private initWallSlideLoop(): void {
    if (this.wallSlideSrc || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1350;
      filter.Q.value = 1.9;

      const gain = this.ctx.createGain();
      gain.gain.value = 0;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      src.start();
      this.wallSlideSrc = src;
      this.wallSlideGain = gain;
    } catch {
      // ignore audio graph errors
    }
  }

  private ready(): boolean {
    if (this.muted || !this.ctx || !this.masterGain) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx.state === 'running';
  }

  public resetCrystalChain(): void {
    this.crystalChain = 0;
  }

  public setWallSlide(active: boolean): void {
    if (active === this.wallSlideActive) return;
    this.wallSlideActive = active;
    if (!this.wallSlideGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.wallSlideGain.gain.cancelScheduledValues(now);
    this.wallSlideGain.gain.setTargetAtTime(active && !this.muted ? 0.055 : 0, now, 0.025);
  }

  public handleEvents(events: readonly SimEvent[]): void {
    if (!events.length) return;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === 'land' || ev.type === 'respawn' || ev.type === 'death' || ev.type === 'room_clear') {
        this.crystalChain = 0;
      }
    }
    if (!this.ready()) return;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'jump':
          this.playJump(ev.kind);
          break;
        case 'land':
          this.playLand(ev.impactVy);
          break;
        case 'dash_start':
          this.playDash(ev.dirX, ev.dirY);
          break;
        case 'dash_end':
          this.playDashEnd();
          break;
        case 'spring':
          this.playSpring();
          break;
        case 'crystal':
          this.playCrystal();
          break;
        case 'crumble_shake':
          this.playCrumbleShake();
          break;
        case 'crumble_break':
          this.playCrumbleBreak();
          break;
        case 'zip_activate':
          this.playZipActivate();
          break;
        case 'berry_pickup':
          this.playBerryPickup();
          break;
        case 'berry_collect':
          this.playBerryCollect();
          break;
        case 'checkpoint':
          this.playCheckpoint();
          break;
        case 'death':
          this.playDeath();
          break;
        case 'respawn':
          this.playRespawn();
          break;
        case 'room_clear':
          this.playRoomClear();
          break;
        default:
          break;
      }
    }
  }

  public playFootstep(): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(jitter(1150, 0.12), now);
    filt.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.045, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);

    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.4, 0.042);
  }

  public playGrab(): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(jitter(720, 0.08), now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.065, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.038);
  }

  public playJump(kind: JumpKind): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const isWallBounce = kind === 'wall_bounce';
    const isHyperWave = kind === 'wave' || kind === 'hyper' || kind === 'super';
    const isWall = kind === 'wall' || kind === 'neutral_wall' || kind === 'wall_boost';

    if (isWallBounce) {
      // Bright dual-tone vertical launch for wall-bounce
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(jitter(310, 0.04), now);
      osc1.frequency.exponentialRampToValueAtTime(jitter(880, 0.04), now + 0.14);
      osc2.frequency.setValueAtTime(jitter(465, 0.04), now);
      osc2.frequency.exponentialRampToValueAtTime(jitter(1320, 0.04), now + 0.15);

      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(2600, now);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.2, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

      osc1.connect(filt);
      osc2.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.17);
      osc2.stop(now + 0.17);
      return;
    }

    if (isHyperWave) {
      // Filtered sawtooth sweep + crisp sub-thump for hyper/wave-dash
      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(jitter(240, 0.05), now);
      osc.frequency.exponentialRampToValueAtTime(jitter(690, 0.05), now + 0.13);

      filt.type = 'lowpass';
      filt.Q.value = 3.2;
      filt.frequency.setValueAtTime(900, now);
      filt.frequency.exponentialRampToValueAtTime(2400, now + 0.045);
      filt.frequency.exponentialRampToValueAtTime(1200, now + 0.14);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

      osc.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.155);

      // Sub-thump punch
      const sub = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(150, now);
      sub.frequency.exponentialRampToValueAtTime(55, now + 0.07);
      sg.gain.setValueAtTime(0.0001, now);
      sg.gain.linearRampToValueAtTime(0.18, now + 0.003);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      sub.connect(sg);
      sg.connect(this.masterGain);
      sub.start(now);
      sub.stop(now + 0.08);
      return;
    }

    // Standard ground, coyote, wall, or neutral wall jump
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const f0 = jitter(isWall ? 235 : 195, 0.05);
    const f1 = jitter(isWall ? 565 : 465, 0.05);
    const dur = 0.095;

    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + dur);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  public playLand(impactVy: number): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const intensity = Math.min(1, Math.max(0.12, (impactVy - 20) / 180));
    const now = this.ctx.currentTime;

    // Low thud with click-free attack
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(jitter(112, 0.06), now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.062);
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.003);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.075);

    // Soft snow crunch
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(jitter(920, 0.1), now);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.11 * intensity, now + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.058);
  }

  public playDash(dirX = 1, dirY = 0): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Directional pitch tilt: higher for up-dash, deeper for down-dash
    const tilt = dirY < -0.3 ? 1.14 : dirY > 0.3 ? 0.88 : dirX !== 0 ? 1.0 : 1.04;

    // Punchy sub-hit synced with hitstop crack
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(jitter(230 * tilt, 0.05), now);
    osc.frequency.exponentialRampToValueAtTime(52 * tilt, now + 0.13);
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(0.28, now + 0.003);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);

    // Filtered air-rip whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(jitter(1450 * tilt, 0.06), now);
    filt.frequency.exponentialRampToValueAtTime(340 * tilt, now + 0.15);
    filt.Q.value = 1.4;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.26, now + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, Math.random() * 1.0, 0.17);
  }

  public playDashEnd(): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(620, now);
    filt.frequency.exponentialRampToValueAtTime(220, now + 0.05);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.055, now + 0.004);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.06);
  }

  public playSpring(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(jitter(180, 0.04), now);
    osc.frequency.exponentialRampToValueAtTime(jitter(660, 0.04), now + 0.075);
    osc.frequency.exponentialRampToValueAtTime(jitter(490, 0.04), now + 0.17);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playCrystal(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Escalate pitch across mid-air crystal chains
    const semitones = Math.min(this.crystalChain, 6) * 2;
    const mult = Math.pow(2, semitones / 12);
    this.crystalChain++;

    const notes = [880 * mult, 1318.5 * mult, 1760 * mult];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.028;
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.13, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.21);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.23);
    }
  }

  public playCrumbleShake(): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = jitter(600, 0.1);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.1, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.085);
  }

  public playCrumbleBreak(): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(880, now);
    filt.frequency.exponentialRampToValueAtTime(180, now + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.0, 0.185);
  }

  public playZipActivate(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 460;
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.linearRampToValueAtTime(175, now + 0.15);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  public playBerryPickup(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(587.3, now);
    osc.frequency.setValueAtTime(784.0, now + 0.048);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playBerryCollect(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === notes.length - 1 ? 'sine' : 'triangle';
      const t = now + i * 0.048;
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.15, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    }
  }

  public playCheckpoint(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [440, 659.25];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.06;
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.13, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.2);
    }
  }

  public playDeath(): void {
    if (!this.ready() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Warm lowpass pop-shatter (~0.20s total, non-fatiguing on rapid retries)
    const osc = this.ctx.createOscillator();
    const filt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(jitter(240, 0.05), now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.19);

    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(1100, now);
    filt.frequency.exponentialRampToValueAtTime(240, now + 0.19);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    osc.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.21);

    // Crisp shatter burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.setValueAtTime(1600, now);
    nf.frequency.exponentialRampToValueAtTime(420, now + 0.16);
    nf.Q.value = 1.1;
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime(0.18, now + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    src.connect(nf);
    nf.connect(g2);
    g2.connect(this.masterGain);
    src.start(now, Math.random() * 0.8, 0.18);
  }

  public playRespawn(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.09);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playRoomClear(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [587.33, 739.99, 880, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(notes[i], t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.28);
    }
  }

  public dispose(): void {
    try {
      this.windSrc?.stop();
      this.windLfo?.stop();
      this.wallSlideSrc?.stop();
    } catch {
      // ignore if already stopped
    }
    this.windSrc = null;
    this.windLfo = null;
    this.wallSlideSrc = null;
    if (this.windGain) {
      this.windGain.disconnect();
      this.windGain = null;
    }
    if (this.wallSlideGain) {
      this.wallSlideGain.disconnect();
      this.wallSlideGain = null;
    }
    if (this.compressor) {
      this.compressor.disconnect();
      this.compressor = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
