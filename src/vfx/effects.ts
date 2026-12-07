import * as THREE from 'three';
import { ParticleSystem } from './particles';
import { makeTextures, type VfxTextures } from './textures';
import { heightAt, normalAt } from '../world/terrain';

const V = () => new THREE.Vector3();
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const rndDir = (out = V()) => out.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();

interface Emitter { pos: THREE.Vector3; kind: 'fire' | 'smoke' | 'embers'; scale: number; acc: number; life: number; light?: THREE.PointLight }
interface Debris { mesh: number; pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; life: number; scale: number; smoke: boolean }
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
    this.smoke = new ParticleSystem(3500, this.tex.smoke, { atlas: true });
    this.dust = new ParticleSystem(1500, this.tex.smoke, { atlas: true });
    this.fire = new ParticleSystem(2000, this.tex.fire, { atlas: true, additive: true });
    this.glow = new ParticleSystem(1500, this.tex.glow, { additive: true });
    this.sparks = new ParticleSystem(2500, this.tex.spark, { additive: true });
    this.group.add(this.dust.mesh, this.smoke.mesh, this.fire.mesh, this.glow.mesh, this.sparks.mesh);

    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xff8a3a, 0, 60, 1.6);
      this.group.add(l); this.flashes.push({ light: l, t: 1, dur: 1, peak: 0 });
    }
    const ringMat = new THREE.MeshBasicMaterial({ map: this.tex.ring, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffc89a });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), ringMat.clone());
      m.visible = false; this.group.add(m); this.rings.push({ mesh: m, t: 1, dur: 1, size: 1 });
    }
    const chunk = new THREE.DodecahedronGeometry(0.5, 0);
    const chunkMat = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.9, metalness: 0.3 });
    this.debrisMesh = new THREE.InstancedMesh(chunk, chunkMat, 300);
    this.debrisMesh.castShadow = false; this.debrisMesh.count = 0; this.debrisMesh.frustumCulled = false;
    this.group.add(this.debrisMesh);
    const decalMat = new THREE.MeshBasicMaterial({ map: this.tex.scorch, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x111111 });
    for (let i = 0; i < 60; i++) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), decalMat);
      d.visible = false; d.renderOrder = 1; this.group.add(d); this.decals.push(d);
    }
    scene.add(this.group);
  }

  flash(pos: THREE.Vector3, intensity: number, dur: number, color = 0xff8a3a) {
    const f = this.flashes.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    f.light.position.copy(pos); f.light.color.set(color); f.t = 0; f.dur = dur; f.peak = intensity;
  }

  ring(pos: THREE.Vector3, size: number, dur = 0.6) {
    const r = this.rings.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    r.mesh.position.set(pos.x, heightAt(pos.x, pos.z) + 0.3, pos.z); r.t = 0; r.dur = dur; r.size = size; r.mesh.visible = true;
  }

  decal(pos: THREE.Vector3, size: number) {
    const d = this.decals[this.decalIdx++ % this.decals.length];
    const n = normalAt(pos.x, pos.z);
    d.position.set(pos.x, heightAt(pos.x, pos.z) + 0.05, pos.z);
    d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    d.rotateY(Math.random() * Math.PI * 2);
    d.scale.setScalar(size); d.visible = true;
  }

  explosion(pos: THREE.Vector3, scale = 1, opts: { debris?: number; ground?: boolean; color?: number } = {}) {
    const s = scale;
    const ground = opts.ground ?? pos.y - heightAt(pos.x, pos.z) < 3 * s;
    this.glow.spawn({ pos, life: 0.16, size: 18 * Math.sqrt(s), sizeEnd: 28 * Math.sqrt(s), color: 0xffc890, alpha: 0.9, alphaEnd: 0 });
    for (let i = 0; i < Math.min(40, 14 * s + 6); i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) * 0.9 + 0.1;
      this.fire.spawn({ pos: pos.clone().addScaledVector(d, rnd(0, 2.5 * s)), vel: d.multiplyScalar(rnd(4, 16) * s), life: rnd(0.45, 0.9), size: rnd(4, 7) * s, sizeEnd: rnd(8, 13) * s,
        color: 0xff9a48, colorEnd: 0x7a1a04, alpha: 0.85, alphaEnd: 0, drag: 2.2, gravity: -3, rotVel: rnd(-1, 1) });
    }
    for (let i = 0; i < 14 * s + 6; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y) * 0.7 + 0.2;
      const c = 0.1 + Math.random() * 0.08;
      this.smoke.spawn({ pos: pos.clone().addScaledVector(d, rnd(0, 3 * s)), vel: d.multiplyScalar(rnd(3, 10) * s), life: rnd(2.5, 5.5), size: rnd(5, 8) * s, sizeEnd: rnd(16, 26) * s,
        color: new THREE.Color(c * 1.3, c * 1.1, c), colorEnd: new THREE.Color(0.32, 0.29, 0.26), alpha: 0.85, alphaEnd: 0, drag: 1.3, gravity: -1.6, rotVel: rnd(-0.4, 0.4), fadeIn: 0.25 });
    }
    for (let i = 0; i < 40 * s + 10; i++) {
      const d = rndDir(); if (ground) d.y = Math.abs(d.y);
      this.sparks.spawn({ pos, vel: d.multiplyScalar(rnd(20, 60) * s), life: rnd(0.4, 1.2), size: rnd(0.25, 0.5) * s, color: 0xffc070, colorEnd: 0xff4a10, alpha: 2, alphaEnd: 0, drag: 0.8, gravity: 18, stretch: 0.06 });
    }
    if (ground) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const d = V().set(Math.cos(a), 0.12, Math.sin(a));
        this.dust.spawn({ pos: pos.clone().addScaledVector(d, 2 * s), vel: d.multiplyScalar(rnd(12, 22) * s), life: rnd(1.5, 3), size: 5 * s, sizeEnd: 14 * s,
          color: 0x7a6650, colorEnd: 0x9a8a76, alpha: 0.65, alphaEnd: 0, drag: 2.4, rotVel: rnd(-0.5, 0.5), fadeIn: 0.1 });
      }
      this.ring(pos, 34 * s, 0.55);
      this.decal(pos, 9 * s + rnd(0, 3));
    }
    const nd = opts.debris ?? Math.round(8 * s);
    for (let i = 0; i < nd; i++) this.spawnDebris(pos, s);
    this.flash(pos.clone().setY(pos.y + 3), 700 * Math.min(1.5, s), 0.6 + 0.3 * Math.min(1.5, s));
    this.shake = Math.min(1.5, this.shake + 0.35 * s);
  }

  spawnDebris(pos: THREE.Vector3, s: number) {
    if (this.debris.length >= 300) this.debris.shift();
    const d = rndDir(); d.y = Math.abs(d.y) + 0.5;
    this.debris.push({ mesh: 0, pos: pos.clone(), vel: d.multiplyScalar(rnd(10, 28) * s), rot: new THREE.Euler(), spin: V().set(rnd(-8, 8), rnd(-8, 8), rnd(-8, 8)), life: rnd(3, 6), scale: rnd(0.4, 1.6) * s, smoke: Math.random() < 0.5 });
  }

  muzzle(pos: THREE.Vector3, dir: THREE.Vector3, scale = 1, color = 0xffc070) {
    this.glow.spawn({ pos, life: 0.06, size: 6 * scale, color, alpha: 1.8, alphaEnd: 0 });
    for (let i = 0; i < 3; i++) this.fire.spawn({ pos: pos.clone().addScaledVector(dir, i * 0.9 * scale), vel: dir.clone().multiplyScalar(18), life: 0.07, size: (2.6 - i * 0.6) * scale, color, alpha: 1.5, alphaEnd: 0 });
    for (let i = 0; i < 4; i++) this.sparks.spawn({ pos, vel: dir.clone().add(rndDir().multiplyScalar(0.35)).multiplyScalar(rnd(30, 60)), life: rnd(0.08, 0.2), size: 0.18 * scale, color, alpha: 2, alphaEnd: 0, stretch: 0.05 });
    this.smoke.spawn({ pos: pos.clone().addScaledVector(dir, 1.5), vel: dir.clone().multiplyScalar(3).setY(1.5), life: 1.2, size: 1.5 * scale, sizeEnd: 5 * scale, color: 0x56504a, alpha: 0.35, alphaEnd: 0, drag: 1.5, fadeIn: 0.05 });
    this.flash(pos, 160 * scale, 0.07, color);
  }

  tracer(from: THREE.Vector3, vel: THREE.Vector3, life: number, color = 0xffd27a, size = 0.35) {
    this.sparks.spawn({ pos: from, vel, life, size, color, colorEnd: color, alpha: 2.2, alphaEnd: 1.6, stretch: 0.045 });
  }

  impact(pos: THREE.Vector3, normal: THREE.Vector3, metal: boolean, scale = 1) {
    const n = normal.clone();
    for (let i = 0; i < (metal ? 12 : 6); i++) {
      const d = n.clone().add(rndDir().multiplyScalar(0.8)).normalize();
      this.sparks.spawn({ pos, vel: d.multiplyScalar(rnd(15, 45)), life: rnd(0.15, 0.5), size: 0.2 * scale, color: metal ? 0xfff0b0 : 0xffb060, colorEnd: 0xff5010, alpha: 2, alphaEnd: 0, gravity: 25, stretch: 0.05, drag: 1 });
    }
    this.glow.spawn({ pos, life: 0.08, size: 4 * scale, color: 0xffc080, alpha: 1.5, alphaEnd: 0 });
    if (!metal) {
      for (let i = 0; i < 3; i++) this.dust.spawn({ pos, vel: n.clone().multiplyScalar(rnd(3, 8)).add(rndDir()), life: rnd(1, 2), size: 1.5 * scale, sizeEnd: 5 * scale, color: 0x6e5c48, alpha: 0.6, alphaEnd: 0, drag: 2, gravity: 1, fadeIn: 0.05 });
    } else {
      this.smoke.spawn({ pos, vel: n.clone().multiplyScalar(2), life: 1, size: 1.2 * scale, sizeEnd: 3.5 * scale, color: 0x3a3632, alpha: 0.5, alphaEnd: 0, drag: 1 });
    }
  }

  missileTrail(pos: THREE.Vector3, vel: THREE.Vector3) {
    this.fire.spawn({ pos, vel: vel.clone().multiplyScalar(-0.15), life: 0.08, size: 1.6, color: 0xffd090, alpha: 1.6, alphaEnd: 0 });
    this.smoke.spawn({ pos, vel: rndDir().multiplyScalar(0.8), life: rnd(1.6, 2.6), size: 0.9, sizeEnd: 4.5, color: 0xb8b0a6, colorEnd: 0x8a837c, alpha: 0.55, alphaEnd: 0, drag: 0.6, gravity: -0.4, rotVel: rnd(-1, 1) });
  }

  addFire(pos: THREE.Vector3, scale = 1, life = Infinity, light = false) {
    const e: Emitter = { pos: pos.clone(), kind: 'fire', scale, acc: 0, life };
    if (light) { e.light = new THREE.PointLight(0xff7a2a, 0, 40 * scale, 1.8); e.light.position.copy(pos).setY(pos.y + 2); this.group.add(e.light); }
    this.emitters.push(e);
    return e;
  }
  addSmokeColumn(pos: THREE.Vector3, scale = 1, life = Infinity) { this.emitters.push({ pos: pos.clone(), kind: 'smoke', scale, acc: 0, life }); }
  addEmbers(pos: THREE.Vector3, scale = 1) { this.emitters.push({ pos, kind: 'embers', scale, acc: 0, life: Infinity }); }

  update(dt: number, camPos: THREE.Vector3) {
    this.shake = Math.max(0, this.shake - dt * 1.8);
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i];
      e.life -= dt;
      if (e.life <= 0) { if (e.light) this.group.remove(e.light); this.emitters.splice(i, 1); continue; }
      const far = e.pos.distanceTo(camPos);
      const lod = far > 420 ? 0.35 : far > 220 ? 0.6 : 1;
      e.acc += dt * lod;
      const s = e.scale;
      if (e.kind === 'fire') {
        const rate = 1 / (10 * s);
        while (e.acc > rate) {
          e.acc -= rate;
          const p = e.pos.clone().add(V().set(rnd(-1.5, 1.5) * s, 0, rnd(-1.5, 1.5) * s));
          this.fire.spawn({ pos: p, vel: V().set(rnd(-0.5, 0.5), rnd(3, 6) * s, rnd(-0.5, 0.5)), life: rnd(0.5, 1.0), size: rnd(1.8, 3) * s, sizeEnd: 0.6 * s,
            color: 0xff8a30, colorEnd: 0x901a04, alpha: 0.65, alphaEnd: 0, rotVel: rnd(-2, 2) });
          if (Math.random() < 0.35) this.smoke.spawn({ pos: p.clone().setY(p.y + 3 * s), vel: V().set(rnd(-0.6, 0.6) + 1.2, rnd(3, 5) * s, rnd(-0.6, 0.6)), life: rnd(4, 7), size: 2.5 * s, sizeEnd: 12 * s,
            color: 0x1a1612, colorEnd: 0x4a443e, alpha: 0.7, alphaEnd: 0, drag: 0.25, rotVel: rnd(-0.3, 0.3), fadeIn: 0.4 });
          if (Math.random() < 0.2) this.sparks.spawn({ pos: p, vel: V().set(rnd(-2, 2), rnd(4, 10), rnd(-2, 2)), life: rnd(1, 2.5), size: 0.12, color: 0xffa040, alpha: 2, alphaEnd: 0, drag: 0.4, gravity: -0.6, stretch: 0.03 });
        }
        if (e.light) e.light.intensity = (180 + Math.sin(performance.now() * 0.023 + e.pos.x) * 50 + Math.random() * 60) * s;
      } else if (e.kind === 'smoke') {
        const rate = 1 / (2.6 * s);
        while (e.acc > rate) {
          e.acc -= rate;
          const c = rnd(0.1, 0.2);
          this.smoke.spawn({ pos: e.pos.clone().add(V().set(rnd(-3, 3) * s, 0, rnd(-3, 3) * s)), vel: V().set(2.2 + rnd(-0.5, 0.5), rnd(5, 8) * s, rnd(-0.5, 0.5) + 0.6), life: rnd(9, 13), size: 6 * s, sizeEnd: 24 * s,
            color: new THREE.Color(c * 1.2, c * 1.05, c * 0.9), colorEnd: 0x9a8f82, alpha: 0.55, alphaEnd: 0, drag: 0.12, rotVel: rnd(-0.15, 0.15), fadeIn: 1.2 });
        }
      } else {
        const rate = 0.08;
        while (e.acc > rate) {
          e.acc -= rate;
          this.sparks.spawn({ pos: e.pos.clone().add(V().set(rnd(-25, 25), rnd(0, 8), rnd(-25, 25))), vel: V().set(rnd(1, 3), rnd(0.5, 2), rnd(-1, 1)), life: rnd(3, 6), size: 0.1, color: 0xff9a40, alpha: 1.8, alphaEnd: 0, stretch: 0.02 });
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
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.8;
    }
    let n = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) { this.debris.splice(i, 1); continue; }
      d.vel.y -= 22 * dt;
      d.pos.addScaledVector(d.vel, dt);
      const gh = heightAt(d.pos.x, d.pos.z) + 0.3 * d.scale;
      if (d.pos.y < gh) { d.pos.y = gh; d.vel.multiplyScalar(0.35); d.vel.y = Math.abs(d.vel.y) * 0.4; d.spin.multiplyScalar(0.5); }
      d.rot.x += d.spin.x * dt; d.rot.y += d.spin.y * dt; d.rot.z += d.spin.z * dt;
      if (d.smoke && d.vel.lengthSq() > 9 && Math.random() < 0.5) this.smoke.spawn({ pos: d.pos, life: 1.2, size: 0.8, sizeEnd: 2.6, color: 0x2a2622, alpha: 0.5, alphaEnd: 0, drag: 1 });
      this.dummy.position.copy(d.pos); this.dummy.rotation.copy(d.rot); this.dummy.scale.setScalar(d.scale * Math.min(1, d.life));
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(n++, this.dummy.matrix);
    }
    this.debrisMesh.count = n;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.smoke.update(dt); this.dust.update(dt); this.fire.update(dt); this.glow.update(dt); this.sparks.update(dt);
  }
}
