// Generative local ambience: soft rain + low hum, gets livelier when agents work.
// Pure WebAudio, no audio files, only starts after a user gesture.

export class Ambience {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseGain = null;
    this.humGain = null;
    this.noiseFilter = null;
    this.sources = [];
    this.on = false;
    this.level = 0;
    this.lastApplied = -1;
    this.lastAppliedAt = 0;
  }

  async start() {
    if (this.on) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    this.ctx = ctx;
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* ignore */ }
    }

    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);
    this.master = master;

    // Rain: looping white noise through a low-pass filter.
    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.4;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.075;
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.start();
    this.noiseFilter = filter;
    this.noiseGain = noiseGain;
    this.sources.push(noise);

    // Slow swell on the rain so it breathes.
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.09;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.018;
    swell.connect(swellDepth);
    swellDepth.connect(noiseGain.gain);
    swell.start();
    this.sources.push(swell);

    // Low workshop hum: two detuned oscillators.
    const humGain = ctx.createGain();
    humGain.gain.value = 0.015;
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 420;
    humFilter.connect(humGain);
    humGain.connect(master);
    for (const [freq, type, gain] of [[110, 'sine', 0.6], [165, 'triangle', 0.35], [220.6, 'sine', 0.18]]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gain;
      osc.connect(g);
      g.connect(humFilter);
      osc.start();
      this.sources.push(osc);
    }
    this.humGain = humGain;

    master.gain.setTargetAtTime(0.42, ctx.currentTime, 1.1);
    this.on = true;
    this.lastApplied = -1;
    this.applyLevel();
  }

  stop() {
    this.on = false;
    const ctx = this.ctx;
    const master = this.master;
    const sources = this.sources;
    this.ctx = null;
    this.master = null;
    this.sources = [];
    this.noiseGain = null;
    this.humGain = null;
    this.noiseFilter = null;
    if (!ctx) return;
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.25);
    } catch { /* ignore */ }
    setTimeout(() => {
      for (const src of sources) {
        try { src.stop(); } catch { /* ignore */ }
      }
      try { ctx.close(); } catch { /* ignore */ }
    }, 900);
  }

  toggle() {
    if (this.on) this.stop();
    else void this.start();
    return this.on;
  }

  setActivity(level) {
    this.level = Math.max(0, Math.min(1, level));
    const now = performance.now();
    if (Math.abs(this.level - this.lastApplied) < 0.015 && now - this.lastAppliedAt < 300) return;
    this.applyLevel();
  }

  applyLevel() {
    this.lastApplied = this.level;
    this.lastAppliedAt = performance.now();
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const lvl = this.level;
    try {
      this.master.gain.setTargetAtTime(0.34 + lvl * 0.3, t, 0.6);
      if (this.noiseFilter) this.noiseFilter.frequency.setTargetAtTime(720 + lvl * 1500, t, 0.6);
      if (this.noiseGain) this.noiseGain.gain.setTargetAtTime(0.065 + lvl * 0.045, t, 0.6);
      if (this.humGain) this.humGain.gain.setTargetAtTime(0.012 + lvl * 0.035, t, 0.6);
    } catch { /* ignore */ }
  }
}
