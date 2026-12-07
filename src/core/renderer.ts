import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, NoiseEffect, BlendFunction, ChromaticAberrationEffect, SMAAEffect,
  HueSaturationEffect, BrightnessContrastEffect, DepthOfFieldEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly camera: THREE.PerspectiveCamera;
  private ao: N8AOPostPass;
  private bloom: BloomEffect;
  private chroma: ChromaticAberrationEffect;
  private dof: DepthOfFieldEffect;
  private dofPass: EffectPass;
  private grade: BrightnessContrastEffect;
  private pixelRatio = 1;
  private frameTimes: number[] = [];
  private chromaPulse = 0;

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, depth: true, powerPreference: 'high-performance' });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.pixelRatio = Math.min(window.devicePixelRatio, 1.25);
    this.gl.setPixelRatio(this.pixelRatio);

    this.camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 2500);
    this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, this.camera));

    this.ao = new N8AOPostPass(scene, this.camera, innerWidth, innerHeight);
    Object.assign(this.ao.configuration, {
      aoRadius: 5, distanceFalloff: 2, intensity: 2.6, gammaCorrection: false, halfRes: false, aoSamples: 10, denoiseSamples: 6, denoiseRadius: 8,
      color: new THREE.Color(0x0e0a07), depthAwareUpsampling: true,
    });
    const flags = new URLSearchParams(location.search);
    this.ao.enabled = flags.has('ao');
    this.composer.addPass(this.ao);

    this.dof = new DepthOfFieldEffect(this.camera, { focusDistance: 30, focusRange: 30, bokehScale: 2.5, resolutionScale: 0.5 });
    this.dofPass = new EffectPass(this.camera, this.dof);
    this.dofPass.enabled = false;
    this.composer.addPass(this.dofPass);

    this.bloom = new BloomEffect({ intensity: 0.9, luminanceThreshold: 0.9, luminanceSmoothing: 0.25, mipmapBlur: true, radius: 0.72 });
    this.chroma = new ChromaticAberrationEffect({ offset: new THREE.Vector2(0.0006, 0.0006), radialModulation: true, modulationOffset: 0.35 });
    this.grade = new BrightnessContrastEffect({ brightness: 0, contrast: 0.16 });
    const sat = new HueSaturationEffect({ saturation: 0.04, hue: 0 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    const vignette = new VignetteEffect({ offset: 0.28, darkness: 0.62 });
    const noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false });
    noise.blendMode.opacity.value = 0.07;
    this.composer.addPass(new EffectPass(this.camera, this.bloom, this.chroma));
    this.composer.addPass(new EffectPass(this.camera, tone));
    this.composer.addPass(new EffectPass(this.camera, this.grade, sat, vignette, noise, new SMAAEffect()));
    if (flags.has('nopost')) this.composer.passes.slice(1).forEach((p) => (p.enabled = false));

    this.resize();
    addEventListener('resize', () => this.resize());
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
    this.dofPass.enabled = on;
    if (focusTarget) this.dof.target = focusTarget;
  }

  pulseChroma(amount: number) { this.chromaPulse = Math.min(1, this.chromaPulse + amount); }

  render(dt: number) {
    this.chromaPulse = Math.max(0, this.chromaPulse - dt * 2.5);
    const o = 0.0006 + this.chromaPulse * 0.006;
    this.chroma.offset.set(o, o);
    this.composer.render(dt);
    this.adaptResolution(dt);
  }

  // Keep framerate on integrated GPUs by scaling internal resolution.
  private adaptResolution(dt: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 45) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const max = Math.min(window.devicePixelRatio, 1.25);
    let next = this.pixelRatio;
    if (avg > 1 / 40) next = Math.max(0.55, this.pixelRatio - 0.1);
    else if (avg < 1 / 57) next = Math.min(max, this.pixelRatio + 0.05);
    if (Math.abs(next - this.pixelRatio) > 0.01) { this.pixelRatio = next; this.resize(); }
  }
}
