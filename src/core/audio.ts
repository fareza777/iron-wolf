import * as THREE from 'three';

const FILES: Record<string, number> = {
  cannon: 3, explosion: 5, step: 4, hit_metal: 3, missile: 3, laser: 2,
};
const SINGLE = ['enemy_shot', 'railgun_charge', 'engine_loop', 'drone_loop', 'ui_beep', 'jumpjet_loop', 'servo'];

/** Positional one-shots + loops on top of WebAudio, with a procedural cinematic drone bed. */
export class Audio {
  readonly ctx: AudioContext;
  private master: GainNode;
  private sfx: GainNode;
  private music: GainNode;
  private buffers = new Map<string, AudioBuffer[]>();
  private listenerPos = new THREE.Vector3();
  private lastPlay = new Map<string, number>();
  muted = false;
  private musicVol!: GainNode;
  volumes = { master: 0.9, music: 0.6, sfx: 1.0 };
  /** Capture hook: logs every one-shot so footage can be re-scored offline in sync. */
  recorder: ((e: { name: string; idx: number; vol: number; rate: number }) => void) | null = null;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.25;
    this.master.connect(comp).connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
    this.musicVol = this.ctx.createGain(); this.musicVol.connect(this.master);
    this.music = this.ctx.createGain(); this.music.gain.value = 0.0; this.music.connect(this.musicVol);
    try { Object.assign(this.volumes, JSON.parse(localStorage.getItem('iw_audio') ?? '{}')); this.muted = !!JSON.parse(localStorage.getItem('iw_muted') ?? 'false'); } catch { /* defaults */ }
    this.applyVolumes();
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

  setMuted(m: boolean) { this.muted = m; localStorage.setItem('iw_muted', JSON.stringify(m)); this.applyVolumes(); }
  setVolume(k: 'master' | 'music' | 'sfx', v: number) { this.volumes[k] = v; localStorage.setItem('iw_audio', JSON.stringify(this.volumes)); this.applyVolumes(); }
  private applyVolumes() {
    this.master.gain.value = this.muted ? 0 : this.volumes.master;
    this.musicVol.gain.value = this.volumes.music;
    this.sfx.gain.value = this.volumes.sfx;
  }

  setListener(pos: THREE.Vector3) { this.listenerPos.copy(pos); }

  /** Distance-attenuated one-shot. `minGap` throttles very rapid repeats of the same sound. */
  play(name: string, opts: { pos?: THREE.Vector3; volume?: number; rate?: number; minGap?: number; range?: number } = {}) {
    const list = this.buffers.get(name);
    if (!list?.length || this.muted) return;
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
      stop: () => { g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2); setTimeout(() => src.stop(), 800); },
    };
  }

  /** Deep, evolving war-drone + taiko-like pulses, synthesized so no music licensing is needed. */
  startScore() {
    const ctx = this.ctx, t0 = ctx.currentTime;
    const bus = ctx.createGain(); bus.gain.value = 1; bus.connect(this.music);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.connect(bus);
    for (const [f, d] of [[41.2, 0], [61.7, 3], [82.4, 6], [55, 9]] as const) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d;
      const g = ctx.createGain(); g.gain.value = 0.05;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05 + Math.random() * 0.07;
      const lg = ctx.createGain(); lg.gain.value = 0.035; lfo.connect(lg).connect(g.gain); lfo.start();
      o.connect(g).connect(lp); o.start(t0);
    }
    this.music.gain.setTargetAtTime(0.5, t0, 4);
    this.scorePulse = () => {
      const t = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.45);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g).connect(bus); o.start(t); o.stop(t + 1);
    };
  }
  scorePulse: () => void = () => {};
  setIntensity(v: number) { this.music.gain.setTargetAtTime(0.35 + v * 0.45, this.ctx.currentTime, 1.5); }
}
