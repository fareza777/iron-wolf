import * as THREE from 'three';
import { later } from '../core/schedule';
import type { Damageable, Game } from './context';
import type { Projectiles } from './projectiles';
import type { Player } from './player';
import { MechBody } from './mech';
import { heightAt } from '../world/terrain';
import type { ModelName } from '../core/assets';
import { repairTripoTexture } from '../world/level';

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function staticModel(g: Game, name: ModelName, size: number, yawOffset = 0) {
  const src = g.assets.get(name)!.scene;
  const o = src.clone(true);
  const box = new THREE.Box3().setFromObject(o);
  const sz = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = size / Math.max(sz.x, sz.z);
  o.scale.setScalar(s);
  o.position.set(-c.x * s, -box.min.y * s, -c.z * s);
  const mats: THREE.MeshStandardMaterial[] = [];
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (mesh.isMesh) {
      const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
      mat.emissive = new THREE.Color(0); mat.metalness = 0.35; mat.envMapIntensity = 0.8;
      repairTripoTexture(mat); mesh.material = mat; mats.push(mat); mesh.castShadow = true;
    }
  });
  const holder = new THREE.Group(); holder.add(o); holder.rotation.y = yawOffset;
  const root = new THREE.Group(); root.add(holder);
  return { root, mats, height: sz.y * s };
}

export abstract class Enemy implements Damageable {
  team = 'enemy' as const;
  alive = true;
  metal = true;
  abstract radius: number;
  hp: number;
  readonly maxHp: number;
  readonly pos = new THREE.Vector3();
  protected flashT = 0;
  protected mats: THREE.MeshStandardMaterial[] = [];
  root!: THREE.Object3D;
  onDeath?: (e: Enemy) => void;
  abstract readonly label: string;
  readonly scoreValue: number;
  /** Optional: counts toward wave/sector clear (explosive barrels return false). */
  countsAsHostile = true;
  private smokeT = 0;

  protected damageFx(dt: number, at: THREE.Vector3) {
    const k = this.hp / this.maxHp;
    if (!this.alive || k > 0.6) return;
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    this.smokeT = k < 0.3 ? 0.06 : 0.14;
    this.g.fx.smoke.spawn({ pos: at, vel: new THREE.Vector3(rnd(-1, 1), rnd(3, 6), rnd(-1, 1)), life: rnd(1.5, 2.5), size: 1.5, sizeEnd: 6, color: 0x1a1612, alpha: 0.7, alphaEnd: 0, drag: 0.8, fadeIn: 0.1 });
    if (k < 0.3) this.g.fx.fire.spawn({ pos: at, vel: new THREE.Vector3(0, 4, 0), life: 0.35, size: 2, sizeEnd: 0.5, color: 0xff8a30, alpha: 0.9, alphaEnd: 0 });
  }
  constructor(protected g: Game, protected proj: Projectiles, protected player: Player, hp: number, scoreValue = 200) {
    this.hp = this.maxHp = hp;
    this.scoreValue = scoreValue;
  }
  abstract center(out: THREE.Vector3): THREE.Vector3;
  damage(amount: number, _at: THREE.Vector3, _isCrit = false, _staggerMul = 1) {
    if (!this.alive) return;
    this.hp -= amount; this.flashT = 1;
    if (this.hp <= 0) {
      this.hp = 0; this.alive = false;
      if (this.countsAsHostile) this.g.stats.kills++;
      this.die();
      this.onDeath?.(this);
      const isBoss = this instanceof WalkerMech && this.tier !== 'scout';
      this.g.onKill?.(this.label, isBoss, this.scoreValue);
    }
  }
  protected abstract die(): void;
  protected tickFlash(dt: number) {
    if (this.flashT <= 0) return;
    this.flashT = Math.max(0, this.flashT - dt * 6);
    for (const m of this.mats) m.emissive.setRGB(this.flashT * 0.28, this.flashT * 0.1, this.flashT * 0.03);
  }
  abstract update(dt: number): void;
  dispose() { this.g.scene.remove(this.root); }
  protected canSee(from: THREE.Vector3, to: THREE.Vector3) {
    const d = v2.subVectors(to, from); const len = d.length(); d.divideScalar(len);
    for (let t = 4; t < len - 4; t += 4) { v1.copy(from).addScaledVector(d, t); if (v1.y < heightAt(v1.x, v1.z) || this.g.level.inside(v1)) return false; }
    return true;
  }
}

function combatPropPart(g: Game, partName: string) {
  const src = g.assets.get('combat_props')?.scene.getObjectByName(partName);
  const root = src ? src.clone(true) : new THREE.Group();
  const mats: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    mat.envMapIntensity = 0.65;
    if (!/glow/.test(mat.name)) { mat.emissive = new THREE.Color(0); mats.push(mat); }
    m.material = mat;
    m.castShadow = true; m.receiveShadow = true;
  });
  return { root, mats };
}

/** Destructible 3-tank military fuel skid (Blender hard-surface combat_props.glb): shoot for a 24m chain-reaction blast! */
export class ExplosiveBarrel extends Enemy {
  readonly label = 'FUEL RACK';
  radius = 2.8;
  countsAsHostile = false;
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3) {
    super(g, proj, player, 35, 100);
    const { root, mats } = combatPropPart(g, 'fuel_barrel');
    this.mats = mats;
    this.pos.set(at.x, heightAt(at.x, at.z), at.z);
    root.position.copy(this.pos);
    root.rotation.y = Math.random() * Math.PI * 2;
    this.root = root;
    g.scene.add(this.root);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + 1.5); }
  update(dt: number) { this.tickFlash(dt); }
  protected die() {
    const c = this.center(new THREE.Vector3());
    this.proj.explode(c, 420, 24, 'all', 1.75);
    this.g.fx.ring(this.pos, 46, 0.55, 0xff6a28);
    this.g.fx.addFire(this.pos.clone().setY(this.pos.y + 0.8), 1.0, 25);
    this.dispose();
  }
}

/** Detailed Dominion automated armored bunker turret (Blender hard-surface turret_base + rotating twin-barrel turret_head). */
export class LaserTurret extends Enemy {
  readonly label = 'DEFENSE TURRET';
  radius = 3.6;
  private head = new THREE.Group();
  private yaw = 0;
  private fireT = rnd(1.8, 3.2);
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, hpScale = 1) {
    super(g, proj, player, Math.round(170 * hpScale), 280);
    const grp = new THREE.Group();
    const base = combatPropPart(g, 'turret_base');
    const headModel = combatPropPart(g, 'turret_head');
    grp.add(base.root);
    this.head.position.y = 2.85;
    this.head.add(headModel.root);
    grp.add(this.head);
    this.mats = [...base.mats, ...headModel.mats];
    this.pos.set(at.x, heightAt(at.x, at.z), at.z);
    grp.position.copy(this.pos);
    this.root = grp;
    g.scene.add(this.root);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + 3.6); }
  critY() { return this.pos.y + 4.3; }
  update(dt: number) {
    this.tickFlash(dt);
    if (!this.alive) return;
    const toP = v2.subVectors(this.player.center(v1), this.center(new THREE.Vector3()));
    const dist = toP.length();
    const wantYaw = Math.atan2(toP.x, toP.z);
    this.yaw += THREE.MathUtils.clamp(wrap(wantYaw - this.yaw), -dt * 2.2, dt * 2.2);
    this.head.rotation.y = this.yaw;
    this.damageFx(dt, this.center(new THREE.Vector3()));
    this.fireT -= dt;
    if (this.fireT <= 0 && this.player.alive && dist < 210) {
      const from = this.center(new THREE.Vector3()).add(new THREE.Vector3(Math.sin(this.yaw) * 4.8, 0.25, Math.cos(this.yaw) * 4.8));
      const aim = this.player.center(new THREE.Vector3());
      if (this.canSee(from, aim)) {
        this.fireT = rnd(2.4, 3.6);
        const dir = aim.add(this.player.vel.clone().multiplyScalar(0.3)).sub(from).normalize();
        for (let i = 0; i < 3; i++) later(() => {
          if (!this.alive) return;
          this.proj.bolt(from, dir.clone().multiplyScalar(105), 7, 'enemy', 0xff3a22, 0.8);
          this.g.audio.play('enemy_shot', { pos: from, volume: 0.45, range: 150 });
        }, i * 120);
        this.g.fx.muzzle(from, dir, 0.95, 0xff4828);
      } else {
        this.fireT = 0.8;
      }
    }
  }
  protected die() {
    const c = this.center(new THREE.Vector3());
    this.g.fx.explosion(c, 1.15);
    this.g.audio.play('explosion', { pos: c, volume: 1.0, range: 220 });
    this.g.fx.addFire(this.pos.clone().setY(this.pos.y + 1.8), 0.75, 40);
    for (const m of this.mats) m.color.multiplyScalar(0.18);
    this.head.rotation.x = 0.42;
    this.head.rotation.z = 0.22;
  }
}

/** Armored Dominion C3 Relay Beacon (Blender hard-surface relay_beacon with glowing crimson core strips). */
export class RelayBeacon extends Enemy {
  readonly label = 'DOMINION RELAY';
  radius = 4.8;
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3) {
    super(g, proj, player, 340, 750);
    const { root, mats } = combatPropPart(g, 'relay_beacon');
    this.mats = mats;
    this.pos.set(at.x, heightAt(at.x, at.z), at.z);
    root.position.copy(this.pos);
    this.root = root;
    g.scene.add(this.root);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + 9.2); }
  critY() { return this.pos.y + 10.5; }
  update(dt: number) {
    this.tickFlash(dt);
    if (!this.alive) return;
    this.damageFx(dt, this.center(new THREE.Vector3()));
  }
  protected die() {
    const c = this.center(new THREE.Vector3());
    this.g.fx.explosion(c, 2.0, { debris: 18 });
    this.g.fx.ring(this.pos, 42, 0.6, 0xff4020);
    this.g.audio.play('explosion', { pos: c, volume: 1.4, range: 300, rate: 0.75 });
    later(() => {
      this.g.fx.explosion(this.pos.clone().setY(this.pos.y + 4), 1.4);
      this.g.fx.addFire(this.pos.clone().setY(this.pos.y + 1.5), 1.2, 90);
      this.g.fx.addSmokeColumn(this.pos.clone(), 0.9, 90);
    }, 350);
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && /glow/.test((m.material as THREE.MeshStandardMaterial).name)) m.visible = false;
    });
    for (const m of this.mats) m.color.multiplyScalar(0.2);
  }
}

export class Drone extends Enemy {
  readonly label = 'ATTACK DRONE';
  radius = 2.6;
  private diveT = rnd(4, 8);
  private diving = 0;
  private vel = new THREE.Vector3();
  private orbitA = Math.random() * Math.PI * 2;
  private orbitR = rnd(30, 55);
  private alt = rnd(10, 18);
  private fireT = rnd(1.5, 3);
  private falling = false;
  private spin = 0;
  private loop?: { set: (v: number, r?: number) => void; stop: () => void };
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, hpScale = 1) {
    super(g, proj, player, Math.round(58 * hpScale), 160);
    const m = staticModel(g, 'drone', 5.5, -Math.PI / 2); this.root = m.root; this.mats = m.mats;
    this.pos.copy(at); g.scene.add(this.root);
    this.loop = g.audio.loop('drone_loop', 0);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos); }
  update(dt: number) {
    this.tickFlash(dt);
    const pp = this.player.pos;
    if (this.falling) {
      this.vel.y -= 20 * dt; this.pos.addScaledVector(this.vel, dt); this.spin += dt * 8;
      this.root.rotation.set(this.spin * 0.6, this.spin, this.spin * 0.3);
      this.root.position.copy(this.pos);
      if (Math.random() < 0.8) this.g.fx.smoke.spawn({ pos: this.pos, life: 2, size: 1.5, sizeEnd: 6, color: 0x1e1a16, alpha: 0.7, alphaEnd: 0, drag: 1 });
      this.g.fx.fire.spawn({ pos: this.pos, life: 0.2, size: 2, color: 0xffa040, alpha: 1.2, alphaEnd: 0 });
      if (this.pos.y < heightAt(this.pos.x, this.pos.z) + 0.5) {
        this.g.fx.explosion(this.pos, 0.9); this.g.audio.play('explosion', { pos: this.pos, volume: 0.9, range: 200 });
        this.falling = false; this.dispose();
      }
      return;
    }
    if (!this.alive) return;
    this.orbitA += dt * (16 / this.orbitR);
    this.diveT -= dt;
    if (this.diveT <= 0 && this.diving <= 0) { this.diving = 2.6; this.diveT = rnd(6, 10); }
    const r = this.diving > 0 ? this.orbitR * 0.35 : this.orbitR;
    const target = v1.set(pp.x + Math.cos(this.orbitA) * r, 0, pp.z + Math.sin(this.orbitA) * r);
    target.y = Math.max(heightAt(target.x, target.z), pp.y) + (this.diving > 0 ? 7 : this.alt) + Math.sin(this.orbitA * 3) * 2;
    if (this.diving > 0) {
      this.diving -= dt;
      if (Math.random() < dt * 5) {
        const f = this.pos.clone();
        const d = this.player.center(new THREE.Vector3()).add(new THREE.Vector3(rnd(-4, 4), rnd(-2, 2), rnd(-4, 4))).sub(f).normalize();
        this.proj.shell(f, d.multiplyScalar(160), 2.5, 'enemy', 0xff5030, 0.35);
        this.g.audio.play('cannon', { pos: f, volume: 0.25, rate: 1.8, minGap: 0.05 });
      }
    }
    const desired = target.sub(this.pos).clampLength(0, this.diving > 0 ? 38 : 28);
    this.vel.lerp(desired, Math.min(1, dt * 1.2));
    this.pos.addScaledVector(this.vel, dt);
    const gh = heightAt(this.pos.x, this.pos.z) + 6;
    if (this.pos.y < gh) this.pos.y = gh;
    this.root.position.copy(this.pos);
    const toP = v2.subVectors(this.player.center(new THREE.Vector3()), this.pos);
    this.root.rotation.set(-this.vel.z * 0.02, Math.atan2(toP.x, toP.z), this.vel.x * 0.02);
    this.loop?.set(Math.max(0, 0.25 - toP.length() / 600), 1);
    this.damageFx(dt, this.pos);
    this.fireT -= dt;
    if (this.fireT <= 0 && this.player.alive) {
      this.fireT = rnd(1.6, 2.8);
      const from = this.pos.clone().add(new THREE.Vector3(0, -1, 0));
      const aim = this.player.center(new THREE.Vector3()).add(this.player.vel.clone().multiplyScalar(0.6)).add(new THREE.Vector3(rnd(-3, 3), rnd(-2, 2), rnd(-3, 3)));
      const dir = aim.sub(from).normalize();
      for (let i = 0; i < 3; i++) later(() => { if (this.alive) { this.proj.bolt(from, dir.clone().multiplyScalar(95), 6, 'enemy', 0xff4020, 0.7); this.g.audio.play('enemy_shot', { pos: from, volume: 0.4, range: 120 }); } }, i * 110);
      this.g.fx.muzzle(from, dir, 0.6, 0xff5030);
    }
  }
  protected die() {
    this.falling = true; this.vel.y = 4; this.loop?.stop();
    this.g.fx.explosion(this.pos, 0.45, { debris: 3, ground: false });
    this.g.audio.play('explosion', { pos: this.pos, volume: 0.5, range: 200, rate: 1.3 });
  }
  dispose() { super.dispose(); this.loop?.stop(); }
}

export class HoverTank extends Enemy {
  readonly label = 'RAZORBACK TANK';
  radius = 4.2;
  private yaw = 0;
  private vel = new THREE.Vector3();
  private charge = -1;
  private fireT = rnd(3, 5);
  private goal = new THREE.Vector3();
  private retarget = 0;
  private bob = Math.random() * 10;
  private chargeLine: THREE.Mesh;
  private height: number;
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, hpScale = 1) {
    super(g, proj, player, Math.round(265 * hpScale), 420);
    const m = staticModel(g, 'hover_tank', 10, Math.PI / 2); this.root = m.root; this.mats = m.mats; this.height = m.height;
    this.pos.copy(at); g.scene.add(this.root);
    this.chargeLine = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 4, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5),
      new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.scene.add(this.chargeLine);
    this.yaw = Math.atan2(player.pos.x - at.x, player.pos.z - at.z);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + this.height * 0.5); }
  critY() { return this.pos.y + this.height * 0.65; }
  private muzzlePos(out: THREE.Vector3) { return out.copy(this.pos).add(new THREE.Vector3(Math.sin(this.yaw) * 5, this.height * 0.8, Math.cos(this.yaw) * 5)); }
  update(dt: number) {
    this.tickFlash(dt);
    if (!this.alive) return;
    const pp = this.player.pos;
    this.retarget -= dt;
    if (this.retarget <= 0) {
      this.retarget = rnd(3, 6);
      const a = Math.atan2(this.pos.x - pp.x, this.pos.z - pp.z) + rnd(-0.8, 0.8);
      const d = rnd(45, 80);
      this.goal.set(pp.x + Math.sin(a) * d, 0, pp.z + Math.cos(a) * d);
    }
    const to = v1.subVectors(this.goal, this.pos).setY(0);
    const want = to.length() > 4 && this.charge < 0 ? to.normalize().multiplyScalar(9) : v1.set(0, 0, 0);
    this.vel.lerp(want, Math.min(1, dt * 0.8));
    this.pos.addScaledVector(this.vel, dt);
    this.g.level.resolve(this.pos, 5, 4);
    this.bob += dt;
    this.pos.y = heightAt(this.pos.x, this.pos.z) + 1.6 + Math.sin(this.bob * 1.7) * 0.25;
    const toP = v2.subVectors(pp, this.pos);
    const wantYaw = Math.atan2(toP.x, toP.z);
    this.yaw += THREE.MathUtils.clamp(wrap(wantYaw - this.yaw), -dt * 1.2, dt * 1.2);
    this.root.position.copy(this.pos);
    this.root.rotation.set(Math.sin(this.bob) * 0.02 - this.vel.length() * 0.004, this.yaw, Math.cos(this.bob * 1.3) * 0.02);
    if (Math.random() < 0.6) this.g.fx.dust.spawn({ pos: this.pos.clone().setY(this.pos.y - 1.4).add(new THREE.Vector3(rnd(-3, 3), 0, rnd(-3, 3))), vel: new THREE.Vector3(rnd(-4, 4), 0.5, rnd(-4, 4)), life: 1.2, size: 2, sizeEnd: 6, color: 0x7a6650, alpha: 0.3, alphaEnd: 0, drag: 2, fadeIn: 0.1 });

    this.damageFx(dt, this.center(new THREE.Vector3()));
    const from = this.muzzlePos(new THREE.Vector3());
    const aimPt = this.player.center(new THREE.Vector3());
    if (this.charge >= 0) {
      this.charge += dt;
      const k = this.charge / 1.6;
      this.chargeLine.position.copy(from); this.chargeLine.lookAt(aimPt); this.chargeLine.scale.set(1 + k * 3, 1 + k * 3, from.distanceTo(aimPt));
      (this.chargeLine.material as THREE.MeshBasicMaterial).opacity = 0.25 + k * 0.6;
      this.g.fx.glow.spawn({ pos: from, life: 0.05, size: 3 + k * 7, color: 0x66ccff, alpha: 1.5, alphaEnd: 0 });
      if (this.charge >= 1.8) {
        this.charge = -1; (this.chargeLine.material as THREE.MeshBasicMaterial).opacity = 0;
        const dir = aimPt.clone().add(new THREE.Vector3(rnd(-1.8, 1.8), rnd(-1.2, 1.2), rnd(-1.8, 1.8))).sub(from).normalize();
        this.proj.beam(from, dir, 500, 42, 'enemy', 0x6fc8ff, 0.55, 0.45);
        this.g.fx.muzzle(from, dir, 1.6, 0x88ddff);
        this.g.audio.play('laser', { pos: from, volume: 1, rate: 0.6, range: 260 });
        this.vel.addScaledVector(dir, -6);
      }
    } else {
      this.fireT -= dt;
      if (this.fireT <= 0 && this.player.alive && from.distanceTo(aimPt) < 260 && this.canSee(from, aimPt)) {
        this.fireT = rnd(4.5, 6.5); this.charge = 0;
        this.g.audio.play('railgun_charge', { pos: from, volume: 0.8, range: 220 });
      }
    }
  }
  protected die() {
    (this.chargeLine.material as THREE.MeshBasicMaterial).opacity = 0;
    const c = this.center(new THREE.Vector3());
    this.g.fx.explosion(c, 1.3);
    this.g.audio.play('explosion', { pos: c, volume: 1.2, range: 260 });
    later(() => this.g.fx.explosion(c.clone().add(new THREE.Vector3(2, 1, -1)), 0.8), 260);
    for (const m of this.mats) m.color.multiplyScalar(0.18);
    this.root.rotation.z += 0.12;
    this.root.position.y = heightAt(this.pos.x, this.pos.z) - 0.4;
    this.g.fx.addFire(c.clone().setY(c.y - 1), 0.8, 40);
  }
  dispose() { super.dispose(); this.g.scene.remove(this.chargeLine); }
}

export type MechTier = 'scout' | 'ironclad' | 'boss';

export class WalkerMech extends Enemy {
  get label() { return this.tier === 'boss' ? 'WARLORD' : this.tier === 'ironclad' ? 'IRONCLAD SIEGE' : 'JACKAL SCOUT'; }
  get boss() { return this.tier === 'boss'; }
  readonly tier: MechTier;
  radius: number;
  readonly body: MechBody;
  private yaw = 0;
  private vel = new THREE.Vector3();
  private fireT = rnd(2, 3);
  private burst = 0;
  private burstT = 0;
  private goal = new THREE.Vector3();
  private retarget = 0;
  phase = 1;
  private rocketT = 6;
  private plasmaT = 4;
  private slamT = 9;
  stagger = 0;
  readonly maxStagger: number;
  staggeredT = 0;
  intro = false;
  onPhase2?: () => void;
  private walk: number; private run: number;

  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, bossOrTier: boolean | MechTier, hpScale = 1) {
    const tier: MechTier = typeof bossOrTier === 'string' ? bossOrTier : (bossOrTier ? 'boss' : 'scout');
    const baseHp = tier === 'boss' ? 3400 : tier === 'ironclad' ? 1550 : 390;
    const hp = Math.round(baseHp * hpScale);
    const score = tier === 'boss' ? 5000 : tier === 'ironclad' ? 2200 : 650;
    super(g, proj, player, hp, score);
    this.tier = tier;
    this.maxStagger = tier === 'boss' ? 460 : tier === 'ironclad' ? 260 : 0;
    const asset = g.assets.get(tier === 'scout' ? 'scout_mech' : 'boss_mech') ?? g.assets.get('boss_mech')!;
    const height = tier === 'boss' ? 18 : tier === 'ironclad' ? 14.5 : 10;
    const tint = tier === 'ironclad' ? 0xc09888 : undefined;
    const visor = tier === 'ironclad' ? 0xff9a1a : 0xff2a1a;
    this.body = new MechBody(asset, height, { tint, visorColor: visor });
    this.radius = tier === 'boss' ? 6.5 : tier === 'ironclad' ? 5.2 : 3.8;
    this.root = this.body.root;
    this.walk = tier === 'boss' ? 5.2 : tier === 'ironclad' ? 5.8 : 7.5;
    this.run = tier === 'boss' ? 8.6 : tier === 'ironclad' ? 9.5 : 12.5;
    this.pos.set(at.x, heightAt(at.x, at.z), at.z);
    this.yaw = Math.atan2(player.pos.x - at.x, player.pos.z - at.z);
    g.scene.add(this.root);
    this.body.onFootstep = (p) => {
      const heavy = tier !== 'scout';
      this.g.audio.play('step', { pos: p, volume: heavy ? 1.3 : 0.7, rate: heavy ? 0.7 : 1.1, range: heavy ? 160 : 80 });
      const d = p.distanceTo(this.player.pos);
      if (heavy) { this.g.fx.shake = Math.min(1, this.g.fx.shake + Math.max(0, 0.38 - d / 250)); this.g.audio.stepThump(); }
      for (let i = 0; i < 4; i++) this.g.fx.dust.spawn({ pos: p.clone().setY(heightAt(p.x, p.z) + 0.3), vel: new THREE.Vector3(rnd(-4, 4), 0.8, rnd(-4, 4)), life: 1.5, size: heavy ? 3 : 1.6, sizeEnd: heavy ? 9 : 4.5, color: 0x7a6852, alpha: 0.5, alphaEnd: 0, drag: 2.5, fadeIn: 0.05 });
    };
    this.sync();
    this.body.placeFeet();
  }
  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + this.body.height * 0.6); }
  critY() { return this.pos.y + this.body.height * 0.74; }
  get staggerFrac() { return this.maxStagger > 0 ? Math.min(1, this.stagger / this.maxStagger) : 0; }
  override damage(amount: number, at: THREE.Vector3, isCrit = false, staggerMul = 1) {
    if (!this.alive) return;
    const mult = this.staggeredT > 0 ? 1.8 : 1.0;
    const finalAmt = amount * mult;
    this.body.recordImpact(at, Math.max(0, this.hp - finalAmt) / this.maxHp, this.g.fx);
    // Build armor stagger on Boss & Ironclad (weakpoints & heavy rail shots break poise fast!)
    if (this.maxStagger > 0 && this.staggeredT <= 0 && !this.intro) {
      this.stagger += amount * (isCrit ? 1.65 : 0.65) * staggerMul;
      if (this.stagger >= this.maxStagger) {
        this.stagger = this.maxStagger;
        this.staggeredT = 3.2;
        this.burst = 0;
        this.body.rig.squash(0.85);
        const c = this.center(new THREE.Vector3());
        this.g.fx.electricArc(c, 20);
        this.g.fx.ring(this.pos, 32, 0.5, 0x7fe3ff);
        this.g.audio.play('explosion', { pos: c, volume: 0.95, rate: 1.45, range: 220 });
        this.g.hitstop = 0.045;
        this.g.hud.warn(`${this.label} STAGGERED — 1.8x DAMAGE!`, 2.2);
      }
    }
    super.damage(finalAmt, at, isCrit, staggerMul);
  }
  private sync() { this.root.position.copy(this.pos); this.root.rotation.y = this.yaw; }

  update(dt: number) {
    this.flashT > 0 && this.body.flash(this.flashT);
    this.flashT = 0;
    if (!this.alive || this.intro) { this.body.setLocomotion(0, this.walk, this.run, dt); this.sync(); this.body.update(dt); return; }
    // Armor Break / Staggered state: boss halts attacks and sparks violently for 3.2s
    if (this.staggeredT > 0) {
      this.staggeredT = Math.max(0, this.staggeredT - dt);
      this.stagger = (this.staggeredT / 3.2) * this.maxStagger;
      this.vel.multiplyScalar(Math.max(0, 1 - dt * 5));
      this.body.setLocomotion(0, this.walk, this.run, dt);
      this.sync();
      this.body.setMotion(this.vel, true);
      this.body.update(dt);
      if (Math.random() < dt * 7) this.g.fx.electricArc(this.center(new THREE.Vector3()), 6);
      return;
    } else if (this.maxStagger > 0 && this.stagger > 0) {
      this.stagger = Math.max(0, this.stagger - 16 * dt);
    }
    const pp = this.player.pos;
    const toP = v2.subVectors(pp, this.pos).setY(0);
    const dist = toP.length();
    this.retarget -= dt;
    if (this.retarget <= 0) {
      this.retarget = rnd(3, 5.5);
      const a = Math.atan2(this.pos.x - pp.x, this.pos.z - pp.z) + rnd(-0.7, 0.7);
      const d = this.tier === 'boss' ? rnd(38, 65) : this.tier === 'ironclad' ? rnd(42, 72) : rnd(45, 80);
      this.goal.set(pp.x + Math.sin(a) * d, 0, pp.z + Math.cos(a) * d);
    }
    const to = v1.subVectors(this.goal, this.pos).setY(0);
    const limpMul = this.body.rig.damagedLeg ? 0.76 : 1.0;
    const speed = (this.phase === 2 ? this.run * 0.82 : this.walk) * limpMul;
    const want = to.length() > 5 ? to.normalize().multiplyScalar(speed) : v1.set(0, 0, 0);
    this.vel.lerp(want, Math.min(1, dt * 1.2));
    this.pos.add(v1.copy(this.vel).multiplyScalar(dt));
    this.g.level.resolve(this.pos, this.radius, this.body.height);
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    const sp = this.vel.length();
    if (sp > 0.5) this.yaw += THREE.MathUtils.clamp(wrap(Math.atan2(this.vel.x, this.vel.z) - this.yaw), -dt * 1.4, dt * 1.4);
    const aimYaw = Math.atan2(toP.x, toP.z);
    let twist = wrap(aimYaw - this.yaw);
    if (Math.abs(twist) > 1.6) { this.yaw += THREE.MathUtils.clamp(twist, -dt * 1.5, dt * 1.5); twist = wrap(aimYaw - this.yaw); }
    this.body.torsoYaw += (THREE.MathUtils.clamp(twist, -1.6, 1.6) - this.body.torsoYaw) * Math.min(1, dt * 4);
    this.body.setLocomotion(sp, this.walk, this.run, dt);
    this.sync();
    this.body.setMotion(this.vel, true);
    const pCenter = this.player.center(new THREE.Vector3());
    this.body.rig.aimPitch = Math.atan2(pCenter.y - (this.pos.y + this.body.height * 0.72), Math.max(10, dist));
    this.body.update(dt);
    if (!this.player.alive) return;

    this.damageFx(dt, this.center(new THREE.Vector3()).setY(this.pos.y + this.body.height * 0.75));
    const aim = pCenter;
    // Gatling / autocannon bursts (tuned for engaging CrazyGames pacing — dangerous without melting players instantly)
    this.fireT -= dt;
    if (this.fireT <= 0 && this.burst <= 0 && dist < 240) {
      this.burst = this.tier === 'boss' ? 10 : this.tier === 'ironclad' ? 8 : 5;
      this.burstT = 0;
      this.fireT = this.tier === 'boss' ? rnd(3.0, 4.0) : this.tier === 'ironclad' ? rnd(3.2, 4.2) : rnd(3.0, 4.4);
    }
    if (this.burst > 0) {
      this.burstT -= dt;
      if (this.burstT <= 0) {
        this.burstT = this.tier === 'scout' ? 0.13 : 0.095; this.burst--;
        const from = this.body.weaponTip('R', new THREE.Vector3());
        const dir = aim.clone().add(this.player.vel.clone().multiplyScalar(0.3)).add(new THREE.Vector3(rnd(-2.8, 2.8), rnd(-2.2, 2.2), rnd(-2.8, 2.8))).sub(from).normalize();
        this.proj.shell(from, dir.clone().multiplyScalar(150), this.tier === 'boss' ? 6 : 5, 'enemy', 0xff5a30, 0.45);
        this.g.fx.muzzle(from, dir, this.tier === 'scout' ? 0.85 : 1.2, 0xff8040);
        this.body.rig.kick(0, 0.5);
        this.g.audio.play('cannon', { pos: from, volume: this.tier === 'scout' ? 0.35 : 0.55, rate: this.tier === 'boss' ? 1.05 : 1.35, range: 150, minGap: 0.05 });
      }
    }
    if (this.tier === 'scout') return;

    // Phase 2 transition for Boss & Ironclad
    if (this.phase === 1 && this.hp < this.maxHp * 0.5) {
      this.phase = 2;
      this.body.setEnraged(true);
      this.g.fx.ring(this.pos, 48, 0.7, 0xff2818);
      this.g.fx.shake = Math.min(1, this.g.fx.shake + 0.55);
      this.onPhase2?.();
    }

    // Telegraphed missile barrage with red ground danger rings!
    this.rocketT -= dt;
    if (this.rocketT <= 0) {
      this.rocketT = this.phase === 2 ? rnd(6.0, 8.0) : rnd(7.8, 10.0);
      const n = this.tier === 'boss' ? (this.phase === 2 ? 8 : 6) : 4;
      for (let i = 0; i < n; i++) later(() => {
        if (!this.alive) return;
        const from = this.body.boneWorld(i % 2 ? 'L_Clavicle' : 'R_Clavicle', new THREE.Vector3()); from.y += 2.2;
        const tgt = this.player.pos.clone().add(new THREE.Vector3(rnd(-14, 14), 0, rnd(-14, 14)));
        tgt.y = heightAt(tgt.x, tgt.z);
        const eta = Math.max(1.1, from.distanceTo(tgt) / 54);
        this.g.fx.telegraph(tgt, 9.5, Math.min(2.3, eta));
        this.proj.missile(from, new THREE.Vector3(rnd(-0.4, 0.4), 1, rnd(-0.4, 0.4)).normalize(), 24, 'enemy', undefined, tgt, 54, 2.2);
        this.g.audio.play('missile', { pos: from, volume: 0.5, range: 200, minGap: 0.04 });
      }, i * 115);
      this.g.hud.warn('INCOMING BARRAGE — DASH OR EVADE', 1.6);
    }

    // Heavy Plasma Lance
    this.plasmaT -= dt;
    if (this.plasmaT <= 0) {
      this.plasmaT = this.phase === 2 ? rnd(3.8, 5.2) : rnd(5.5, 7.5);
      const from = this.body.boneWorld('L_Hand', new THREE.Vector3());
      const dir = aim.clone().add(this.player.vel.clone().multiplyScalar(0.65)).sub(from).normalize();
      this.proj.bolt(from, dir.multiplyScalar(78), this.tier === 'boss' ? 42 : 34, 'enemy', 0xb050ff, 2.2);
      this.g.fx.muzzle(from, dir.clone().normalize(), 2.2, 0xc070ff);
      this.g.audio.play('laser', { pos: from, volume: 0.9, rate: 0.5, range: 220 });
    }

    // Boss Phase 2 Signature: Ground Shockwave Slam (forces Jump Jets [SPACE]!)
    if (this.tier === 'boss' && this.phase === 2) {
      this.slamT -= dt;
      if (this.slamT <= 0 && dist < 85) {
        this.slamT = rnd(11, 14);
        this.g.hud.warn('SHOCKWAVE INCOMING — JUMP JETS [SPACE]!', 1.5);
        this.g.fx.telegraph(this.pos, 52, 1.5, 0xff2244);
        this.g.audio.play('railgun_charge', { pos: this.pos, volume: 1.0, rate: 0.7, range: 240 });
        later(() => {
          if (!this.alive) return;
          this.body.rig.squash(0.45);
          this.g.fx.ring(this.pos, 108, 0.72, 0xff2a38);
          this.g.fx.explosion(this.pos.clone().setY(this.pos.y + 1.5), 1.4, { debris: 10 });
          this.g.audio.play('explosion', { pos: this.pos, volume: 1.5, rate: 0.55, range: 280 });
          this.g.fx.shake = Math.min(1.0, this.g.fx.shake + 0.75);
          const pd = Math.hypot(this.player.pos.x - this.pos.x, this.player.pos.z - this.pos.z);
          const playerAlt = this.player.pos.y - heightAt(this.player.pos.x, this.player.pos.z);
          if (pd < 52 && playerAlt < 4.5 && this.player.alive) {
            this.player.damage(85, this.pos);
          }
        }, 1500);
      }
    }
  }

  protected die() {
    const g = this.g;
    const isMajor = this.tier !== 'scout';
    this.body.playOnce('death', 0.3);
    const c = this.center(new THREE.Vector3());
    g.fx.explosion(c, isMajor ? 1.8 : 1.2);
    g.audio.play('explosion', { pos: c, volume: 1.4, range: 300 });
    const n = this.tier === 'boss' ? 10 : this.tier === 'ironclad' ? 6 : 3;
    for (let i = 1; i <= n; i++) later(() => {
      const p = this.center(new THREE.Vector3()).add(new THREE.Vector3(rnd(-4, 4), rnd(-5, 4), rnd(-4, 4)));
      g.fx.explosion(p, isMajor ? rnd(0.8, 1.6) : 0.7);
      g.audio.play('explosion', { pos: p, volume: 1, range: 300 });
    }, i * (this.tier === 'boss' ? 320 : 360));
    later(() => {
      this.body.darken();
      if (isMajor) { const p = this.pos.clone().setY(this.pos.y + 2); g.fx.explosion(p, this.tier === 'boss' ? 3.2 : 2.2, { debris: 24 }); g.audio.play('explosion', { volume: 1.5, rate: 0.6 }); }
      g.fx.addFire(this.pos.clone().setY(this.pos.y + 1.5), isMajor ? 1.5 : 0.9, 120);
      g.fx.addSmokeColumn(this.pos.clone(), isMajor ? 1.3 : 0.7, 120);
    }, this.tier === 'boss' ? 3400 : 1600);
  }
}
