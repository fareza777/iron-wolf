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
    uniforms: { map: { value: tex }, fogColor: { value: WORLD.fogColor.clone() }, intensity: { value: 0.92 }, time: { value: 0 }, storm: { value: 0 }, flash: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 fogColor; uniform float intensity; uniform float time; uniform float storm; uniform float flash; varying vec3 vDir;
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
        c = mix(c, c * vec3(0.82, 0.62, 0.58), storm * 0.65);
        float sunAmt = max(dot(d, ${v(SUN_DIR)}), 0.0);
        // drifting storm/smoke cloud deck: dark slate bellies, sunlit rims toward the sun
        if (d.y > 0.0) {
          vec2 cp = d.xz / (d.y + 0.08) * 0.9 + vec2(time * (0.012 + storm * 0.012), time * 0.004);
          float n = fbm(cp * 1.3, 5);
          float cov = smoothstep(0.4 - storm * 0.12, 0.7 - storm * 0.08, n) * smoothstep(0.0, 0.12, d.y);
          float thick = smoothstep(0.55, 0.95, fbm(cp * 2.6 + 4.0, 2));
          vec3 belly = mix(vec3(0.15, 0.13, 0.17), vec3(0.14, 0.09, 0.10), storm) * (1.0 - thick * 0.45);
          vec3 rimCol = mix(vec3(1.38, 0.66, 0.30), vec3(1.45, 0.44, 0.20), storm);
          vec3 rim = rimCol * pow(max(sunAmt, 1e-4), 5.5) * (1.0 - thick) * 1.55;
          // distant storm lightning glow inside upper storm cloud bellies
          vec3 boltGlow = vec3(0.85, 0.92, 1.25) * flash * (0.35 + 0.65 * thick) * smoothstep(0.05, 0.35, d.y);
          c = mix(c, belly + rim + boltGlow, cov * (0.85 + storm * 0.1));
        }
        // sun corona and the glow of burning districts along the horizon
        c += vec3(1.35, 0.76, 0.40) * (pow(max(sunAmt, 1e-4), 200.0) * 3.2 + pow(max(sunAmt, 1e-4), 12.0) * 0.25);
        float band = exp(-abs(d.y) * 38.0);
        if (band > 0.02) {
          float burn = smoothstep(0.45 - storm * 0.12, 0.85, fbm(vec2(atan(d.z, d.x) * 3.0, time * 0.05), 3));
          c += vec3(0.95, 0.28, 0.08) * band * burn * (0.35 + storm * 0.45) * (1.0 - pow(sunAmt, 2.0));
        }
        vec3 haze = mix(fogColor, mix(vec3(1.05, 0.68, 0.42), vec3(0.95, 0.42, 0.22), storm * 0.65), pow(sunAmt, 5.0) * 0.65);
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
  const hemi = new THREE.HemisphereLight(0x7f9bc4, 0x2c2018, 0.45);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb06a, 5.8);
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

/** Volumetric golden-hour sun shafts (god-rays) streaming diagonally across the ruined avenues. Costs < 0.2ms GPU. */
export function createSunShafts() {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vView;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vec3 v = normalize(-mv.xyz);
        // Softly fade out when viewing the shaft plane edge-on so it never looks like a flat card
        vView = smoothstep(0.08, 0.55, abs(dot(n, v)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv; varying float vView;
      void main() {
        float edge = sin(vUv.x * 3.14159265);
        edge = pow(max(edge, 1e-4), 1.8);
        float vertical = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
        float streaks = 0.65 + 0.35 * sin(vUv.x * 22.0 + uTime * 0.25) * sin(vUv.x * 9.0 - uTime * 0.15);
        float motes = 0.85 + 0.15 * sin(vUv.y * 18.0 - uTime * 0.6 + vUv.x * 12.0);
        float a = edge * vertical * streaks * motes * vView * 0.085;
        vec3 col = mix(vec3(1.15, 0.72, 0.36), vec3(1.35, 0.95, 0.62), vUv.y);
        gl_FragColor = vec4(clamp(col * a, vec3(0.0), vec3(1.2)), 1.0);
      }`,
  });

  // Crossed translucent beam sheets tilted along SUN_DIR at key cinematic landmarks
  const spots: [number, number, number, number][] = [
    [-8, 225, 36, 95],   // Highway 9 Overpass gap
    [16, 130, 42, 105],  // Outpost checkpoint
    [102, 72, 46, 110],  // East Rail Yard
    [-12, 10, 48, 115],  // Kessel Refinery spires
    [22, -195, 56, 125], // Kessel Comms Plaza Boss Arena
  ];
  const geo = new THREE.PlaneGeometry(1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const tiltQ = new THREE.Quaternion().setFromUnitVectors(up, SUN_DIR.clone().normalize());
  for (const [x, z, w, h] of spots) {
    for (const rotY of [0, Math.PI * 0.5]) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, h * 0.36, z);
      m.scale.set(w, h, 1);
      m.quaternion.copy(tiltQ).multiply(new THREE.Quaternion().setFromAxisAngle(up, rotY));
      m.frustumCulled = false;
      m.renderOrder = 4;
      group.add(m);
    }
  }
  return { group, update(t: number) { mat.uniforms.uTime.value = t; } };
}

/** Smoothly shifts sky, fog, sun warmth, and storm lightning across the 5 sectors (zero extra draw calls). */
export function createAtmosphereMood(
  scene: THREE.Scene,
  sky: THREE.Mesh,
  lights: { sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight },
) {
  const skyMat = sky.material as THREE.ShaderMaterial;
  const fog = scene.fog as THREE.FogExp2;
  const presets = [
    // 0 (S1-S2): Golden dusk haze (Highway 9 & East Rail Yard)
    { fog: new THREE.Color(0x9a6c4e), dens: WORLD.fogDensity, sun: new THREE.Color(0xffb06a), sunI: 5.8, hemi: new THREE.Color(0x7f9bc4), hemiI: 0.45, storm: 0.0 },
    // 1 (S3-S4): Refinery ash & industrial smoke
    { fog: new THREE.Color(0x7e5340), dens: WORLD.fogDensity * 1.18, sun: new THREE.Color(0xff9248), sunI: 5.2, hemi: new THREE.Color(0x65748f), hemiI: 0.42, storm: 0.42 },
    // 2 (S5): Crimson dust storm (Comms Plaza — Warlord)
    { fog: new THREE.Color(0x693a2d), dens: WORLD.fogDensity * 1.32, sun: new THREE.Color(0xff7236), sunI: 4.8, hemi: new THREE.Color(0x5b506c), hemiI: 0.38, storm: 0.85 },
    // 3 (S6): West Aquifer Basin — cool misty twilight haze
    { fog: new THREE.Color(0x526576), dens: WORLD.fogDensity * 1.15, sun: new THREE.Color(0xc4d4e8), sunI: 4.9, hemi: new THREE.Color(0x6c8eb2), hemiI: 0.52, storm: 0.32 },
    // 4 (S7): Shattered Viaduct — ochre desert canyon sandstorm
    { fog: new THREE.Color(0xa67848), dens: WORLD.fogDensity * 1.28, sun: new THREE.Color(0xffb866), sunI: 5.5, hemi: new THREE.Color(0x887660), hemiI: 0.46, storm: 0.55 },
    // 5 (S8): Ashen Fuel Depot — blazing soot & furnace orange glow
    { fog: new THREE.Color(0x6e4328), dens: WORLD.fogDensity * 1.32, sun: new THREE.Color(0xff7d34), sunI: 5.1, hemi: new THREE.Color(0x7a5442), hemiI: 0.42, storm: 0.72 },
    // 6 (S9): Sunken Reactor Yard — electric blue-violet stormfront
    { fog: new THREE.Color(0x3f4964), dens: WORLD.fogDensity * 1.24, sun: new THREE.Color(0x9db8e6), sunI: 4.5, hemi: new THREE.Color(0x5d709c), hemiI: 0.48, storm: 0.82 },
    // 7 (S10): Dominion Citadel — apocalyptic crimson-violet lightning tempest
    { fog: new THREE.Color(0x582928), dens: WORLD.fogDensity * 1.38, sun: new THREE.Color(0xff5a32), sunI: 4.6, hemi: new THREE.Color(0x5a4468), hemiI: 0.40, storm: 0.96 },
  ];
  let stormFlash = 0;
  let flashCd = 4.5;
  let curStorm = 0;

  return {
    update(dt: number, stage: number, bossEnraged: boolean) {
      const idx = stage <= 1 ? 0 : stage <= 3 ? 1 : stage === 4 ? 2 : Math.min(7, stage - 2);
      const target = presets[idx];
      const k = 1 - Math.exp(-dt * 0.9);
      fog.color.lerp(target.fog, k);
      fog.density += (target.dens - fog.density) * k;
      skyMat.uniforms.fogColor.value.copy(fog.color);
      lights.sun.color.lerp(target.sun, k);
      lights.sun.intensity += (target.sunI - lights.sun.intensity) * k;
      lights.hemi.color.lerp(target.hemi, k);
      curStorm += ((bossEnraged ? 1.0 : target.storm) - curStorm) * k;
      skyMat.uniforms.storm.value = curStorm;

      // Distant storm sheet-lightning during Sector 5, Sector 9, Sector 10, or any Boss Phase 2
      if (idx === 2 || idx >= 6 || bossEnraged) {
        flashCd -= dt;
        if (flashCd <= 0) {
          stormFlash = bossEnraged || idx === 7 ? 1.0 : 0.7;
          flashCd = bossEnraged ? 2.2 + Math.random() * 3.0 : 4.8 + Math.random() * 5.5;
        }
      }
      stormFlash = Math.max(0, stormFlash - dt * 4.2);
      skyMat.uniforms.flash.value = stormFlash;
      lights.hemi.intensity = THREE.MathUtils.lerp(lights.hemi.intensity, target.hemiI + stormFlash * 0.45, Math.min(1, dt * 12));
    },
  };
}

/** Slow-sweeping refinery tower searchlight beams (soft volumetric edge fade, zero hard cone lines). */
export function createSearchlights(scene: THREE.Scene) {
  const group = new THREE.Group();
  const coneGeo = new THREE.ConeGeometry(14, 115, 20, 1, true);
  coneGeo.translate(0, -57.5, 0);
  const coneMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vRim;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vec3 v = normalize(-mv.xyz);
        vRim = pow(clamp(abs(dot(n, v)), 0.0, 1.0), 2.4);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vRim;
      void main() {
        float along = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        float a = vRim * along * 0.095;
        vec3 col = vec3(1.0, 0.84, 0.62) * a;
        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(0.5)), 1.0);
      }`,
  });
  const pivots: { obj: THREE.Object3D; speed: number; phase: number; tilt: number }[] = [];
  const towers: [number, number, number][] = [
    [-46, 82, 48],    // West Refinery Spire
    [68, 76, -12],    // East Refinery Spire
    [22, 86, -245],   // Comms Plaza Tower
    [-190, 82, -210], // Sector 6 West Aquifer Spire
    [245, 90, -335],  // Sector 10 Dominion Citadel Spire
  ];
  towers.forEach(([x, y, z], i) => {
    const p = new THREE.Group();
    p.position.set(x, y, z);
    const beam = new THREE.Mesh(coneGeo, coneMat);
    beam.rotation.z = 0.68;
    beam.frustumCulled = false;
    p.add(beam);
    group.add(p);
    pivots.push({ obj: p, speed: (i % 2 === 0 ? 1 : -1) * (0.24 + i * 0.07), phase: i * 2.1, tilt: 0.55 + i * 0.08 });
  });
  scene.add(group);
  return {
    update(t: number) {
      for (const p of pivots) {
        p.obj.rotation.y = p.phase + t * p.speed;
        p.obj.rotation.x = Math.sin(t * 0.35 + p.phase) * 0.12;
      }
    },
  };
}

/** Compact orbital dropship "Long Night" for live overhead flybys (intro, upgrade pod drops, Sector 4 AA event). */
export function createDropship(scene: THREE.Scene) {
  const root = new THREE.Group();
  root.visible = false;
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x3b403c, roughness: 0.58, metalness: 0.55 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1d2022, roughness: 0.65, metalness: 0.65 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xc8952e, roughness: 0.55, metalness: 0.3 });
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5ce2ff).multiplyScalar(2.8), toneMapped: false });
  const navMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4020).multiplyScalar(2.4), toneMapped: false });

  // Angular stealth VTOL fuselage (~11 primitives, crisp silhouette from the ground)
  const body = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 26), hullMat);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(4.8, 10, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4), hullMat);
  nose.position.set(0, -0.4, 17.5);
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.2, 8), darkMat);
  bridge.position.set(0, 2.4, 6);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(10.3, 0.8, 16), stripeMat);
  stripe.position.set(0, 0.5, 0);
  root.add(body, nose, bridge, stripe);

  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(11, 1.1, 7.5), hullMat);
    wing.position.set(s * 9.5, 0.4, -1.5);
    wing.rotation.z = -s * 0.14;
    const pod = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, 10.5), darkMat);
    pod.position.set(s * 14.2, -0.4, -2);
    const jet = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 2.2, 8), glowMat);
    jet.position.set(s * 14.2, -1.8, -6.5);
    jet.rotation.x = Math.PI * 0.35;
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.45, 6, 6), navMat);
    nav.position.set(s * 16.0, 0.4, -1.5);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.0, 4.5, 5.5), darkMat);
    tail.position.set(s * 4.5, 2.6, -12.5);
    tail.rotation.z = s * 0.25;
    root.add(wing, pod, jet, nav, tail);
  }
  scene.add(root);

  let active = false, t = 0, dur = 1;
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3();
  let onTick: ((pos: THREE.Vector3, frac: number) => void) | undefined;

  return {
    flyby(from: THREE.Vector3, to: THREE.Vector3, duration = 7.5, tickCb?: (pos: THREE.Vector3, frac: number) => void) {
      p0.copy(from); p1.copy(to); t = 0; dur = duration; active = true; onTick = tickCb;
      root.visible = true;
      root.position.copy(from);
      root.lookAt(to);
    },
    update(dt: number) {
      if (!active) return;
      t += dt;
      const u = Math.min(1, t / dur);
      root.position.lerpVectors(p0, p1, u);
      root.position.y += Math.sin(u * Math.PI) * -14; // slight tactical swoop arc
      root.rotation.z = Math.sin(u * Math.PI * 2) * 0.12;
      onTick?.(root.position, u);
      if (u >= 1) { active = false; root.visible = false; onTick = undefined; }
    },
  };
}
