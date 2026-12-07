import * as THREE from 'three';
import { heightAt } from '../world/terrain';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** Rotate `bone` (in world space, minimal arc) so the vector bone->child points along `dir`. Weight blends the rotation. */
function aimBone(bone: THREE.Object3D, child: THREE.Object3D, dir: THREE.Vector3, weight = 1) {
  const bp = bone.getWorldPosition(_a), cp = child.getWorldPosition(_b);
  const cur = _c.subVectors(cp, bp).normalize();
  _q.setFromUnitVectors(cur, _d.copy(dir).normalize());
  if (weight < 1) _q.slerp(_q3.identity(), 1 - weight);
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q);
  bone.parent!.getWorldQuaternion(_q3).invert();
  bone.quaternion.copy(_q3.multiply(_q2));
  bone.updateMatrixWorld(true);
}

interface Leg {
  thigh: THREE.Bone; calf: THREE.Bone; foot: THREE.Bone;
  home: THREE.Vector3;            // rest foot position in root-local space
  planted: THREE.Vector3;         // world
  from: THREE.Vector3; to: THREE.Vector3;
  t: number; stepping: boolean;
  footRestRel: THREE.Quaternion;  // foot world rotation relative to root at rest
  l1: number; l2: number;
}

/**
 * Procedural mech gait: planted feet with two-bone IK, alternating heavy steps,
 * hip bob/sway and weapon-arm aiming. Runs after the animation mixer each frame.
 */
export class MechRig {
  private legs: Leg[] = [];
  private arms: { upper: THREE.Bone; hand: THREE.Bone; recoil: number }[] = [];
  private baseY: number;
  private bob = 0;
  private sway = 0;
  private lean = 0;
  private lastVel = new THREE.Vector3();
  enabled = true;
  aimPoint: THREE.Vector3 | null = null;
  onStep?: (pos: THREE.Vector3, leg: number) => void;

  constructor(private root: THREE.Object3D, private model: THREE.Object3D, bone: (n: string) => THREE.Bone | undefined, private height: number) {
    this.baseY = model.position.y;
    root.updateMatrixWorld(true);
    const rootInv = root.matrixWorld.clone().invert();
    const rootQInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
    for (const s of ['L', 'R']) {
      const thigh = bone(`${s}_Thigh`), calf = bone(`${s}_Calf`), foot = bone(`${s}_Foot`);
      if (!thigh || !calf || !foot) continue;
      const fp = foot.getWorldPosition(new THREE.Vector3());
      const home = fp.clone().applyMatrix4(rootInv);
      home.y = 0;
      const l1 = thigh.getWorldPosition(new THREE.Vector3()).distanceTo(calf.getWorldPosition(new THREE.Vector3()));
      const l2 = calf.getWorldPosition(new THREE.Vector3()).distanceTo(fp);
      const footRestRel = rootQInv.clone().multiply(foot.getWorldQuaternion(new THREE.Quaternion()));
      const planted = fp.clone(); planted.y = heightAt(planted.x, planted.z);
      this.legs.push({ thigh, calf, foot, home, planted, from: planted.clone(), to: planted.clone(), t: 0, stepping: false, footRestRel, l1, l2 });
    }
    for (const s of ['R', 'L']) {
      const upper = bone(`${s}_Upperarm`), hand = bone(`${s}_Hand`);
      if (upper && hand) this.arms.push({ upper, hand, recoil: 0 });
    }
  }

  /** Snap feet to their rest spots (after teleports / spawns). */
  reset() {
    this.root.updateMatrixWorld(true);
    for (const l of this.legs) {
      const p = l.home.clone().applyMatrix4(this.root.matrixWorld);
      p.y = heightAt(p.x, p.z);
      l.planted.copy(p); l.from.copy(p); l.to.copy(p); l.stepping = false; l.t = 0;
    }
  }

  kick(arm: 0 | 1, amount = 1) { const a = this.arms[arm]; if (a) a.recoil = Math.min(1.5, a.recoil + amount); }

  update(dt: number, vel: THREE.Vector3, grounded: boolean) {
    if (!this.enabled || this.legs.length < 2) return;
    const h = this.height;
    const speed = Math.hypot(vel.x, vel.z);
    const stepTime = THREE.MathUtils.clamp(0.62 - speed * 0.025, 0.34, 0.62);
    const stride = h * (speed > 0.5 ? 0.11 : 0.05);
    const lift = h * THREE.MathUtils.clamp(0.04 + speed * 0.004, 0.04, 0.09);
    this.root.updateMatrixWorld(true);

    // decide steps (one foot at a time, the most-displaced first)
    let worst = -1, worstD = 0;
    this.legs.forEach((l, i) => {
      if (l.stepping) return;
      const want = _a.copy(l.home).applyMatrix4(this.root.matrixWorld).addScaledVector(vel, stepTime * 0.9);
      const d = Math.hypot(want.x - l.planted.x, want.z - l.planted.z);
      if (d > stride && d > worstD) { worstD = d; worst = i; }
    });
    const anyStepping = this.legs.some((l) => l.stepping && l.t < 0.75);
    if (grounded && worst >= 0 && !anyStepping) {
      const l = this.legs[worst];
      l.stepping = true; l.t = 0; l.from.copy(l.planted);
      l.to.copy(l.home).applyMatrix4(this.root.matrixWorld).addScaledVector(vel, stepTime * 1.1);
      l.to.y = heightAt(l.to.x, l.to.z);
    }

    let bobTarget = 0, swayTarget = 0;
    this.legs.forEach((l, i) => {
      if (l.stepping) {
        l.t = Math.min(1, l.t + dt / stepTime);
        const e = l.t * l.t * (3 - 2 * l.t);
        l.planted.lerpVectors(l.from, l.to, e);
        l.planted.y = THREE.MathUtils.lerp(l.from.y, l.to.y, e) + Math.sin(Math.PI * l.t) * lift;
        bobTarget = Math.max(bobTarget, Math.sin(Math.PI * l.t) * h * 0.022);
        swayTarget += (i === 0 ? 1 : -1) * Math.sin(Math.PI * l.t);
        if (l.t >= 1) { l.stepping = false; l.planted.y = heightAt(l.planted.x, l.planted.z); this.onStep?.(l.planted.clone(), i); this.bob = -h * 0.018; }
      } else if (!grounded) {
        // dangle feet under the body while airborne
        const p = _a.copy(l.home).applyMatrix4(this.root.matrixWorld); p.y = this.root.position.y - h * 0.02;
        l.planted.lerp(p, Math.min(1, dt * 6));
      }
    });
    // hip motion: drop on landing, rise mid-step, sway over the planted leg, lean into acceleration
    this.bob += (bobTarget - this.bob) * Math.min(1, dt * 10);
    this.sway += (swayTarget * 0.035 - this.sway) * Math.min(1, dt * 6);
    const acc = _b.subVectors(vel, this.lastVel).divideScalar(Math.max(dt, 1e-3));
    this.lastVel.copy(vel);
    const fwd = _c.set(0, 0, 1).applyQuaternion(this.root.quaternion);
    const accF = THREE.MathUtils.clamp(acc.dot(fwd), -20, 20);
    this.lean += (accF * 0.006 + speed * 0.004 - this.lean) * Math.min(1, dt * 4);
    // keep the pelvis low enough that both legs can reach their planted feet
    let lowest = Infinity;
    for (const l of this.legs) lowest = Math.min(lowest, l.planted.y);
    const groundDrop = Math.min(0, lowest - this.root.position.y);
    this.model.position.y = this.baseY + this.bob + groundDrop - h * 0.015;
    this.model.rotation.set(this.lean, 0, this.sway);
    this.model.updateMatrixWorld(true);

    // two-bone IK per leg, knees bend forward
    const rq = this.root.getWorldQuaternion(_q2.identity()).clone();
    for (const l of this.legs) {
      const hip = l.thigh.getWorldPosition(new THREE.Vector3());
      const target = l.planted.clone().add(new THREE.Vector3(0, h * 0.012, 0));
      const toT = target.clone().sub(hip);
      const dist = THREE.MathUtils.clamp(toT.length(), 0.05, (l.l1 + l.l2) * 0.999);
      const dir = toT.normalize();
      const cosA = THREE.MathUtils.clamp((l.l1 * l.l1 + dist * dist - l.l2 * l.l2) / (2 * l.l1 * dist), -1, 1);
      const sinA = Math.sqrt(1 - cosA * cosA);
      const pole = new THREE.Vector3(0, 0, 1).applyQuaternion(rq).addScaledVector(UP, 0.2);
      const perp = pole.sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
      const knee = hip.clone().addScaledVector(dir, cosA * l.l1).addScaledVector(perp, sinA * l.l1);
      aimBone(l.thigh, l.calf, knee.clone().sub(hip));
      aimBone(l.calf, l.foot, target.clone().sub(l.calf.getWorldPosition(new THREE.Vector3())));
      // foot follows root heading, flat on the ground
      const want = rq.clone().multiply(l.footRestRel);
      l.foot.parent!.getWorldQuaternion(_q3).invert();
      l.foot.quaternion.copy(_q3.multiply(want));
      l.foot.updateMatrixWorld(true);
    }

    // weapon arms track the aim point with recoil kick
    for (const a of this.arms) {
      a.recoil = Math.max(0, a.recoil - dt * 6);
      if (!this.aimPoint) continue;
      const sp = a.upper.getWorldPosition(new THREE.Vector3());
      const dir = this.aimPoint.clone().sub(sp).normalize();
      dir.y += a.recoil * 0.12;
      aimBone(a.upper, a.hand, dir, 0.75);
    }
  }
}
