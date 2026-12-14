import * as THREE from 'three';
import { ParticleSystem } from './particles';
import { makeTextures, type VfxTextures } from './textures';
import { heightAt, normalAt } from '../world/terrain';

const V = () => new THREE.Vector3();
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const rndDir = (out = V()) => out.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();

interface Emitter { pos: THREE.Vector3; kind: 'fire' | 'smoke' | 'embers'; scale: number; acc: number; life: number; light?: THREE.PointLight }
interface Debris { pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; life: number; scale: number; smoke: boolean }
interface Flash { light: THREE.PointLight; t: number; dur: number; peak: number }
interface Ring { mesh: THREE.Mesh; t: number; dur: number; size: number; fill?: boolean }
interface Telegraph { grp: THREE.Group; fill: THREE.Mesh; t: number; dur: number; radius: number }

export class Effects {
  readonly group = new THREE.Group();
  readonly tex: VfxTextures;
  smoke: ParticleSystem; dust: ParticleSystem; fire: ParticleSystem; glow: ParticleSystem; sparks: ParticleSystem;
  private emitters: Emitter[] = [];
  private flashes: Flash[] = [];
  private rings: Ring[] = [];
  private telegraphs: Telegraph[] = [];
  private debris: Debris[] = [];
  private debrisMesh: THREE.InstancedMesh;
  private decals: THREE.Mesh[] = [];
  private decalIdx = 0;
  shake = 0;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.tex = makeTextures();
    this.smoke = new ParticleSystem(1600, this.tex.smoke, { atlas: true });
    this.dust = new ParticleSystem(900, this.tex.smoke, { atlas: true });
    this.fire = new ParticleSystem(1000, this.tex.fire, { atlas: true, additive: true });
    this.glow = new ParticleSystem(600, this.tex.glow, { additive: true });
    this.sparks = new ParticleSystem(1600, this.tex.spark, { additive: true });
    this.group.add(this.dust.mesh, this.smoke.mesh, this.fire.mesh, this.glow.mesh, this.sparks.mesh);

    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xff8a3a, 0, 55, 1.8);
      this.group.add(l); this.flashes.push({ light: l, t: 1, dur: 1, peak: 0 });
    }
    const ringMat = new THREE.MeshBasicMaterial({ map: this.tex.ring, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffc88a });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), ringMat.clone());
      m.visible = false; this.group.add(m); this.rings.push({ mesh: m, t: 1, dur: 1, size: 1 });
    }
    const chunk = new THREE.DodecahedronGeometry(0.45, 0);
    const chunkMat = new THREE.MeshStandardMaterial({ color: 0x262320, roughness: 0.9, metalness: 0.35 });
    this.debrisMesh = new THREE.InstancedMesh(chunk, chunkMat, 180);
    this.debrisMesh.castShadow = false; this.debrisMesh.count = 0; this.debrisMesh.frustumCulled = false;
    this.group.add(this.debrisMesh);

    const decalMat = new THREE.MeshBasicMaterial({ map: this.tex.scorch, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x0d0c0b });
    for (let i = 0; i < 96; i++) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), decalMat);
      d.visible = false; d.renderOrder = 1; this.group.add(d); this.decals.push(d);
    }
    scene.add(this.group);
  }

  flash(pos: THREE.Vector3, intensity: number, dur: number, color = 0xff8a3a) {
    const f = this.flashes.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    f.light.position.copy(pos); f.light.color.set(color); f.t = 0; f.dur = dur; f.peak = intensity;
  }

  ring(pos: THREE.Vector3, size: number, dur = 0.55, color = 0xffc88a) {
    const r = this.rings.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    r.mesh.position.set(pos.x, heightAt(pos.x, pos.z) + 0.35, pos.z);
    (r.mesh.material as THREE.MeshBasicMaterial).color.set(color);
    r.t = 0; r.dur = dur; r.size = size; r.mesh.visible = true;
  }

  /** Pulsing red ground danger zone telegraphing incoming boss missiles or artillery strikes. */
  telegraph(pos: THREE.Vector3, radius: number, dur: number, color = 0xff2e1c) {
    const grp = new THREE.Group();
    const y = heightAt(pos.x, pos.z) + 0.3;
    grp.position.set(pos.x, y, pos.z);
    const outer = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.9, radius, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.0), side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    fill.scale.setScalar(0.05);
    grp.add(outer, fill);
    this.group.add(grp);
    this.telegraphs.push({ grp, fill, t: 0, dur, radius });
  }

  decal(pos: THREE.Vector3, size: number) {
    const d = this.decals[this.decalIdx++ % this.decals.length];
    const n = normalAt(pos.x, pos.z);
    d.position.set(pos.x, heightAt(pos.x, pos.z) + 0.06, pos.z);
    d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    d.rotateY(Math.random() * Math.PI * 2);
    d.scale.setScalar(size); d.visible = true;
  }

  /** Crisp, high-contrast layered explosion (white-hot core + turbulent fireball + billowing smoke + ember arcs + ground shockwave). */
  explosion(pos: THREE.Vector3, scale = 1, opts: { debris?: number; ground?: boolean; color?: number } = {}) {
    const s = Math.min(scale, 2.2);
    const ground = opts.ground ?? pos.y - heightAt(pos.x, pos.z) < 3 * s;
    const lod = this.fire.utilization > 0.72 ? 0.6 : 1;
    // White-hot inner ignition + warm outer halo
    this.glow.spawn({ pos, life: 0.09, size: 7.5 * s, sizeEnd: 13 * s, color: 0xfff8e6, alpha: 1.9, alphaEnd: 0 });
    this.glow.spawn({ pos, life: 0.22, size: 12 * s, sizeEnd: 22 * s, color: 0xffa850, alpha: 1.15, alphaEnd: 0 });
    const nFire = Math.min(20, Math.round((9 * s + 5) * lod));
    for (let i = 0; i < nFire; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) * 0.85 + 0.15;
      this.fire.spawn({
        pos: pos.clone().addScaledVector(d, rnd(0, 1.6 * s)),
        vel: d.multiplyScalar(rnd(5, 16) * s),
        life: rnd(0.34, 0.72),
        size: rnd(2.2, 4.4) * s, sizeEnd: rnd(6.0, 10.5) * s,
        color: 0xffca6a, colorEnd: 0x8a1804,
        alpha: 1.05, alphaEnd: 0, drag: 2.5, gravity: -3.8, rotVel: rnd(-1.6, 1.6),
      });
    }
    const nSmoke = Math.min(14, Math.round((7 * s + 4) * lod));
    for (let i = 0; i < nSmoke; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) * 0.7 + 0.25;
      const c = 0.08 + Math.random() * 0.07;
      this.smoke.spawn({
        pos: pos.clone().addScaledVector(d, rnd(0, 2.2 * s)),
        vel: d.multiplyScalar(rnd(3, 9) * s),
        life: rnd(1.8, 3.8),
        size: rnd(3.2, 5.8) * s, sizeEnd: rnd(10, 18) * s,
        color: new THREE.Color(c * 1.25, c * 1.1, c), colorEnd: new THREE.Color(0.34, 0.31, 0.28),
        alpha: 0.7, alphaEnd: 0, drag: 1.5, gravity: -1.9, rotVel: rnd(-0.5, 0.5), fadeIn: 0.14,
      });
    }
    const nSparks = Math.min(42, Math.round((24 * s + 10) * lod));
    for (let i = 0; i < nSparks; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) + 0.12;
      this.sparks.spawn({
        pos, vel: d.multiplyScalar(rnd(26, 74) * s),
        life: rnd(0.32, 1.05), size: rnd(0.22, 0.44) * s,
        color: 0xffe8a0, colorEnd: 0xff4210, alpha: 2.3, alphaEnd: 0, drag: 0.65, gravity: 20, stretch: 0.07,
      });
    }
    if (ground) {
      for (let i = 0; i < Math.round(10 * lod); i++) {
        const a = (i / 10) * Math.PI * 2 + rnd(-0.2, 0.2);
        const d = V().set(Math.cos(a), 0.1, Math.sin(a));
        this.dust.spawn({
          pos: pos.clone().addScaledVector(d, 1.8 * s), vel: d.multiplyScalar(rnd(12, 22) * s),
          life: rnd(1.2, 2.2), size: 3.5 * s, sizeEnd: 11 * s,
          color: 0x826f59, colorEnd: 0x9c8c78, alpha: 0.54, alphaEnd: 0, drag: 2.6, rotVel: rnd(-0.5, 0.5), fadeIn: 0.08,
        });
      }
      this.ring(pos, 28 * s, 0.5);
      this.decal(pos, 7.5 * s + rnd(0, 2));
    }
    const nd = opts.debris ?? Math.min(14, Math.round(6 * s * lod));
    for (let i = 0; i < nd; i++) this.spawnDebris(pos, s);
    this.flash(pos.clone().setY(pos.y + 2.5), 620 * s, 0.48 + 0.2 * s);
    this.shake = Math.min(1.0, this.shake + 0.28 * s);
  }

  /** Crisp golden-white weakpoint critical impact burst. */
  critBurst(pos: THREE.Vector3) {
    this.glow.spawn({ pos, life: 0.12, size: 5.5, sizeEnd: 9.0, color: 0xffe670, alpha: 2.2, alphaEnd: 0 });
    for (let i = 0; i < 14; i++) {
      const d = rndDir();
      this.sparks.spawn({
        pos, vel: d.multiplyScalar(rnd(26, 58)), life: rnd(0.2, 0.48), size: 0.26,
        color: 0xfff4b0, colorEnd: 0xffaa20, alpha: 2.5, alphaEnd: 0, gravity: 18, stretch: 0.075, drag: 0.7,
      });
    }
  }

  /** Kinetic impact blast for Orbital Drop-Pods & Hero Jump-Jet Ground Slams: shockwave ring, dust wall & permanent blast scorch. */
  dropPodImpact(pos: THREE.Vector3, radius = 34, color = 0xff9244) {
    this.explosion(pos, 1.35, { debris: 10, ground: true });
    this.ring(pos, radius, 0.6, color);
    this.decal(pos, Math.min(18, radius * 0.42));
  }

  /** Blue-white electrical short-circuit arc burst emitted from sheared-off armor joints & exposed endoskeletons. */
  electricArc(pos: THREE.Vector3, count = 10) {
    this.glow.spawn({ pos: pos.clone(), life: 0.08, size: 2.6, sizeEnd: 4.5, color: 0x7fe8ff, alpha: 2.0, alphaEnd: 0 });
    for (let i = 0; i < count; i++) {
      const d = rndDir();
      this.sparks.spawn({
        pos: pos.clone(), vel: d.multiplyScalar(rnd(10, 32)), life: rnd(0.14, 0.42), size: 0.16,
        color: 0xd8f8ff, colorEnd: 0x2a88ff, alpha: 2.4, alphaEnd: 0, gravity: 24, stretch: 0.065, drag: 0.9,
      });
    }
  }

  spawnDebris(pos: THREE.Vector3, s: number) {
    if (this.debris.length >= 180) this.debris.shift();
    const d = rndDir(); d.y = Math.abs(d.y) + 0.55;
    this.debris.push({ pos: pos.clone(), vel: d.multiplyScalar(rnd(12, 30) * s), rot: new THREE.Euler(), spin: V().set(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)), life: rnd(2.2, 4.5), scale: rnd(0.35, 1.3) * s, smoke: Math.random() < 0.4 });
  }

  muzzle(pos: THREE.Vector3, dir: THREE.Vector3, scale = 1, color = 0xffd078) {
    this.glow.spawn({ pos, life: 0.055, size: 4.5 * scale, color, alpha: 1.5, alphaEnd: 0 });
    for (let i = 0; i < 2; i++) {
      this.fire.spawn({ pos: pos.clone().addScaledVector(dir, i * 0.85 * scale), vel: dir.clone().multiplyScalar(22), life: 0.06, size: (2.0 - i * 0.5) * scale, color, alpha: 1.3, alphaEnd: 0 });
    }
    for (let i = 0; i < 4; i++) {
      this.sparks.spawn({ pos, vel: dir.clone().add(rndDir().multiplyScalar(0.3)).multiplyScalar(rnd(35, 65)), life: rnd(0.06, 0.16), size: 0.16 * scale, color, alpha: 2.0, alphaEnd: 0, stretch: 0.055 });
    }
    this.smoke.spawn({ pos: pos.clone().addScaledVector(dir, 1.2), vel: dir.clone().multiplyScalar(3).setY(1.2), life: 0.8, size: 1.1 * scale, sizeEnd: 3.4 * scale, color: 0x605850, alpha: 0.28, alphaEnd: 0, drag: 1.8, fadeIn: 0.04 });
    this.flash(pos, 130 * scale, 0.06, color);
  }

  tracer(from: THREE.Vector3, vel: THREE.Vector3, life: number, color = 0xffd880, size = 0.34) {
    this.sparks.spawn({ pos: from, vel, life, size, color, colorEnd: color, alpha: 2.4, alphaEnd: 1.8, stretch: 0.055 });
  }

  impact(pos: THREE.Vector3, normal: THREE.Vector3, metal: boolean, scale = 1) {
    const n = normal.clone();
    for (let i = 0; i < (metal ? 10 : 5); i++) {
      const d = n.clone().add(rndDir().multiplyScalar(0.75)).normalize();
      this.sparks.spawn({ pos, vel: d.multiplyScalar(rnd(18, 48)), life: rnd(0.14, 0.42), size: 0.2 * scale, color: metal ? 0xfff0b8 : 0xffb868, colorEnd: 0xff5010, alpha: 2.0, alphaEnd: 0, gravity: 25, stretch: 0.06, drag: 1 });
    }
    this.glow.spawn({ pos, life: 0.07, size: 3.0 * scale, color: 0xffc888, alpha: 1.25, alphaEnd: 0 });
    if (!metal) {
      for (let i = 0; i < 2; i++) this.dust.spawn({ pos, vel: n.clone().multiplyScalar(rnd(3, 8)).add(rndDir()), life: rnd(0.8, 1.6), size: 1.3 * scale, sizeEnd: 4.0 * scale, color: 0x7a6854, alpha: 0.5, alphaEnd: 0, drag: 2.2, gravity: 1, fadeIn: 0.04 });
    } else {
      this.smoke.spawn({ pos, vel: n.clone().multiplyScalar(2), life: 0.8, size: 1.0 * scale, sizeEnd: 2.8 * scale, color: 0x383430, alpha: 0.42, alphaEnd: 0, drag: 1.2 });
    }
  }

  private laserDecalT = 0;
  /** Sustained laser contact: white-hot molten spot, spark fountain, rising smoke and burn marks on the ground. */
  laserHit(pos: THREE.Vector3, normal: THREE.Vector3, dt: number, metal: boolean, color = 0xff4a20) {
    const n = normal.clone();
    const fl = 0.8 + Math.random() * 0.4;
    this.glow.spawn({ pos, life: 0.05, size: 2.2 * fl, color: 0xfff4e0, alpha: 2.4, alphaEnd: 0 });
    this.glow.spawn({ pos, life: 0.08, size: 7.5 * fl, color, alpha: 1.1, alphaEnd: 0 });
    for (let i = 0; i < 3; i++) {
      const d = n.clone().add(rndDir().multiplyScalar(0.9)).normalize();
      this.sparks.spawn({ pos, vel: d.multiplyScalar(rnd(14, 40)), life: rnd(0.2, 0.55), size: 0.16, color: 0xfff2c8, colorEnd: 0xff4a10, alpha: 2.2, alphaEnd: 0, gravity: 28, stretch: 0.07, drag: 0.8 });
    }
    if (Math.random() < dt * 14) this.smoke.spawn({ pos, vel: n.clone().multiplyScalar(2).add(new THREE.Vector3(0, 3, 0)), life: 1.4, size: 1.2, sizeEnd: 4.5, color: metal ? 0x2c2a28 : 0x4a3e34, alpha: 0.4, alphaEnd: 0, drag: 1.1, fadeIn: 0.1 });
    this.laserDecalT -= dt;
    if (!metal && this.laserDecalT <= 0 && Math.abs(pos.y - heightAt(pos.x, pos.z)) < 1.5) { this.decal(pos, 1.6 + Math.random()); this.laserDecalT = 0.12; }
    if (Math.random() < dt * 8) this.flash(pos.clone().addScaledVector(n, 1.5), 60, 0.12, color);
  }

  missileTrail(pos: THREE.Vector3, vel: THREE.Vector3) {
    this.fire.spawn({ pos, vel: vel.clone().multiplyScalar(-0.12), life: 0.06, size: 1.3, color: 0xffd898, alpha: 1.4, alphaEnd: 0 });
    this.smoke.spawn({ pos, vel: rndDir().multiplyScalar(0.5), life: rnd(1.1, 1.8), size: 0.65, sizeEnd: 3.0, color: 0xd8d0c6, colorEnd: 0x9c948c, alpha: 0.48, alphaEnd: 0, drag: 0.8, gravity: -0.3, rotVel: rnd(-0.8, 0.8) });
  }

  steamVent(pos: THREE.Vector3) {
    this.smoke.spawn({ pos, vel: V().set(rnd(-1.5, 1.5), rnd(4, 7), rnd(-1.5, 1.5)), life: 0.9, size: 0.8, sizeEnd: 3.2, color: 0xe6e4e0, colorEnd: 0xbab6b0, alpha: 0.4, alphaEnd: 0, drag: 1.8, fadeIn: 0.06 });
  }

  private ambT = 0;
  private mistT = 0;
  sparkPts: THREE.Vector3[] = [];
  private artyT = 4;
  onDistantBoom?: (pos: THREE.Vector3) => void;
  /** Wind-blown dust sheets near the player + distant artillery flashes on the horizon. */
  ambient(dt: number, center: THREE.Vector3) {
    this.ambT -= dt;
    if (this.ambT <= 0) {
      this.ambT = 0.09;
      const p = center.clone().add(V().set(rnd(-45, 25), 0, rnd(-45, 45)));
      p.y = heightAt(p.x, p.z) + rnd(0.3, 2.5);
      this.dust.spawn({ pos: p, vel: V().set(rnd(6, 11), rnd(0, 0.6), rnd(-1.5, 1.5)), life: rnd(2.5, 4), size: rnd(3, 6), sizeEnd: rnd(9, 15), color: 0x9a8670, colorEnd: 0xa89680, alpha: 0.16, alphaEnd: 0, drag: 0.1, rotVel: rnd(-0.3, 0.3), fadeIn: 0.8 });
    }
    // low rolling ground mist
    this.mistT -= dt;
    if (this.mistT <= 0) {
      this.mistT = 0.4;
      const m = center.clone().add(V().set(rnd(-70, 40), 0, rnd(-70, 70)));
      m.y = heightAt(m.x, m.z) + rnd(0.5, 2.0);
      this.dust.spawn({ pos: m, vel: V().set(rnd(2.5, 4.5), 0, rnd(-0.6, 0.6)), life: rnd(7, 10), size: rnd(12, 18), sizeEnd: rnd(20, 28), color: 0xb7a48e, colorEnd: 0xc2b29e, alpha: 0.075, alphaEnd: 0, drag: 0.02, rotVel: rnd(-0.08, 0.08), fadeIn: 2.5 });
    }
    // broken streetlight sparks
    if (this.sparkPts.length && Math.random() < dt * 0.9) {
      const sp = this.sparkPts[Math.floor(Math.random() * this.sparkPts.length)];
      if (sp.distanceTo(center) < 160) {
        for (let i = 0; i < 14; i++) this.sparks.spawn({ pos: sp, vel: V().set(rnd(-4, 4), rnd(-2, 5), rnd(-4, 4)), life: rnd(0.5, 1.2), size: 0.12, color: 0xfff0b0, colorEnd: 0xff7020, alpha: 2.2, alphaEnd: 0, gravity: 18, stretch: 0.05 });
        this.flash(sp, 60, 0.12, 0xbfe6ff);
      }
    }
    this.artyT -= dt;
    if (this.artyT <= 0) {
      this.artyT = rnd(5, 11);
      const a = Math.random() * Math.PI * 2, d = rnd(260, 360);
      const p = new THREE.Vector3(center.x + Math.cos(a) * d, 0, center.z + Math.sin(a) * d);
      p.y = heightAt(p.x, p.z) + 4;
      this.glow.spawn({ pos: p, life: 0.35, size: 70, sizeEnd: 110, color: 0xffa050, alpha: 1.1, alphaEnd: 0 });
      this.fire.spawn({ pos: p, vel: V().set(0, 8, 0), life: 0.8, size: 14, sizeEnd: 28, color: 0xff9040, colorEnd: 0x601004, alpha: 0.8, alphaEnd: 0 });
      this.onDistantBoom?.(p);
    }
  }

  addFire(pos: THREE.Vector3, scale = 1, life = Infinity, light = false) {
    const e: Emitter = { pos: pos.clone(), kind: 'fire', scale, acc: 0, life };
    if (light) { e.light = new THREE.PointLight(0xff7828, 0, 32 * scale, 1.9); e.light.position.copy(pos).setY(pos.y + 1.8); this.group.add(e.light); }
    this.emitters.push(e);
    return e;
  }
  addSmokeColumn(pos: THREE.Vector3, scale = 1, life = Infinity) { this.emitters.push({ pos: pos.clone(), kind: 'smoke', scale, acc: 0, life }); }
  addEmbers(pos: THREE.Vector3, scale = 1) { const e: Emitter = { pos, kind: 'embers', scale, acc: 0, life: Infinity }; this.emitters.push(e); return e; }

  update(dt: number, camPos: THREE.Vector3) {
    this.shake = Math.max(0, this.shake - dt * 2.2);
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i];
      e.life -= dt;
      if (e.life <= 0) { if (e.light) this.group.remove(e.light); this.emitters.splice(i, 1); continue; }
      const far = e.pos.distanceTo(camPos);
      const lod = far > 420 ? 0.35 : far > 220 ? 0.65 : 1;
      e.acc += dt * lod;
      const s = e.scale;
      if (e.kind === 'fire') {
        const rate = 1 / (8 * s);
        while (e.acc > rate) {
          e.acc -= rate;
          const p = e.pos.clone().add(V().set(rnd(-1.2, 1.2) * s, 0, rnd(-1.2, 1.2) * s));
          this.fire.spawn({ pos: p, vel: V().set(rnd(-0.4, 0.4), rnd(2.8, 5.2) * s, rnd(-0.4, 0.4)), life: rnd(0.45, 0.85), size: rnd(1.5, 2.5) * s, sizeEnd: 0.5 * s,
            color: 0xff8c30, colorEnd: 0x8a1a04, alpha: 0.72, alphaEnd: 0, rotVel: rnd(-1.5, 1.5) });
          if (Math.random() < 0.25) this.smoke.spawn({ pos: p.clone().setY(p.y + 2.5 * s), vel: V().set(rnd(-0.5, 0.5) + 1.0, rnd(2.8, 4.5) * s, rnd(-0.5, 0.5)), life: rnd(3, 5), size: 2.0 * s, sizeEnd: 8.5 * s,
            color: 0x221d19, colorEnd: 0x585049, alpha: 0.45, alphaEnd: 0, drag: 0.35, rotVel: rnd(-0.3, 0.3), fadeIn: 0.4 });
          if (Math.random() < 0.18) this.sparks.spawn({ pos: p, vel: V().set(rnd(-2, 2), rnd(4, 9), rnd(-2, 2)), life: rnd(0.9, 2.0), size: 0.11, color: 0xffa848, alpha: 1.8, alphaEnd: 0, drag: 0.5, gravity: -0.6, stretch: 0.03 });
        }
        if (e.light) e.light.intensity = (140 + Math.sin(performance.now() * 0.021 + e.pos.x) * 40 + Math.random() * 40) * s;
      } else if (e.kind === 'smoke') {
        // Distant wispy horizon smoke plumes (low opacity, tall, zero clutter)
        const rate = 1 / (1.8 * s);
        while (e.acc > rate) {
          e.acc -= rate;
          const c = rnd(0.14, 0.22);
          this.smoke.spawn({ pos: e.pos.clone().add(V().set(rnd(-3, 3) * s, 0, rnd(-3, 3) * s)), vel: V().set(2.5 + rnd(-0.4, 0.4), rnd(5.5, 8) * s, rnd(-0.4, 0.4) + 0.5), life: rnd(10, 14), size: 7 * s, sizeEnd: 28 * s,
            color: new THREE.Color(c * 1.15, c * 1.05, c * 0.95), colorEnd: 0x8e847a, alpha: 0.38, alphaEnd: 0, drag: 0.12, rotVel: rnd(-0.12, 0.12), fadeIn: 1.4 });
        }
      } else {
        const rate = 0.14 / Math.max(0.4, s);
        while (e.acc > rate) {
          e.acc -= rate;
          this.sparks.spawn({ pos: e.pos.clone().add(V().set(rnd(-30, 30), rnd(1, 10), rnd(-30, 30))), vel: V().set(rnd(1.5, 4.2) * Math.max(1, s * 0.7), rnd(0.5, 2.0), rnd(-1.2, 1.2)), life: rnd(2.5, 5), size: 0.095, color: 0xff9e44, alpha: 1.5, alphaEnd: 0, stretch: 0.025 });
        }
      }
    }
    for (const f of this.flashes) {
      f.t += dt;
      const k = Math.max(0, 1 - f.t / f.dur);
      f.light.intensity = f.peak * k * k;
    }
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const k = r.t / r.dur;
      if (k >= 1) { r.mesh.visible = false; continue; }
      r.mesh.scale.setScalar(r.size * (0.2 + 0.8 * Math.sqrt(k)));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.72;
    }
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      const tg = this.telegraphs[i];
      tg.t += dt;
      const k = Math.min(1, tg.t / tg.dur);
      tg.fill.scale.setScalar(0.08 + 0.92 * k);
      if (tg.t >= tg.dur) {
        this.group.remove(tg.grp);
        tg.grp.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
        });
        this.telegraphs.splice(i, 1);
      }
    }
    let n = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) { this.debris.splice(i, 1); continue; }
      d.vel.y -= 22 * dt;
      d.pos.addScaledVector(d.vel, dt);
      const gh = heightAt(d.pos.x, d.pos.z) + 0.3 * d.scale;
      if (d.pos.y < gh) { d.pos.y = gh; d.vel.multiplyScalar(0.35); d.vel.y = Math.abs(d.vel.y) * 0.38; d.spin.multiplyScalar(0.5); }
      d.rot.x += d.spin.x * dt; d.rot.y += d.spin.y * dt; d.rot.z += d.spin.z * dt;
      if (d.smoke && d.vel.lengthSq() > 16 && Math.random() < 0.35) this.smoke.spawn({ pos: d.pos, life: 0.9, size: 0.7, sizeEnd: 2.2, color: 0x2c2824, alpha: 0.4, alphaEnd: 0, drag: 1.2 });
      this.dummy.position.copy(d.pos); this.dummy.rotation.copy(d.rot); this.dummy.scale.setScalar(d.scale * Math.min(1, d.life));
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(n++, this.dummy.matrix);
    }
    this.debrisMesh.count = n;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.smoke.update(dt); this.dust.update(dt); this.fire.update(dt); this.glow.update(dt); this.sparks.update(dt);
  }
}
