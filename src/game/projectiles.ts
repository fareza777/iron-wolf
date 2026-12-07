import * as THREE from 'three';
import type { Damageable, Game, Team } from './context';
import { heightAt, normalAt } from '../world/terrain';

interface Bullet { pos: THREE.Vector3; vel: THREE.Vector3; dmg: number; team: Team; life: number; kind: 'shell' | 'bolt'; color: number; size: number }
interface Missile { pos: THREE.Vector3; vel: THREE.Vector3; dmg: number; team: Team; life: number; target?: Damageable; aim: THREE.Vector3; turn: number; speed: number; wobble: number; arm: number }
interface Beam { mesh: THREE.Mesh; t: number; dur: number }

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmpC = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Projectiles {
  private bullets: Bullet[] = [];
  private missiles: Missile[] = [];
  private beams: Beam[] = [];
  private beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  private missileMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  onPlayerHit?: (kill: boolean) => void;

  constructor(private g: Game) {
    const geo = new THREE.CylinderGeometry(0.18, 0.22, 1.6, 6).rotateX(Math.PI / 2);
    this.missileMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x4a4a46, metalness: 0.6, roughness: 0.5 }), 128);
    this.missileMesh.count = 0; this.missileMesh.frustumCulled = false;
    g.scene.add(this.missileMesh);
  }

  shell(pos: THREE.Vector3, vel: THREE.Vector3, dmg: number, team: Team, color = 0xffd27a, size = 0.4) {
    this.bullets.push({ pos: pos.clone(), vel: vel.clone(), dmg, team, life: 2.5, kind: 'shell', color, size });
  }
  bolt(pos: THREE.Vector3, vel: THREE.Vector3, dmg: number, team: Team, color = 0xff3a20, size = 0.9) {
    this.bullets.push({ pos: pos.clone(), vel: vel.clone(), dmg, team, life: 4, kind: 'bolt', color, size });
  }
  missile(pos: THREE.Vector3, dir: THREE.Vector3, dmg: number, team: Team, target: Damageable | undefined, aim: THREE.Vector3, speed = 70, turn = 3) {
    this.missiles.push({ pos: pos.clone(), vel: dir.clone().multiplyScalar(speed * 0.35), dmg, team, life: 7, target, aim: aim.clone(), turn, speed, wobble: Math.random() * 10, arm: 0.25 });
  }

  /** Instant hit-scan beam with visual. Returns hit point. */
  beam(from: THREE.Vector3, dir: THREE.Vector3, range: number, dmg: number, team: Team, color: number, width: number, dur = 0.12) {
    const hit = this.raycast(from, dir, range, team);
    const end = hit ? hit.point : from.clone().addScaledVector(dir, range);
    const len = from.distanceTo(end);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const core = new THREE.Mesh(this.beamGeo, mat);
    core.position.copy(from); core.lookAt(end); core.scale.set(width, width, len);
    this.g.scene.add(core);
    this.beams.push({ mesh: core, t: 0, dur });
    if (hit) {
      if (hit.target && dmg > 0) { hit.target.damage(dmg, hit.point); if (team === 'player') this.registerPlayerHit(hit.target); }
      this.g.fx.impact(hit.point, hit.normal, !!hit.target?.metal, 1.4);
    }
    return { end, hit };
  }

  private registerPlayerHit(t: Damageable) {
    this.g.stats.hits++;
    this.onPlayerHit?.(!t.alive);
  }

  /** Ray vs. terrain (marched), colliders, and damageable spheres of the opposing team. */
  raycast(from: THREE.Vector3, dir: THREE.Vector3, range: number, team: Team) {
    let best = range, bestT: Damageable | undefined;
    for (const t of this.g.targets) {
      if (!t.alive || t.team === team) continue;
      t.center(tmpC);
      tmp.subVectors(tmpC, from);
      const proj = tmp.dot(dir);
      if (proj < 0 || proj > best + t.radius) continue;
      const d2 = tmp.lengthSq() - proj * proj;
      if (d2 > t.radius * t.radius) continue;
      const hitD = proj - Math.sqrt(t.radius * t.radius - d2);
      if (hitD < best) { best = Math.max(0, hitD); bestT = t; }
    }
    const step = 2;
    for (let d = 0; d < best; d += step) {
      tmp.copy(from).addScaledVector(dir, d);
      if (tmp.y < heightAt(tmp.x, tmp.z) || this.g.level.inside(tmp)) {
        // refine
        let lo = Math.max(0, d - step), hi = d;
        for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; tmp2.copy(from).addScaledVector(dir, m); if (tmp2.y < heightAt(tmp2.x, tmp2.z) || this.g.level.inside(tmp2)) hi = m; else lo = m; }
        const p = from.clone().addScaledVector(dir, hi);
        const onGround = p.y - heightAt(p.x, p.z) < 0.6;
        return { point: p, normal: onGround ? normalAt(p.x, p.z) : dir.clone().negate(), target: undefined as Damageable | undefined };
      }
    }
    if (bestT) { const p = from.clone().addScaledVector(dir, best); return { point: p, normal: dir.clone().negate(), target: bestT }; }
    return null;
  }

  private explode(pos: THREE.Vector3, dmg: number, radius: number, team: Team, scale: number) {
    this.g.fx.explosion(pos, scale);
    this.g.audio.play('explosion', { pos, volume: 0.9 * scale + 0.3, range: 220 });
    let hitAny = false;
    for (const t of this.g.targets) {
      if (!t.alive || t.team === team) continue;
      const d = t.center(tmpC).distanceTo(pos) - t.radius;
      if (d < radius) { t.damage(dmg * (1 - Math.max(0, d) / radius * 0.6), pos); if (team === 'player') { hitAny = true; if (!t.alive) this.onPlayerHit?.(true); } }
    }
    if (hitAny && team === 'player') { this.g.stats.hits++; this.onPlayerHit?.(false); }
  }

  update(dt: number) {
    const fx = this.g.fx;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      const stepLen = b.vel.length() * dt;
      const dir = tmp2.copy(b.vel).normalize();
      const hit = this.raycast(b.pos, dir, stepLen, b.team);
      if (hit || b.life <= 0) {
        if (hit) {
          if (hit.target) { hit.target.damage(b.dmg, hit.point); if (b.team === 'player') this.registerPlayerHit(hit.target); }
          if (b.kind === 'shell') {
            fx.impact(hit.point, hit.normal, !!hit.target?.metal, b.team === 'player' ? 1.3 : 0.9);
            if (b.team === 'player' && Math.random() < (hit.target ? 0.55 : 0.2)) fx.explosion(hit.point, hit.target ? 0.28 : 0.16, { debris: hit.target ? 2 : 0, ground: !hit.target });
            if (hit.target?.metal) this.g.audio.play('hit_metal', { pos: hit.point, volume: 0.35, minGap: 0.04 });
          } else {
            fx.impact(hit.point, hit.normal, false, 1.1);
            fx.glow.spawn({ pos: hit.point, life: 0.18, size: 3.5, color: b.color, alpha: 1.1, alphaEnd: 0 });
          }
        }
        this.bullets.splice(i, 1);
        continue;
      }
      b.pos.addScaledVector(b.vel, dt);
      if (b.kind === 'shell') fx.tracer(b.pos, b.vel, dt * 1.2, b.color, b.size);
      else {
        fx.glow.spawn({ pos: b.pos, life: dt * 1.5, size: b.size * 2.6, color: b.color, alpha: 1.0, alphaEnd: 0.8 });
        fx.tracer(b.pos, b.vel, dt * 1.2, b.color, b.size);
      }
    }

    let n = 0;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= dt; m.arm -= dt;
      if (m.target?.alive) m.target.center(m.aim);
      const want = tmp.subVectors(m.aim, m.pos);
      const dist = want.length();
      want.normalize();
      m.wobble += dt * 9;
      want.x += Math.sin(m.wobble) * 0.08; want.y += Math.cos(m.wobble * 1.3) * 0.06;
      const speed = Math.min(m.speed, m.vel.length() + m.speed * 1.6 * dt);
      if (m.arm < 0) m.vel.lerp(want.multiplyScalar(speed), Math.min(1, m.turn * dt));
      else m.vel.y += 6 * dt;
      m.vel.setLength(speed);
      const step = m.vel.length() * dt;
      const dir = tmp2.copy(m.vel).normalize();
      const hit = this.raycast(m.pos, dir, step + 0.5, m.team);
      if (hit || m.life <= 0 || (m.arm < 0 && dist < 2.5)) {
        this.explode(hit ? hit.point : m.pos, m.dmg, 9, m.team, m.team === 'player' ? 0.55 : 0.7);
        this.missiles.splice(i, 1); continue;
      }
      m.pos.addScaledVector(m.vel, dt);
      fx.missileTrail(m.pos, m.vel);
      this.dummy.position.copy(m.pos); this.dummy.lookAt(tmp.copy(m.pos).add(m.vel)); this.dummy.updateMatrix();
      this.missileMesh.setMatrixAt(n++, this.dummy.matrix);
    }
    this.missileMesh.count = n; this.missileMesh.instanceMatrix.needsUpdate = true;

    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.t += dt;
      const k = 1 - b.t / b.dur;
      if (k <= 0) { this.g.scene.remove(b.mesh); (b.mesh.material as THREE.Material).dispose(); this.beams.splice(i, 1); continue; }
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = k;
    }
  }

  clear() {
    this.bullets.length = 0; this.missiles.length = 0;
    for (const b of this.beams) this.g.scene.remove(b.mesh);
    this.beams.length = 0;
  }
}
export { UP };
