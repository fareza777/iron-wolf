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
interface Ring { mesh: THREE.Mesh; t: number; dur: number; size: number }

export class Effects {
  readonly group = new THREE.Group();
  readonly tex: VfxTextures;
  smoke: ParticleSystem; dust: ParticleSystem; fire: ParticleSystem; glow: ParticleSystem; sparks: ParticleSystem;
  private emitters: Emitter[] = [];
  private flashes: Flash[] = [];
  private rings: Ring[] = [];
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

    const decalMat = new THREE.MeshBasicMaterial({ map: this.tex.scorch, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x111111 });
    for (let i = 0; i < 48; i++) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), decalMat);
      d.visible = false; d.renderOrder = 1; this.group.add(d); this.decals.push(d);
    }
    scene.add(this.group);
  }

  flash(pos: THREE.Vector3, intensity: number, dur: number, color = 0xff8a3a) {
    const f = this.flashes.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    f.light.position.copy(pos); f.light.color.set(color); f.t = 0; f.dur = dur; f.peak = intensity;
  }

  ring(pos: THREE.Vector3, size: number, dur = 0.55) {
    const r = this.rings.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    r.mesh.position.set(pos.x, heightAt(pos.x, pos.z) + 0.3, pos.z); r.t = 0; r.dur = dur; r.size = size; r.mesh.visible = true;
  }

  decal(pos: THREE.Vector3, size: number) {
    const d = this.decals[this.decalIdx++ % this.decals.length];
    const n = normalAt(pos.x, pos.z);
    d.position.set(pos.x, heightAt(pos.x, pos.z) + 0.06, pos.z);
    d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    d.rotateY(Math.random() * Math.PI * 2);
    d.scale.setScalar(size); d.visible = true;
  }

  /** Crisp, high-contrast layered explosion (tight core flash + turbulent fire + billowing smoke + flying sparks). */
  explosion(pos: THREE.Vector3, scale = 1, opts: { debris?: number; ground?: boolean; color?: number } = {}) {
    const s = Math.min(scale, 2.2);
    const ground = opts.ground ?? pos.y - heightAt(pos.x, pos.z) < 3 * s;
    // Brief hot flash core (never blinds the screen)
    this.glow.spawn({ pos, life: 0.13, size: 11 * s, sizeEnd: 18 * s, color: 0xffe2b0, alpha: 1.15, alphaEnd: 0 });
    const nFire = Math.min(18, Math.round(8 * s + 4));
    for (let i = 0; i < nFire; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) * 0.85 + 0.15;
      this.fire.spawn({
        pos: pos.clone().addScaledVector(d, rnd(0, 1.6 * s)),
        vel: d.multiplyScalar(rnd(4, 14) * s),
        life: rnd(0.32, 0.65),
        size: rnd(2.2, 4.2) * s, sizeEnd: rnd(5.5, 9.5) * s,
        color: 0xffb858, colorEnd: 0x8a1c04,
        alpha: 0.95, alphaEnd: 0, drag: 2.6, gravity: -3.5, rotVel: rnd(-1.5, 1.5),
      });
    }
    const nSmoke = Math.min(14, Math.round(7 * s + 4));
    for (let i = 0; i < nSmoke; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) * 0.7 + 0.25;
      const c = 0.09 + Math.random() * 0.07;
      this.smoke.spawn({
        pos: pos.clone().addScaledVector(d, rnd(0, 2.2 * s)),
        vel: d.multiplyScalar(rnd(3, 9) * s),
        life: rnd(1.8, 3.8),
        size: rnd(3.2, 5.5) * s, sizeEnd: rnd(10, 17) * s,
        color: new THREE.Color(c * 1.25, c * 1.1, c), colorEnd: new THREE.Color(0.34, 0.31, 0.28),
        alpha: 0.68, alphaEnd: 0, drag: 1.5, gravity: -1.8, rotVel: rnd(-0.5, 0.5), fadeIn: 0.15,
      });
    }
    const nSparks = Math.min(36, Math.round(20 * s + 8));
    for (let i = 0; i < nSparks; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) + 0.1;
      this.sparks.spawn({
        pos, vel: d.multiplyScalar(rnd(24, 68) * s),
        life: rnd(0.3, 0.95), size: rnd(0.22, 0.42) * s,
        color: 0xffe090, colorEnd: 0xff4a10, alpha: 2.0, alphaEnd: 0, drag: 0.7, gravity: 20, stretch: 0.065,
      });
    }
    if (ground) {
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + rnd(-0.2, 0.2);
        const d = V().set(Math.cos(a), 0.1, Math.sin(a));
        this.dust.spawn({
          pos: pos.clone().addScaledVector(d, 1.8 * s), vel: d.multiplyScalar(rnd(11, 20) * s),
          life: rnd(1.2, 2.2), size: 3.5 * s, sizeEnd: 10 * s,
          color: 0x826f59, colorEnd: 0x9c8c78, alpha: 0.52, alphaEnd: 0, drag: 2.6, rotVel: rnd(-0.5, 0.5), fadeIn: 0.08,
        });
      }
      this.ring(pos, 26 * s, 0.48);
      this.decal(pos, 7.5 * s + rnd(0, 2));
    }
    const nd = opts.debris ?? Math.min(14, Math.round(6 * s));
    for (let i = 0; i < nd; i++) this.spawnDebris(pos, s);
    this.flash(pos.clone().setY(pos.y + 2.5), 550 * s, 0.45 + 0.2 * s);
    this.shake = Math.min(1.0, this.shake + 0.28 * s);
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
  addEmbers(pos: THREE.Vector3, scale = 1) { this.emitters.push({ pos, kind: 'embers', scale, acc: 0, life: Infinity }); }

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
        const rate = 0.12;
        while (e.acc > rate) {
          e.acc -= rate;
          this.sparks.spawn({ pos: e.pos.clone().add(V().set(rnd(-28, 28), rnd(1, 9), rnd(-28, 28))), vel: V().set(rnd(1.5, 3.5), rnd(0.4, 1.6), rnd(-1, 1)), life: rnd(2.5, 5), size: 0.09, color: 0xff9e44, alpha: 1.5, alphaEnd: 0, stretch: 0.02 });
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
