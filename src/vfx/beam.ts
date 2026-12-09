import * as THREE from 'three';

const VERT = /* glsl */ `
uniform vec3 uA; uniform vec3 uB; uniform float uW;
varying vec2 vUv; varying float vLen;
void main() {
  vUv = uv;
  vec3 axis = uB - uA; float L = max(length(axis), 0.001); vec3 ax = axis / L;
  vec3 mid = uA + axis * uv.y;
  vec3 toCam = cameraPosition - mid;
  float tcL = max(length(toCam), 1e-4);
  vec3 cr = cross(ax, toCam / tcL);
  float crL = length(cr);
  vec3 side = crL > 1e-4 ? cr / crL : vec3(1.0, 0.0, 0.0);
  // widen near the muzzle flare and the impact bloom
  float w = uW * (1.0 + 0.6 * exp(-uv.y * L * 0.35) + 0.8 * exp(-(1.0 - uv.y) * L * 0.6));
  vLen = L;
  gl_Position = projectionMatrix * viewMatrix * vec4(mid + side * (uv.x * 2.0 - 1.0) * w, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha; uniform float uSeed;
varying vec2 vUv; varying float vLen;
void main() {
  float x = vUv.x * 2.0 - 1.0, d = abs(x);
  float s = vUv.y * vLen;
  // energy flowing from the emitter: travelling pulses plus a fast shimmer on the core
  float flow = 0.72 + 0.28 * sin(s * 0.55 - uTime * 42.0 + uSeed) * sin(s * 0.17 + uTime * 13.0);
  float shimmer = 0.85 + 0.15 * sin(s * 2.7 - uTime * 95.0 + uSeed * 3.0);
  float wob = 0.06 * sin(s * 0.9 + uTime * 30.0);
  float dc = abs(x + wob);
  float core = exp(-dc * dc * 140.0) * shimmer;
  float glow = exp(-d * d * 7.0) * flow;
  float halo = exp(-d * 3.2) * 0.22;
  float ends = smoothstep(0.0, 0.004, vUv.y);
  vec3 col = uColor * (glow * 0.65 + halo) + mix(uColor, vec3(1.0), 0.85) * core * 3.2;
  gl_FragColor = vec4(col * uAlpha * ends, 1.0);
}`;

interface Ribbon { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; key?: string; seen: number }

/** Pooled camera-facing energy beams (lasers, railguns) with an HDR white core, coloured glow and flowing pulses. */
export class BeamFx {
  private pool: Ribbon[] = [];
  private live: Ribbon[] = [];
  private geo = new THREE.PlaneGeometry(1, 1, 1, 48).translate(0.5, 0.5, 0);
  private frame = 0;
  private time = 0;

  constructor(private scene: THREE.Scene) {}

  private get(): Ribbon {
    let r = this.pool.pop();
    if (!r) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        uniforms: { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uW: { value: 1 }, uColor: { value: new THREE.Color() }, uTime: { value: 0 }, uAlpha: { value: 1 }, uSeed: { value: 0 } },
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.frustumCulled = false; mesh.renderOrder = 5;
      r = { mesh, mat, t: 0, dur: 0, seen: 0 };
    }
    this.scene.add(r.mesh);
    this.live.push(r);
    return r;
  }

  /**
   * Draw a beam from `a` to `b`. A `key` makes it sustained: calling again with the same key next frame updates the
   * same ribbon instead of stacking a new one (continuous lasers).
   */
  add(a: THREE.Vector3, b: THREE.Vector3, color: THREE.ColorRepresentation, width: number, dur: number, key?: string) {
    let r = key ? this.live.find((x) => x.key === key) : undefined;
    if (!r) { r = this.get(); r.key = key; r.t = 0; r.mat.uniforms.uSeed.value = Math.random() * 100; }
    r.dur = dur; r.seen = this.frame;
    if (key) r.t = 0;
    const u = r.mat.uniforms;
    u.uA.value.copy(a); u.uB.value.copy(b); u.uW.value = width;
    (u.uColor.value as THREE.Color).set(color).multiplyScalar(3.2);
  }

  update(dt: number) {
    this.frame++; this.time += dt;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const r = this.live[i];
      r.t += dt;
      const k = r.key ? (this.frame - r.seen <= 2 ? 1 : 0) : 1 - r.t / r.dur;
      if (k <= 0) { this.scene.remove(r.mesh); r.key = undefined; this.live.splice(i, 1); this.pool.push(r); continue; }
      const u = r.mat.uniforms;
      u.uAlpha.value = r.key ? 1 : k * k;
      u.uTime.value = this.time;
      if (!r.key) u.uW.value *= 1 + dt * 2.5; // railgun trails puff outward as they fade
    }
  }

  clear() {
    for (const r of this.live) { this.scene.remove(r.mesh); r.key = undefined; this.pool.push(r); }
    this.live.length = 0;
  }
}
