import * as THREE from 'three';
import { heightAt } from '../world/terrain';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const _qRoot = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qBoneWorld = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _axis = new THREE.Vector3();

/** Forward angle of a root-space vector in the sagittal (Y/Z) plane: 0 = straight down, + = forward. */
const sagAngle = (v: THREE.Vector3) => Math.atan2(v.z, -v.y);

interface Leg {
  side: 'L' | 'R'; thigh: THREE.Bone; calf: THREE.Bone; foot: THREE.Bone; sole: number;
  L1: number; L2: number; b1: number; b2: number; rest: THREE.Vector3;
  plant: THREE.Vector3; from: THREE.Vector3; to: THREE.Vector3; swing: number; swingDur: number; planted: boolean; lift: number;
}

/** Rotate `bone` around an axis defined in `root` space, without introducing unwanted twist. */
function rotateInRootSpace(root: THREE.Object3D, bone: THREE.Bone | undefined, rootAxis: THREE.Vector3, angle: number) {
  if (!bone || Math.abs(angle) < 1e-5 || !bone.parent) return;
  root.getWorldQuaternion(_qRoot);
  _axis.copy(rootAxis).applyQuaternion(_qRoot).normalize();
  _qDelta.setFromAxisAngle(_axis, angle);
  bone.getWorldQuaternion(_qBoneWorld);
  _qBoneWorld.premultiply(_qDelta);
  bone.parent.getWorldQuaternion(_qParentInv).invert();
  bone.quaternion.copy(_qParentInv.multiply(_qBoneWorld));
  bone.updateMatrixWorld(true);
}

/**
 * Pure mechanical MechWarrior animator driven from the clean bind pose.
 * Uses single-axis hinge rotations in root space so legs never twist or splay
 * and weapon arms lock into a solid forward combat stance.
 */
export class MechRig {
  private bindQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private bindPos = new Map<THREE.Bone, THREE.Vector3>();
  private allBones: THREE.Bone[] = [];
  private baseY: number;
  private walkBlend = 0;
  private airBlend = 0;
  private idleT = Math.random() * 10;
  private landSquash = 0;
  private recoil = [0, 0]; // 0 = right arm (cannon), 1 = left arm (laser)
  enabled = true;
  private soles: { foot: THREE.Bone; off: number }[] = [];
  private combat = 0;
  aimPitch = 0;
  /** Horizontal angle from the torso's facing to the aim point (root space), used to swing the weapon arms. */
  aimYaw = 0;
  onStep?: (pos: THREE.Vector3, leg: number) => void;

  constructor(
    private root: THREE.Object3D,
    private tilt: THREE.Object3D,
    private bone: (n: string) => THREE.Bone | undefined,
    private height: number,
  ) {
    this.baseY = tilt.position.y;
    // Distance from each foot bone down to the sole of the mesh (bind pose), used to pin feet to the terrain.
    root.updateMatrixWorld(true);
    const minY = new THREE.Box3().setFromObject(tilt).min.y;
    for (const s of ['L', 'R']) {
      const f = bone(`${s}_Foot`);
      if (f) this.soles.push({ foot: f, off: f.getWorldPosition(new THREE.Vector3()).y - minY });
    }
    root.traverse((o) => {
      const b = o as THREE.Bone;
      if (b.isBone) {
        this.allBones.push(b);
        this.bindQuats.set(b, b.quaternion.clone());
        this.bindPos.set(b, b.position.clone());
      }
    });
    this.initLegs();
  }

  // ---------------------------------------------------------------- planted-foot gait
  private legs: Leg[] = [];
  private gaitPhase = 0;
  private pelvisAdj = 0;
  private settleT = 0;
  private _v = new THREE.Vector3();
  private _w = new THREE.Vector3();

  private initLegs() {
    this.root.updateMatrixWorld(true);
    for (const side of ['L', 'R'] as const) {
      const thigh = this.bone(`${side}_Thigh`), calf = this.bone(`${side}_Calf`), foot = this.bone(`${side}_Foot`);
      if (!thigh || !calf || !foot) { this.legs = []; return; }
      const H = this.toRoot(thigh), K = this.toRoot(calf), F = this.toRoot(foot);
      const sole = this.soles.find((s) => s.foot === foot)?.off ?? 0;
      this.legs.push({
        side, thigh, calf, foot, sole,
        // sagittal (Y/Z) projections: hinge rotations about X keep the lateral offsets of a splayed leg constant
        L1: Math.hypot(K.y - H.y, K.z - H.z), L2: Math.hypot(F.y - K.y, F.z - K.z),
        b1: sagAngle(K.clone().sub(H)), b2: sagAngle(F.clone().sub(K)),
        rest: new THREE.Vector3(F.x, 0, F.z), // foot rest spot under the hip in root space
        plant: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(),
        swing: -1, swingDur: 0.5, planted: false, lift: 0,
      });
    }
  }

  private toRoot(o: THREE.Object3D) { return this.root.worldToLocal(o.getWorldPosition(new THREE.Vector3())); }

  /** World-space landing spot for a leg: its rest spot under the hip, pushed ahead along the velocity (Raibert). */
  private landing(leg: Leg, vel: THREE.Vector3, lead: number, out: THREE.Vector3) {
    out.copy(leg.rest).applyMatrix4(this.root.matrixWorld);
    out.x += vel.x * lead; out.z += vel.z * lead;
    out.y = heightAt(out.x, out.z);
    return out;
  }

  private startSwing(leg: Leg, dur: number) {
    leg.from.copy(leg.plant); leg.swing = 0; leg.swingDur = dur; leg.planted = false;
  }

  private solveLegs(dt: number, vel: THREE.Vector3, speed: number, speedFrac: number, grounded: boolean) {
    if (!this.legs.length) this.initLegs();
    if (this.legs.length !== 2) return;
    const h = this.height;
    const ab = this.airBlend;
    const moving = grounded && speed > 0.6;
    // heavier, longer strides when walking, quicker cadence and less ground time when running
    const cycleLen = h * (0.62 + 0.2 * speedFrac);
    const duty = THREE.MathUtils.lerp(0.62, 0.42, THREE.MathUtils.clamp(speedFrac, 0, 1));
    const cycleT = cycleLen / Math.max(speed, 0.1);
    if (!this.legs[0].planted && this.legs[0].swing < 0) {
      for (const leg of this.legs) { this.landing(leg, this._v.set(0, 0, 0), 0, leg.plant); leg.planted = true; }
    }
    if (moving) this.gaitPhase = (this.gaitPhase + dt / cycleT) % 1;
    this.legs.forEach((leg, i) => {
      if (ab > 0.5) { leg.swing = -1; leg.planted = false; return; }
      if (!leg.planted && leg.swing < 0) { this.landing(leg, this._v.set(0, 0, 0), 0, leg.plant); leg.planted = true; }
      if (moving) {
        const u = (this.gaitPhase + i * 0.5) % 1;
        if (u >= duty && leg.swing < 0) this.startSwing(leg, (1 - duty) * cycleT);
      }
    });
    // standing still or turning on the spot: a single corrective step when a foot drifts from its rest spot
    this.settleT -= dt;
    if (!moving && ab < 0.5 && this.settleT <= 0 && this.legs.every((l) => l.swing < 0)) {
      let worst: Leg | null = null, wd = h * 0.09;
      for (const leg of this.legs) {
        const d = this.landing(leg, this._v.set(0, 0, 0), 0, this._w).distanceTo(leg.plant);
        if (d > wd) { wd = d; worst = leg; }
      }
      if (worst) { this.startSwing(worst, 0.42); this.settleT = 0.5; }
    }

    // feet: planted in the world during stance, arcing to a predicted landing spot during swing
    const lead = duty * cycleT * 0.5;
    for (const leg of this.legs) {
      if (leg.swing >= 0) {
        leg.swing += dt / leg.swingDur;
        this.landing(leg, moving ? vel : this._v.set(0, 0, 0), moving ? lead + (1 - duty) * cycleT * 0.5 : 0, leg.to);
        const s = Math.min(1, leg.swing);
        const e = s * s * (3 - 2 * s);
        leg.plant.lerpVectors(leg.from, leg.to, e);
        leg.lift = Math.sin(Math.PI * s) * h * (0.06 + speedFrac * 0.05) * Math.min(1, leg.from.distanceTo(leg.to) / (h * 0.15) + 0.3);
        if (leg.swing >= 1) {
          leg.plant.copy(leg.to); leg.swing = -1; leg.planted = true; leg.lift = 0;
          this.onStep?.(leg.plant.clone(), leg.side === 'L' ? 0 : 1);
          this.landSquash = Math.max(this.landSquash, 0.3 * (0.6 + speedFrac * 0.6));
        }
      }
    }

    // lower the pelvis when a planted foot would be out of reach (wide stance, slopes)
    let need = 0;
    for (const leg of this.legs) {
      const H = this.toRoot(leg.thigh);
      const T = this.root.worldToLocal(this._v.copy(leg.plant)); T.y += leg.sole + leg.lift;
      const d = H.distanceTo(T); const reach = (leg.L1 + leg.L2) * 0.97;
      if (ab < 0.5 && d > reach) need = Math.max(need, d - reach);
    }
    this.pelvisAdj += (-need * 1.05 - this.pelvisAdj * 0.15) * Math.min(1, dt * 12);
    this.pelvisAdj = THREE.MathUtils.clamp(this.pelvisAdj, -h * 0.12, 0);

    for (const leg of this.legs) {
      const H = this.toRoot(leg.thigh);
      let T: THREE.Vector3;
      if (ab > 0.5) T = new THREE.Vector3(leg.rest.x, H.y - (leg.L1 + leg.L2) * 0.82, leg.rest.z + h * 0.04); // tucked in the air
      else { T = this.root.worldToLocal(this._v.copy(leg.plant)); T.y += leg.sole + leg.lift; }
      // sagittal-plane two-bone IK, knee forward
      const dz = T.z - H.z, dy = T.y - H.y;
      const d = THREE.MathUtils.clamp(Math.hypot(dz, dy), Math.abs(leg.L1 - leg.L2) + 1e-3, (leg.L1 + leg.L2) * 0.999);
      const phi = Math.atan2(dz, -dy);
      const gamma = Math.acos(THREE.MathUtils.clamp((leg.L1 * leg.L1 + d * d - leg.L2 * leg.L2) / (2 * leg.L1 * d), -1, 1));
      const th1 = phi + gamma;
      const kz = H.z + Math.sin(th1) * leg.L1, ky = H.y - Math.cos(th1) * leg.L1;
      const th2 = Math.atan2(T.z - kz, -(T.y - ky));
      // current (bind + body lean) segment angles, measured fresh each frame
      const K0 = this.toRoot(leg.calf), F0 = this.toRoot(leg.foot);
      const d1 = th1 - sagAngle(K0.clone().sub(H)), d2 = th2 - sagAngle(F0.clone().sub(K0));
      // root +X rotation swings a leg backward, so negate the forward angles
      rotateInRootSpace(this.root, leg.thigh, X, -d1);
      rotateInRootSpace(this.root, leg.calf, X, -(d2 - d1));
      const toe = leg.swing >= 0 ? Math.sin(Math.PI * Math.min(1, leg.swing)) * 0.35 : 0;
      rotateInRootSpace(this.root, leg.foot, X, d2 + toe);
    }
  }



  reset() {
    this.gaitPhase = 0;
    this.walkBlend = 0;
    this.landSquash = 0;
    this.pelvisAdj = 0;
    for (const leg of this.legs) { leg.planted = false; leg.swing = -1; leg.lift = 0; }
    this.restoreBind();
  }

  kick(arm: 0 | 1, amount = 1) {
    this.combat = 2.2; this.recoil[arm] = Math.min(1.4, this.recoil[arm] + amount); }
  squash(amount = 1) { this.landSquash = Math.min(1.5, this.landSquash + amount); }

  private restoreBind() {
    for (const b of this.allBones) {
      b.quaternion.copy(this.bindQuats.get(b)!);
      b.position.copy(this.bindPos.get(b)!);
    }
    this.tilt.position.y = this.baseY;
    this.tilt.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
  }

  update(dt: number, vel: THREE.Vector3, grounded: boolean, torsoYaw: number, runSpeed: number) {
    if (!this.enabled) return;
    this.idleT += dt;
    this.recoil[0] = Math.max(0, this.recoil[0] - dt * 7);
    this.recoil[1] = Math.max(0, this.recoil[1] - dt * 5);
    this.combat = Math.max(0, this.combat - dt);
    this.landSquash = Math.max(0, this.landSquash - dt * 4.5);

    const speed = Math.hypot(vel.x, vel.z);
    const speedFrac = THREE.MathUtils.clamp(speed / Math.max(runSpeed, 1), 0, 1.25);
    const moving = grounded && speed > 0.35;
    this.walkBlend += ((moving ? Math.min(1, speed / 4.5) : 0) - this.walkBlend) * Math.min(1, dt * 8);
    this.airBlend += ((grounded ? 0 : 1) - this.airBlend) * Math.min(1, dt * 8);

    // 1. Start from exact clean bind pose
    this.restoreBind();

    // 2. Body: heavy crouch, dip on every foot strike, rise through mid-stance, sway over the stance leg, sprint lean
    const wb = this.walkBlend;
    const ab = this.airBlend;
    const h = this.height;
    const p2 = this.gaitPhase * Math.PI * 4; // two strikes per cycle
    const strikeDip = (0.5 + 0.5 * Math.cos(p2)) * h * (0.018 + speedFrac * 0.014) * wb;
    const idleBob = Math.sin(this.idleT * 1.7) * h * 0.004 * (1 - wb);
    const crouch = h * (0.035 + speedFrac * 0.025 + this.landSquash * 0.06);
    this.tilt.position.y = this.baseY - crouch - strikeDip + idleBob + this.pelvisAdj;
    const lateralSway = Math.sin(this.gaitPhase * Math.PI * 2) * (0.035 - speedFrac * 0.012) * wb;
    const forwardLean = (0.03 + speedFrac * 0.09) * wb + ab * 0.1;
    this.tilt.rotation.set(forwardLean, 0, lateralSway);
    this.root.updateMatrixWorld(true);

    // 3. Legs: planted-foot gait with two-bone IK in each leg's sagittal plane (hinge knees, no twist)
    this.solveLegs(dt, vel, speed, speedFrac, grounded);

    // 4. Torso turret twist split cleanly across Waist -> Spine01 -> Spine02
    const waist = this.bone('Waist');
    const spine1 = this.bone('Spine01');
    const spine2 = this.bone('Spine02');
    rotateInRootSpace(this.root, waist, Y, torsoYaw * 0.5);
    rotateInRootSpace(this.root, spine1, Y, torsoYaw * 0.35);
    rotateInRootSpace(this.root, spine2, Y, torsoYaw * 0.15);

    // Upper torso subtle pitch toward aim + idle breathing
    const aimP = THREE.MathUtils.clamp(this.aimPitch, -0.45, 0.4);
    const torsoPitch = -aimP * 0.25 + Math.sin(this.idleT * 2.2) * 0.012;
    // Note: rotate around torso's current lateral axis (X rotated by torsoYaw)
    const torsoRight = new THREE.Vector3(1, 0, 0).applyAxisAngle(Y, torsoYaw);
    const torsoFwd = new THREE.Vector3(0, 0, 1).applyAxisAngle(Y, torsoYaw);
    rotateInRootSpace(this.root, spine1, torsoRight, torsoPitch + (this.recoil[0] + this.recoil[1]) * 0.045);

    // 5. Weapon arms: locked mechanical MechWarrior forward-aim posture (lowered from T-pose, elbows bent forward)
    const walkArmSwing = Math.cos(this.gaitPhase * Math.PI * 2) * 0.07 * wb;
    const poseArm = (side: 'L' | 'R', sign: number, recoil: number, swing: number) => {
      const upper = this.bone(`${side}_Upperarm`);
      const fore = this.bone(`${side}_Forearm`);
      // sign = +1 for Left (+X in T-pose), -1 for Right (-X in T-pose)
      // Concept-art rigs are already in a combat A-pose: keep the bind pose, only add
      // aim pitch, walk swing and recoil around the torso's lateral axis (no inward twist).
      void torsoFwd; void sign;
      const ready = THREE.MathUtils.smoothstep(this.combat, 0, 0.6);
      rotateInRootSpace(this.root, upper, torsoRight, -aimP * 0.35 - ready * 0.5 + recoil * 0.2 + swing * (1 - ready));
      rotateInRootSpace(this.root, fore, torsoRight, -0.1 - aimP * 0.2 - ready * 0.45 + recoil * 0.12);
      // swing the gun arm toward the aim while the torso turret catches up
      rotateInRootSpace(this.root, upper, Y, THREE.MathUtils.clamp(this.aimYaw, -0.5, 0.5) * (0.35 + ready * 0.55));
    };
    poseArm('R', -1, this.recoil[0], walkArmSwing);
    poseArm('L', 1, this.recoil[1], -walkArmSwing);
  }
}
