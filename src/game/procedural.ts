import * as THREE from 'three';
import { heightAt } from '../world/terrain';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const _qRoot = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qBoneWorld = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _axis = new THREE.Vector3();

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
  private phase = 0;
  private prevSinL = 0;
  private prevSinR = 0;
  private walkBlend = 0;
  private airBlend = 0;
  private idleT = Math.random() * 10;
  private landSquash = 0;
  private recoil = [0, 0]; // 0 = right arm (cannon), 1 = left arm (laser)
  enabled = true;
  private soles: { foot: THREE.Bone; off: number }[] = [];
  private groundAdj = 0;
  private combat = 0;
  aimPitch = 0;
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
  }

  reset() {
    this.phase = 0;
    this.walkBlend = 0;
    this.landSquash = 0;
    this.groundAdj = 0;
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

    // Advance stride phase proportional to actual travel speed (zero foot sliding feel)
    if (moving) {
      const strideMeters = this.height * 0.62;
      this.phase += (speed * dt / strideMeters) * Math.PI * 2;
    }

    const sinL = Math.sin(this.phase);
    const sinR = Math.sin(this.phase + Math.PI);
    // Footstep triggers when a swinging leg completes its forward strike (sin crosses + to -)
    if (moving && this.walkBlend > 0.35 && this.onStep) {
      if (this.prevSinL > 0 && sinL <= 0) {
        const f = this.bone('L_Foot');
        this.onStep(f ? f.getWorldPosition(new THREE.Vector3()) : this.root.position.clone(), 0);
        this.landSquash = Math.max(this.landSquash, 0.38 * (0.6 + speedFrac * 0.5));
      }
      if (this.prevSinR > 0 && sinR <= 0) {
        const f = this.bone('R_Foot');
        this.onStep(f ? f.getWorldPosition(new THREE.Vector3()) : this.root.position.clone(), 1);
        this.landSquash = Math.max(this.landSquash, 0.38 * (0.6 + speedFrac * 0.5));
      }
    }
    this.prevSinL = sinL;
    this.prevSinR = sinR;

    // 1. Start from exact clean bind pose
    this.restoreBind();

    // 2. Heavy mechanical hip motion (piston drop on stomp, lateral shift over stance leg, forward sprint lean)
    const wb = this.walkBlend;
    const ab = this.airBlend;
    const strideAmp = 0.55 + speedFrac * 0.55;
    const stompBob = Math.abs(Math.sin(this.phase)) * this.height * 0.034 * wb * strideAmp;
    const idleBob = Math.sin(this.idleT * 2.2) * this.height * 0.005 * (1 - wb);
    const squat = this.height * (0.045 + this.landSquash * 0.05);
    this.tilt.position.y = this.baseY + stompBob + idleBob - squat + this.groundAdj;
    const lateralSway = Math.cos(this.phase) * 0.032 * wb;
    const forwardLean = (0.04 + speedFrac * 0.08) * wb + ab * 0.12;
    this.tilt.rotation.set(forwardLean, 0, lateralSway);
    this.root.updateMatrixWorld(true);

    // 3. Legs: pure single-axis hinge rotations around root +X (lateral axis)
    const applyLeg = (side: 'L' | 'R', s: number) => {
      const thigh = this.bone(`${side}_Thigh`);
      const calf = this.bone(`${side}_Calf`);
      const foot = this.bone(`${side}_Foot`);
      // Combat stance knee bend (always slightly crouched, heavy and stable)
      let thighPitch = -0.26 - this.landSquash * 0.2;
      let calfPitch = 0.5 + this.landSquash * 0.4;
      // Walk cycle: swing forward on lift (s > 0), drive back on push (s < 0)
      if (wb > 0.001) {
        const lift = Math.max(0, s);
        const push = Math.max(0, -s);
        thighPitch += (-lift * 0.58 + push * 0.44) * strideAmp * wb;
        calfPitch += (Math.pow(lift, 0.65) * 0.68 - push * 0.14) * strideAmp * wb;
      }
      // Jump-jet airborne tuck
      if (ab > 0.001) {
        thighPitch += -0.22 * ab;
        calfPitch += 0.48 * ab;
      }
      const footPitch = -(thighPitch + calfPitch) * 0.85;
      rotateInRootSpace(this.root, thigh, X, thighPitch);
      rotateInRootSpace(this.root, calf, X, calfPitch);
      rotateInRootSpace(this.root, foot, X, footPitch);
    };
    applyLeg('L', sinL);
    applyLeg('R', sinR);

    // Pin the lowest (stance) sole onto the terrain so the mech never floats or sinks
    if (this.soles.length === 2 && ab < 0.5) {
      this.root.updateMatrixWorld(true);
      let err = Infinity;
      const v = new THREE.Vector3();
      for (const so of this.soles) {
        so.foot.getWorldPosition(v);
        err = Math.min(err, v.y - so.off - heightAt(v.x, v.z));
      }
      const corr = THREE.MathUtils.clamp(err, -3, 3);
      this.groundAdj -= corr;
      this.groundAdj = THREE.MathUtils.clamp(this.groundAdj, -4, 4);
      this.tilt.position.y -= corr;
      this.root.updateMatrixWorld(true);
    }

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
    const walkArmSwing = Math.cos(this.phase) * 0.06 * wb;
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
    };
    poseArm('R', -1, this.recoil[0], walkArmSwing);
    poseArm('L', 1, this.recoil[1], -walkArmSwing);
  }
}
