import * as THREE from 'three';
import { WORLD } from '../config';

export interface ParticleSpec {
  pos: THREE.Vector3;
  vel?: THREE.Vector3;
  life: number;
  size: number;
  sizeEnd?: number;
  color: THREE.Color | number;
  colorEnd?: THREE.Color | number;
  alpha?: number;
  alphaEnd?: number;
  rot?: number;
  rotVel?: number;
  drag?: number;
  gravity?: number;
  stretch?: number;
  frame?: number;
  fadeIn?: number;
}

const tmpA = new THREE.Color(), tmpB = new THREE.Color();

/** CPU-simulated, GPU-instanced camera-facing particles (optionally velocity-stretched). */
export class ParticleSystem {
  readonly mesh: THREE.Mesh;
  private n = 0;
  private max: number;
  private pos: Float32Array; private vel: Float32Array; private age: Float32Array; private life: Float32Array;
  private s0: Float32Array; private s1: Float32Array; private c0: Float32Array; private c1: Float32Array;
  private a0: Float32Array; private a1: Float32Array; private rot: Float32Array; private rv: Float32Array;
  private drag: Float32Array; private grav: Float32Array; private str: Float32Array; private frm: Float32Array; private fin: Float32Array;
  private iPos: THREE.InstancedBufferAttribute; private iVel: THREE.InstancedBufferAttribute;
  private iCol: THREE.InstancedBufferAttribute; private iMisc: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;

  constructor(max: number, map: THREE.Texture, opts: { additive?: boolean; atlas?: boolean; fog?: boolean } = {}) {
    this.max = max;
    const f = (k = 1) => new Float32Array(max * k);
    this.pos = f(3); this.vel = f(3); this.age = f(); this.life = f(); this.s0 = f(); this.s1 = f(); this.c0 = f(3); this.c1 = f(3);
    this.a0 = f(); this.a1 = f(); this.rot = f(); this.rv = f(); this.drag = f(); this.grav = f(); this.str = f(); this.frm = f(); this.fin = f();
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const dyn = (k: number) => new THREE.InstancedBufferAttribute(new Float32Array(max * k), k).setUsage(THREE.DynamicDrawUsage);
    this.iPos = dyn(3); this.iVel = dyn(4); this.iCol = dyn(4); this.iMisc = dyn(3);
    geo.setAttribute('iPos', this.iPos); geo.setAttribute('iVel', this.iVel); geo.setAttribute('iCol', this.iCol); geo.setAttribute('iMisc', this.iMisc);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { map: { value: map }, fogColor: { value: WORLD.fogColor }, fogDensity: { value: opts.fog === false ? 0 : WORLD.fogDensity } },
      defines: { ATLAS: opts.atlas ? 1 : 0, ADDITIVE: opts.additive ? 1 : 0 },
      vertexShader: `
        attribute vec3 iPos; attribute vec4 iVel; attribute vec4 iCol; attribute vec3 iMisc; // size, rot, frame
        varying vec2 vUv; varying vec4 vCol; varying float vDist;
        void main(){
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          float size = iMisc.x;
          vec2 q = position.xy;
          if (iVel.w > 0.0) {
            vec3 vv = (viewMatrix * vec4(iVel.xyz, 0.0)).xyz;
            vec2 d = vv.xy; float L = length(d);
            d = L > 1e-4 ? d / L : vec2(1.0, 0.0);
            vec2 n = vec2(-d.y, d.x);
            float len = size * (1.0 + iVel.w * length(iVel.xyz));
            mv.xy += d * q.x * len + n * q.y * size;
          } else {
            float c = cos(iMisc.y), s = sin(iMisc.y);
            mv.xy += mat2(c, s, -s, c) * q * size;
          }
          vUv = uv;
          #if ATLAS
            float fr = iMisc.z; vUv = vUv * 0.5 + vec2(mod(fr, 2.0), floor(fr / 2.0)) * 0.5;
          #endif
          vCol = iCol; vDist = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform vec3 fogColor; uniform float fogDensity;
        varying vec2 vUv; varying vec4 vCol; varying float vDist;
        void main(){
          vec4 t = texture2D(map, vUv);
          float near = smoothstep(0.8, 6.0, vDist);
          float fog = 1.0 - exp(-fogDensity * vDist * 0.9);
          #if ADDITIVE
            vec3 c = t.rgb * vCol.rgb * t.a * vCol.a * near * (1.0 - fog);
            gl_FragColor = vec4(clamp(c, vec3(0.0), vec3(16.0)), 1.0);
          #else
            vec3 c = mix(t.rgb * vCol.rgb, fogColor, fog * 0.85);
            gl_FragColor = vec4(clamp(c, vec3(0.0), vec3(4.0)), clamp(t.a * vCol.a * near, 0.0, 1.0));
          #endif
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.additive ? 3 : 2;
  }

  spawn(p: ParticleSpec) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos[i * 3] = p.pos.x; this.pos[i * 3 + 1] = p.pos.y; this.pos[i * 3 + 2] = p.pos.z;
    const v = p.vel; this.vel[i * 3] = v?.x ?? 0; this.vel[i * 3 + 1] = v?.y ?? 0; this.vel[i * 3 + 2] = v?.z ?? 0;
    this.age[i] = 0; this.life[i] = p.life; this.s0[i] = p.size; this.s1[i] = p.sizeEnd ?? p.size;
    tmpA.set(p.color as THREE.ColorRepresentation); tmpB.set((p.colorEnd ?? p.color) as THREE.ColorRepresentation);
    this.c0.set([tmpA.r, tmpA.g, tmpA.b], i * 3); this.c1.set([tmpB.r, tmpB.g, tmpB.b], i * 3);
    this.a0[i] = p.alpha ?? 1; this.a1[i] = p.alphaEnd ?? 0;
    this.rot[i] = p.rot ?? Math.random() * Math.PI * 2; this.rv[i] = p.rotVel ?? 0;
    this.drag[i] = p.drag ?? 0; this.grav[i] = p.gravity ?? 0; this.str[i] = p.stretch ?? 0;
    this.frm[i] = p.frame ?? ((Math.random() * 4) | 0); this.fin[i] = p.fadeIn ?? 0;
  }

  update(dt: number) {
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); continue; }
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.rot[i] += this.rv[i] * dt;
      i++;
    }
    const P = this.iPos.array as Float32Array, V = this.iVel.array as Float32Array, C = this.iCol.array as Float32Array, M = this.iMisc.array as Float32Array;
    for (let k = 0; k < this.n; k++) {
      const t = this.age[k] / this.life[k];
      const fi = this.fin[k] > 0 ? Math.min(1, this.age[k] / this.fin[k]) : 1;
      P[k * 3] = this.pos[k * 3]; P[k * 3 + 1] = this.pos[k * 3 + 1]; P[k * 3 + 2] = this.pos[k * 3 + 2];
      V[k * 4] = this.vel[k * 3]; V[k * 4 + 1] = this.vel[k * 3 + 1]; V[k * 4 + 2] = this.vel[k * 3 + 2]; V[k * 4 + 3] = this.str[k];
      C[k * 4] = this.c0[k * 3] + (this.c1[k * 3] - this.c0[k * 3]) * t;
      C[k * 4 + 1] = this.c0[k * 3 + 1] + (this.c1[k * 3 + 1] - this.c0[k * 3 + 1]) * t;
      C[k * 4 + 2] = this.c0[k * 3 + 2] + (this.c1[k * 3 + 2] - this.c0[k * 3 + 2]) * t;
      C[k * 4 + 3] = (this.a0[k] + (this.a1[k] - this.a0[k]) * t) * fi;
      M[k * 3] = this.s0[k] + (this.s1[k] - this.s0[k]) * (1 - (1 - t) * (1 - t));
      M[k * 3 + 1] = this.rot[k]; M[k * 3 + 2] = this.frm[k];
    }
    if (this.n > 0) {
      for (const a of [this.iPos, this.iVel, this.iCol, this.iMisc]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
    }
    this.geo.instanceCount = this.n;
  }

  private kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    const c3 = (a: Float32Array) => { a[i * 3] = a[j * 3]; a[i * 3 + 1] = a[j * 3 + 1]; a[i * 3 + 2] = a[j * 3 + 2]; };
    c3(this.pos); c3(this.vel); c3(this.c0); c3(this.c1);
    for (const a of [this.age, this.life, this.s0, this.s1, this.a0, this.a1, this.rot, this.rv, this.drag, this.grav, this.str, this.frm, this.fin]) a[i] = a[j];
  }

  get count() { return this.n; }
  get utilization() { return this.n / this.max; }
}
