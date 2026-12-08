import * as THREE from 'three';
import { later } from '../core/schedule';
import { MechBody } from './mech';
import { CameraRig } from './camera';
import type { Damageable, Game } from './context';
import type { Projectiles } from './projectiles';
import { PLAYER, WEAPONS } from '../config';
import { heightAt } from '../world/terrain';

export const MODEL_FACING = 0; // radians added so the Tripo model's front aligns with +Z heading

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();

export class Player implements Damageable {
  team = 'player' as const;
  alive = true;
  radius = 4.2;
  metal = true;
  readonly body: MechBody;
  readonly rig: CameraRig;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  legYaw = Math.PI;
  armor = PLAYER.armor;
  heat = 0;
  fuel = PLAYER.jetFuel;
  shutdown = 0;
  controllable = false;
  invulnerable = false;
  private vy = 0;
  private grounded = true;
  private cannonT = 0;
  private cannonSide = 0;
  missileCd = 0;
  laserCd = 0;
  laserT = 0;
  lockTarget: Damageable | null = null;
  lockProgress = 0;
  readonly aimPoint = new THREE.Vector3();
  aimAssist = false;
  private engine?: { set: (v: number, r?: number) => void; stop: () => void };
  private jet?: { set: (v: number, r?: number) => void; stop: () => void };
  onDamaged?: (amount: number, relAngle?: number) => void;
  onDeath?: () => void;
  private steamT = 0;

  constructor(private g: Game, private proj: Projectiles) {
    this.body = new MechBody(g.assets.get('player_mech')!, PLAYER.height, { friendly: true, visorColor: 0x6ee8ff });
    g.scene.add(this.body.root);
    this.rig = new CameraRig(g.renderer.camera);
    this.rig.blocked = (p) => g.level.inside(p);
    this.body.onFootstep = (p) => this.footstep(p);
  }

  spawn(x: number, z: number, yaw: number) {
    this.pos.set(x, heightAt(x, z), z);
    this.legYaw = yaw; this.rig.yaw = yaw; this.rig.pitch = -0.06;
    this.vel.set(0, 0, 0); this.vy = 0;
    this.armor = PLAYER.armor; this.heat = 0; this.fuel = PLAYER.jetFuel; this.alive = true; this.shutdown = 0;
    this.body.endOneShot(0);
    this.syncBody();
    this.body.placeFeet();
    this.rig.snap(this.pos, this.body.height);
  }

  startAudio() {
    this.engine ??= this.g.audio.loop('engine_loop', 0.18);
    this.jet ??= this.g.audio.loop('jumpjet_loop', 0);
  }

  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + this.body.height * 0.6); }

  damage(amount: number, at: THREE.Vector3) {
    if (!this.alive || this.invulnerable) return;
    this.armor -= amount;
    this.g.stats.damageTaken += amount;
    this.body.flash(Math.min(0.6, amount / 60));
    this.g.fx.shake = Math.min(1.0, this.g.fx.shake + amount / 140);
    this.g.renderer.pulseChroma(amount / 90);
    this.g.audio.play('hit_metal', { pos: at, volume: 0.75, rate: 0.7, minGap: 0.05 });
    // Angle relative to player's current torso aim (0 = straight ahead, +PI/2 = right, -PI/2 = left)
    const hitYaw = Math.atan2(at.x - this.pos.x, at.z - this.pos.z);
    const rel = wrap(this.rig.yaw - hitYaw);
    this.onDamaged?.(amount, rel);
    if (this.armor <= 0) { this.armor = 0; this.die(); }
  }

  heal(amount: number) {
    if (!this.alive) return;
    this.armor = Math.min(PLAYER.armor, this.armor + amount);
  }

  private die() {
    this.alive = false; this.controllable = false;
    this.body.playOnce('death', 0.25);
    const p = this.center(v1).clone();
    this.g.fx.explosion(p, 1.6);
    this.g.audio.play('explosion', { volume: 1.4 });
    later(() => this.g.fx.explosion(p.clone().add(new THREE.Vector3(2, -2, 1)), 1.2), 500);
    this.onDeath?.();
  }

  private footstep(p: THREE.Vector3) {
    const camD = this.rig.cam.position.distanceTo(p);
    const run = THREE.MathUtils.clamp(Math.hypot(this.vel.x, this.vel.z) / PLAYER.runSpeed, 0, 1.2);
    const k = 0.7 + run * 0.6;
    this.g.audio.play('step', { pos: p, volume: 0.8 + run * 0.4, rate: 0.95 - run * 0.1, range: 70 });
    this.g.audio.play('servo', { pos: p, volume: 0.22 + run * 0.15, rate: 0.8 + Math.random() * 0.25, range: 40, minGap: 0.2 });
    this.g.fx.shake = Math.min(1, this.g.fx.shake + (this.rig.cockpit ? 0.2 : 0.1) * k * Math.max(0.2, 1 - camD / 80));
    this.rig.stepDip = (this.rig.cockpit ? 0.32 : 0.16) * k;
    const gy = heightAt(p.x, p.z);
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2;
      this.g.fx.dust.spawn({ pos: new THREE.Vector3(p.x, gy + 0.3, p.z), vel: new THREE.Vector3(Math.cos(a) * 5 * k, 0.6 + Math.random(), Math.sin(a) * 5 * k), life: 1.4 + run, size: 1.6, sizeEnd: 5.5 * k, color: 0x7a6852, colorEnd: 0x9a8a74, alpha: 0.55, alphaEnd: 0, drag: 2.4, fadeIn: 0.04 });
    }
    for (let i = 0; i < 3 + run * 4; i++) this.g.fx.sparks.spawn({ pos: new THREE.Vector3(p.x, gy + 0.4, p.z), vel: new THREE.Vector3((Math.random() - 0.5) * 6, 3 + Math.random() * 4, (Math.random() - 0.5) * 6), life: 0.6, size: 0.14, color: 0x5a4a3a, alpha: 1, alphaEnd: 0, gravity: 20, stretch: 0.02 });
    this.g.fx.decal(new THREE.Vector3(p.x, gy, p.z), 2.2);
    this.g.audio.scorePulse();
  }

  private syncBody() {
    this.body.root.position.copy(this.pos);
    this.body.root.rotation.y = this.legYaw + MODEL_FACING;
  }

  muzzle(name: 'cannon' | 'laser' | 'missileL' | 'missileR', out = new THREE.Vector3()) {
    const b = this.body;
    if (name === 'cannon') return b.weaponTip('R', out);
    if (name === 'laser') return b.weaponTip('L', out);
    b.boneWorld(name === 'missileL' ? 'L_Clavicle' : 'R_Clavicle', out);
    return out.setY(out.y + b.height * 0.14);
  }

  update(dt: number) {
    const g = this.g, inp = g.input, rig = this.rig;
    const canAct = this.controllable && this.alive && this.shutdown <= 0;
    if (this.controllable) rig.rotate(inp.mouseDX, inp.mouseDY);
    if (inp.hit('KeyV')) { rig.cockpit = !rig.cockpit; g.hud.setCockpit(rig.cockpit); }

    // --- movement
    const fwd = v1.set(Math.sin(rig.yaw), 0, Math.cos(rig.yaw));
    const right = v2.set(fwd.z, 0, -fwd.x);
    const wish = v3.set(0, 0, 0);
    if (canAct) {
      if (inp.down('KeyW')) wish.add(fwd);
      if (inp.down('KeyS')) wish.sub(fwd);
      if (inp.down('KeyD')) wish.sub(right);
      if (inp.down('KeyA')) wish.add(right);
    }
    const sprint = canAct && inp.down('ShiftLeft') && this.heat < 85;
    const maxSpeed = (sprint ? PLAYER.runSpeed : PLAYER.walkSpeed) * (this.shutdown > 0 ? 0.2 : 1);
    if (wish.lengthSq() > 0) {
      wish.normalize();
      const targetYaw = Math.atan2(wish.x, wish.z);
      const diff = wrap(targetYaw - this.legYaw);
      this.legYaw = wrap(this.legYaw + THREE.MathUtils.clamp(diff, -PLAYER.legTurnRate * dt, PLAYER.legTurnRate * dt));
      // heavy machines move best along their legs' heading
      const align = Math.max(0.55, Math.cos(diff));
      wish.multiplyScalar(maxSpeed * align);
    }
    const accel = this.grounded ? PLAYER.accel : PLAYER.accel * 0.3;
    this.vel.x += (wish.x - this.vel.x) * Math.min(1, accel * dt * 0.6);
    this.vel.z += (wish.z - this.vel.z) * Math.min(1, accel * dt * 0.6);
    if (sprint && wish.lengthSq() > 0) this.heat += 2.5 * dt;
    // sprint: wider FOV, back thruster exhaust trail
    const spd = Math.hypot(this.vel.x, this.vel.z);
    if (sprint && spd > PLAYER.walkSpeed) {
      this.rig.fovKick = Math.max(this.rig.fovKick, 6 * Math.min(1, (spd - PLAYER.walkSpeed) / 5));
      if (Math.random() < dt * 22) { const b = this.body.boneWorld('Spine02', new THREE.Vector3()); b.y += 0.5; this.g.fx.smoke.spawn({ pos: b, vel: this.vel.clone().multiplyScalar(-0.2).setY(1.5), life: 1.2, size: 1.2, sizeEnd: 4, color: 0x8a8278, alpha: 0.28, alphaEnd: 0, drag: 1.5, fadeIn: 0.05 }); }
    }

    // --- jump jets
    const jetting = canAct && inp.down('Space') && this.fuel > 0;
    if (jetting) {
      this.vy += PLAYER.jetForce * dt; this.fuel = Math.max(0, this.fuel - 32 * dt); this.heat += 9 * dt; this.grounded = false;
      this.jetBlast(dt);
    } else if (this.grounded) this.fuel = Math.min(PLAYER.jetFuel, this.fuel + 18 * dt);
    this.jet?.set(jetting ? 0.5 : 0, 1);
    this.vy -= PLAYER.gravity * dt;
    this.vy = Math.min(this.vy, 14);

    if (rig.cinematic && !this.controllable) { this.vy = 0; this.vel.set(0, 0, 0); }
    else { this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt; this.pos.y += this.vy * dt; }
    g.level.resolve(this.pos, 4, this.body.height);
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > 320) { this.pos.x *= 320 / r; this.pos.z *= 320 / r; }
    const gh = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= gh && (!rig.cinematic || this.controllable)) {
      if (!this.grounded && this.vy < -8) this.land(-this.vy);
      this.pos.y = gh; this.vy = 0; this.grounded = true;
    } else if (this.pos.y > gh + 0.3) this.grounded = false;
    else this.grounded = true; // scripted cinematics place the mech on the ground themselves

    // --- torso twist toward aim; legs follow when beyond the limit
    let twist = wrap(rig.yaw - this.legYaw);
    if (Math.abs(twist) > PLAYER.maxTorsoTwist) {
      const over = twist - Math.sign(twist) * PLAYER.maxTorsoTwist;
      this.legYaw = wrap(this.legYaw + over);
      twist -= over;
    }
    this.body.torsoYaw += (twist - this.body.torsoYaw) * Math.min(1, dt * 11);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.body.setLocomotion(this.grounded ? speed : 0, PLAYER.walkSpeed, PLAYER.runSpeed, dt);
    this.syncBody();
    this.body.setMotion(this.vel, this.grounded);
    this.body.setJetting(jetting);
    this.body.update(dt);
    this.engine?.set(0.14 + speed / PLAYER.runSpeed * 0.16, 0.85 + speed / PLAYER.runSpeed * 0.35);

    // --- aiming
    const origin = new THREE.Vector3(), dir = new THREE.Vector3();
    rig.crosshairRay(origin, dir);
    const hit = this.proj.raycast(origin.addScaledVector(dir, this.body.height * 1.9), dir, 700, 'player');
    const want = hit ? hit.point.clone() : origin.clone().addScaledVector(dir, 700);
    // light aim assist: an enemy within ~2.5 degrees of the reticle (and not behind cover) pulls the aim to its centre
    let best = 0.045, bestC: THREE.Vector3 | null = null;
    const wantD = want.distanceTo(origin);
    for (const t of g.targets) {
      if (!t.alive || t.team === 'player') continue;
      const c = t.center(new THREE.Vector3());
      const v = c.clone().sub(origin), along = v.dot(dir);
      if (along < 5 || along > 520 || along > wantD + t.radius * 2) continue;
      const ang = (v.addScaledVector(dir, -along).length() - t.radius * 0.6) / along;
      if (ang < best) { best = ang; bestC = c; }
    }
    if (bestC) want.copy(bestC);
    // smooth the convergence point so shots never snap between near and far surfaces
    const jump = want.distanceTo(this.aimPoint);
    this.aimPoint.lerp(want, jump > 120 ? 0.5 : 1 - Math.exp(-dt * 30));
    this.aimAssist = !!bestC;
    // weapon arms track the aim point (yaw and pitch) while the torso catches up
    const ad = this.aimPoint.clone().sub(this.body.boneWorld('Spine02', new THREE.Vector3()));
    this.body.rig.aimYaw = wrap(Math.atan2(ad.x, ad.z) - (this.legYaw + this.body.torsoYaw));
    this.body.rig.aimPitch = this.controllable ? Math.atan2(ad.y, Math.hypot(ad.x, ad.z)) : 0;
    this.updateLock(origin, dir, dt);

    // --- weapons & heat
    this.cannonT -= dt; this.missileCd -= dt; this.laserCd -= dt;
    if (canAct && inp.lmb && this.cannonT <= 0) this.fireCannon();
    if (canAct && inp.rmbPressed && this.missileCd <= 0) this.fireMissiles();
    if (canAct && inp.hit('KeyE') && this.laserCd <= 0) { this.laserT = WEAPONS.laser.duration; this.laserCd = WEAPONS.laser.cooldown; this.heat += WEAPONS.laser.heat; g.audio.play('laser', { volume: 0.9 }); }
    if (this.laserT > 0) {
      this.laserT -= dt;
      const from = this.muzzle('laser', new THREE.Vector3());
      const ldir = this.aimPoint.clone().sub(from).normalize();
      const lr = this.proj.beam(from, ldir, WEAPONS.laser.range, WEAPONS.laser.dps * dt, 'player', 0xff3a1c, 0.85, 0.05, 'player-laser');
      if (lr.hit) g.fx.laserHit(lr.end, lr.hit.normal, dt, !!lr.hit.target?.metal);
      g.fx.glow.spawn({ pos: from, life: 0.05, size: 3.2 + Math.random() * 1.6, color: 0xff6a40, alpha: 1.8, alphaEnd: 0 });
      g.fx.glow.spawn({ pos: from, life: 0.04, size: 1.2, color: 0xffffff, alpha: 2.2, alphaEnd: 0 });
      this.body.rig.kick(1, 0.35);
      g.fx.shake = Math.max(g.fx.shake, 0.14);
    }
    this.heat = Math.max(0, this.heat - WEAPONS.heatDissipation * dt * (this.shutdown > 0 ? 2.2 : 1));
    if (this.heat > 65 && this.alive) {
      this.steamT -= dt;
      if (this.steamT <= 0) {
        this.steamT = this.heat > 85 ? 0.08 : 0.18;
        const p = this.body.boneWorld('Spine02', new THREE.Vector3()); p.y += 1.2;
        g.fx.steamVent(p);
      }
    }
    if (this.heat >= 100 && this.shutdown <= 0) {
      this.shutdown = WEAPONS.overheatShutdown; this.laserT = 0;
      g.hud.warn('REACTOR SHUTDOWN — OVERHEAT', WEAPONS.overheatShutdown);
      g.audio.play('servo', { volume: 1, rate: 0.6 });
    }
    if (this.shutdown > 0) this.shutdown -= dt;
  }

  private land(impact: number) {
    const g = this.g;
    const k = Math.min(1.5, impact / 14);
    this.body.rig.squash(k);
    g.fx.shake = Math.min(1.5, g.fx.shake + 0.5 * k);
    g.fx.ring(this.pos, 26 * k, 0.5);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      g.fx.dust.spawn({ pos: this.pos.clone().setY(this.pos.y + 0.5), vel: new THREE.Vector3(Math.cos(a) * 16 * k, 1, Math.sin(a) * 16 * k), life: 2, size: 3, sizeEnd: 10, color: 0x7d6a54, alpha: 0.6, alphaEnd: 0, drag: 2.2, fadeIn: 0.05 });
    }
    g.audio.play('step', { volume: 1.2, rate: 0.75 });
    g.audio.play('explosion', { volume: 0.25 * k, rate: 0.6 });
  }

  private blastT = 0;
  /** Jump-jet exhaust: heat embers and smoke from the nozzles, a dust blast rolling out along the ground when low. */
  private jetBlast(dt: number) {
    const g = this.g, h = this.body.height;
    for (const s of ['L_Foot', 'R_Foot']) {
      const p = this.body.boneWorld(s, new THREE.Vector3());
      g.fx.glow.spawn({ pos: p.clone().setY(p.y - h * 0.07), life: 0.05, size: 3.2 + Math.random(), color: 0x7fb8ff, alpha: 1.4, alphaEnd: 0 });
      p.y -= h * 0.25;
      if (Math.random() < dt * 30) g.fx.smoke.spawn({ pos: p, vel: new THREE.Vector3((Math.random() - 0.5) * 3, -9, (Math.random() - 0.5) * 3).addScaledVector(this.vel, 0.3), life: 1.4, size: 1.6, sizeEnd: 6, color: 0x6e665e, alpha: 0.35, alphaEnd: 0, drag: 1.6, fadeIn: 0.06 });
      if (Math.random() < dt * 40) g.fx.sparks.spawn({ pos: p, vel: new THREE.Vector3((Math.random() - 0.5) * 8, -20 - Math.random() * 12, (Math.random() - 0.5) * 8), life: 0.35, size: 0.12, color: 0xffd8a0, colorEnd: 0xff5010, alpha: 2, alphaEnd: 0, gravity: 10, stretch: 0.05, drag: 0.5 });
    }
    const gh = heightAt(this.pos.x, this.pos.z), alt = this.pos.y - gh;
    if (alt < 16) {
      const k = 1 - alt / 16;
      for (let i = 0; i < 3; i++) {
        if (Math.random() > k * dt * 40) continue;
        const a = Math.random() * Math.PI * 2;
        const gp = new THREE.Vector3(this.pos.x + Math.cos(a) * 2, gh + 0.4, this.pos.z + Math.sin(a) * 2);
        g.fx.dust.spawn({ pos: gp, vel: new THREE.Vector3(Math.cos(a) * 22 * k, 1.5, Math.sin(a) * 22 * k), life: 1.4, size: 2, sizeEnd: 8, color: 0x7d6a54, alpha: 0.45 * k, alphaEnd: 0, drag: 2.4, fadeIn: 0.04 });
      }
      this.blastT -= dt;
      if (this.blastT <= 0) { g.fx.flash(new THREE.Vector3(this.pos.x, gh + 1.5, this.pos.z), 90 * k, 0.12, 0x9fd0ff); this.blastT = 0.09; }
    }
  }

  private fireCannon() {
    const g = this.g, w = WEAPONS.cannon;
    this.cannonT = 1 / w.rate;
    const from = this.muzzle('cannon', new THREE.Vector3());
    this.cannonSide ^= 1;
    const dir = this.aimPoint.clone().sub(from).normalize();
    dir.x += (Math.random() - 0.5) * w.spread * 2; dir.y += (Math.random() - 0.5) * w.spread * 2; dir.z += (Math.random() - 0.5) * w.spread * 2;
    dir.normalize();
    this.proj.shell(from.clone().addScaledVector(dir, 1.5), dir.clone().multiplyScalar(w.speed), w.damage, 'player');
    g.fx.muzzle(from.clone().addScaledVector(dir, 1.2), dir, 1.2);
    this.body.rig.kick(0, 0.7);
    g.audio.play('cannon', { volume: 0.55 });
    g.fx.shake = Math.max(g.fx.shake, this.rig.cockpit ? 0.2 : 0.12);
    this.rig.fovKick = Math.min(this.rig.fovKick + 0.4, 2);
    this.heat += w.heat;
    g.stats.shots++;
  }

  private fireMissiles() {
    const g = this.g, w = WEAPONS.missile;
    this.missileCd = w.cooldown; this.heat += w.heat;
    const target = this.lockProgress >= 1 ? this.lockTarget ?? undefined : undefined;
    for (let i = 0; i < w.count; i++) {
      later(() => {
        if (!this.alive) return;
        const from = this.muzzle(i % 2 ? 'missileL' : 'missileR', new THREE.Vector3());
        const fwd = this.aimPoint.clone().sub(from).normalize();
        const dir = fwd.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.55 + Math.random() * 0.3, (Math.random() - 0.5) * 0.6)).normalize();
        const aim = this.aimPoint.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 6));
        this.proj.missile(from, dir, w.damage, 'player', target, aim, w.speed, w.turn);
        g.fx.muzzle(from, dir, 0.8, 0xffe0a0);
        g.audio.play('missile', { volume: 0.5, minGap: 0.03 });
        g.stats.shots++;
      }, i * 70);
    }
    g.fx.shake = Math.max(g.fx.shake, 0.3);
  }

  private updateLock(origin: THREE.Vector3, dir: THREE.Vector3, dt: number) {
    let best: Damageable | null = null, bestA = THREE.MathUtils.degToRad(9);
    for (const t of this.g.targets) {
      if (!t.alive || t.team === 'player') continue;
      const c = t.center(new THREE.Vector3());
      const d = c.clone().sub(origin);
      const dist = d.length();
      if (dist > 420) continue;
      const a = d.normalize().angleTo(dir);
      if (a < bestA) { bestA = a; best = t; }
    }
    if (best !== this.lockTarget) { this.lockTarget = best; this.lockProgress = 0; }
    if (best) {
      const before = this.lockProgress;
      this.lockProgress = Math.min(1, this.lockProgress + dt / 0.7);
      if (before < 1 && this.lockProgress >= 1) this.g.audio.play('ui_beep', { volume: 0.4, rate: 1.6 });
    }
  }
}
