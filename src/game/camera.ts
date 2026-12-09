import * as THREE from 'three';
import { heightAt } from '../world/terrain';
import { noise2 } from '../core/noise';

/** Over-the-shoulder chase cam with spring lag, cockpit mode, trauma-based shake and cinematic overrides. */
export class CameraRig {
  yaw = Math.PI;
  pitch = -0.08;
  cockpit = false;
  stepDip = 0;
  private dipY = 0;
  private dipV = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private t = 0;
  private bank = 0;
  fovKick = 0;
  private _aim = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _pivot = new THREE.Vector3();
  private _want = new THREE.Vector3();
  private _seg = new THREE.Vector3();
  private _q = new THREE.Vector3();
  private _safe = new THREE.Vector3();
  private _lookAt = new THREE.Vector3();
  cinematic: null | ((cam: THREE.PerspectiveCamera, dt: number) => void) = null;
  sensitivity = 0.0026;
  invertY = false;
  blocked: (p: THREE.Vector3) => boolean = () => false;

  constructor(readonly cam: THREE.PerspectiveCamera) {
    try {
      const s = Number(localStorage.getItem('iw_sens'));
      if (s >= 0.0005 && s <= 0.01) this.sensitivity = s;
      this.invertY = localStorage.getItem('iw_invert') === '1';
    } catch { /* defaults */ }
  }

  setSensitivity(v: number) {
    this.sensitivity = v;
    try { localStorage.setItem('iw_sens', String(v)); } catch { /* ignore */ }
  }
  setInvertY(v: boolean) {
    this.invertY = v;
    try { localStorage.setItem('iw_invert', v ? '1' : '0'); } catch { /* ignore */ }
  }

  aimDir(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)).normalize();
  }

  rotate(dx: number, dy: number) {
    this.yaw -= dx * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * this.sensitivity * (this.invertY ? -1 : 1), -0.62, 0.5);
  }

  snap(target: THREE.Vector3, height: number) {
    this.update(0, target, height, 0, true);
  }

  update(dt: number, target: THREE.Vector3, height: number, shake: number, snap = false, cockpitPos?: THREE.Vector3, strafeRoll = 0) {
    this.t += dt;
    if (this.cinematic) { this.cinematic(this.cam, dt); this.applyShake(shake * 0.5); return; }
    const aim = this.aimDir(this._aim);
    // spring-damped camera dip on each heavy footfall
    if (this.stepDip > 0) { this.dipV -= this.stepDip * 9; this.stepDip = 0; }
    this.dipV += (-this.dipY * 90 - this.dipV * 14) * dt;
    this.dipY += this.dipV * dt;
    this.bank += (THREE.MathUtils.clamp(strafeRoll, -0.045, 0.045) - this.bank) * Math.min(1, dt * 8);
    if (this.cockpit && cockpitPos) {
      this.cam.position.copy(cockpitPos).setY(cockpitPos.y + this.dipY);
      this.cam.lookAt(this._lookAt.copy(cockpitPos).add(aim));
      this.cam.rotateZ(this.bank * 0.7);
      this.cam.fov = THREE.MathUtils.lerp(this.cam.fov, 68 + this.fovKick, 1 - Math.exp(-dt * 9));
    } else {
      const right = this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const pivot = this._pivot.copy(target).setY(target.y + height * 0.95);
      const dist = height * 1.95;
      const want = this._want.copy(pivot).addScaledVector(aim, -dist).addScaledVector(right, -height * 0.34);
      want.y += height * 0.18;
      // pull in toward the pivot when buildings block the view
      const seg = this._seg.subVectors(want, pivot);
      const len = seg.length();
      if (len > 1e-4) seg.divideScalar(len);
      for (let d = 2; d <= len + 1.5; d += 1.2) {
        this._q.copy(pivot).addScaledVector(seg, Math.min(d, len + 1.5));
        if (this.blocked(this._q)) { const keep = Math.max(height * 1.15, d - 2.5); want.copy(pivot).addScaledVector(seg, keep); want.y += (len - keep) * 0.6; break; }
      }
      const safe = this._safe.copy(pivot).setY(pivot.y + height * 0.6);
      for (let i = 0; i < 12 && this.blocked(want); i++) want.lerp(safe, 0.25);
      const gh = heightAt(want.x, want.z) + 1.5;
      if (want.y < gh) want.y = gh;
      const lookAt = this._lookAt.copy(pivot).addScaledVector(aim, 60).addScaledVector(right, -height * 0.12);
      const k = snap ? 1 : 1 - Math.exp(-dt * 18);
      this.pos.lerp(want, k);
      this.look.lerp(lookAt, snap ? 1 : 1 - Math.exp(-dt * 34));
      this.cam.position.copy(this.pos).setY(this.pos.y + this.dipY);
      this.cam.lookAt(this.look);
      this.cam.rotateZ(this.bank);
      this.cam.fov = THREE.MathUtils.lerp(this.cam.fov, 58 + this.fovKick, 1 - Math.exp(-dt * 7));
    }
    this.fovKick *= Math.exp(-dt * 4.5);
    this.cam.updateProjectionMatrix();
    this.applyShake(shake);
  }

  private applyShake(trauma: number) {
    const s = trauma * trauma;
    if (s < 1e-4) return;
    const t = this.t * 22;
    this.cam.rotateX((noise2(t, 1.3) - 0.5) * 0.06 * s);
    this.cam.rotateY((noise2(t, 7.1) - 0.5) * 0.06 * s);
    this.cam.rotateZ((noise2(t, 13.7) - 0.5) * 0.08 * s);
    this.cam.position.y += (noise2(t, 21.1) - 0.5) * 0.8 * s;
  }

  /** Point the crosshair ray: from camera through screen center. */
  crosshairRay(origin: THREE.Vector3, dir: THREE.Vector3) {
    this.cam.getWorldPosition(origin);
    this.cam.getWorldDirection(dir);
  }
}
