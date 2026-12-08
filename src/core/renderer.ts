import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, ChromaticAberrationEffect, DepthOfFieldEffect, Effect,
} from 'postprocessing';
import { GradeEffect } from './grade';
import { N8AOPostPass } from 'n8ao';

/** Replaces NaN/Inf pixels before DOF/bloom: one bad pixel otherwise spreads through the bloom mip chain into a black frame. */
class SanitizeEffect extends Effect {
  constructor() {
    super('Sanitize', /* glsl */ `void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
      vec3 c = inputColor.rgb;
      // NaN/Inf guard on the exponent bits (shaders must still avoid pow/atan domain errors themselves)
      bool bad = any(equal(floatBitsToUint(c) & uvec3(0x7f800000u), uvec3(0x7f800000u)));
      outputColor = vec4(bad ? vec3(0.0) : clamp(c, vec3(0.0), vec3(512.0)), 1.0);
    }`);
  }
}

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly camera: THREE.PerspectiveCamera;
  private bloom: BloomEffect;
  private chroma: ChromaticAberrationEffect;
  private dof: DepthOfFieldEffect;
  private dofPass: EffectPass;
  private pixelRatio = 1;
  private frameTimes: number[] = [];
  private chromaPulse = 0;

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, depth: true, powerPreference: 'high-performance' });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.pixelRatio = Math.min(window.devicePixelRatio, 1.5);
    this.gl.setPixelRatio(this.pixelRatio);

    this.camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.35, 2200);
    // Hardware WebGL2 MSAA on HalfFloat buffer: crisp edges, HDR bloom, zero SMAA pass overhead
    this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
    this.composer.addPass(new RenderPass(scene, this.camera));
    if (!new URLSearchParams(location.search).has('noao')) {
      const ao = new N8AOPostPass(scene, this.camera, innerWidth, innerHeight);
      Object.assign(ao.configuration, { aoRadius: 4, distanceFalloff: 1.5, intensity: 2.2, gammaCorrection: false, halfRes: true, aoSamples: 6, denoiseSamples: 4, denoiseRadius: 6, color: new THREE.Color(0x0c0907) });
      this.composer.addPass(ao);
    }

    this.composer.addPass(new EffectPass(this.camera, new SanitizeEffect()));

    this.dof = new DepthOfFieldEffect(this.camera, { focusDistance: 30, focusRange: 30, bokehScale: 2.2, resolutionScale: 0.5 });
    this.dofPass = new EffectPass(this.camera, this.dof);
    this.dofPass.enabled = false;
    this.composer.addPass(this.dofPass);

    // Tight selective bloom: only true HDR emissives (> 1.0) bloom (muzzles, lasers, visors, explosions)
    this.bloom = new BloomEffect({ intensity: 1.0, luminanceThreshold: 0.98, luminanceSmoothing: 0.22, mipmapBlur: true, radius: 0.62 });
    this.chroma = new ChromaticAberrationEffect({ offset: new THREE.Vector2(0, 0), radialModulation: true, modulationOffset: 0.4 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    const vignette = new VignetteEffect({ offset: 0.34, darkness: 0.52 });
    this.composer.addPass(new EffectPass(this.camera, this.bloom, this.chroma, tone, vignette));
    this.composer.addPass(new EffectPass(this.camera, new GradeEffect()));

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
    this.chromaPulse = Math.max(0, this.chromaPulse - dt * 3.5);
    const o = this.chromaPulse * 0.0055;
    this.chroma.offset.set(o, o);
    this.composer.render(dt);
    this.adaptResolution(dt);
  }

  private adaptResolution(dt: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 45) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const max = Math.min(window.devicePixelRatio, 1.5);
    let next = this.pixelRatio;
    if (avg > 1 / 50) next = Math.max(0.75, this.pixelRatio - 0.05);
    else if (avg < 1 / 56) next = Math.min(max, this.pixelRatio + 0.05);
    if (Math.abs(next - this.pixelRatio) > 0.01) { this.pixelRatio = next; this.resize(); }
  }
}
