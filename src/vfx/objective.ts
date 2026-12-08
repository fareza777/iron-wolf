import * as THREE from 'three';

/**
 * Holographic objective marker on the ground: pulsing rings, a rotating segmented ring, inward chevrons and a short
 * soft light column that fades with distance (replaces the old full-height yellow beam).
 */
export function createObjectiveMarker() {
  const group = new THREE.Group();
  const uniforms = { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x7fe3ff).multiplyScalar(2.2) }, uFade: { value: 1 } };
  const colUniforms = { uTime: uniforms.uTime, uColor: uniforms.uColor, uFade: { value: 1 } };
  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 22).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uColor; uniform float uFade; varying vec2 vUv;
        void main() {
          float r = length(vUv), a = atan(vUv.y, vUv.x + (abs(vUv.x) < 1e-4 ? 1e-4 : 0.0)); // atan(0,0) is NaN on D3D
          float ring = smoothstep(0.025, 0.0, abs(r - 0.62)) * 0.9;
          float seg = step(0.5, fract(a / 6.2832 * 12.0 + uTime * 0.12)) * smoothstep(0.02, 0.0, abs(r - 0.74)) * 0.9;
          float pulse = fract(uTime * 0.45);
          float wave = smoothstep(0.03, 0.0, abs(r - pulse * 0.95)) * (1.0 - pulse) * 0.8;
          float ticks = step(0.92, fract(a / 6.2832 * 36.0)) * smoothstep(0.05, 0.0, abs(r - 0.86)) * 0.7;
          // four chevrons pointing at the centre
          vec2 q = abs(vUv); float ax = max(q.x, q.y), mn = min(q.x, q.y);
          float chev = smoothstep(0.02, 0.0, abs(ax - 0.42 - mn * 0.55 + 0.03 * sin(uTime * 3.0))) * step(mn, 0.16) * 0.9;
          float core = smoothstep(0.2, 0.0, r) * 0.25;
          float m = (ring + seg + wave + ticks + chev + core) * smoothstep(1.0, 0.85, r);
          gl_FragColor = vec4(uColor * m * uFade, 1.0);
        }`,
    }),
  );
  disc.position.y = 0.25;
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6, 1.6, 22, 24, 1, true).translate(0, 11, 0),
    new THREE.ShaderMaterial({
      uniforms: colUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uColor; uniform float uFade; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          float rim = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.0); // pow(<0) is NaN on D3D
          float scan = 0.6 + 0.4 * step(0.5, fract(vUv.y * 30.0 - uTime * 1.5));
          float fade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.2);
          gl_FragColor = vec4(uColor * rim * scan * fade * 0.35 * uFade, 1.0);
        }`,
    }),
  );
  group.add(disc, column);
  group.visible = false;
  return {
    group,
    update(t: number, camPos: THREE.Vector3) {
      uniforms.uTime.value = t;
      // fade as the player arrives so it never fills the screen
      const d = camPos.distanceTo(group.position);
      uniforms.uFade.value = THREE.MathUtils.smoothstep(d, 14, 40) * 0.85 + 0.15;
      colUniforms.uFade.value = THREE.MathUtils.smoothstep(d, 30, 80); // the column is a far-away guide only
    },
  };
}
