import * as THREE from 'three';
import { later } from '../core/schedule';
import { MechBody } from './mech';
import { CameraRig } from './camera';
import type { Damageable, Game, PrimaryWeaponId } from './context';
import type { Projectiles } from './projectiles';
import { PLAYER, WEAPONS, WORLD } from '../config';
import { heightAt } from '../world/terrain';

export const MODEL_FACING = 0;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const vOrigin = new THREE.Vector3(), vDir = new THREE.Vector3(), vTmp = new THREE.Vector3();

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
  private laserPulseAcc = 0;
  dashCd = 0;
  private dashT = 0;
  private dashDir = new THREE.Vector3();
  ventCd = 0;
  shieldCd = 0;
  shieldT = 0;
  strikeCharge = 35;
  slamCd = 0;
  private slamming = false;
  onAirStrike?: (target: THREE.Vector3) => void;
  private shieldMesh!: THREE.Mesh;
  private shieldMat!: THREE.ShaderMaterial;
  onShieldBlock?: () => void;
  overdriveT = 0;
  lockTarget: Damageable | null = null;
  lockProgress = 0;
  primaryWeapon: PrimaryWeaponId = 'autocannon';
  onWeaponChange?: (w: PrimaryWeaponId) => void;
  readonly aimPoint = new THREE.Vector3();
  aimAssist = false;
  private engine?: { set: (v: number, r?: number) => void; stop: () => void };
  private jet?: { set: (v: number, r?: number) => void; stop: () => void };
  onDamaged?: (amount: number, relAngle?: number) => void;
  onDeath?: () => void;
  private steamT = 0;

  get maxArmor() { return PLAYER.armor + this.g.mods.maxArmor; }
  get maxFuel() { return PLAYER.jetFuel + this.g.mods.jetFuel; }
  get overcharged() { return (this.heat >= WEAPONS.overchargeHeat && this.shutdown <= 0) || this.overdriveT > 0; }
  get isDashing() { return this.dashT > 0; }
  get isGrounded() { return this.grounded; }

  constructor(private g: Game, private proj: Projectiles) {
    this.body = new MechBody(g.assets.get('player_mech')!, PLAYER.height, { friendly: true, visorColor: 0x6ee8ff });
    g.scene.add(this.body.root);
    // Curved directional holographic Aegis Shield (F key): absorbs enemy plasma/thermal beams & cools reactor!
    this.shieldMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uFlash: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; uniform float uFlash; varying vec2 vUv;
        void main(){
          float edge = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x) * smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
          float rim = (1.0 - edge) * smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x) * smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
          float grid = smoothstep(0.86, 0.98, abs(sin(vUv.x * 28.0))) + smoothstep(0.86, 0.98, abs(sin(vUv.y * 18.0 - uTime * 3.5)));
          float a = edge * (0.16 + grid * 0.14 + uFlash * 0.45) + rim * 0.72;
          vec3 col = mix(vec3(0.28, 0.82, 1.0), vec3(0.95, 0.98, 1.0), clamp(uFlash + rim * 0.5, 0.0, 1.0));
          gl_FragColor = vec4(col, clamp(a, 0.0, 0.9));
        }`,
    });
    this.shieldMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 5.6, 8.6, 18, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
      this.shieldMat,
    );
    this.shieldMesh.visible = false;
    g.scene.add(this.shieldMesh);
    this.rig = new CameraRig(g.renderer.camera);
    this.rig.blocked = (p) => g.level.inside(p);
    this.body.onFootstep = (p, leg) => this.footstep(p, leg);
  }

  spawn(x: number, z: number, yaw: number) {
    this.pos.set(x, heightAt(x, z), z);
    this.legYaw = yaw; this.rig.yaw = yaw; this.rig.pitch = -0.06;
    this.vel.set(0, 0, 0); this.vy = 0;
    this.armor = this.maxArmor; this.heat = 0; this.fuel = this.maxFuel;
    this.alive = true; this.invulnerable = false; this.shutdown = 0; this.dashCd = 0; this.dashT = 0; this.ventCd = 0;
    this.missileCd = 0; this.laserCd = 0; this.laserT = 0; this.overdriveT = 0;
    this.slamCd = 0; this.slamming = false; this.strikeCharge = Math.max(this.strikeCharge, 35);
    this.body.endOneShot(0);
    this.body.restoreArmor();
    this.syncBody();
    this.body.placeFeet();
    this.rig.snap(this.pos, this.body.height);
  }

  /** Clean Emergency Revive: stands the mech back up from death anim, restores full armor + plates + Overdrive + 3.5s shield + EMP blast. */
  revive() {
    this.alive = true;
    this.controllable = true;
    this.invulnerable = true;
    this.armor = this.maxArmor;
    this.heat = 0; this.shutdown = 0; this.fuel = this.maxFuel;
    this.vel.set(0, 0, 0); this.vy = 0; this.grounded = true;
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.dashCd = 0; this.dashT = 0; this.ventCd = 0; this.shieldCd = 0; this.shieldT = 0;
    this.shieldMesh.visible = false;
    this.missileCd = 0; this.laserCd = 0; this.laserT = 0;
    this.body.endOneShot(0);
    this.body.restoreArmor();
    this.syncBody();
    this.body.placeFeet();
    this.rig.cinematic = null;
    this.rig.snap(this.pos, this.body.height);
    this.activateOverdrive(8);
    // EMP shockwave pushes & damages nearby enemies so player never gets insta-killed on revive
    this.g.fx.ring(this.pos, 58, 0.65, 0x7fe3ff);
    this.g.fx.flash(this.pos.clone().setY(this.pos.y + 4), 400, 0.35, 0x7fe3ff);
    this.g.audio.play('explosion', { volume: 1.0, rate: 0.75 });
    for (const t of this.g.targets) {
      if (t.alive && t.team === 'enemy' && t.center(v1).distanceTo(this.pos) < 42) {
        t.damage(260, this.pos);
      }
    }
    later(() => { if (this.alive) this.invulnerable = false; }, 3500);
  }

  startAudio() {
    this.engine ??= this.g.audio.loop('engine_loop', 0.18);
    this.jet ??= this.g.audio.loop('jumpjet_loop', 0);
  }

  center(out: THREE.Vector3) { return out.copy(this.pos).setY(this.pos.y + this.body.height * 0.6); }

  damage(amount: number, at: THREE.Vector3) {
    if (!this.alive || this.invulnerable) return;
    // Active Directional Aegis Shield (F): absorbs 90% damage, cools reactor & shaves Dash CD!
    if (this.shieldT > 0) {
      const reduced = amount * 0.10;
      this.armor = Math.max(1, this.armor - reduced);
      this.heat = Math.max(0, this.heat - 8);
      this.dashCd = Math.max(0, this.dashCd - 0.45);
      this.shieldMat.uniforms.uFlash.value = 1.0;
      this.g.fx.electricArc(at.clone().lerp(this.center(v1), 0.35), 8);
      this.g.audio.play('ui_beep', { volume: 0.55, rate: 1.75, minGap: 0.08 });
      this.onShieldBlock?.();
      return;
    }
    // Brief glancing mitigation while thruster-dashing
    const finalAmt = this.dashT > 0 ? amount * 0.35 : amount;
    this.armor -= finalAmt;
    this.g.stats.damageTaken += finalAmt;
    this.body.flash(Math.min(0.6, finalAmt / 60));
    this.body.recordImpact(at, Math.max(0, this.armor) / this.maxArmor, this.g.fx);
    this.g.fx.shake = Math.min(1.0, this.g.fx.shake + finalAmt / 140);
    this.g.renderer.pulseChroma(finalAmt / 90);
    this.g.audio.play('hit_metal', { pos: at, volume: 0.75, rate: 0.7, minGap: 0.05 });
    const hitYaw = Math.atan2(at.x - this.pos.x, at.z - this.pos.z);
    const rel = wrap(this.rig.yaw - hitYaw);
    this.onDamaged?.(finalAmt, rel);
    if (this.armor <= 0) { this.armor = 0; this.die(); }
  }

  heal(amount: number) {
    if (!this.alive) return;
    this.armor = Math.min(this.maxArmor, this.armor + amount);
    this.body.syncHealth(this.armor / this.maxArmor);
  }

  activateOverdrive(sec = 8) {
    this.overdriveT = Math.max(this.overdriveT, sec);
    this.heat = 0; this.shutdown = 0;
    this.fuel = this.maxFuel;
    this.missileCd = 0; this.laserCd = 0; this.dashCd = 0;
    this.g.fx.ring(this.pos, 24, 0.5, 0x7fe3ff);
    this.g.audio.play('ui_beep', { volume: 0.7, rate: 1.8 });
    this.g.hud.warn('OVERDRIVE ACTIVE — ZERO HEAT & MAX JETS', 2.0);
  }

  addStrikeCharge(amt: number) {
    const prev = this.strikeCharge;
    this.strikeCharge = Math.min(100, this.strikeCharge + amt);
    if (prev < 100 && this.strikeCharge >= 100) {
      this.g.audio.play('ui_beep', { volume: 0.75, rate: 1.65 });
      this.g.hud.warn('LONG NIGHT AIR-STRIKE [G] READY!', 1.8);
    }
  }

  onEnemyKill(isBoss = false) {
    this.addStrikeCharge(isBoss ? 45 : 18);
    if (this.g.mods.killCooldown) {
      this.missileCd = Math.max(0, this.missileCd - 1.2);
      this.laserCd = Math.max(0, this.laserCd - 1.0);
      this.dashCd = Math.max(0, this.dashCd - 0.5);
    }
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

  private footstep(p: THREE.Vector3, leg = 0) {
    const camD = this.rig.cam.position.distanceTo(p);
    const run = THREE.MathUtils.clamp(Math.hypot(this.vel.x, this.vel.z) / PLAYER.runSpeed, 0, 1.2);
    const k = 0.7 + run * 0.6;
    const isDamagedFoot = (leg === 0 && this.body.rig.damagedLeg === 'L') || (leg === 1 && this.body.rig.damagedLeg === 'R');
    if (isDamagedFoot) this.g.fx.electricArc(p.clone().setY(p.y + 1.4), 6);
    this.g.audio.play('step', { pos: p, volume: 0.8 + run * 0.4, rate: 0.95 - run * 0.1, range: 70 });
    this.g.audio.play('servo', { pos: p, volume: 0.22 + run * 0.15, rate: 0.8 + Math.random() * 0.25, range: 40, minGap: 0.2 });
    this.g.fx.shake = Math.min(1, this.g.fx.shake + (this.rig.cockpit ? 0.2 : 0.1) * k * Math.max(0.2, 1 - camD / 80));
    this.rig.stepDip = (this.rig.cockpit ? 0.32 : 0.16) * k;
    const gy = heightAt(p.x, p.z);
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      this.g.fx.dust.spawn({ pos: new THREE.Vector3(p.x, gy + 0.3, p.z), vel: new THREE.Vector3(Math.cos(a) * 5 * k, 0.6 + Math.random(), Math.sin(a) * 5 * k), life: 1.4 + run, size: 1.6, sizeEnd: 5.5 * k, color: 0x7a6852, colorEnd: 0x9a8a74, alpha: 0.55, alphaEnd: 0, drag: 2.4, fadeIn: 0.04 });
    }
    for (let i = 0; i < 3 + run * 3; i++) this.g.fx.sparks.spawn({ pos: new THREE.Vector3(p.x, gy + 0.4, p.z), vel: new THREE.Vector3((Math.random() - 0.5) * 6, 3 + Math.random() * 4, (Math.random() - 0.5) * 6), life: 0.6, size: 0.14, color: 0x5a4a3a, alpha: 1, alphaEnd: 0, gravity: 20, stretch: 0.02 });
    this.g.fx.decal(new THREE.Vector3(p.x, gy, p.z), 2.2);
    this.g.audio.stepThump();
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

  private triggerDash(dir: THREE.Vector3) {
    this.dashCd = PLAYER.dashCd;
    this.dashT = PLAYER.dashDur;
    this.dashDir.copy(dir).setY(0).normalize();
    if (this.overdriveT <= 0) this.fuel = Math.max(0, this.fuel - PLAYER.dashFuel);
    this.vel.copy(this.dashDir).multiplyScalar(PLAYER.dashSpeed);
    this.rig.fovKick = Math.max(this.rig.fovKick, 10);
    this.g.fx.shake = Math.min(1, this.g.fx.shake + 0.25);
    this.g.fx.ring(this.pos, 18, 0.35, 0x7fe3ff);
    this.g.audio.play('servo', { volume: 0.9, rate: 1.5 });
    this.g.audio.play('missile', { volume: 0.45, rate: 1.35 });
    const back = this.body.boneWorld('Spine02', vTmp);
    for (let i = 0; i < 14; i++) {
      this.g.fx.sparks.spawn({
        pos: back.clone(), vel: this.dashDir.clone().multiplyScalar(-26 - Math.random() * 14).add(new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9)),
        life: 0.35, size: 0.22, color: 0x9ce8ff, colorEnd: 0x3080ff, alpha: 2.2, alphaEnd: 0, stretch: 0.06,
      });
    }
  }

  private triggerCoolantVent() {
    this.ventCd = PLAYER.ventCd;
    this.heat = Math.max(0, this.heat - 58);
    this.shutdown = 0;
    this.g.audio.play('servo', { volume: 0.95, rate: 1.25 });
    const p = this.body.boneWorld('Spine02', vTmp);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.g.fx.smoke.spawn({
        pos: p.clone(), vel: new THREE.Vector3(Math.cos(a) * 14, 3 + Math.random() * 4, Math.sin(a) * 14),
        life: 1.1, size: 1.5, sizeEnd: 5.5, color: 0xdff6ff, colorEnd: 0x9aa4aa, alpha: 0.55, alphaEnd: 0, drag: 2.2, fadeIn: 0.04,
      });
    }
    this.g.hud.warn('COOLANT PURGE — REACTOR COOLED', 1.2);
  }

  update(dt: number) {
    const g = this.g, inp = g.input, rig = this.rig;
    const canAct = this.controllable && this.alive && this.shutdown <= 0;
    if (this.controllable) rig.rotate(inp.mouseDX, inp.mouseDY);
    if (inp.hit('KeyV')) { rig.cockpit = !rig.cockpit; g.hud.setCockpit(rig.cockpit); }

    if (this.overdriveT > 0) {
      this.overdriveT = Math.max(0, this.overdriveT - dt);
      this.fuel = this.maxFuel;
    }

    // --- movement
    const fwd = v1.set(Math.sin(rig.yaw), 0, Math.cos(rig.yaw));
    const right = v2.set(fwd.z, 0, -fwd.x);
    const wish = v3.set(0, 0, 0);
    if (canAct) {
      if (inp.down('KeyW') || inp.down('ArrowUp')) wish.add(fwd);
      if (inp.down('KeyS') || inp.down('ArrowDown')) wish.sub(fwd);
      if (inp.down('KeyD') || inp.down('ArrowRight')) wish.sub(right);
      if (inp.down('KeyA') || inp.down('ArrowLeft')) wish.add(right);
      if (Math.abs(inp.moveY) > 0.08) wish.addScaledVector(fwd, inp.moveY);
      if (Math.abs(inp.moveX) > 0.08) wish.addScaledVector(right, -inp.moveX);
    }

    // --- Thruster Boost Dash (Q), Coolant Vent (R), & Active Aegis Shield (F)
    this.dashCd = Math.max(0, this.dashCd - dt);
    this.ventCd = Math.max(0, this.ventCd - dt);
    this.shieldCd = Math.max(0, this.shieldCd - dt);
    if (canAct && inp.hit('KeyQ') && this.dashCd <= 0 && (this.fuel >= PLAYER.dashFuel || this.overdriveT > 0)) {
      this.triggerDash(wish.lengthSq() > 0.01 ? wish : fwd);
    }
    if (this.controllable && this.alive && inp.hit('KeyR') && this.ventCd <= 0 && this.heat > 18) {
      this.triggerCoolantVent();
    }
    this.slamCd = Math.max(0, this.slamCd - dt);
    if (canAct && inp.hit('KeyG') && this.strikeCharge >= 100) {
      this.strikeCharge = 0;
      this.onAirStrike?.(this.aimPoint.clone());
    }
    if (canAct && inp.hit('KeyF') && this.shieldCd <= 0 && this.shieldT <= 0) {
      this.shieldT = 1.65;
      this.shieldCd = 9.5;
      this.shieldMat.uniforms.uFlash.value = 0.8;
      this.g.audio.play('servo', { volume: 0.85, rate: 1.65 });
      this.g.fx.ring(this.pos, 16, 0.35, 0x7fe3ff);
    }
    if (this.shieldT > 0) {
      this.shieldT = Math.max(0, this.shieldT - dt);
      this.shieldMesh.visible = true;
      this.shieldMesh.position.set(this.pos.x, this.pos.y + this.body.height * 0.58, this.pos.z);
      this.shieldMesh.rotation.y = this.rig.yaw;
      this.shieldMat.uniforms.uTime.value = performance.now() * 0.001;
      this.shieldMat.uniforms.uFlash.value = Math.max(0, this.shieldMat.uniforms.uFlash.value - dt * 4.5);
    } else {
      this.shieldMesh.visible = false;
    }

    const sprint = canAct && (inp.down('ShiftLeft') || inp.down('ShiftRight') || inp.touchSprint) && (this.heat < 88 || this.overdriveT > 0);
    // Out-of-combat traversal boost: brisk sprint with zero heat buildup when moving between sectors!
    const inCombat = this.g.targets.length > 1 && this.g.targets.some((t) => t !== this && t.alive && t.team === 'enemy');
    const maxSpeed = (sprint ? (inCombat ? PLAYER.runSpeed : PLAYER.runSpeed * 1.22) : PLAYER.walkSpeed) * (this.shutdown > 0 ? 0.25 : 1);

    if (this.dashT > 0) {
      this.dashT = Math.max(0, this.dashT - dt);
      this.vel.copy(this.dashDir).multiplyScalar(PLAYER.dashSpeed * (0.45 + 0.55 * (this.dashT / PLAYER.dashDur)));
      if (Math.random() < dt * 45) {
        const b = this.body.boneWorld('Spine02', vTmp);
        g.fx.glow.spawn({ pos: b.clone(), life: 0.07, size: 3.4, color: 0x7fe3ff, alpha: 1.5, alphaEnd: 0 });
      }
    } else {
      if (wish.lengthSq() > 0) {
        wish.normalize();
        const targetYaw = Math.atan2(wish.x, wish.z);
        const diff = wrap(targetYaw - this.legYaw);
        this.legYaw = wrap(this.legYaw + THREE.MathUtils.clamp(diff, -PLAYER.legTurnRate * dt, PLAYER.legTurnRate * dt));
        const align = Math.max(0.6, Math.cos(diff));
        wish.multiplyScalar(maxSpeed * align);
      }
      const accel = this.grounded ? PLAYER.accel : PLAYER.accel * 0.35;
      this.vel.x += (wish.x - this.vel.x) * Math.min(1, accel * dt * 0.65);
      this.vel.z += (wish.z - this.vel.z) * Math.min(1, accel * dt * 0.65);
      if (sprint && wish.lengthSq() > 0 && this.overdriveT <= 0 && inCombat) this.heat += 1.6 * dt;
    }

    const spd = Math.hypot(this.vel.x, this.vel.z);
    if (sprint && spd > PLAYER.walkSpeed) {
      this.rig.fovKick = Math.max(this.rig.fovKick, 6 * Math.min(1, (spd - PLAYER.walkSpeed) / 5));
      if (Math.random() < dt * 20) {
        const b = this.body.boneWorld('Spine02', vTmp).clone(); b.y += 0.5;
        this.g.fx.smoke.spawn({ pos: b, vel: this.vel.clone().multiplyScalar(-0.2).setY(1.5), life: 1.1, size: 1.2, sizeEnd: 3.8, color: 0x8a8278, alpha: 0.25, alphaEnd: 0, drag: 1.5, fadeIn: 0.05 });
      }
    }

    // --- jump jets & Kinetic Ground Slam (press C while airborne!)
    const altNow = this.pos.y - heightAt(this.pos.x, this.pos.z);
    if (canAct && !this.grounded && !this.slamming && this.slamCd <= 0 && altNow > 3.2 && inp.hit('KeyC')) {
      this.slamming = true;
      this.slamCd = 5.5;
      this.vy = -58;
      this.g.audio.play('missile', { volume: 0.85, rate: 0.75 });
      this.g.fx.ring(this.pos, 18, 0.3, 0x7fe3ff);
    }
    const jetting = canAct && !this.slamming && inp.down('Space') && (this.fuel > 0 || this.overdriveT > 0);
    if (jetting) {
      this.vy += PLAYER.jetForce * dt;
      if (this.overdriveT <= 0) {
        this.fuel = Math.max(0, this.fuel - 30 * dt);
        this.heat += 8 * dt;
      }
      this.grounded = false;
      this.jetBlast(dt);
    } else if (this.grounded) {
      this.fuel = Math.min(this.maxFuel, this.fuel + 22 * dt);
    }
    if (this.slamming) {
      this.vy = Math.min(this.vy, -58);
      this.g.fx.glow.spawn({ pos: this.pos.clone().add(new THREE.Vector3(0, 2, 0)), life: 0.08, size: 4.5, color: 0x7fe3ff, alpha: 1.8, alphaEnd: 0 });
    }
    this.jet?.set(jetting || this.dashT > 0 || this.slamming ? 0.55 : 0, this.slamming ? 1.55 : this.dashT > 0 ? 1.3 : 1);
    this.vy -= PLAYER.gravity * dt;
    this.vy = Math.min(this.vy, 15);

    if (rig.cinematic && !this.controllable) { this.vy = 0; this.vel.set(0, 0, 0); }
    else { this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt; this.pos.y += this.vy * dt; }
    g.level.resolve(this.pos, 4, this.body.height);
    const maxR = WORLD.playRadius - 10;
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > maxR) { this.pos.x *= maxR / r; this.pos.z *= maxR / r; }
    const gh = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= gh && (!rig.cinematic || this.controllable)) {
      if (this.slamming) {
        this.slamming = false;
        this.pos.y = gh;
        this.body.rig.squash(0.85);
        this.g.fx.dropPodImpact(this.pos, 48, 0x7fe3ff);
        this.g.audio.play('explosion', { pos: this.pos, volume: 1.35, rate: 0.65, range: 260 });
        this.g.fx.shake = Math.min(1.0, this.g.fx.shake + 0.72);
        this.g.hitstop = 0.04;
        // Heavy 24m Kinetic Shockwave Slam (crushes nearby enemies & builds huge Boss Stagger!)
        for (const t of this.g.targets) {
          if (!t.alive || t.team !== 'enemy') continue;
          const d = t.center(v1).distanceTo(this.pos);
          if (d < 24 + t.radius) {
            const falloff = 1 - Math.min(0.6, d / (24 + t.radius));
            const dmg = Math.round(260 * falloff);
            t.damage(dmg, this.pos, false, 2.4);
            this.g.onDamageNumber?.(t, t.center(v1).clone(), dmg, 'stagger');
          }
        }
      } else if (!this.grounded && this.vy < -8) this.land(-this.vy);
      this.pos.y = gh; this.vy = 0; this.grounded = true;
    } else if (this.pos.y > gh + 0.3) this.grounded = false;
    else this.grounded = true;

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
    this.body.setJetting(jetting || this.dashT > 0);
    this.body.setHeatGlow(this.heat);
    this.body.update(dt);
    this.engine?.set(0.14 + speed / PLAYER.runSpeed * 0.16, 0.85 + speed / PLAYER.runSpeed * 0.35);

    // --- pure manual aiming (100% faithful to crosshair, zero magnetic auto-aim pull!)
    rig.crosshairRay(vOrigin, vDir);
    const rayStart = vTmp.copy(vOrigin).addScaledVector(vDir, this.body.height * 1.9);
    const hit = this.proj.raycast(rayStart, vDir, 700, 'player');
    if (hit) this.aimPoint.copy(hit.point);
    else this.aimPoint.copy(rayStart).addScaledVector(vDir, 700);
    // Crosshair turns red purely as visual feedback when manual reticle is directly over a hostile
    this.aimAssist = !!hit?.target;
    const ad = v1.copy(this.aimPoint).sub(this.body.boneWorld('Spine02', v2));
    this.body.rig.aimYaw = wrap(Math.atan2(ad.x, ad.z) - (this.legYaw + this.body.torsoYaw));
    this.body.rig.aimPitch = this.controllable ? Math.atan2(ad.y, Math.hypot(ad.x, ad.z)) : 0;
    this.updateLock(rayStart, vDir, dt);

    // --- weapon switching (1 = AC/20 Autocannon, 2 = HV Rail-Rifle, 3 = M-6 Flak Scatter)
    if (canAct) {
      if (inp.hit('Digit1') && this.primaryWeapon !== 'autocannon') this.setPrimaryWeapon('autocannon');
      else if (inp.hit('Digit2') && this.primaryWeapon !== 'railrifle') this.setPrimaryWeapon('railrifle');
      else if (inp.hit('Digit3') && this.primaryWeapon !== 'flak') this.setPrimaryWeapon('flak');
    }

    // --- weapons & heat
    this.cannonT -= dt; this.missileCd = Math.max(0, this.missileCd - dt); this.laserCd = Math.max(0, this.laserCd - dt);
    if (canAct && inp.lmb && this.cannonT <= 0) this.fireCannon();
    if (canAct && inp.rmbPressed && this.missileCd <= 0) this.fireMissiles();
    if (canAct && inp.hit('KeyE') && this.laserCd <= 0) {
      this.laserT = WEAPONS.laser.duration;
      this.laserPulseAcc = 0;
      this.laserCd = WEAPONS.laser.cooldown;
      if (this.overdriveT <= 0) this.heat += WEAPONS.laser.heat;
      g.audio.play('laser', { volume: 0.9 });
    }
    if (this.laserT > 0) {
      this.laserT -= dt;
      this.laserPulseAcc += dt;
      const countAcc = this.laserPulseAcc >= 0.12;
      if (countAcc) this.laserPulseAcc = 0;
      const from = this.muzzle('laser', new THREE.Vector3());
      const ldir = this.aimPoint.clone().sub(from).normalize();
      const dmgMul = g.mods.laserDmg * (this.overcharged ? 1.25 : 1);
      const lr = this.proj.beam(from, ldir, WEAPONS.laser.range, WEAPONS.laser.dps * dmgMul * dt, 'player', this.overcharged ? 0xff7a1c : 0xff3a1c, 0.88, 0.05, 'player-laser', countAcc);
      if (lr.hit) g.fx.laserHit(lr.end, lr.hit.normal, dt, !!lr.hit.target?.metal);
      g.fx.glow.spawn({ pos: from, life: 0.05, size: 3.2 + Math.random() * 1.6, color: 0xff6a40, alpha: 1.8, alphaEnd: 0 });
      g.fx.glow.spawn({ pos: from, life: 0.04, size: 1.2, color: 0xffffff, alpha: 2.2, alphaEnd: 0 });
      this.body.rig.kick(1, 0.35);
      g.fx.shake = Math.max(g.fx.shake, 0.14);
    }
    const coolMul = g.mods.cooling * (this.shutdown > 0 ? 2.4 : 1);
    this.heat = Math.max(0, this.heat - WEAPONS.heatDissipation * coolMul * dt);
    if (this.heat > 65 && this.alive) {
      this.steamT -= dt;
      if (this.steamT <= 0) {
        this.steamT = this.heat > 85 ? 0.08 : 0.18;
        const p = this.body.boneWorld('Spine02', new THREE.Vector3()); p.y += 1.2;
        g.fx.steamVent(p);
      }
    }
    if (this.heat >= 100 && this.shutdown <= 0 && this.overdriveT <= 0) {
      this.shutdown = WEAPONS.overheatShutdown / Math.sqrt(g.mods.cooling);
      this.laserT = 0;
      g.hud.warn('REACTOR OVERHEAT — PRESS R TO VENT', this.shutdown);
      g.audio.play('servo', { volume: 1, rate: 0.6 });
    }
    if (this.shutdown > 0) this.shutdown = Math.max(0, this.shutdown - dt);
  }

  private land(impact: number) {
    const g = this.g;
    const k = Math.min(1.5, impact / 14);
    this.body.rig.squash(k);
    g.fx.shake = Math.min(1.5, g.fx.shake + 0.5 * k);
    g.fx.ring(this.pos, 26 * k, 0.5);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      g.fx.dust.spawn({ pos: this.pos.clone().setY(this.pos.y + 0.5), vel: new THREE.Vector3(Math.cos(a) * 16 * k, 1, Math.sin(a) * 16 * k), life: 1.8, size: 3, sizeEnd: 10, color: 0x7d6a54, alpha: 0.6, alphaEnd: 0, drag: 2.2, fadeIn: 0.05 });
    }
    g.audio.play('step', { volume: 1.2, rate: 0.75 });
    g.audio.play('explosion', { volume: 0.25 * k, rate: 0.6 });
  }

  private blastT = 0;
  private jetBlast(dt: number) {
    const g = this.g, h = this.body.height;
    for (const s of ['L_Foot', 'R_Foot']) {
      const p = this.body.boneWorld(s, new THREE.Vector3());
      g.fx.glow.spawn({ pos: p.clone().setY(p.y - h * 0.07), life: 0.05, size: 3.2 + Math.random(), color: 0x7fb8ff, alpha: 1.4, alphaEnd: 0 });
      p.y -= h * 0.25;
      if (Math.random() < dt * 28) g.fx.smoke.spawn({ pos: p, vel: new THREE.Vector3((Math.random() - 0.5) * 3, -9, (Math.random() - 0.5) * 3).addScaledVector(this.vel, 0.3), life: 1.3, size: 1.6, sizeEnd: 5.5, color: 0x6e665e, alpha: 0.35, alphaEnd: 0, drag: 1.6, fadeIn: 0.06 });
      if (Math.random() < dt * 36) g.fx.sparks.spawn({ pos: p, vel: new THREE.Vector3((Math.random() - 0.5) * 8, -20 - Math.random() * 12, (Math.random() - 0.5) * 8), life: 0.35, size: 0.12, color: 0xffd8a0, colorEnd: 0xff5010, alpha: 2, alphaEnd: 0, gravity: 10, stretch: 0.05, drag: 0.5 });
    }
    const gh = heightAt(this.pos.x, this.pos.z), alt = this.pos.y - gh;
    if (alt < 16) {
      const k = 1 - alt / 16;
      for (let i = 0; i < 3; i++) {
        if (Math.random() > k * dt * 36) continue;
        const a = Math.random() * Math.PI * 2;
        const gp = new THREE.Vector3(this.pos.x + Math.cos(a) * 2, gh + 0.4, this.pos.z + Math.sin(a) * 2);
        g.fx.dust.spawn({ pos: gp, vel: new THREE.Vector3(Math.cos(a) * 22 * k, 1.5, Math.sin(a) * 22 * k), life: 1.3, size: 2, sizeEnd: 8, color: 0x7d6a54, alpha: 0.45 * k, alphaEnd: 0, drag: 2.4, fadeIn: 0.04 });
      }
      this.blastT -= dt;
      if (this.blastT <= 0) { g.fx.flash(new THREE.Vector3(this.pos.x, gh + 1.5, this.pos.z), 90 * k, 0.12, 0x9fd0ff); this.blastT = 0.09; }
    }
  }

  setPrimaryWeapon(w: PrimaryWeaponId, silent = false) {
    this.primaryWeapon = w;
    this.cannonT = Math.min(this.cannonT, 0.15);
    this.onWeaponChange?.(w);
    if (!silent) this.g.audio.play('ui_beep', { volume: 0.45, rate: w === 'railrifle' ? 1.5 : w === 'flak' ? 0.95 : 1.2 });
  }

  private fireCannon() {
    const g = this.g, w = WEAPONS.cannon;
    const from = this.muzzle('cannon', new THREE.Vector3());
    this.cannonSide ^= 1;
    const baseDir = this.aimPoint.clone().sub(from).normalize();
    const oc = this.overcharged ? 1.25 : 1;

    if (this.primaryWeapon === 'railrifle') {
      // HV Rail-Rifle: instant hypersonic hitscan slug, deadly weakpoint crits & 2.2x boss stagger!
      this.cannonT = 0.72 / g.mods.cannonRate;
      const dmg = 112 * g.mods.cannonDmg * oc;
      const rr = this.proj.beam(from.clone().addScaledVector(baseDir, 1.4), baseDir, 540, dmg, 'player', this.overcharged ? 0xffaa44 : 0x8be8ff, 0.44, 0.18, undefined, true, 2.2);
      if (rr.hit?.target && rr.hit.target.critY && rr.hit.point.y >= rr.hit.target.critY()) g.fx.critBurst(rr.hit.point);
      g.fx.muzzle(from.clone().addScaledVector(baseDir, 1.3), baseDir, 1.55, 0x8be8ff);
      this.body.rig.kick(0, 1.15);
      g.audio.play('laser', { volume: 0.7, rate: 1.55 });
      g.audio.play('cannon', { volume: 0.48, rate: 0.72 });
      g.fx.shake = Math.max(g.fx.shake, this.rig.cockpit ? 0.34 : 0.22);
      this.rig.fovKick = Math.min(this.rig.fovKick + 1.4, 4);
      if (this.overdriveT <= 0) this.heat += 11.5;
      return;
    }

    if (this.primaryWeapon === 'flak') {
      // M-6 Flak Scatter: 6 heavy shrapnel slugs with crisp spread for drone swarms & close brawling
      this.cannonT = 0.56 / g.mods.cannonRate;
      const pelletDmg = 21 * g.mods.cannonDmg * oc;
      for (let i = 0; i < 6; i++) {
        const dir = baseDir.clone();
        dir.x += (Math.random() - 0.5) * 0.075;
        dir.y += (Math.random() - 0.5) * 0.055;
        dir.z += (Math.random() - 0.5) * 0.075;
        dir.normalize();
        this.proj.shell(from.clone().addScaledVector(dir, 1.5), dir.multiplyScalar(225), pelletDmg, 'player', this.overcharged ? 0xff8030 : 0xffbe55, 0.34, 1.15);
      }
      g.fx.muzzle(from.clone().addScaledVector(baseDir, 1.3), baseDir, 1.65, 0xffaa44);
      this.ejectCasing(from, baseDir, 3);
      this.body.rig.kick(0, 1.05);
      g.audio.play('cannon', { volume: 0.72, rate: 0.82 });
      g.fx.shake = Math.max(g.fx.shake, this.rig.cockpit ? 0.3 : 0.19);
      this.rig.fovKick = Math.min(this.rig.fovKick + 1.1, 3.2);
      if (this.overdriveT <= 0) this.heat += 8.5;
      g.stats.shots++;
      return;
    }

    // Default: AC/20 Autocannon
    this.cannonT = 1 / (w.rate * g.mods.cannonRate);
    const dir = baseDir;
    dir.x += (Math.random() - 0.5) * w.spread * 2; dir.y += (Math.random() - 0.5) * w.spread * 2; dir.z += (Math.random() - 0.5) * w.spread * 2;
    dir.normalize();
    const dmg = w.damage * g.mods.cannonDmg * oc;
    this.proj.shell(from.clone().addScaledVector(dir, 1.5), dir.clone().multiplyScalar(w.speed), dmg, 'player', this.overcharged ? 0xff9f45 : 0xffd27a);
    g.fx.muzzle(from.clone().addScaledVector(dir, 1.2), dir, 1.2);
    this.ejectCasing(from, dir, 1);
    this.body.rig.kick(0, 0.7);
    g.audio.play('cannon', { volume: 0.55 });
    g.fx.shake = Math.max(g.fx.shake, this.rig.cockpit ? 0.2 : 0.12);
    this.rig.fovKick = Math.min(this.rig.fovKick + 0.4, 2);
    if (this.overdriveT <= 0) this.heat += w.heat;
    g.stats.shots++;
  }

  /** Ejects metallic brass shell casings rightward from the AC/20 or Flak breech for tactile mechanical juice. */
  private ejectCasing(from: THREE.Vector3, dir: THREE.Vector3, count = 1) {
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    for (let i = 0; i < count; i++) {
      this.g.fx.sparks.spawn({
        pos: from.clone().addScaledVector(dir, -1.0).addScaledVector(right, 0.5),
        vel: right.clone().multiplyScalar(6 + Math.random() * 5).add(new THREE.Vector3(0, 4 + Math.random() * 3, 0)).addScaledVector(this.vel, 0.5),
        life: 0.55, size: 0.16, color: 0xffe08a, colorEnd: 0xa87a28, alpha: 1.5, alphaEnd: 0, gravity: 24, stretch: 0.025,
      });
    }
  }

  private fireMissiles() {
    const g = this.g, w = WEAPONS.missile;
    this.missileCd = w.cooldown * g.mods.missileCd;
    if (this.overdriveT <= 0) this.heat += w.heat;
    const target = this.lockProgress >= 1 ? this.lockTarget ?? undefined : undefined;
    const count = w.count + g.mods.missileCount;
    const dmg = w.damage * (this.overcharged ? 1.25 : 1);
    for (let i = 0; i < count; i++) {
      later(() => {
        if (!this.alive) return;
        const from = this.muzzle(i % 2 ? 'missileL' : 'missileR', new THREE.Vector3());
        const fwd = this.aimPoint.clone().sub(from).normalize();
        const dir = fwd.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.65, 0.6 + Math.random() * 0.35, (Math.random() - 0.5) * 0.65)).normalize();
        const aim = this.aimPoint.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 6));
        this.proj.missile(from, dir, dmg, 'player', target, aim, w.speed, w.turn);
        g.fx.muzzle(from, dir, 0.8, 0xffe0a0);
        g.audio.play('missile', { volume: 0.5, minGap: 0.03 });
        g.stats.shots++;
      }, i * 65);
    }
    g.fx.shake = Math.max(g.fx.shake, 0.3);
  }

  private updateLock(origin: THREE.Vector3, dir: THREE.Vector3, dt: number) {
    let best: Damageable | null = null, bestA = THREE.MathUtils.degToRad(9.5);
    for (const t of this.g.targets) {
      if (!t.alive || t.team === 'player') continue;
      const c = t.center(v1);
      const d = v2.copy(c).sub(origin);
      const dist = d.length();
      if (dist > 440) continue;
      const a = d.normalize().angleTo(dir);
      if (a < bestA) { bestA = a; best = t; }
    }
    if (best !== this.lockTarget) { this.lockTarget = best; this.lockProgress = 0; }
    if (best) {
      const before = this.lockProgress;
      this.lockProgress = Math.min(1, this.lockProgress + (dt / 0.65) * this.g.mods.lockSpeed);
      if (before < 1 && this.lockProgress >= 1) this.g.audio.play('ui_beep', { volume: 0.4, rate: 1.6 });
    }
  }
}
