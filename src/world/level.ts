import * as THREE from 'three';
import type { Assets, ModelName } from '../core/assets';
import type { Effects } from '../vfx/effects';
import { heightAt } from './terrain';
import { rng } from '../core/noise';

export interface Collider { x: number; z: number; hx: number; hz: number; c: number; s: number; top: number; base: number }

/**
 * Tripo leaves texels it never saw (roofs, undersides) flat white with black seams; paint them as grimy metal/concrete.
 * With `dust`, instanced props get a dusty tint near their ground line (per-instance `instBase` terrain height).
 */
export function repairTripoTexture(mat: THREE.MeshStandardMaterial, mode: 'prop' | 'mech' = 'prop', dust = false) {
  mat.customProgramCacheKey = () => 'tripo-' + mode + (dust ? '-dust' : '');
  mat.onBeforeCompile = (sh) => {
    if (dust) {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float instBase;\nvarying float vDHeight;')
        .replace('#include <worldpos_vertex>', /* glsl */ `#include <worldpos_vertex>
          {
            mat4 dm = modelMatrix;
            #ifdef USE_INSTANCING
              dm = modelMatrix * instanceMatrix;
            #endif
            vDHeight = (dm * vec4(transformed, 1.0)).y - instBase;
          }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDHeight;');
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      #ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D(map, vMapUv);
        float tl = dot(sampledDiffuseColor.rgb, vec3(0.333));
        float tsat = max(sampledDiffuseColor.r, max(sampledDiffuseColor.g, sampledDiffuseColor.b)) - min(sampledDiffuseColor.r, min(sampledDiffuseColor.g, sampledDiffuseColor.b));
        float bad = max(smoothstep(${mode === 'prop' ? '0.45, 0.78' : '0.72, 0.94'}, tl) * 0.85, ${mode === 'prop' ? '1.0 - smoothstep(0.002, 0.008, tl)' : '0.0'}) * (1.0 - smoothstep(0.06, 0.2, tsat / max(tl, 0.05)));
        float gn = fract(sin(dot(floor(vMapUv * 512.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 grime = vec3(0.32, 0.3, 0.27) * (0.72 + 0.38 * gn);
        sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, grime, bad);
        diffuseColor *= sampledDiffuseColor;
      #endif
      ${dust ? /* glsl */ `
        float dDust = (1.0 - smoothstep(0.0, 2.2, vDHeight)) * 0.5;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.21, 0.16), dDust);` : ''}`);
    if (mode === 'mech') {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimF = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
        totalEmissiveRadiance += vec3(1.0, 0.65, 0.35) * rimF * 0.3;`);
    }
  };
}

const SIZES: Partial<Record<ModelName, { size: number; byHeight?: boolean; sink?: number; shadow?: boolean }>> = {
  ruin_building: { size: 25, byHeight: true, sink: 0.9, shadow: true },
  ruin_building_far: { size: 25, byHeight: true, sink: 0.9, shadow: false },
  factory_ruin: { size: 46, sink: 0.7, shadow: true },
  highway_ruin: { size: 36, sink: 0.6, shadow: true },
  container: { size: 11.5, sink: 0.15, shadow: true },
  wrecked_car: { size: 4.5, sink: 0.12, shadow: false },
  jersey_barrier: { size: 3.4, sink: 0.08, shadow: false },
  sandbags: { size: 4.2, sink: 0.1, shadow: false },
  mech_wreck: { size: 11, sink: 0.7, shadow: true },
  tank_wreck: { size: 9.2, sink: 0.35, shadow: true },
};

const PALETTES: Partial<Record<ModelName, number[]>> = {
  ruin_building: [0x9c9286, 0x867d73, 0xaba196, 0x7a746c, 0x928578],
  ruin_building_far: [0x6a635c],
  factory_ruin: [0xa59688, 0x8c8279, 0x9b8e80],
  highway_ruin: [0x9a9288, 0x888179],
  container: [0xc46438, 0x456078, 0x5c6e4e, 0x8d4a3a, 0x9c8248],
  wrecked_car: [0xb4a494, 0x8c827a, 0x9c7264],
  jersey_barrier: [0xada498, 0x999186],
  sandbags: [0xb4a790, 0xa39580],
  mech_wreck: [0x9c948c],
  tank_wreck: [0xa0988e],
};

interface Placement { mat: THREE.Matrix4; color: number; base: number }

export class Level {
  readonly group = new THREE.Group();
  readonly colliders: Collider[] = [];
  private beacons: THREE.MeshBasicMaterial[] = [];
  private waypointMesh?: THREE.Group;
  private batches = new Map<ModelName, Placement[]>();
  private meta = new Map<ModelName, { mesh: THREE.Mesh; scale: number; size: THREE.Vector3; center: THREE.Vector3; minY: number }>();

  constructor(private assets: Assets, private fx: Effects) {}

  private getMeta(name: ModelName) {
    let m = this.meta.get(name);
    if (m) return m;
    const g = this.assets.get(name);
    if (!g) return undefined;
    let found: THREE.Mesh | undefined;
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => { if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh; });
    if (!found) return undefined;
    const box = new THREE.Box3().setFromObject(g.scene);
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const cfg = SIZES[name] ?? { size: 5 };
    const ref = cfg.byHeight ? size.y : Math.max(size.x, size.z);
    m = { mesh: found, scale: cfg.size / ref, size, center, minY: box.min.y };
    this.meta.set(name, m);
    return m;
  }

  /** Queue an asset instance (compiled into a single InstancedMesh per asset in `flush`). */
  place(name: ModelName, x: number, z: number, yaw: number, scaleMul = 1, collide = true, color?: number, sinkExtra = 0) {
    const m = this.getMeta(name);
    if (!m) return;
    const s = m.scale * scaleMul;
    const hx = (m.size.x * s) / 2, hz = (m.size.z * s) / 2;
    // lowest terrain under the footprint (corners, edge midpoints, centre) so no side ever floats
    let gh = Infinity;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    for (const fx of [-0.95, 0, 0.95]) for (const fz of [-0.95, 0, 0.95]) {
      const dx = hx * fx, dz = hz * fz;
      gh = Math.min(gh, heightAt(x + dx * c + dz * sn, z - dx * sn + dz * c));
    }
    const sink = (SIZES[name]?.sink ?? 0.1) + sinkExtra;
    // Compose world matrix: root(x, gh-sink, z) * rotY(yaw) * offset * scale * meshLocalWorld
    const mWorld = new THREE.Matrix4().makeTranslation(x, gh - sink, z)
      .multiply(new THREE.Matrix4().makeRotationY(yaw))
      .multiply(new THREE.Matrix4().makeTranslation(-m.center.x * s, -m.minY * s, -m.center.z * s))
      .multiply(new THREE.Matrix4().makeScale(s, s, s))
      .multiply(m.mesh.matrixWorld);
    const pal = PALETTES[name] ?? [0xffffff];
    const col = color ?? pal[Math.abs(Math.round(x * 7 + z * 13)) % pal.length];
    if (!this.batches.has(name)) this.batches.set(name, []);
    this.batches.get(name)!.push({ mat: mWorld, color: col, base: gh });
    if (collide) {
      this.colliders.push({ x, z, hx: hx * 0.88, hz: hz * 0.88, c: Math.cos(yaw), s: Math.sin(yaw), top: gh + m.size.y * s, base: gh - 2 });
    }
  }

  private flush() {
    const col = new THREE.Color();
    for (const [name, list] of this.batches) {
      const m = this.getMeta(name)!;
      const srcMat = (m.mesh.material as THREE.MeshStandardMaterial).clone();
      srcMat.envMapIntensity = 0.55;
      srcMat.metalness = Math.min(srcMat.metalness, 0.35);
      srcMat.roughness = Math.max(srcMat.roughness, 0.8);
      repairTripoTexture(srcMat, 'prop', true);
      const cast = SIZES[name]?.shadow ?? false;
      // split into 80 m bands along the valley so the camera and the player-following shadow frustum cull whole bands
      const bands = new Map<number, Placement[]>();
      for (const p of list) {
        const b = Math.floor(p.mat.elements[14] / 80);
        if (!bands.has(b)) bands.set(b, []);
        bands.get(b)!.push(p);
      }
      const src = m.mesh.geometry;
      for (const band of bands.values()) {
        const geo = new THREE.BufferGeometry();
        for (const [k, a] of Object.entries(src.attributes)) geo.setAttribute(k, a);
        geo.setIndex(src.index);
        geo.setAttribute('instBase', new THREE.InstancedBufferAttribute(new Float32Array(band.map((p) => p.base)), 1));
        const im = new THREE.InstancedMesh(geo, srcMat, band.length);
        im.castShadow = cast;
        im.receiveShadow = true;
        for (let i = 0; i < band.length; i++) {
          im.setMatrixAt(i, band[i].mat);
          im.setColorAt(i, col.setHex(band[i].color));
        }
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.computeBoundingSphere();
        this.group.add(im);
      }
    }
    this.batches.clear();
  }

  /** Procedural tall military comms/radar tower with blinking HDR red aviation beacon. */
  private addCommsTower(x: number, z: number, height = 52) {
    const y = heightAt(x, z);
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const steel = new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.7, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(8, 5, 8), new THREE.MeshStandardMaterial({ color: 0x5c5650, roughness: 0.9 }));
    base.position.y = 2.5; base.castShadow = true; base.receiveShadow = true; g.add(base);
    // 4 tapered lattice legs
    const legGeo = new THREE.CylinderGeometry(0.28, 0.45, height, 5);
    for (const [lx, lz] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) {
      const leg = new THREE.Mesh(legGeo, steel);
      leg.position.set(lx * 0.55, height * 0.5 + 3, lz * 0.55);
      leg.rotation.set(lz * 0.022, 0, -lx * 0.022);
      g.add(leg);
    }
    // Cross-arms & radar dish
    const deck = new THREE.Mesh(new THREE.BoxGeometry(6, 0.8, 6), steel); deck.position.y = height * 0.78; g.add(deck);
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 0.6, 1.8, 12), steel);
    dish.position.set(0, height * 0.84, 2.6); dish.rotation.x = Math.PI * 0.42; g.add(dish);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.2, 12, 6), steel); spire.position.y = height + 6; g.add(spire);
    // Blinking HDR beacon
    const bMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a14).multiplyScalar(3.5), toneMapped: false });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), bMat);
    bulb.position.y = height + 12; g.add(bulb);
    this.beacons.push(bMat);
    this.group.add(g);
    this.colliders.push({ x, z, hx: 4.5, hz: 4.5, c: 1, s: 0, top: y + height, base: y });
  }

  /** Procedural street floodlight mast with warm HDR amber lamp. */
  private addStreetlight(x: number, z: number, yaw: number) {
    const y = heightAt(x, z);
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x454340, metalness: 0.7, roughness: 0.6 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 14, 6), poleMat); pole.position.y = 7; g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 3.6), poleMat); arm.position.set(0, 13.8, 1.6); g.add(arm);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 0.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb454).multiplyScalar(2.8), toneMapped: false }));
    lamp.position.set(0, 13.6, 3.1); g.add(lamp);
    g.updateMatrixWorld(true);
    if (Math.abs(x * 7 + z) % 3 < 1) this.fx.sparkPts.push(lamp.getWorldPosition(new THREE.Vector3()));
    this.group.add(g);
  }

  build() {
    const R = rng(2027);

    // === ZONE 1: DROP ZONE & HIGHWAY CHECKPOINT (z: 295 -> 95) ===
    // Keep Drop Zone (0, 290) completely clear of obstacles!
    this.place('highway_ruin', -28, 225, 0.35, 1.05);
    this.place('highway_ruin', 32, 165, -2.5, 1.1);
    this.place('mech_wreck', -24, 245, 1.1);
    this.place('tank_wreck', 26, 200, -0.7);
    // Outpost checkpoint cover
    this.place('sandbags', -14, 150, 0.2); this.place('sandbags', 15, 146, -0.25);
    this.place('jersey_barrier', -11, 210, 0.1); this.place('jersey_barrier', -11, 206, 0.15);
    this.place('jersey_barrier', 12, 185, -0.1); this.place('jersey_barrier', 12, 181, -0.15);
    this.place('container', -22, 172, 0.18); this.place('container', 24, 136, -0.35);
    this.place('wrecked_car', 11, 238, 0.6); this.place('wrecked_car', -13, 192, -0.4); this.place('wrecked_car', 14, 122, 1.1);
    // Flanking ruined buildings with varied scale, yaw & sinking so silhouettes look organic
    const z1Buildings: [number, number, number, number, number][] = [
      [-48, 255, 0.1, 0.95, 2], [48, 250, 1.6, 1.1, 0],
      [-54, 200, 3.1, 1.25, 0], [56, 195, -1.5, 0.85, 4],
      [-46, 140, 1.5, 1.05, 1], [52, 130, 0.0, 1.3, 0],
    ];
    for (const [x, z, yaw, sc, sink] of z1Buildings) this.place('ruin_building', x, z, yaw, sc, true, undefined, sink);

    // === ZONE 2: INDUSTRIAL REFINERY DISTRICT (z: 95 -> -105) ===
    this.place('factory_ruin', -62, 35, 1.45, 0.95);
    this.place('factory_ruin', 68, -25, -1.55, 1.05);
    this.place('highway_ruin', -34, -40, 2.2, 1.15);
    this.place('mech_wreck', 38, 20, 0.4);
    this.place('tank_wreck', -32, -15, 2.3);
    // Tactical container yards (cover for mech-vs-mech scout ambush)
    this.place('container', -24, 62, 0.12); this.place('container', -22, 48, 1.65);
    this.place('container', 26, 5, -0.1); this.place('container', 36, -45, 0.4);
    this.place('container', -26, -75, -0.3);
    this.place('sandbags', -8, 72, 0.15); this.place('sandbags', 16, -55, -0.2);
    this.place('jersey_barrier', 16, 40, 0.05); this.place('jersey_barrier', -15, -35, 0.2);
    this.place('wrecked_car', -12, 82, 0.9); this.place('wrecked_car', 18, -12, -0.8); this.place('wrecked_car', -16, -88, 0.3);
    const z2Buildings: [number, number, number, number, number][] = [
      [-55, 85, 0.0, 1.15, 0], [54, 78, 1.57, 0.9, 3],
      [-58, -85, 3.14, 1.2, 0], [60, -80, -1.5, 1.0, 2],
    ];
    for (const [x, z, yaw, sc, sink] of z2Buildings) this.place('ruin_building', x, z, yaw, sc, true, undefined, sink);

    // === ZONE 3: KESSEL COMMS PLAZA — BOSS ARENA (center: 22, -210, radius ~65m) ===
    // Open circular combat bowl with 6 spaced cover clusters and dramatic landmarks framing the horizon!
    this.addCommsTower(22, -290, 58);
    this.addCommsTower(-55, -260, 44);
    this.place('factory_ruin', 92, -225, -0.45, 1.05);
    this.place('factory_ruin', -52, -205, 1.15, 0.95);
    this.place('highway_ruin', -16, -150, 1.9, 1.15);
    // 6 tactical cover pieces arranged cleanly around the boss arena
    this.place('container', -14, -205, 0.6);
    this.place('container', 58, -198, -0.5);
    this.place('container', 56, -245, 1.2);
    this.place('tank_wreck', 4, -172, 2.6);
    this.place('mech_wreck', 54, -165, -1.1);
    this.place('sandbags', 22, -162, 0.05);
    // Ring of distant ruins behind the arena
    const z3Buildings: [number, number, number, number, number][] = [
      [-45, -285, 0.5, 1.3, 0], [82, -285, -0.4, 1.25, 0], [104, -170, 1.6, 1.1, 2], [-72, -145, 0.2, 1.0, 3],
    ];
    for (const [x, z, yaw, sc, sink] of z3Buildings) this.place('ruin_building', x, z, yaw, sc, true, undefined, sink);

    // Streetlight masts along the main avenue (warm amber accents + depth cues)
    for (const [x, z, yaw] of [[-13, 255, Math.PI / 2], [13, 215, -Math.PI / 2], [-13, 165, Math.PI / 2], [15, 105, -Math.PI / 2], [-11, 45, Math.PI / 2], [23, -15, -Math.PI / 2], [3, -75, Math.PI / 2], [33, -135, -Math.PI / 2]]) {
      this.addStreetlight(x, z, yaw);
    }

    // Distant skyline silhouettes on the valley floor perimeter (deeply anchored, zero floating)
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + R() * 0.14;
      const d = 295 + R() * 35;
      this.place('ruin_building_far', Math.cos(a) * d, Math.sin(a) * d, R() * Math.PI, 1.35 + R() * 0.65, false, 0x6a635c, 8);
    }

    // Flush all queued props into batched InstancedMeshes!
    this.flush();

    // Grounded wreck fires (small, crisp, atmospheric — never blinding)
    const fires: [number, number, number][] = [[-24, 245, 0.85], [26, 200, 0.8], [38, 20, 0.9], [-32, -15, 0.85], [4, -172, 0.9], [54, -165, 1.0],
      [11, 238, 0.5], [-13, 192, 0.55], [14, 122, 0.5], [-12, 82, 0.5], [18, -12, 0.55], [-16, -88, 0.5], [-34, -40, 0.7], [-16, -150, 0.7]];
    fires.forEach(([x, z, s], i) => this.fx.addFire(new THREE.Vector3(x, heightAt(x, z) + 1.0, z), s, Infinity, i < 4));

    // Distant horizon smoke plumes ONLY on the outer valley rim (never blocking street combat!)
    const columns: [number, number, number][] = [[-230, 80, 1.8], [240, -50, 2.0], [-160, -320, 2.0], [210, -290, 1.9], [250, 170, 1.6]];
    for (const [x, z, s] of columns) this.fx.addSmokeColumn(new THREE.Vector3(x, heightAt(x, z), z), s);

    // Holographic objective waypoint beacon
    const wp = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.5, 5.4, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb547).multiplyScalar(2.2), side: THREE.DoubleSide, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false }),
    );
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 1.2, 65, 12, 1, true).translate(0, 32.5, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb547).multiplyScalar(1.6), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    wp.add(ring, beam); wp.visible = false;
    this.waypointMesh = wp;
    this.group.add(wp);
  }

  update(t: number, waypoint: THREE.Vector3 | null) {
    // Blink aviation beacons on comms towers
    const pulse = Math.sin(t * 3.2) > 0.35 ? 3.8 : 0.35;
    for (const m of this.beacons) m.color.setRGB(1.0 * pulse, 0.15 * pulse, 0.08 * pulse);
    if (this.waypointMesh) {
      this.waypointMesh.visible = !!waypoint;
      if (waypoint) {
        this.waypointMesh.position.set(waypoint.x, heightAt(waypoint.x, waypoint.z) + 0.35, waypoint.z);
        this.waypointMesh.rotation.y = t * 0.8;
      }
    }
  }

  resolve(p: THREE.Vector3, r: number, heightAbove = 0) {
    let hit = false;
    for (const c of this.colliders) {
      if (p.y + heightAbove < c.base || p.y > c.top) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      const qx = THREE.MathUtils.clamp(lx, -c.hx, c.hx), qz = THREE.MathUtils.clamp(lz, -c.hz, c.hz);
      let ex = lx - qx, ez = lz - qz;
      const d2 = ex * ex + ez * ez;
      if (d2 > r * r) continue;
      hit = true;
      let d = Math.sqrt(d2);
      if (d < 1e-4) {
        const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
        if (px < pz) { ex = Math.sign(lx) || 1; ez = 0; } else { ez = Math.sign(lz) || 1; ex = 0; }
        const push = (px < pz ? px : pz) + r;
        p.x += (ex * c.c + ez * c.s) * push; p.z += (-ex * c.s + ez * c.c) * push;
        continue;
      }
      const push = r - d; ex /= d; ez /= d;
      p.x += (ex * c.c + ez * c.s) * push; p.z += (-ex * c.s + ez * c.c) * push;
    }
    return hit;
  }

  inside(p: THREE.Vector3) {
    for (const c of this.colliders) {
      if (p.y < c.base || p.y > c.top) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      if (Math.abs(lx) < c.hx && Math.abs(lz) < c.hz) return true;
    }
    return false;
  }
}
