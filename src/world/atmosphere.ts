import * as THREE from 'three';
import { SUN_DIR, WORLD } from '../config';

const v = (c: THREE.Vector3) => `vec3(${c.x.toFixed(4)}, ${c.y.toFixed(4)}, ${c.z.toFixed(4)})`;

/**
 * Replace three's fog with directional in-scattering + exponential height fog.
 * Must run before any material compiles.
 */
export function patchFog() {
  // Guard against NaN/Inf shading leaking into bloom/DOF and blacking out the frame.
  THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment + `
  gl_FragColor.rgb = (gl_FragColor.r == gl_FragColor.r && gl_FragColor.g == gl_FragColor.g && gl_FragColor.b == gl_FragColor.b) ? clamp(gl_FragColor.rgb, vec3(0.0), vec3(64.0)) : vec3(0.0);`;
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
      float dens = 0.004;
    #endif
    // height fog: denser near ground, integrated along the view ray
    float h0 = cameraPosition.y;
    float falloff = 0.03;
    float dy = fDir.y * fDist;
    float heightTerm = abs(dy) > 0.01 ? (exp(-falloff * h0) - exp(-falloff * (h0 + dy))) / (falloff * dy) : exp(-falloff * h0);
    float fogAmt = 1.0 - exp(-dens * fDist * clamp(heightTerm, 0.0, 1.6) * 1.15);
    float sunAmt = max(dot(fDir, ${v(SUN_DIR)}), 0.0);
    vec3 fCol = mix(fogColor, vec3(0.95, 0.6, 0.36), pow(sunAmt, 6.0) * 0.6);
    fCol += vec3(1.2, 0.7, 0.38) * pow(sunAmt, 48.0) * 0.25;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fCol, clamp(fogAmt, 0.0, 0.97));
  }
#endif`;
}

export function createSky(tex: THREE.Texture) {
  const geo = new THREE.SphereGeometry(2000, 64, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { map: { value: tex }, fogColor: { value: WORLD.fogColor }, intensity: { value: 0.8 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 fogColor; uniform float intensity; varying vec3 vDir;
      #define PI 3.14159265
      void main(){
        vec3 d = normalize(vDir);
        vec2 uv = vec2(atan(d.z, d.x) / (2.0*PI) + 0.5, asin(clamp(d.y,-1.0,1.0)) / PI + 0.5);
        vec3 c = texture2D(map, uv).rgb * intensity;
        c = c / (1.0 + max(0.0, dot(c, vec3(0.333)) - 0.6) * 1.5);
        float sunAmt = max(dot(d, ${v(SUN_DIR)}), 0.0);
        vec3 haze = mix(fogColor, vec3(0.95, 0.6, 0.36), pow(sunAmt, 6.0) * 0.6);
        float h = smoothstep(-0.02, 0.22, d.y);
        c = mix(haze, c, h);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

export function createLights(scene: THREE.Scene) {
  const hemi = new THREE.HemisphereLight(0x8fa0b8, 0x2e241c, 0.3);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffc08a, 5.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = 95;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 700 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);
  return { sun, hemi, follow(p: THREE.Vector3) {
    // snap to texel grid to avoid shimmering
    const texel = (2 * s) / 2048;
    const fx = Math.round(p.x / texel) * texel, fz = Math.round(p.z / texel) * texel;
    sun.target.position.set(fx, 0, fz);
    sun.position.set(fx, 0, fz).addScaledVector(SUN_DIR, 350);
  } };
}
