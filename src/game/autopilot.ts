import * as THREE from 'three';
import type { Game } from './context';
import type { Player } from './player';
import type { Mission } from './mission';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Plays the game for attract mode / capture: aims, fires, strafes and follows mission waypoints. */
export class Autopilot {
  private t = 0;
  private strafe = 1;
  private strafeT = 0;
  private jetT = 6;
  private laserT = 3;

  constructor(private g: Game, private player: Player, private mission: Mission, private waypoints: () => THREE.Vector3 | null) {}

  update(dt: number) {
    const p = this.player, inp = this.g.input;
    inp.keys.clear(); inp.lmb = false;
    if (!p.controllable || !p.alive) return;
    this.t += dt;
    const cam = this.g.renderer.camera.position;
    let target: THREE.Vector3 | null = null, best = Infinity;
    for (const e of this.mission.enemies) {
      if (!e.alive) continue;
      const c = e.center(new THREE.Vector3());
      const d = c.distanceTo(p.pos);
      if (d < 320 && d < best) { best = d; target = c; }
    }
    const rig = p.rig;
    if (target) {
      const dir = target.clone().sub(cam);
      const yaw = Math.atan2(dir.x, dir.z);
      const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
      const k = 1 - Math.exp(-dt * 5);
      rig.yaw += wrap(yaw - rig.yaw) * k;
      rig.pitch += (THREE.MathUtils.clamp(pitch, -0.6, 0.45) - rig.pitch) * k;
      const err = Math.abs(wrap(yaw - rig.yaw)) + Math.abs(pitch - rig.pitch);
      if (err < 0.06 && p.heat < 80) inp.lmb = true;
      if (p.lockProgress >= 1 && p.missileCd <= 0) inp.rmbPressed = true;
      this.laserT -= dt;
      if (this.laserT <= 0 && err < 0.05 && p.heat < 55) { inp.pressed.add('KeyE'); this.laserT = 6 + Math.random() * 3; }
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafe *= -1; this.strafeT = 2.5 + Math.random() * 2; }
      inp.keys.add(this.strafe > 0 ? 'KeyA' : 'KeyD');
      if (best > 110) inp.keys.add('KeyW');
    } else {
      const wp = this.waypoints();
      if (wp) {
        const dir = wp.clone().sub(p.pos);
        const yaw = Math.atan2(dir.x, dir.z);
        rig.yaw += wrap(yaw - rig.yaw) * (1 - Math.exp(-dt * 2));
        rig.pitch += (-0.05 - rig.pitch) * (1 - Math.exp(-dt * 2));
        inp.keys.add('KeyW');
        if (p.heat < 60) inp.keys.add('ShiftLeft');
      }
    }
    this.jetT -= dt;
    if (this.jetT < 0) { inp.keys.add('Space'); if (this.jetT < -1.1) this.jetT = 7 + Math.random() * 5; }
    for (const k of inp.keys) inp.pressed.add(k);
    inp.pressed.delete('KeyW'); inp.pressed.delete('KeyA'); inp.pressed.delete('KeyD'); inp.pressed.delete('ShiftLeft'); inp.pressed.delete('Space');
  }
}
