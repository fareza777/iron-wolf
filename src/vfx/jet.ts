import * as THREE from 'three';

const VERT = /* glsl */ `
uniform float uTime; uniform float uSeed;
varying float vT; varying vec3 vN; varying vec3 vV;
void main() {
  vT = -position.y;
  vec3 p = position;
  // turbulent flicker grows toward the tip
  float w = 1.0 + 0.12 * vT * sin(uTime * 47.0 + uSeed + vT * 9.0) + 0.06 * sin(uTime * 83.0 + uSeed * 2.0);
  p.xz *= w;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform float uTime; uniform float uThrust; uniform float uCore; uniform float uSeed;
varying float vT; varying vec3 vN; varying vec3 vV;
void main() {
  float nLen = max(length(vN), 1e-4);
  float vLen = max(length(vV), 1e-4);
  float edge = clamp(abs(dot(vN / nLen, vV / vLen)), 1e-4, 1.0);
  float body = pow(edge, mix(1.1, 3.0, uCore));
  float diamonds = 0.55 + 0.45 * pow(max(1e-4, 0.5 + 0.5 * cos(vT * 24.0 - uTime * 5.0)), 2.0) * exp(-max(0.0, vT) * 1.8);
  float flick = 0.85 + 0.15 * sin(uTime * 61.0 + uSeed);
  // outer flame: electric blue at the nozzle burning to orange; core: blue-white, short
  vec3 blue = vec3(0.25, 0.55, 1.0) * 2.6, white = vec3(0.75, 0.88, 1.0) * 2.4, orange = vec3(1.0, 0.38, 0.1) * 2.0;
  vec3 col = uCore > 0.5 ? mix(white, blue, smoothstep(0.0, 0.7, vT)) : mix(mix(blue, orange, smoothstep(0.1, 0.55, vT)), vec3(0.5, 0.18, 0.06), smoothstep(0.55, 1.0, vT));
  float a = pow(clamp(1.0 - vT, 1e-4, 1.0), mix(1.3, 2.2, uCore)) * body * diamonds * flick * max(0.0, uThrust) * mix(0.75, 1.0, uCore);
  gl_FragColor = vec4(clamp(col * a, vec3(0.0), vec3(12.0)), 1.0);
}`;

/** Volumetric-looking jump-jet plumes (outer flame + white-hot core) for a mech's feet and back vents. */
export class JetPlumes {
  readonly group = new THREE.Group();
  private plumes: { outer: THREE.Mesh; core: THREE.Mesh; mats: THREE.ShaderMaterial[] }[] = [];
  private t = 0;
  thrust = 0;

  constructor(count: number) {
    const geo = new THREE.CylinderGeometry(1, 0.12, 1, 18, 10, true).translate(0, -0.5, 0);
    for (let i = 0; i < count; i++) {
      const mk = (core: number) => new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        uniforms: { uTime: { value: 0 }, uThrust: { value: 0 }, uCore: { value: core }, uSeed: { value: Math.random() * 50 } },
      });
      const mo = mk(0), mc = mk(1);
      const outer = new THREE.Mesh(geo, mo), core = new THREE.Mesh(geo, mc);
      outer.frustumCulled = core.frustumCulled = false;
      outer.renderOrder = core.renderOrder = 6;
      this.group.add(outer, core);
      this.plumes.push({ outer, core, mats: [mo, mc] });
    }
    this.group.visible = false;
  }

  /** Place plume `i` at a world nozzle position, firing along `dir` (world), sized for nozzle radius `r` and length `len`. */
  set(i: number, nozzle: THREE.Vector3, dir: THREE.Vector3, r: number, len: number) {
    const p = this.plumes[i];
    if (!p) return;
    const parent = this.group.parent;
    const local = parent ? parent.worldToLocal(nozzle.clone()) : nozzle;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    if (parent) q.premultiply(parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    const k = this.thrust;
    for (const [m, rs, ls] of [[p.outer, 1, 1], [p.core, 0.42, 0.5]] as [THREE.Mesh, number, number][]) {
      m.position.copy(local); m.quaternion.copy(q);
      m.scale.set(r * rs, len * ls * (0.35 + 0.65 * k), r * rs);
    }
  }

  update(dt: number, target: number) {
    this.t += dt;
    this.thrust += (target - this.thrust) * Math.min(1, dt * (target > this.thrust ? 14 : 6));
    this.group.visible = this.thrust > 0.02;
    for (const p of this.plumes) for (const m of p.mats) { m.uniforms.uTime.value = this.t; m.uniforms.uThrust.value = this.thrust; }
  }
}
