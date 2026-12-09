import * as THREE from 'three';
import { SUN_DIR, WORLD } from '../config';

const v = (c: THREE.Vector3) => `vec3(${c.x.toFixed(4)}, ${c.y.toFixed(4)}, ${c.z.toFixed(4)})`;

export function patchFog() {
  THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment + `
  gl_FragColor.rgb = (gl_FragColor.r == gl_FragColor.r && gl_FragColor.g == gl_FragColor.g && gl_FragColor.b == gl_FragColor.b) ? clamp(gl_FragColor.rgb, vec3(0.0), vec3(32.0)) : vec3(0.0);`;
  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
  varying vec3 vFogView;
#endif`;
  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogView = mvPosition.xyz;
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec3 vFogView;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear; uniform float fogFar;
  #endif
#endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  {
    float fDist = length(vFogView);
    vec3 fDir = normalize((vec4(vFogView, 0.0) * viewMatrix).xyz);
    #ifdef FOG_EXP2
      float dens = fogDensity;
    #else
      float dens = 0.002;
    #endif
    float h0 = cameraPosition.y;
    float falloff = 0.025;
    float dy = fDir.y * fDist;
    float heightTerm = abs(dy) > 0.01 ? (exp(-falloff * h0) - exp(-falloff * (h0 + dy))) / (falloff * dy) : exp(-falloff * h0);
    float fogAmt = 1.0 - exp(-dens * fDist * clamp(heightTerm, 0.0, 1.4));
    float sunAmt = clamp(dot(fDir, ${v(SUN_DIR)}), 0.0001, 1.0);
    vec3 fCol = mix(fogColor, vec3(1.08, 0.68, 0.40), pow(sunAmt, 5.0) * 0.68);
    fCol += vec3(1.25, 0.78, 0.45) * pow(sunAmt, 36.0) * 0.34;
    // Stronger distant aerial haze past 220m so perimeter hills & megacity skyline blend cinematically
    float farBoost = smoothstep(210.0, 620.0, fDist) * 0.24;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fCol, clamp(fogAmt + farBoost, 0.0, 0.96));
  }
#endif`;
}

export function createSky(tex: THREE.Texture) {
  const geo = new THREE.SphereGeometry(1900, 48, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { map: { value: tex }, fogColor: { value: WORLD.fogColor }, intensity: { value: 0.92 }, time: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 fogColor; uniform float intensity; uniform float time; varying vec3 vDir;
      #define PI 3.14159265
      float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p, int oct) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { if (i >= oct) break; s += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        vec2 uv = vec2(atan(d.z, d.x) / (2.0*PI) + 0.5, asin(clamp(d.y,-1.0,1.0)) / PI + 0.5);
        vec3 c = texture2D(map, uv).rgb * intensity;
        c = c / (1.0 + max(0.0, dot(c, vec3(0.333)) - 0.7) * 1.3);
        float sunAmt = max(dot(d, ${v(SUN_DIR)}), 0.0);
        // drifting storm/smoke cloud deck: dark slate bellies, sunlit rims toward the sun
        if (d.y > 0.0) {
          vec2 cp = d.xz / (d.y + 0.08) * 0.9 + vec2(time * 0.012, time * 0.004);
          float n = fbm(cp * 1.3, 5);
          float cov = smoothstep(0.4, 0.7, n) * smoothstep(0.0, 0.12, d.y);
          float thick = smoothstep(0.55, 0.95, fbm(cp * 2.6 + 4.0, 2));
          vec3 belly = vec3(0.15, 0.13, 0.17) * (1.0 - thick * 0.45);
          vec3 rim = vec3(1.38, 0.66, 0.30) * pow(max(sunAmt, 1e-4), 5.5) * (1.0 - thick) * 1.55;
          c = mix(c, belly + rim, cov * 0.85);
        }
        // sun corona and the glow of burning districts along the horizon
        c += vec3(1.35, 0.76, 0.40) * (pow(max(sunAmt, 1e-4), 200.0) * 3.2 + pow(max(sunAmt, 1e-4), 12.0) * 0.25);
        float band = exp(-abs(d.y) * 38.0);
        if (band > 0.02) {
          float burn = smoothstep(0.45, 0.85, fbm(vec2(atan(d.z, d.x) * 3.0, time * 0.05), 3));
          c += vec3(0.9, 0.28, 0.08) * band * burn * 0.35 * (1.0 - pow(sunAmt, 2.0));
        }
        vec3 haze = mix(fogColor, vec3(1.05, 0.68, 0.42), pow(sunAmt, 5.0) * 0.65);
        float h = smoothstep(-0.01, 0.2, d.y);
        c = mix(haze, c, h);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.onBeforeRender = () => { mat.uniforms.time.value = performance.now() / 1000; };
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

export function createLights(scene: THREE.Scene) {
  const hemi = new THREE.HemisphereLight(0x7f9bc4, 0x2c2018, 0.42);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb06a, 5.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = 68;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 10, far: 520 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.55;
  scene.add(sun, sun.target);
  return { sun, hemi, follow(p: THREE.Vector3) {
    const texel = (2 * s) / 2048;
    const fx = Math.round(p.x / texel) * texel, fz = Math.round(p.z / texel) * texel;
    sun.target.position.set(fx, 0, fz);
    sun.position.set(fx, 0, fz).addScaledVector(SUN_DIR, 260);
  } };
}
