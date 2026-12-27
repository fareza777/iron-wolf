import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, ChromaticAberrationEffect, DepthOfFieldEffect,
} from 'postprocessing';
import { GradeEffect } from './grade';
import { N8AOPostPass } from 'n8ao';
import { storageGet, storageSet } from './storage';

export type Quality = 'low' | 'med' | 'high';

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly camera: THREE.PerspectiveCamera;
  private bloom: BloomEffect;
  private chroma: ChromaticAberrationEffect;
  private dof: DepthOfFieldEffect;
  private dofPass: EffectPass;
  private aoPass: N8AOPostPass | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private pixelRatio = 1;
  private frameTimes: number[] = [];
  private chromaPulse = 0;
  readonly isMobile: boolean;
  quality: Quality = 'med';

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene) {
    const dbg = new URLSearchParams(location.search);
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (coarse && Math.min(innerWidth, innerHeight) <= 900);
    const saved = (storageGet('iw_quality') as Quality | null);
    if (dbg.has('ao')) this.quality = 'high';
    else if (dbg.has('noao')) this.quality = 'med';
    else if (saved === 'low' || saved === 'med' || saved === 'high') this.quality = saved;
    else this.quality = this.isMobile ? 'low' : 'med';

    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, depth: true, powerPreference: 'high-performance' });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = this.isMobile ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.pixelRatio = Math.min(window.devicePixelRatio, this.maxDpr());
    this.gl.setPixelRatio(this.pixelRatio);

    this.camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.35, 2400);
    // Hardware WebGL2 MSAA: skip on mobile/LOW (mobile TBDR GPUs choke on multisampled HalfFloat buffers); 2x MED, 4x HIGH on desktop
    const msaa = this.isMobile ? 0 : (this.quality === 'high' ? 4 : this.quality === 'med' ? 2 : 0);
    this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType, multisampling: msaa });
    this.composer.addPass(new RenderPass(scene, this.camera));

    if (!dbg.has('noao') && !this.isMobile) {
      const ao = new N8AOPostPass(scene, this.camera, innerWidth, innerHeight);
      Object.assign(ao.configuration, { aoRadius: 4, distanceFalloff: 1.5, intensity: 2.0, gammaCorrection: false, halfRes: true, aoSamples: 6, denoiseSamples: 4, denoiseRadius: 6, color: new THREE.Color(0x0c0907) });
      ao.enabled = this.quality === 'high';
      this.aoPass = ao;
      this.composer.addPass(ao);
    }

    this.dof = new DepthOfFieldEffect(this.camera, { focusDistance: 30, focusRange: 30, bokehScale: 2.2, resolutionScale: 0.5 });
    this.dofPass = new EffectPass(this.camera, this.dof);
    this.dofPass.enabled = false;
    this.composer.addPass(this.dofPass);

    // Rich selective HDR bloom: crisp glow on beams, explosions, visors, jet plumes, and muzzle flashes
    this.bloom = new BloomEffect({ intensity: 1.12, luminanceThreshold: 0.94, luminanceSmoothing: 0.24, mipmapBlur: true, radius: 0.65 });
    this.chroma = new ChromaticAberrationEffect({ offset: new THREE.Vector2(0, 0), radialModulation: true, modulationOffset: 0.4 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    const vignette = new VignetteEffect({ offset: 0.34, darkness: 0.46 });
    this.composer.addPass(new EffectPass(this.camera, this.bloom, this.chroma, tone, vignette));
    this.composer.addPass(new EffectPass(this.camera, new GradeEffect()));

    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('orientationchange', () => setTimeout(() => this.resize(), 140));
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
  }

  private maxDpr() {
    if (this.isMobile) return this.quality === 'low' ? 1.0 : this.quality === 'med' ? 1.15 : 1.3;
    return this.quality === 'low' ? 1.0 : this.quality === 'med' ? 1.25 : 1.5;
  }

  bindSun(sun: THREE.DirectionalLight) {
    this.sunLight = sun;
    this.applyQuality(this.quality);
  }

  applyQuality(q: Quality) {
    this.quality = q;
    try { storageSet('iw_quality', q); } catch { /* ignore */ }
    if (this.aoPass) this.aoPass.enabled = q === 'high';
    this.composer.multisampling = this.isMobile ? 0 : (q === 'high' ? 4 : q === 'med' ? 2 : 0);
    if (this.sunLight) {
      const sz = q === 'low' ? 1024 : 2048;
      if (this.sunLight.shadow.mapSize.x !== sz) {
        this.sunLight.shadow.mapSize.set(sz, sz);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.pixelRatio = Math.min(window.devicePixelRatio, this.maxDpr());
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(w, h, false);
    this.composer.setSize(w, h, false);
  }

  setCinematic(on: boolean, focusTarget?: THREE.Vector3) {
    this.dofPass.enabled = on && this.quality !== 'low';
    if (focusTarget) this.dof.target = focusTarget;
  }

  pulseChroma(amount: number) { this.chromaPulse = Math.min(1, this.chromaPulse + amount); }

  render(dt: number) {
    this.chromaPulse = Math.max(0, this.chromaPulse - dt * 3.5);
    const o = this.chromaPulse * 0.0055;
    this.chroma.offset.set(o, o);
    this.composer.render(dt);
    this.adaptResolution(dt);
  }

  private adaptResolution(dt: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const max = Math.min(window.devicePixelRatio, this.maxDpr());
    const min = this.isMobile ? 0.62 : (this.quality === 'low' ? 0.65 : 0.78);
    let next = this.pixelRatio;
    if (avg > (this.isMobile ? 1 / 40 : 1 / 46)) next = Math.max(min, this.pixelRatio - 0.08);
    else if (avg < 1 / 56) next = Math.min(max, this.pixelRatio + 0.06);
    if (Math.abs(next - this.pixelRatio) > 0.02) { this.pixelRatio = next; this.resize(); }
  }
}
