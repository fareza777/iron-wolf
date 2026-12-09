import * as THREE from 'three';
import type { Assets } from '../core/assets';
import type { LockInfo, RadarBlip } from '../ui/hud';
import { repairTripoTexture } from '../world/level';

export interface CockpitState {
  armor: number; heat: number; fuel: number; missileCd: number; laserCd: number; dashCd?: number; shieldCd?: number;
  weaponLabel?: string; bossStagger?: number; shutdown: boolean;
  lock: LockInfo | null; blips: RadarBlip[]; yaw: number; playerPos: THREE.Vector3; speed: number;
}

const AMBER = '#ffb547', CYAN = '#7fe3ff', RED = '#ff4130', GREEN = '#6cff9a', DIM = 'rgba(127,227,255,0.22)';

/** Live multi-function display: a canvas texture redrawn at ~12 Hz. */
class Mfd {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;
  readonly tex: THREE.CanvasTexture;
  constructor(w = 512, h = 320) {
    this.canvas.width = w; this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.flipY = false; // glTF UV convention
    this.tex.anisotropy = 4;
  }
  begin(title: string, t: number) {
    const c = this.ctx, w = this.canvas.width, h = this.canvas.height;
    c.fillStyle = '#020608'; c.fillRect(0, 0, w, h);
    c.strokeStyle = DIM; c.lineWidth = 1;
    for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    for (let y = 0; y < h; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    c.fillStyle = 'rgba(127,227,255,0.12)'; c.fillRect(0, 0, w, 30);
    c.font = '700 20px Rajdhani, monospace'; c.fillStyle = CYAN; c.textBaseline = 'middle';
    c.fillText(title, 12, 16);
    c.textAlign = 'right'; c.fillStyle = AMBER; c.fillText(`T+${t.toFixed(1)}`, w - 12, 16); c.textAlign = 'left';
  }
  end() {
    const c = this.ctx, w = this.canvas.width, h = this.canvas.height;
    c.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
    c.strokeStyle = CYAN; c.lineWidth = 3; c.strokeRect(1.5, 1.5, w - 3, h - 3);
    this.tex.needsUpdate = true;
  }
}

const bar = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, f: number, col: string, segs = 12) => {
  const sw = w / segs;
  for (let i = 0; i < segs; i++) {
    c.fillStyle = i < Math.round(f * segs) ? col : 'rgba(127,227,255,0.12)';
    c.fillRect(x + i * sw + 1, y, sw - 2, h);
  }
};

/**
 * Detailed 3D cockpit (Blender, tools/blender/gen_cockpit.py) attached to the camera in first-person mode (V):
 * armoured canopy pillars, wrap-around dash with three live MFDs, side consoles, throttle and stick, warning lamps.
 */
export class Cockpit3D {
  readonly group = new THREE.Group();
  private swayX = 0;
  private swayY = 0;
  private bobT = 0;
  private drawT = 0;
  private t = 0;
  private mfd = { l: new Mfd(), c: new Mfd(), r: new Mfd() };
  private leds: THREE.MeshStandardMaterial[] = [];
  private log: string[] = ['REACTOR NOMINAL', 'GYRO STABLE', 'C3 UPLINK SEVENTH LANCE: LOST', 'ARMOUR INTEGRITY CHECK'];

  constructor(camera: THREE.Camera) {
    this.group.visible = false;
    camera.add(this.group);
  }

  /** Attach the Blender cockpit once assets are loaded. */
  init(assets: Assets) {
    const g = assets.get('cockpit');
    if (!g) return;
    const model = g.scene.clone(true);
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.frustumCulled = false; m.renderOrder = 10; m.castShadow = false; m.receiveShadow = false;
      const screen = this.mfd[({ mfd_l: 'l', mfd_c: 'c', mfd_r: 'r' } as Record<string, 'l' | 'c' | 'r'>)[m.name]];
      if (screen) {
        m.material = new THREE.MeshBasicMaterial({ map: screen.tex, color: new THREE.Color(1.35, 1.35, 1.35), toneMapped: false });
        return;
      }
      const mat = (m.material as THREE.MeshStandardMaterial).clone();
      mat.envMapIntensity = 0.45;
      if (/led|hazard/.test(mat.name)) { if (/led/.test(mat.name)) { mat.userData.e0 = mat.emissiveIntensity; this.leds.push(mat); } }
      else repairTripoTexture(mat, 'city');
      m.material = mat;
    });
    this.group.add(model);
    // warm instrument fill + cool screen spill so the steel reads up close
    const fill = new THREE.PointLight(0xffb060, 0.025, 2.4, 2); fill.position.set(0, 0.25, 0.1);
    const spill = new THREE.PointLight(0x6fd8ff, 0.02, 1.6, 2); spill.position.set(0, -0.05, -0.25);
    this.group.add(fill, spill);
  }

  setVisible(v: boolean) { this.group.visible = v; }

  update(dt: number, mouseDX: number, s: CockpitState) {
    if (!this.group.visible) return;
    this.t += dt;
    this.swayX += (THREE.MathUtils.clamp(-mouseDX * 0.0005, -0.025, 0.025) - this.swayX) * Math.min(1, dt * 8);
    if (s.speed > 0.5) this.bobT += dt * (5 + s.speed * 0.25);
    const bob = s.speed > 0.5 ? Math.abs(Math.sin(this.bobT)) * -0.012 : 0;
    this.swayY += (bob - this.swayY) * Math.min(1, dt * 10);
    this.group.position.set(this.swayX, this.swayY, 0);
    this.group.rotation.z = this.swayX * 1.4;
    // warning lamps flicker red with low armour / overheating
    const alarm = (s.armor < 0.25 || s.heat > 85) && Math.sin(this.t * 12) > 0;
    for (const m of this.leds) if (/red/.test(m.name)) m.emissiveIntensity = m.userData.e0 * (alarm ? 2.5 : 0.35);
    this.drawT -= dt;
    if (this.drawT <= 0) { this.drawT = 1 / 12; this.draw(s); }
  }

  private draw(s: CockpitState) {
    const t = this.t;
    // LEFT: mech status schematic, heat column, jets
    {
      const m = this.mfd.l, c = m.ctx; m.begin('SYS · WOLF-1', t);
      const parts: [number, number, number, number][] = [[200, 50, 110, 70], [150, 60, 44, 90], [316, 60, 44, 90], [210, 126, 40, 120], [262, 126, 40, 120]];
      parts.forEach(([x, y, w, h], i) => {
        const f = Math.max(0, Math.min(1, s.armor * (1 + (i % 3) * 0.12)));
        c.fillStyle = f > 0.6 ? 'rgba(108,255,154,0.35)' : f > 0.3 ? 'rgba(255,181,71,0.45)' : 'rgba(255,65,48,0.55)';
        c.fillRect(x, y, w, h); c.strokeStyle = CYAN; c.lineWidth = 2; c.strokeRect(x, y, w, h);
      });
      c.font = '700 18px Rajdhani, monospace'; c.fillStyle = CYAN; c.fillText('ARMOUR', 14, 66);
      c.fillStyle = s.armor < 0.3 ? RED : GREEN; c.font = '700 34px Rajdhani, monospace'; c.fillText(`${Math.round(s.armor * 100)}%`, 14, 100);
      c.font = '700 18px Rajdhani, monospace'; c.fillStyle = CYAN; c.fillText('JETS', 14, 150);
      bar(c, 14, 164, 120, 12, s.fuel, CYAN, 8);
      const hf = Math.min(1, s.heat / 100);
      c.fillStyle = CYAN; c.fillText('HEAT', 420, 60);
      for (let i = 0; i < 14; i++) {
        c.fillStyle = i < Math.round(hf * 14) ? (i > 10 ? RED : i > 7 ? AMBER : GREEN) : 'rgba(127,227,255,0.12)';
        c.fillRect(430, 280 - i * 15, 46, 11);
      }
      if (s.shutdown) { c.fillStyle = RED; c.font = '700 26px Rajdhani, monospace'; c.fillText('SHUTDOWN', 160, 290); }
      m.end();
    }
    // CENTRE: radar sweep, blips and lock target
    {
      const m = this.mfd.c, c = m.ctx; m.begin('TAC · RADAR 300M', t);
      const cx = 160, cy = 180, R = 124;
      c.strokeStyle = 'rgba(127,227,255,0.45)'; c.lineWidth = 1.5;
      for (const r of [R, R * 0.66, R * 0.33]) { c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); }
      const sw = (t * 2.2) % (Math.PI * 2);
      const grad = c.createConicGradient ? c.createConicGradient(sw - 0.9, cx, cy) : null;
      if (grad) { grad.addColorStop(0, 'rgba(127,227,255,0)'); grad.addColorStop(0.14, 'rgba(127,227,255,0.35)'); grad.addColorStop(0.15, 'rgba(127,227,255,0)'); c.fillStyle = grad; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill(); }
      const cs = Math.cos(-s.yaw), sn = Math.sin(-s.yaw);
      for (const b of s.blips) {
        const dx = b.x - s.playerPos.x, dz = b.z - s.playerPos.z;
        const rx = (dx * cs - dz * sn) / 300 * R, rz = (dx * sn + dz * cs) / 300 * R;
        if (Math.hypot(rx, rz) > R) continue;
        c.fillStyle = b.kind === 'repair' ? GREEN : b.kind === 'overdrive' ? CYAN : b.kind === 'boss' ? '#ff2a6a' : RED;
        c.beginPath(); c.arc(cx - rx, cy - rz, b.kind === 'boss' ? 7 : 4.5, 0, Math.PI * 2); c.fill();
      }
      c.fillStyle = AMBER; c.beginPath(); c.moveTo(cx, cy - 9); c.lineTo(cx - 6, cy + 6); c.lineTo(cx + 6, cy + 6); c.fill();
      c.font = '700 18px Rajdhani, monospace';
      if (s.lock) {
        c.fillStyle = s.lock.done ? RED : AMBER; c.fillText(s.lock.done ? 'TARGET LOCKED' : 'ACQUIRING', 310, 70);
        c.fillStyle = '#ffffff'; c.font = '700 22px Rajdhani, monospace'; c.fillText(s.lock.name, 310, 100);
        c.fillStyle = CYAN; c.font = '700 18px Rajdhani, monospace'; c.fillText(`RNG ${Math.round(s.lock.dist)} M`, 310, 128);
        bar(c, 310, 144, 180, 10, s.lock.hpFrac, s.lock.done ? RED : AMBER, 10);
        bar(c, 310, 162, 180, 4, s.lock.progress, CYAN, 20);
      } else { c.fillStyle = 'rgba(127,227,255,0.5)'; c.fillText('NO TARGET', 310, 70); }
      const wpn: [string, number][] = [
        [s.weaponLabel ?? 'AC/20', s.shutdown ? 1 : 0],
        ['LRM-12', s.missileCd],
        ['ER LASER', s.laserCd],
        ['SHIELD [F]', s.shieldCd ?? 0],
      ];
      wpn.forEach(([n, cd], i) => {
        const y = 196 + i * 28;
        c.fillStyle = cd > 0 ? 'rgba(255,181,71,0.5)' : GREEN; c.fillText(n, 310, y);
        c.textAlign = 'right'; c.fillText(cd > 0 ? cd.toFixed(1) : 'RDY', 496, y); c.textAlign = 'left';
      });
      if (s.bossStagger && s.bossStagger > 0.01) {
        c.fillStyle = CYAN; c.font = '700 14px Rajdhani, monospace'; c.fillText('BOSS STAGGER', 310, 306);
        bar(c, 412, 300, 84, 8, s.bossStagger, CYAN, 8);
      }
      m.end();
    }
    // RIGHT: comms / diagnostics log and reactor waveform
    {
      const m = this.mfd.r, c = m.ctx; m.begin('DIAG · REACTOR', t);
      c.strokeStyle = GREEN; c.lineWidth = 2; c.beginPath();
      for (let x = 0; x < 488; x += 4) {
        const y = 92 + Math.sin(x * 0.05 + t * 9) * 18 * (0.6 + s.heat / 160) + Math.sin(x * 0.17 - t * 23) * 5;
        if (x === 0) c.moveTo(12 + x, y); else c.lineTo(12 + x, y);
      }
      c.stroke();
      if (Math.random() < 0.08) {
        const msgs = ['MYOMER TEMP OK', 'TARGETING CPU SYNC', `HEAT SINKS ${Math.round(100 - s.heat)}%`, 'ACTUATOR L-KNEE 98%', 'IFF HANDSHAKE', 'HASK: HOLD THE LINE', 'COOLANT FLOW +3%', `ARMOUR ${Math.round(s.armor * 100)}%`];
        this.log.push(msgs[(Math.random() * msgs.length) | 0]); if (this.log.length > 6) this.log.shift();
      }
      c.font = '700 17px Rajdhani, monospace';
      this.log.forEach((l, i) => { c.fillStyle = i === this.log.length - 1 ? AMBER : 'rgba(127,227,255,0.75)'; c.fillText(`> ${l}`, 14, 150 + i * 26); });
      m.end();
    }
  }
}
