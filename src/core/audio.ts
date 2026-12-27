import * as THREE from 'three';
import { storageGet, storageSet } from './storage';

const FILES: Record<string, number> = {
  cannon: 3, explosion: 5, step: 4, hit_metal: 3, missile: 3, laser: 2,
};
const SINGLE = ['enemy_shot', 'railgun_charge', 'engine_loop', 'drone_loop', 'ui_beep', 'jumpjet_loop', 'servo'];

/** Positional one-shots + loops on top of WebAudio, with a pure procedural battlefield wind/reactor ambience bed (no music). */
export class Audio {
  readonly ctx: AudioContext;
  private master: GainNode;
  private sfx: GainNode;
  private ambBus: GainNode;
  private ambVol: GainNode;
  private buffers = new Map<string, AudioBuffer[]>();
  private voiceCache = new Map<string, AudioBuffer>();
  private voiceSrc: AudioBufferSourceNode | null = null;
  private listenerPos = new THREE.Vector3();
  private lastPlay = new Map<string, number>();
  muted = false;
  private adMuted = false;
  private hiddenMuted = false;
  volumes = { master: 0.9, ambience: 0.6, sfx: 1.0 };
  /** Capture hook: logs every one-shot so footage can be re-scored offline in sync. */
  recorder: ((e: { name: string; idx: number; vol: number; rate: number }) => void) | null = null;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.25;
    this.master.connect(comp).connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
    this.ambVol = this.ctx.createGain(); this.ambVol.connect(this.master);
    this.ambBus = this.ctx.createGain(); this.ambBus.gain.value = 0.0; this.ambBus.connect(this.ambVol);
    try {
      const saved = JSON.parse(storageGet('iw_audio') ?? '{}');
      if (typeof saved.master === 'number') this.volumes.master = saved.master;
      if (typeof saved.ambience === 'number') this.volumes.ambience = saved.ambience;
      else if (typeof saved.music === 'number') this.volumes.ambience = saved.music;
      if (typeof saved.sfx === 'number') this.volumes.sfx = saved.sfx;
      this.muted = !!JSON.parse(storageGet('iw_muted') ?? 'false');
    } catch { /* defaults */ }
    this.applyVolumes();
    // Unlock WebAudio reliably on iOS Safari & Android Chrome on first user gesture
    const unlock = () => this.resume();
    addEventListener('pointerdown', unlock, { passive: true, once: true });
    addEventListener('touchstart', unlock, { passive: true, once: true });
  }

  async load(onProgress: (f: number) => void) {
    const jobs: [string, string][] = [];
    for (const [k, n] of Object.entries(FILES)) for (let i = 0; i < n; i++) jobs.push([k, `audio/${k}_${i}.mp3`]);
    for (const k of SINGLE) jobs.push([k, `audio/${k}.mp3`]);
    let done = 0;
    await Promise.all(jobs.map(async ([k, url]) => {
      try {
        const buf = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
        if (!this.buffers.has(k)) this.buffers.set(k, []);
        this.buffers.get(k)!.push(buf);
      } catch (e) { console.warn('audio', url, e); }
      onProgress(++done / jobs.length);
    }));
  }

  resume() { if (this.ctx.state !== 'running') this.ctx.resume(); }

  setMuted(m: boolean) { this.muted = m; try { storageSet('iw_muted', JSON.stringify(m)); } catch { /* ignore */ } this.applyVolumes(); }
  setAdMuted(m: boolean) { this.adMuted = m; this.applyVolumes(); }
  setHiddenMuted(m: boolean) { this.hiddenMuted = m; this.applyVolumes(); }
  setVolume(k: 'master' | 'ambience' | 'sfx', v: number) {
    this.volumes[k] = v;
    try { storageSet('iw_audio', JSON.stringify(this.volumes)); } catch { /* ignore */ }
    this.applyVolumes();
  }
  private applyVolumes() {
    this.master.gain.value = (this.muted || this.adMuted || this.hiddenMuted) ? 0 : this.volumes.master;
    this.ambVol.gain.value = this.volumes.ambience;
    this.sfx.gain.value = this.volumes.sfx;
  }

  setListener(pos: THREE.Vector3) { this.listenerPos.copy(pos); }

  /** Distance-attenuated one-shot. `minGap` throttles very rapid repeats of the same sound. */
  play(name: string, opts: { pos?: THREE.Vector3; volume?: number; rate?: number; minGap?: number; range?: number } = {}) {
    const list = this.buffers.get(name);
    if (!list?.length || this.muted || this.adMuted || this.hiddenMuted) return;
    const now = this.ctx.currentTime;
    if (opts.minGap && now - (this.lastPlay.get(name) ?? -1) < opts.minGap) return;
    this.lastPlay.set(name, now);
    let vol = opts.volume ?? 1;
    if (opts.pos) {
      const d = opts.pos.distanceTo(this.listenerPos);
      const range = opts.range ?? 160;
      vol *= 1 / (1 + (d / range) ** 2);
      if (vol < 0.01) return;
    }
    const src = this.ctx.createBufferSource();
    const idx = (Math.random() * list.length) | 0;
    src.buffer = list[idx];
    src.playbackRate.value = (opts.rate ?? 1) * (0.94 + Math.random() * 0.12);
    this.recorder?.({ name, idx, vol, rate: src.playbackRate.value });
    const g = this.ctx.createGain(); g.gain.value = vol;
    src.connect(g).connect(this.sfx);
    src.start();
  }

  loop(name: string, volume = 0.5) {
    const buf = this.buffers.get(name)?.[0];
    const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.sfx);
    if (!buf) return { gain: g, set: (_v: number, _r?: number) => {}, stop: () => {} };
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(g); src.start();
    g.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.3);
    return {
      gain: g,
      set: (v: number, rate?: number) => { g.gain.setTargetAtTime(v, this.ctx.currentTime, 0.08); if (rate) src.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.1); },
      stop: () => { g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2); setTimeout(() => { try { src.stop(); } catch { /* ignore */ } }, 800); },
    };
  }

  /** Pure non-musical desert wind storm + distant battlefield air rumble ambience (filtered pink noise). */
  startAmbience() {
    const ctx = this.ctx, t0 = ctx.currentTime;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    // Pink noise approximation for natural howling desert wind & atmospheric dust rumble
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.05;
      b6 = w * 0.115926;
    }
    const wind = ctx.createBufferSource();
    wind.buffer = buf; wind.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 260; bp.Q.value = 1.6;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.11;
    const lfoG = ctx.createGain(); lfoG.gain.value = 110;
    lfo.connect(lfoG).connect(bp.frequency); lfo.start(t0);
    const windG = ctx.createGain(); windG.gain.value = 0.55;
    wind.connect(bp).connect(windG).connect(this.ambBus);
    wind.start(t0);

    // Low atmospheric thunder/rumble bed
    const rumble = ctx.createBufferSource();
    rumble.buffer = buf; rumble.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 95;
    const rG = ctx.createGain(); rG.gain.value = 0.7;
    rumble.connect(lp).connect(rG).connect(this.ambBus);
    rumble.start(t0);

    this.ambBus.gain.setTargetAtTime(0.45, t0, 2.5);
  }

  /** Sub-bass ground shock thump on heavy footfalls (pure impact SFX, no tonal percussion). */
  stepThump() {
    if (this.muted || this.adMuted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.18);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.045));
    const src = ctx.createBufferSource(); src.buffer = buf;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 110;
    const g = ctx.createGain(); g.gain.value = 0.35;
    src.connect(lp).connect(g).connect(this.sfx);
    src.start(t);
  }

  setIntensity(v: number) { this.ambBus.gain.setTargetAtTime(0.35 + v * 0.35, this.ctx.currentTime, 1.5); }

  /** Plays a radio-filtered voice line on demand with a crisp cockpit static squelch (lazy cached, zero boot delay). */
  async playVoice(id: string) {
    if (this.muted || this.adMuted) return;
    try {
      if (this.voiceSrc) { try { this.voiceSrc.stop(); } catch { /* ignore */ } this.voiceSrc = null; }
      // Tiny 35ms radio squelch burst
      const ctx = this.ctx, t0 = ctx.currentTime;
      const slen = Math.floor(ctx.sampleRate * 0.04);
      const sbuf = ctx.createBuffer(1, slen, ctx.sampleRate);
      const sd = sbuf.getChannelData(0);
      for (let i = 0; i < slen; i++) sd[i] = (Math.random() * 2 - 1) * 0.14 * (1 - i / slen);
      const squelch = ctx.createBufferSource(); squelch.buffer = sbuf;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 1.8;
      squelch.connect(bp).connect(this.sfx); squelch.start(t0);

      let buf = this.voiceCache.get(id);
      if (!buf) {
        const res = await fetch(`audio/voice/${id}.mp3`);
        if (!res.ok) return;
        buf = await ctx.decodeAudioData(await res.arrayBuffer());
        this.voiceCache.set(id, buf);
      }
      if (this.muted || this.adMuted) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = 1.05;
      src.connect(g).connect(this.sfx);
      src.start();
      this.voiceSrc = src;
    } catch { /* fallback silently to subtitle text */ }
  }
}
