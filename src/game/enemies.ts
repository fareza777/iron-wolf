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

function staticModel(g: Game, name: ModelName, size: number, yawOffset = 0, opts: { tint?: number; metalness?: number; roughness?: number; normalScale?: number; env?: number } = {}) {
  const src = g.assets.get(name)!.scene;
  const o = src.clone(true);
  const box = new THREE.Box3().setFromObject(o);
  const sz = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = size / Math.max(sz.x, sz.z);
  o.scale.setScalar(s);
  o.position.set(-c.x * s, -box.min.y * s, -c.z * s);
  const mats: THREE.MeshStandardMaterial[] = [];
  const ns = opts.normalScale ?? 1.85;
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (mesh.isMesh) {
      const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
      mat.emissive = new THREE.Color(0);
      mat.metalness = opts.metalness ?? 0.42;
      mat.roughness = Math.max(mat.roughness, opts.roughness ?? 0.52);
      mat.envMapIntensity = opts.env ?? 0.88;
      if (opts.tint !== undefined) mat.color.multiply(new THREE.Color(opts.tint));
      if (mat.normalMap) mat.normalScale.set(ns, ns);
      repairTripoTexture(mat, 'mech'); mesh.material = mat; mats.push(mat); mesh.castShadow = true; mesh.receiveShadow = true;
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
  /** Live damage reduction (0..0.5) applied while tethered by a live Aegis Support Drone. */
  shieldMul = 1.0;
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
  damage(amount: number, at: THREE.Vector3, _isCrit = false, _staggerMul = 1) {
    if (!this.alive) return;
    const eff = amount * this.shieldMul;
    if (this.shieldMul < 0.95) this.g.fx.electricArc(at, 4);
    this.hp -= eff; this.flashT = 1;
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
  // Wrap in a parent Group so overwriting `root.position` never clobbers meshopt's quantized node offset!
  const root = new THREE.Group();
  if (src) root.add(src.clone(true));
  const mats: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    if (/glow/.test(mat.name)) {
      mat.emissiveIntensity = 1.65;
    } else {
      mat.emissive = new THREE.Color(0);
      mat.envMapIntensity = /steel|gunmetal|dark|brass/.test(mat.name) ? 0.85 : 0.62;
      if (mat.normalMap) mat.normalScale.set(1.35, 1.35);
      repairTripoTexture(mat, 'city', false);
      mats.push(mat);
    }
    m.material = mat;
    m.castShadow = true; m.receiveShadow = true;
  });
  return { root, mats };
}

function enemyAddonPart(g: Game, partName: string) {
  const src = g.assets.get('enemy_addons')?.scene.getObjectByName(partName);
  // Wrap in a parent Group so positioning/scaling the addon preserves meshopt's quantized node offset!
  const root = new THREE.Group();
  if (src) root.add(src.clone(true));
  const mats: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    if (/glow/.test(mat.name)) {
      mat.emissiveIntensity = 1.85;
    } else {
      mat.emissive = new THREE.Color(0);
      mat.envMapIntensity = 0.85;
      if (mat.normalMap) mat.normalScale.set(1.4, 1.4);
      repairTripoTexture(mat, 'city', false);
      mats.push(mat);
    }
    m.material = mat;
    m.castShadow = true; m.receiveShadow = true;
  });
  return { root, mats };
}

export function massiveKitPart(g: Game, partName: string) {
  const src = g.assets.get('massive_kit')?.scene.getObjectByName(partName);
  const root = new THREE.Group();
  if (src) root.add(src.clone(true));
  const mats: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    if (/glow|glass/.test(mat.name)) {
      mat.emissiveIntensity = /glass/.test(mat.name) ? 1.35 : 1.9;
    } else {
      mat.emissive = new THREE.Color(0);
      mat.envMapIntensity = 0.88;
      if (mat.normalMap) mat.normalScale.set(1.4, 1.4);
      repairTripoTexture(mat, 'city', false);
      mats.push(mat);
    }
    m.material = mat;
    m.castShadow = true; m.receiveShadow = true;
  });
  return { root, mats };
}

/** Destructible volatile military munitions & missile warhead cache (massive_kit.glb): triggers huge electric-amber blast! */
export class AmmoCache extends Enemy {
  readonly label = 'AMMO CACHE';
  radius = 3.0;
  countsAsHostile = false;
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3) {
    super(g, proj, player, 45, 140);
    const { root, mats } = massiveKitPart(g, 'ammo_cache');
    this.mats = mats;
    this.pos.set(at.x, heightAt(at.x, at.z), at.z);
    root.position.copy(this.pos);
    root.rotation.y = Math.random() * Math.PI * 2;
    this.root = root;
    g.scene.add(this.root);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + 1.4); }
  update(dt: number) { this.tickFlash(dt); }
  protected die() {
    const c = this.center(new THREE.Vector3());
    this.proj.explode(c, 480, 28, 'all', 2.0);
    this.g.fx.electricArc(c, 16);
    this.g.fx.ring(this.pos, 54, 0.6, 0xffaa28);
    this.g.fx.addFire(this.pos.clone().setY(this.pos.y + 0.8), 1.1, 30);
    // Secondary warhead cook-off pop 240ms later!
    later(() => {
      const p2 = c.clone().add(new THREE.Vector3(rnd(-2.5, 2.5), 1.5, rnd(-2.5, 2.5)));
      this.g.fx.explosion(p2, 1.1, { debris: 8 });
      this.g.audio.play('explosion', { pos: p2, volume: 1.0, rate: 1.2, range: 220 });
    }, 240);
    this.dispose();
  }
}

/** Heavy Dominion Assault Gunship VTOL (Tripo Studio HD v3.5 gunship_vtol): twin chin rotary autocannon + rocket pods + fiery crash! */
export class AssaultGunship extends Enemy {
  readonly label = 'ASSAULT GUNSHIP';
  radius = 5.6;
  private vel = new THREE.Vector3();
  private orbitA = Math.random() * Math.PI * 2;
  private orbitR = rnd(58, 86);
  private alt = rnd(23, 30);
  private cannonT = rnd(1.8, 3.0);
  private rocketT = rnd(5.0, 7.5);
  private crashing = false;
  private spin = 0;
  private bank = 0;
  private loop?: { set: (v: number, r?: number) => void; stop: () => void };

  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, hpScale = 1) {
    super(g, proj, player, Math.round(330 * hpScale), 620);
    const m = staticModel(g, 'gunship_vtol', 16.0, -Math.PI / 2, { tint: 0xdad6d0, metalness: 0.46, roughness: 0.48, normalScale: 1.7, env: 0.95 });
    // Vertically center fuselage so pitch/roll bank around its center of mass
    m.root.children[0].position.y = -m.height * 0.5;
    this.root = m.root;
    this.mats = m.mats;
    this.pos.copy(at);
    this.pos.y = Math.max(this.pos.y, heightAt(at.x, at.z) + this.alt);
    this.root.position.copy(this.pos);
    g.scene.add(this.root);
    this.loop = g.audio.loop('drone_loop', 0);
  }
  center(out: THREE.Vector3) { return out.copy(this.pos); }
  critY() { return this.pos.y - 0.5; }
  update(dt: number) {
    this.tickFlash(dt);
    const pp = this.player.pos;
    if (this.crashing) {
      this.vel.y -= 18 * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.spin += dt * 4.2;
      this.root.rotation.set(0.45 + Math.sin(this.spin) * 0.25, this.root.rotation.y + dt * 3.8, this.spin * 0.6);
      this.root.position.copy(this.pos);
      if (Math.random() < 0.9) this.g.fx.smoke.spawn({ pos: this.pos, life: 2.2, size: 2.6, sizeEnd: 9.5, color: 0x1a1612, alpha: 0.78, alphaEnd: 0, drag: 0.9 });
      this.g.fx.fire.spawn({ pos: this.pos, life: 0.25, size: 3.4, color: 0xff9228, alpha: 1.3, alphaEnd: 0 });
      const gh = heightAt(this.pos.x, this.pos.z);
      if (this.pos.y <= gh + 1.5) {
        this.pos.y = gh + 0.8;
        this.g.fx.explosion(this.pos, 2.0, { debris: 18, ground: true });
        this.g.fx.ring(this.pos, 46, 0.6, 0xff7028);
        this.g.audio.play('explosion', { pos: this.pos, volume: 1.4, rate: 0.7, range: 300 });
        this.g.fx.addFire(this.pos.clone().setY(gh + 1.0), 1.1, 45);
        this.crashing = false;
        this.dispose();
      }
      return;
    }
    if (!this.alive) return;
    this.orbitA += dt * (15 / this.orbitR);
    const target = v1.set(pp.x + Math.cos(this.orbitA) * this.orbitR, 0, pp.z + Math.sin(this.orbitA) * this.orbitR);
    target.y = Math.max(heightAt(target.x, target.z), pp.y) + this.alt + Math.sin(this.orbitA * 2) * 2.5;
    const desired = target.sub(this.pos).clampLength(0, 26);
    this.vel.lerp(desired, Math.min(1, dt * 1.1));
    this.pos.addScaledVector(this.vel, dt);
    const minH = heightAt(this.pos.x, this.pos.z) + 14;
    if (this.pos.y < minH) this.pos.y = minH;
    this.root.position.copy(this.pos);

    const toP = v2.subVectors(this.player.center(new THREE.Vector3()), this.pos);
    const wantYaw = Math.atan2(toP.x, toP.z);
    const curYaw = this.root.rotation.y + THREE.MathUtils.clamp(wrap(wantYaw - this.root.rotation.y), -dt * 1.8, dt * 1.8);
    const rightX = Math.cos(curYaw), rightZ = -Math.sin(curYaw);
    const lat = this.vel.x * rightX + this.vel.z * rightZ;
    this.bank += (THREE.MathUtils.clamp(-lat * 0.022, -0.34, 0.34) - this.bank) * Math.min(1, dt * 3);
    this.root.rotation.set(0.10, curYaw, this.bank);
    this.loop?.set(Math.max(0, 0.34 - toP.length() / 700), 0.68);
    this.damageFx(dt, this.pos);

    // Weapon 1: Chin twin rotary autocannon 6-round burst
    this.cannonT -= dt;
    if (this.cannonT <= 0 && this.player.alive && toP.length() < 220) {
      this.cannonT = rnd(2.8, 4.2);
      const aim = this.player.center(new THREE.Vector3()).add(this.player.vel.clone().multiplyScalar(0.5));
      for (let i = 0; i < 6; i++) later(() => {
        if (!this.alive) return;
        const from = this.pos.clone().add(new THREE.Vector3(Math.sin(curYaw) * 4.5, -1.2, Math.cos(curYaw) * 4.5));
        const dir = aim.clone().add(new THREE.Vector3(rnd(-3.5, 3.5), rnd(-2, 2), rnd(-3.5, 3.5))).sub(from).normalize();
        this.proj.bolt(from, dir.multiplyScalar(120), 6.5, 'enemy', 0xff6a28, 0.85);
        this.g.audio.play('cannon', { pos: from, volume: 0.48, rate: 1.45, range: 200, minGap: 0.05 });
        if (i === 0) this.g.fx.muzzle(from, dir, 1.2, 0xff9a38);
      }, i * 85);
    }

    // Weapon 2: Under-wing twin rocket pod salvo with ground telegraph!
    this.rocketT -= dt;
    if (this.rocketT <= 0 && this.player.alive && toP.length() < 235) {
      this.rocketT = rnd(6.5, 8.8);
      for (const s of [-1, 1]) later(() => {
        if (!this.alive) return;
        const from = this.pos.clone().add(new THREE.Vector3(rightX * s * 3.0, -0.6, rightZ * s * 3.0));
        const tgt = this.player.pos.clone().add(this.player.vel.clone().multiplyScalar(0.6)).add(new THREE.Vector3(rnd(-7, 7), 0, rnd(-7, 7)));
        tgt.y = heightAt(tgt.x, tgt.z);
        this.g.fx.telegraph(tgt, 8.0, 1.4, 0xff4020);
        this.proj.missile(from, new THREE.Vector3(Math.sin(curYaw), -0.25, Math.cos(curYaw)).normalize(), 64, 'enemy', undefined, tgt, 34, 2.2);
        this.g.audio.play('missile', { pos: from, volume: 0.75, rate: 1.05, range: 240 });
      }, s > 0 ? 220 : 0);
    }
  }
  protected die() {
    this.crashing = true;
    this.vel.y = 5;
    this.loop?.stop();
    this.g.fx.explosion(this.pos, 0.95, { debris: 6, ground: false });
    this.g.audio.play('explosion', { pos: this.pos, volume: 1.0, rate: 1.0, range: 280 });
  }
  dispose() { super.dispose(); this.loop?.stop(); }
}

/** Orbital Kinetic Assault Drop-Pod manager: drops armored capsules from orbit before enemy reinforcements emerge! */
export class DropPodSystem {
  private pods: { root: THREE.Object3D; pos: THREE.Vector3; targetY: number; vy: number; landed: boolean; life: number; onLand: () => void }[] = [];
  constructor(private g: Game) {}

  drop(at: THREE.Vector3, onLand: () => void) {
    const { root } = massiveKitPart(this.g, 'drop_pod');
    const gy = heightAt(at.x, at.z);
    const pos = new THREE.Vector3(at.x, gy + 148, at.z);
    root.position.copy(pos);
    root.rotation.y = Math.random() * Math.PI * 2;
    this.g.scene.add(root);
    this.g.fx.telegraph(new THREE.Vector3(at.x, gy, at.z), 9.5, 1.15, 0xff8c28);
    this.pods.push({ root, pos, targetY: gy - 0.35, vy: -128, landed: false, life: 13.0, onLand });
  }

  update(dt: number) {
    for (let i = this.pods.length - 1; i >= 0; i--) {
      const p = this.pods[i];
      if (!p.landed) {
        p.pos.y += p.vy * dt;
        p.root.position.copy(p.pos);
        // Blazing orbital re-entry fire & smoke streak
        this.g.fx.fire.spawn({ pos: p.pos.clone().add(new THREE.Vector3(0, 3.2, 0)), vel: new THREE.Vector3(rnd(-2, 2), 18, rnd(-2, 2)), life: 0.22, size: 3.4, sizeEnd: 1.2, color: 0xffb858, colorEnd: 0xff3a10, alpha: 1.4, alphaEnd: 0 });
        this.g.fx.smoke.spawn({ pos: p.pos.clone().add(new THREE.Vector3(0, 4.5, 0)), vel: new THREE.Vector3(rnd(-3, 3), 10, rnd(-3, 3)), life: 1.4, size: 2.8, sizeEnd: 8.5, color: 0x302824, alpha: 0.6, alphaEnd: 0, drag: 1.2 });
        if (p.pos.y <= p.targetY) {
          p.pos.y = p.targetY;
          p.root.position.copy(p.pos);
          p.landed = true;
          this.g.fx.dropPodImpact(p.pos, 32, 0xff9a38);
          this.g.audio.play('explosion', { pos: p.pos, volume: 1.2, rate: 0.72, range: 260 });
          p.onLand();
        }
      } else {
        p.life -= dt;
        if (p.life > 4 && Math.random() < dt * 4) {
          this.g.fx.smoke.spawn({ pos: p.pos.clone().add(new THREE.Vector3(rnd(-1, 1), 3.6, rnd(-1, 1))), vel: new THREE.Vector3(rnd(-1, 1), 4.5, rnd(-1, 1)), life: 1.6, size: 1.6, sizeEnd: 5.5, color: 0x24201c, alpha: 0.45, alphaEnd: 0, drag: 1 });
        }
        if (p.life <= 0) {
          this.g.scene.remove(p.root);
          this.pods.splice(i, 1);
        }
      }
    }
  }

  clear() {
    for (const p of this.pods) this.g.scene.remove(p.root);
    this.pods.length = 0;
  }
}

/** Allied 7th Lance AI Wingman (WOLF-2 KESTREL) — clean sculpted Cobalt-Silver mech (ZERO bolted-on plates!) fighting alongside Mara! */
export class AlliedWingman implements Damageable {
  team = 'player' as const;
  alive = true;
  metal = true;
  radius = 4.0;
  readonly label = 'WOLF-2 KESTREL';
  hp = 1200;
  readonly maxHp = 1200;
  readonly pos = new THREE.Vector3();
  readonly body: MechBody;
  private yaw = 0;
  private vel = new THREE.Vector3();
  private fireT = 1.0;
  private missileT = 4.5;
  private strafeA = 0;
  private downT = 0;

  constructor(private g: Game, private proj: Projectiles, private player: Player, at: THREE.Vector3) {
    const asset = g.assets.get('scout_mech') ?? g.assets.get('player_mech')!;
    // Clean Cobalt-Silver 7th Lance PBR finish with bright cyan visor — zero tacked-on plates!
    this.body = new MechBody(asset, 11.4, { friendly: true, tint: 0x7aa4cc, visorColor: 0x4ce8ff, normalScale: 1.95, env: 0.92 });
    this.pos.set(at.x, heightAt(at.x, at.z), at.z);
    this.yaw = player.rig.yaw;
    this.body.root.position.copy(this.pos);
    this.body.root.rotation.y = this.yaw;
    g.scene.add(this.body.root);
    this.body.placeFeet();
    g.targets.push(this);
  }

  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + this.body.height * 0.6); }

  damage(amount: number, at: THREE.Vector3) {
    if (!this.alive) return;
    this.hp -= amount * 0.65;
    this.body.recordImpact(at, Math.max(0, this.hp) / this.maxHp, this.g.fx);
    this.body.flash(0.6);
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.downT = 16;
      this.g.fx.electricArc(this.center(new THREE.Vector3()), 12);
      this.g.hud.radio('HASK', 'Wolf-2 armor critical — Kestrel rebooting emergency core!', 3.2);
    }
  }

  update(dt: number, enemies: Enemy[]) {
    if (!this.alive) {
      this.downT -= dt;
      this.body.setLocomotion(0, 8, 13, dt);
      this.body.setMotion(this.vel.set(0, 0, 0), true);
      this.body.update(dt);
      if (this.downT <= 0) {
        this.alive = true;
        this.hp = this.maxHp;
        this.body.restoreArmor();
        this.g.fx.ring(this.pos, 26, 0.5, 0x7fe3ff);
        this.g.hud.radio('HASK', 'Wolf-2 back online and covering your flank!', 3.0);
      }
      return;
    }
    this.strafeA += dt * 0.55;
    // Follow player's right-flank dynamically at ~24-32m so Wolf-2 never blocks Mara's aim!
    const px = this.player.pos.x + Math.cos(this.player.rig.yaw + 0.8 + Math.sin(this.strafeA) * 0.4) * 28;
    const pz = this.player.pos.z - Math.sin(this.player.rig.yaw + 0.8 + Math.sin(this.strafeA) * 0.4) * 28;
    const toGoal = v1.set(px - this.pos.x, 0, pz - this.pos.z);
    const dGoal = toGoal.length();
    // If player teleports/advances far, leap cleanly to keep pace
    if (dGoal > 160) {
      this.pos.set(px, heightAt(px, pz), pz);
      this.body.placeFeet();
    } else {
      const spd = dGoal > 45 ? 16.5 : dGoal > 12 ? 10.5 : 0;
      const want = spd > 0 ? toGoal.normalize().multiplyScalar(spd) : toGoal.set(0, 0, 0);
      this.vel.lerp(want, Math.min(1, dt * 2.2));
      this.pos.addScaledVector(this.vel, dt);
      this.g.level.resolve(this.pos, this.radius, this.body.height);
      this.pos.y = heightAt(this.pos.x, this.pos.z);
    }

    // Pick nearest live hostile within 175m
    let tgt: Enemy | null = null, bestD = 175;
    for (const e of enemies) {
      if (!e.alive || !e.countsAsHostile) continue;
      const d = e.pos.distanceTo(this.pos);
      if (d < bestD) { bestD = d; tgt = e; }
    }

    const sp = this.vel.length();
    if (sp > 0.6) this.yaw += THREE.MathUtils.clamp(wrap(Math.atan2(this.vel.x, this.vel.z) - this.yaw), -dt * 2.2, dt * 2.2);
    const aimYaw = tgt ? Math.atan2(tgt.pos.x - this.pos.x, tgt.pos.z - this.pos.z) : this.player.rig.yaw;
    let twist = wrap(aimYaw - this.yaw);
    if (Math.abs(twist) > 1.4) { this.yaw += THREE.MathUtils.clamp(twist, -dt * 2.5, dt * 2.5); twist = wrap(aimYaw - this.yaw); }
    this.body.torsoYaw = twist;
    this.body.setLocomotion(sp, 8.5, 14.5, dt);
    this.body.root.position.copy(this.pos);
    this.body.root.rotation.y = this.yaw;
    this.body.setMotion(this.vel, true);
    this.body.update(dt);

    if (tgt) {
      this.fireT -= dt;
      if (this.fireT <= 0) {
        this.fireT = rnd(1.1, 1.8);
        const side = Math.random() < 0.5 ? 'L' : 'R';
        const from = this.body.weaponTip(side, new THREE.Vector3());
        const dir = tgt.center(new THREE.Vector3()).add(new THREE.Vector3(rnd(-1.8, 1.8), rnd(-1, 1), rnd(-1.8, 1.8))).sub(from).normalize();
        for (let i = 0; i < 3; i++) later(() => {
          if (!this.alive || !tgt!.alive) return;
          this.proj.bolt(from, dir.clone().multiplyScalar(155), 14, 'player', 0x7fe3ff, 0.85);
          this.g.audio.play('cannon', { pos: from, volume: 0.35, rate: 1.25, range: 160, minGap: 0.06 });
        }, i * 100);
        this.g.fx.muzzle(from, dir, 0.9, 0x7fe3ff);
        this.body.rig.kick(side === 'L' ? 0 : 1, 0.8);
      }
      this.missileT -= dt;
      if (this.missileT <= 0 && bestD > 25) {
        this.missileT = rnd(6.5, 9.0);
        const from = this.body.weaponTip('R', new THREE.Vector3());
        const dir = new THREE.Vector3(Math.sin(aimYaw), 0.7, Math.cos(aimYaw)).normalize();
        this.proj.missile(from, dir, 62, 'player', tgt, tgt.center(new THREE.Vector3()), 26, 2.5);
        this.g.audio.play('missile', { pos: from, volume: 0.5, rate: 1.1, range: 180 });
      }
    }
  }

  dispose() {
    this.g.scene.remove(this.body.root);
    const idx = this.g.targets.indexOf(this);
    if (idx >= 0) this.g.targets.splice(idx, 1);
  }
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

/** Armored Dominion C3 Relay / Objective Structure (Blender hard-surface relay_beacon with glowing crimson core strips). */
export class RelayBeacon extends Enemy {
  readonly label: string;
  readonly explosiveBlast: boolean;
  radius = 4.8;
  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, customLabel = 'DOMINION RELAY', hpScale = 1, explosiveBlast = false) {
    super(g, proj, player, Math.round(360 * hpScale), 750);
    this.label = customLabel;
    this.explosiveBlast = explosiveBlast;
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
    if (this.explosiveBlast) this.proj.explode(c, 320, 34, 'all', 2.4);
    else this.g.fx.explosion(c, 2.0, { debris: 18 });
    this.g.fx.ring(this.pos, this.explosiveBlast ? 56 : 42, 0.6, 0xff4020);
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
    const m = staticModel(g, 'drone', 5.5, -Math.PI / 2, { tint: 0xd0d4dc, metalness: 0.45 }); this.root = m.root; this.mats = m.mats;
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

/** NEW Tactical Support Enemy: Aegis Shield Drone fitted with Blender hex emitter ring; tethers & shields allies (-45% dmg)! */
export class AegisDrone extends Enemy {
  readonly label = 'AEGIS SHIELD DRONE';
  radius = 3.1;
  private ringObj: THREE.Object3D;
  private tether: THREE.Mesh;
  private vel = new THREE.Vector3();
  private orbitA = Math.random() * Math.PI * 2;
  private shielded: Enemy | null = null;
  private pulseT = 0;

  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, hpScale = 1) {
    super(g, proj, player, Math.round(115 * hpScale), 340);
    const m = staticModel(g, 'drone', 5.2, -Math.PI / 2, { tint: 0x7cb8e8, metalness: 0.48, env: 0.95 });
    const addon = enemyAddonPart(g, 'addon_aegis_ring');
    this.ringObj = addon.root;
    this.ringObj.position.y = 0.15;
    m.root.add(this.ringObj);
    this.root = m.root;
    this.mats = [...m.mats, ...addon.mats];
    this.pos.copy(at);
    this.root.position.copy(this.pos);
    g.scene.add(this.root);

    this.tether = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5),
      new THREE.MeshBasicMaterial({ color: 0x4ee2ff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.tether.visible = false;
    g.scene.add(this.tether);
  }

  center(out: THREE.Vector3) { return out.copy(this.pos); }

  private releaseShield() {
    if (this.shielded) { this.shielded.shieldMul = 1.0; this.shielded = null; }
    this.tether.visible = false;
  }

  update(dt: number) {
    this.tickFlash(dt);
    if (!this.alive) { this.releaseShield(); return; }
    this.pulseT += dt;
    this.ringObj.rotation.y += dt * 2.4;

    // Pick highest-priority nearby ally (Boss > Ironclad > Tank/Mortar > Scout)
    let best: Enemy | null = null, bestScore = -1;
    for (const t of this.g.targets) {
      if (!(t instanceof Enemy) || !t.alive || t === this || t instanceof AegisDrone || !t.countsAsHostile) continue;
      const d = t.pos.distanceTo(this.pos);
      if (d > 115) continue;
      const prio = (t instanceof WalkerMech ? (t.boss ? 100 : t.tier === 'ironclad' ? 80 : 50) : t instanceof HoverTank || t instanceof MortarTank ? 65 : 20) - d * 0.25;
      if (prio > bestScore) { bestScore = prio; best = t; }
    }
    if (this.shielded && this.shielded !== best) this.shielded.shieldMul = 1.0;
    this.shielded = best;

    if (best) {
      best.shieldMul = 0.55; // 45% damage reduction until Aegis Drone is destroyed!
      const bc = best.center(v1);
      this.orbitA += dt * 0.85;
      const goal = v2.set(bc.x + Math.cos(this.orbitA) * 14, Math.max(heightAt(bc.x, bc.z) + 12, bc.y + 8), bc.z + Math.sin(this.orbitA) * 14);
      this.vel.lerp(goal.sub(this.pos).multiplyScalar(1.4), Math.min(1, dt * 3));
      this.pos.addScaledVector(this.vel, dt);
      this.root.position.copy(this.pos);
      this.root.lookAt(bc);
      this.tether.visible = true;
      this.tether.position.copy(this.pos);
      this.tether.lookAt(bc);
      const pulse = 0.8 + 0.35 * Math.sin(this.pulseT * 12);
      this.tether.scale.set(pulse, pulse, this.pos.distanceTo(bc));
    } else {
      this.tether.visible = false;
      this.orbitA += dt * 0.65;
      const pp = this.player.pos;
      const goal = v2.set(pp.x + Math.cos(this.orbitA) * 42, heightAt(pp.x, pp.z) + 18, pp.z + Math.sin(this.orbitA) * 42);
      this.vel.lerp(goal.sub(this.pos).multiplyScalar(0.9), Math.min(1, dt * 2.2));
      this.pos.addScaledVector(this.vel, dt);
      this.root.position.copy(this.pos);
    }
    this.damageFx(dt, this.pos);
  }

  protected die() {
    this.releaseShield();
    this.g.fx.electricArc(this.pos, 16);
    this.g.fx.explosion(this.pos, 0.75, { debris: 5, ground: false });
    this.g.fx.ring(this.pos, 22, 0.45, 0x7fe3ff);
    this.g.audio.play('explosion', { pos: this.pos, volume: 0.85, rate: 1.3, range: 220 });
    this.dispose();
  }
  dispose() { this.releaseShield(); super.dispose(); this.g.scene.remove(this.tether); }
}

/** NEW Heavy Artillery Enemy: Siege Mortar Tank fitted with Blender twin angled mortar pod; fires telegraphed long-range shells! */
export class MortarTank extends Enemy {
  readonly label = 'SIEGE MORTAR TANK';
  radius = 4.6;
  private yaw = 0;
  private vel = new THREE.Vector3();
  private fireT = rnd(3.2, 4.8);
  private goal = new THREE.Vector3();
  private retarget = 0;
  private bob = Math.random() * 10;
  private height: number;

  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, hpScale = 1) {
    super(g, proj, player, Math.round(350 * hpScale), 560);
    const m = staticModel(g, 'hover_tank', 10.8, Math.PI / 2, { tint: 0xb69474, metalness: 0.44, normalScale: 2.0 });
    const pod = enemyAddonPart(g, 'addon_mortar_pod');
    pod.root.scale.setScalar(1.06);
    pod.root.position.set(0, m.height * 0.78, -0.15);
    m.root.add(pod.root);
    this.root = m.root;
    this.mats = [...m.mats, ...pod.mats];
    this.height = m.height + 2.4;
    this.pos.copy(at);
    g.scene.add(this.root);
    this.yaw = Math.atan2(player.pos.x - at.x, player.pos.z - at.z);
  }

  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + this.height * 0.48); }
  critY() { return this.pos.y + this.height * 0.65; }

  update(dt: number) {
    this.tickFlash(dt);
    if (!this.alive) return;
    const pp = this.player.pos;
    this.retarget -= dt;
    if (this.retarget <= 0) {
      this.retarget = rnd(4, 7);
      const a = Math.atan2(this.pos.x - pp.x, this.pos.z - pp.z) + rnd(-0.6, 0.6);
      const d = rnd(65, 105);
      this.goal.set(pp.x + Math.sin(a) * d, 0, pp.z + Math.cos(a) * d);
    }
    const to = v1.subVectors(this.goal, this.pos).setY(0);
    const want = to.length() > 5 ? to.normalize().multiplyScalar(6.5) : v1.set(0, 0, 0);
    this.vel.lerp(want, Math.min(1, dt * 0.7));
    this.pos.addScaledVector(this.vel, dt);
    this.g.level.resolve(this.pos, 5.2, 5);
    this.bob += dt;
    this.pos.y = heightAt(this.pos.x, this.pos.z) + 1.5 + Math.sin(this.bob * 1.4) * 0.2;
    const toP = v2.subVectors(pp, this.pos);
    this.yaw += THREE.MathUtils.clamp(wrap(Math.atan2(toP.x, toP.z) - this.yaw), -dt * 1.0, dt * 1.0);
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    this.damageFx(dt, this.center(new THREE.Vector3()));

    // Twin high-arcing artillery barrage with red ground danger rings!
    this.fireT -= dt;
    if (this.fireT <= 0 && this.player.alive && toP.length() < 230) {
      this.fireT = rnd(5.2, 6.8);
      for (let i = 0; i < 2; i++) later(() => {
        if (!this.alive) return;
        const from = this.pos.clone().setY(this.pos.y + this.height * 0.9);
        const tgt = this.player.pos.clone().add(this.player.vel.clone().multiplyScalar(0.85)).add(new THREE.Vector3(rnd(-11, 11), 0, rnd(-11, 11)));
        tgt.y = heightAt(tgt.x, tgt.z);
        this.g.fx.telegraph(tgt, 10.5, 1.85, 0xff5a20);
        this.g.fx.muzzle(from, new THREE.Vector3(0, 1, 0), 1.6, 0xffaa44);
        this.g.audio.play('cannon', { pos: from, volume: 0.9, rate: 0.58, range: 260 });
        this.proj.missile(from, new THREE.Vector3(rnd(-0.25, 0.25), 1, rnd(-0.25, 0.25)).normalize(), 44, 'enemy', undefined, tgt, 56, 2.8);
      }, i * 320);
    }
  }

  protected die() {
    const c = this.center(new THREE.Vector3());
    this.g.fx.explosion(c, 1.55);
    this.g.audio.play('explosion', { pos: c, volume: 1.3, range: 260 });
    for (const m of this.mats) m.color.multiplyScalar(0.18);
    this.root.rotation.z += 0.14;
    this.root.position.y = heightAt(this.pos.x, this.pos.z) - 0.3;
    this.g.fx.addFire(c.clone().setY(c.y - 1), 0.95, 45);
  }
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
    const m = staticModel(g, 'hover_tank', 10, Math.PI / 2, { tint: 0xd4cfc8, metalness: 0.44, normalScale: 1.95 }); this.root = m.root; this.mats = m.mats; this.height = m.height;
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

export type MechTier = 'scout' | 'ironclad' | 'boss' | 'dreadnought';

export class WalkerMech extends Enemy {
  get label() {
    return this.tier === 'dreadnought' ? 'SIEGEBREAKER'
      : this.tier === 'boss' ? 'WARLORD'
        : this.tier === 'ironclad' ? 'IRONCLAD SIEGE' : 'JACKAL SCOUT';
  }
  get boss() { return this.tier === 'boss' || this.tier === 'dreadnought'; }
  readonly tier: MechTier;
  radius: number;
  readonly body: MechBody;
  private yaw = 0;
  private vel = new THREE.Vector3();
  private fireT = rnd(1.8, 2.6);
  private burst = 0;
  private burstT = 0;
  private goal = new THREE.Vector3();
  private retarget = 0;
  phase = 1;
  private rocketT = 5.2;
  private plasmaT = 3.4;
  private slamT = 7.5;
  private beamCd = 8.5;
  private beamCharge = -1;
  private beamFire = 0;
  private beamAim = new THREE.Vector3();
  stagger = 0;
  readonly maxStagger: number;
  staggeredT = 0;
  intro = false;
  onPhase2?: () => void;
  private walk: number; private run: number;

  constructor(g: Game, proj: Projectiles, player: Player, at: THREE.Vector3, bossOrTier: boolean | MechTier, hpScale = 1) {
    const tier: MechTier = typeof bossOrTier === 'string' ? bossOrTier : (bossOrTier ? 'boss' : 'scout');
    // Bosses tuned to feel genuinely tough, menacing & tactical (never pushovers!)
    const baseHp = tier === 'dreadnought' ? 7200 : tier === 'boss' ? 5400 : tier === 'ironclad' ? 2300 : 410;
    const hp = Math.round(baseHp * hpScale);
    const score = tier === 'dreadnought' ? 8500 : tier === 'boss' ? 5500 : tier === 'ironclad' ? 2400 : 650;
    super(g, proj, player, hp, score);
    this.tier = tier;
    this.maxStagger = tier === 'dreadnought' ? 960 : tier === 'boss' ? 760 : tier === 'ironclad' ? 440 : 0;
    const asset = g.assets.get(tier === 'scout' ? 'scout_mech' : 'boss_mech') ?? g.assets.get('boss_mech')!;
    const height = tier === 'dreadnought' ? 20.5 : tier === 'boss' ? 18 : tier === 'ironclad' ? 14.5 : 10;
    // Clean studio PBR finishes per archetype — ZERO crude bolted-on metal plates on sculpted mechs!
    const tint = tier === 'dreadnought' ? 0x6c4248
      : tier === 'boss' ? 0xc4b8b0
        : tier === 'ironclad' ? 0xb88c72 : 0xc8ccc4;
    const visor = tier === 'dreadnought' ? 0xffc024 : tier === 'ironclad' ? 0xff9a1a : 0xff2a1a;
    const normalScale = tier === 'dreadnought' ? 2.15 : tier === 'boss' ? 1.95 : 1.85;
    const env = tier === 'dreadnought' ? 0.94 : 0.78;
    this.body = new MechBody(asset, height, { tint, visorColor: visor, normalScale, env });
    this.radius = tier === 'dreadnought' ? 7.4 : tier === 'boss' ? 6.5 : tier === 'ironclad' ? 5.2 : 3.8;
    this.root = this.body.root;
    this.walk = tier === 'dreadnought' ? 6.4 : tier === 'boss' ? 6.0 : tier === 'ironclad' ? 6.0 : 7.8;
    this.run = tier === 'dreadnought' ? 10.6 : tier === 'boss' ? 9.8 : tier === 'ironclad' ? 9.8 : 13.0;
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
    const mult = this.staggeredT > 0 ? 1.5 : 1.0;
    const finalAmt = amount * mult;
    this.body.recordImpact(at, Math.max(0, this.hp - finalAmt) / this.maxHp, this.g.fx);
    // Build armor stagger on Boss & Ironclad (weakpoints & heavy rail shots break poise cleanly without stunlock cheesing!)
    if (this.maxStagger > 0 && this.staggeredT <= 0 && !this.intro) {
      this.stagger += amount * (isCrit ? 1.45 : 0.52) * staggerMul;
      if (this.stagger >= this.maxStagger) {
        this.stagger = this.maxStagger;
        this.staggeredT = 2.4;
        this.burst = 0;
        this.beamCharge = -1;
        this.beamFire = 0;
        this.body.rig.squash(0.75);
        const c = this.center(new THREE.Vector3());
        this.g.fx.electricArc(c, 20);
        this.g.fx.ring(this.pos, 32, 0.5, 0x7fe3ff);
        this.g.audio.play('explosion', { pos: c, volume: 0.95, rate: 1.45, range: 220 });
        this.g.hitstop = 0.045;
        this.g.hud.warn(`${this.label} STAGGERED — 1.5x DAMAGE!`, 2.0);
      }
    }
    super.damage(finalAmt, at, isCrit, staggerMul);
  }
  private sync() { this.root.position.copy(this.pos); this.root.rotation.y = this.yaw; }

  update(dt: number) {
    this.flashT > 0 && this.body.flash(this.flashT);
    this.flashT = 0;
    if (!this.alive || this.intro) { this.body.setLocomotion(0, this.walk, this.run, dt); this.sync(); this.body.update(dt); return; }
    // Armor Break / Staggered state: boss halts attacks, exposes blazing reactor core & sparks violently for 2.4s
    if (this.staggeredT > 0) {
      this.staggeredT = Math.max(0, this.staggeredT - dt);
      this.body.setStaggerCore(this.staggeredT > 0);
      this.stagger = (this.staggeredT / 2.4) * this.maxStagger;
      this.vel.multiplyScalar(Math.max(0, 1 - dt * 5));
      this.body.setLocomotion(0, this.walk, this.run, dt);
      this.sync();
      this.body.setMotion(this.vel, true);
      this.body.update(dt);
      if (Math.random() < dt * 7) this.g.fx.electricArc(this.center(new THREE.Vector3()), 6);
      return;
    } else if (this.maxStagger > 0) {
      this.body.setStaggerCore(false);
      if (this.stagger > 0) {
        this.stagger = Math.max(0, this.stagger - 28 * dt);
        // Weakpoint overload visual cue when Stagger >= 65% so players instinctively aim for the head/reactor!
        if (this.stagger / this.maxStagger >= 0.65 && Math.random() < dt * 6) {
          const headP = this.body.boneWorld('Head', new THREE.Vector3());
          this.g.fx.glow.spawn({ pos: headP, life: 0.08, size: 3.4, color: 0x7fe3ff, alpha: 1.8, alphaEnd: 0 });
          this.g.fx.electricArc(headP, 4);
        }
      }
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
    // Heavy Gatling / Autocannon bursts (relentless pressure on Boss / Dreadnought!)
    const isTitan = this.tier === 'boss' || this.tier === 'dreadnought';
    this.fireT -= dt;
    if (this.fireT <= 0 && this.burst <= 0 && this.beamFire <= 0 && dist < 260) {
      this.burst = this.tier === 'dreadnought' ? 14 : this.tier === 'boss' ? 12 : this.tier === 'ironclad' ? 9 : 5;
      this.burstT = 0;
      this.fireT = this.tier === 'dreadnought' ? rnd(1.8, 2.5) : this.tier === 'boss' ? rnd(2.1, 2.9) : this.tier === 'ironclad' ? rnd(2.6, 3.4) : rnd(3.0, 4.2);
    }
    if (this.burst > 0) {
      this.burstT -= dt;
      if (this.burstT <= 0) {
        this.burstT = this.tier === 'scout' ? 0.13 : isTitan ? 0.08 : 0.095; this.burst--;
        const from = this.body.weaponTip('R', new THREE.Vector3());
        const lead = isTitan ? 0.45 : 0.3;
        const spread = isTitan ? 2.1 : 2.8;
        const dir = aim.clone().add(this.player.vel.clone().multiplyScalar(lead)).add(new THREE.Vector3(rnd(-spread, spread), rnd(-1.8, 1.8), rnd(-spread, spread))).sub(from).normalize();
        const dmg = this.tier === 'dreadnought' ? 9 : this.tier === 'boss' ? 8 : this.tier === 'ironclad' ? 6 : 5;
        this.proj.shell(from, dir.clone().multiplyScalar(isTitan ? 175 : 150), dmg, 'enemy', this.tier === 'dreadnought' ? 0xff9a28 : 0xff5a30, isTitan ? 0.55 : 0.45);
        this.g.fx.muzzle(from, dir, this.tier === 'scout' ? 0.85 : 1.35, 0xff8040);
        this.body.rig.kick(0, 0.5);
        this.g.audio.play('cannon', { pos: from, volume: this.tier === 'scout' ? 0.35 : 0.6, rate: this.tier === 'dreadnought' ? 0.88 : this.tier === 'boss' ? 1.0 : 1.35, range: 170, minGap: 0.05 });
      }
    }
    if (this.tier === 'scout') return;

    // Phase 2 transition for Boss, Dreadnought & Ironclad
    if (this.phase === 1 && this.hp < this.maxHp * 0.52) {
      this.phase = 2;
      this.body.setEnraged(true);
      this.g.fx.ring(this.pos, 56, 0.75, 0xff2818);
      this.g.fx.shake = Math.min(1, this.g.fx.shake + 0.65);
      // Repulse close-range facetankers on Phase 2 ignition
      if (dist < 32 && this.player.alive) {
        const push = this.player.pos.clone().sub(this.pos).setY(0).normalize();
        this.player.vel.addScaledVector(push, 36);
      }
      this.onPhase2?.();
    }

    // Telegraphed missile barrage with red ground danger rings!
    this.rocketT -= dt;
    if (this.rocketT <= 0) {
      this.rocketT = this.phase === 2 ? rnd(4.8, 6.4) : rnd(6.5, 8.2);
      const n = this.tier === 'dreadnought' ? (this.phase === 2 ? 12 : 9) : this.tier === 'boss' ? (this.phase === 2 ? 10 : 7) : (this.phase === 2 ? 6 : 4);
      const mDmg = this.tier === 'dreadnought' ? 32 : this.tier === 'boss' ? 28 : 24;
      for (let i = 0; i < n; i++) later(() => {
        if (!this.alive) return;
        const from = this.body.boneWorld(i % 2 ? 'L_Clavicle' : 'R_Clavicle', new THREE.Vector3()); from.y += 2.2;
        const tgt = this.player.pos.clone().add(this.player.vel.clone().multiplyScalar(0.55)).add(new THREE.Vector3(rnd(-13, 13), 0, rnd(-13, 13)));
        tgt.y = heightAt(tgt.x, tgt.z);
        const eta = Math.max(1.0, from.distanceTo(tgt) / 58);
        this.g.fx.telegraph(tgt, 10.2, Math.min(2.1, eta));
        this.proj.missile(from, new THREE.Vector3(rnd(-0.4, 0.4), 1, rnd(-0.4, 0.4)).normalize(), mDmg, 'enemy', undefined, tgt, 58, 2.5);
        this.g.audio.play('missile', { pos: from, volume: 0.55, range: 220, minGap: 0.04 });
      }, i * 95);
      this.g.hud.warn('INCOMING BARRAGE — DASH OR EVADE', 1.6);
    }

    // Heavy Plasma Lance (fires twin volley in Phase 2 for Warlord / Dreadnought!)
    this.plasmaT -= dt;
    if (this.plasmaT <= 0 && this.beamFire <= 0) {
      this.plasmaT = this.phase === 2 ? rnd(2.8, 3.9) : rnd(4.4, 6.0);
      const shots = isTitan && this.phase === 2 ? 2 : 1;
      for (let s = 0; s < shots; s++) later(() => {
        if (!this.alive || this.staggeredT > 0) return;
        const from = this.body.boneWorld('L_Hand', new THREE.Vector3());
        const dir = this.player.center(new THREE.Vector3()).add(this.player.vel.clone().multiplyScalar(0.75)).sub(from).normalize();
        const pDmg = this.tier === 'dreadnought' ? 62 : this.tier === 'boss' ? 56 : 40;
        this.proj.bolt(from, dir.multiplyScalar(90), pDmg, 'enemy', this.tier === 'dreadnought' ? 0xff7020 : 0xb050ff, 2.5);
        this.g.fx.muzzle(from, dir.clone().normalize(), 2.4, 0xc070ff);
        this.g.audio.play('laser', { pos: from, volume: 0.95, rate: 0.5, range: 240 });
      }, s * 320);
    }

    // Titan Signature #1: Sweeping Thermal Rail-Beam (forces Thruster Dash [Q] or cover!)
    if (isTitan) {
      if (this.beamCharge >= 0) {
        this.beamCharge += dt;
        const from = this.body.weaponTip('L', new THREE.Vector3());
        this.g.fx.glow.spawn({ pos: from, life: 0.06, size: 4 + this.beamCharge * 7, color: 0xff3020, alpha: 1.9, alphaEnd: 0 });
        this.beamAim.lerp(aim, Math.min(1, dt * 6));
        if (this.beamCharge >= 1.25) {
          this.beamCharge = -1;
          this.beamFire = this.tier === 'dreadnought' ? 1.55 : 1.25;
          this.g.audio.play('laser', { pos: from, volume: 1.2, rate: 0.55, range: 280 });
        }
      } else if (this.beamFire > 0) {
        this.beamFire -= dt;
        const from = this.body.weaponTip('L', new THREE.Vector3());
        // Tracks player smoothly so standing still melts you, while Dashing [Q] dodges cleanly!
        this.beamAim.lerp(aim, Math.min(1, dt * (this.tier === 'dreadnought' ? 3.2 : 2.5)));
        const dir = this.beamAim.clone().sub(from).normalize();
        const dps = this.tier === 'dreadnought' ? 165 : 145;
        const br = this.proj.beam(from, dir, 360, dps * dt, 'enemy', this.tier === 'dreadnought' ? 0xff9a18 : 0xff2818, 1.35, 0.06, `boss-beam-${this.tier}`);
        if (br.hit) {
          this.g.fx.laserHit(br.end, br.hit.normal, dt, !!br.hit.target?.metal, 0xff2818);
          if (!br.hit.target && Math.random() < dt * 16) this.g.fx.decal(br.end, 3.2);
        }
      } else {
        this.beamCd -= dt;
        if (this.beamCd <= 0 && dist < 210 && this.canSee(this.center(new THREE.Vector3()), aim)) {
          this.beamCd = this.phase === 2 ? rnd(7.5, 9.5) : rnd(10.5, 13.0);
          this.beamCharge = 0;
          this.beamAim.copy(aim);
          this.g.audio.play('railgun_charge', { pos: this.pos, volume: 1.0, rate: 0.85, range: 260 });
          this.g.hud.warn('THERMAL BEAM CHARGING — DASH [Q] OR TAKE COVER!', 1.4);
        }
      }
    }

    // Titan Signature #2 (Phase 2): Ground Shockwave Slam (forces Jump Jets [SPACE]!)
    if (isTitan && this.phase === 2) {
      this.slamT -= dt;
      if (this.slamT <= 0 && dist < 95) {
        this.slamT = this.tier === 'dreadnought' ? rnd(7.5, 9.5) : rnd(8.8, 11.2);
        this.g.hud.warn('SHOCKWAVE INCOMING — JUMP JETS [SPACE]!', 1.5);
        this.g.fx.telegraph(this.pos, 58, 1.35, 0xff2244);
        this.g.audio.play('railgun_charge', { pos: this.pos, volume: 1.0, rate: 0.7, range: 240 });
        later(() => {
          if (!this.alive || this.staggeredT > 0) return;
          this.body.rig.squash(0.5);
          this.g.fx.ring(this.pos, 118, 0.72, 0xff2a38);
          this.g.fx.explosion(this.pos.clone().setY(this.pos.y + 1.5), 1.5, { debris: 12 });
          this.g.audio.play('explosion', { pos: this.pos, volume: 1.5, rate: 0.55, range: 280 });
          this.g.fx.shake = Math.min(1.0, this.g.fx.shake + 0.8);
          const pd = Math.hypot(this.player.pos.x - this.pos.x, this.player.pos.z - this.pos.z);
          const playerAlt = this.player.pos.y - heightAt(this.player.pos.x, this.player.pos.z);
          if (pd < 58 && playerAlt < 5.0 && this.player.alive) {
            this.player.damage(this.tier === 'dreadnought' ? 130 : 115, this.pos);
          }
        }, 1350);
      }
    }
  }

  protected die() {
    const g = this.g;
    const isTitan = this.tier === 'boss' || this.tier === 'dreadnought';
    const isMajor = this.tier !== 'scout';
    this.body.setStaggerCore(false);
    this.body.playOnce('death', 0.3);
    const c = this.center(new THREE.Vector3());
    g.fx.explosion(c, isMajor ? 1.8 : 1.2);
    g.audio.play('explosion', { pos: c, volume: 1.4, range: 300 });
    // Cinematic Slow-Mo Finisher (1.15s real time) when any Boss Titan falls!
    if (isMajor && !g.input.qa) {
      g.timeScale = 0.28;
      g.fx.ring(this.pos, isTitan ? 95 : 64, 0.75, 0xffaa44);
      setTimeout(() => { if (g.timeScale > 0 && g.timeScale < 0.9) g.timeScale = 1.0; }, 1150);
    }
    const n = isTitan ? 10 : this.tier === 'ironclad' ? 6 : 3;
    for (let i = 1; i <= n; i++) later(() => {
      const p = this.center(new THREE.Vector3()).add(new THREE.Vector3(rnd(-4, 4), rnd(-5, 4), rnd(-4, 4)));
      g.fx.explosion(p, isMajor ? rnd(0.8, 1.6) : 0.7);
      g.audio.play('explosion', { pos: p, volume: 1, range: 300 });
    }, i * (isTitan ? 320 : 360));
    later(() => {
      this.body.darken();
      if (isMajor) { const p = this.pos.clone().setY(this.pos.y + 2); g.fx.explosion(p, isTitan ? 3.4 : 2.2, { debris: 24 }); g.audio.play('explosion', { volume: 1.5, rate: 0.6 }); }
      g.fx.addFire(this.pos.clone().setY(this.pos.y + 1.5), isMajor ? 1.5 : 0.9, 120);
      g.fx.addSmokeColumn(this.pos.clone(), isMajor ? 1.3 : 0.7, 120);
    }, isTitan ? 3400 : 1600);
  }
}
