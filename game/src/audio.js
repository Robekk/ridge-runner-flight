// audio.js — all sound is synthesised with WebAudio: a piston engine tied to
// throttle, wind noise tied to airspeed, ring chimes, touchdown squeaks and
// crash thuds. No audio files, nothing fetched.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.beepTimer = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, pitch follows throttle.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    const gB = ctx.createGain();
    gB.gain.value = 0.4;
    this.oscA.connect(this.engineFilter);
    this.oscB.connect(gB);
    gB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.oscA.start();
    this.oscB.start();

    // Wind: looped noise buffer through a bandpass.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = buf;
    this.windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 700;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSrc.start();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  // Continuous state: call every frame while flying.
  update(dt, s) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const running = s.fuel > 0 && !s.crashed;
    const rpm = running ? 0.25 + s.throttle * 0.75 : 0;
    const freq = 34 + rpm * 86 + s.speed * 0.22;
    this.oscA.frequency.setTargetAtTime(freq, t, 0.06);
    this.oscB.frequency.setTargetAtTime(freq * 1.5 + 3, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(300 + rpm * 900, t, 0.08);
    this.engineGain.gain.setTargetAtTime(running ? 0.05 + rpm * 0.13 : 0, t, 0.09);
    this.windGain.gain.setTargetAtTime(Math.min(0.16, s.speed * 0.0018), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(500 + s.speed * 9, t, 0.1);

    if (s.stalled && !s.onGround) {
      this.beepTimer -= dt;
      if (this.beepTimer <= 0) {
        this.beepTimer = 0.42;
        this.tone(880, 0.09, 0.05, 'square');
      }
    }
  }

  tone(freq, dur, vol, type = 'sine', when = 0, slideTo = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noiseBurst(dur, vol, filterFreq) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterFreq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  chime() {
    this.tone(1318, 0.16, 0.07);
    this.tone(1975, 0.24, 0.05, 'sine', 0.07);
  }
  squeak() {
    this.noiseBurst(0.14, 0.1, 2600);
    this.tone(2100, 0.1, 0.02, 'sine', 0, 1500);
  }
  thud(intensity = 1) {
    this.noiseBurst(0.32, 0.22 * intensity, 320);
    this.tone(90, 0.3, 0.16 * intensity, 'sine', 0, 42);
  }
  scrape() {
    this.noiseBurst(0.12, 0.08, 1800);
  }
  click() {
    this.tone(620, 0.05, 0.04, 'triangle');
  }
}
