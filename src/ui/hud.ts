import * as THREE from 'three';

const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private root = $('hud');
  private radioTimer = 0;
  private radioQueue: { name: string; text: string; dur: number }[] = [];
  private warnTimer = 0;
  private hitTimer = 0;
  private dmgTimer = 0;
  private compassBuilt = false;
  private waypoint: THREE.Vector3 | null = null;

  show(v: boolean) { this.root.classList.toggle('hidden', !v); }
  setCinematic(on: boolean) { this.root.classList.toggle('cinematic', on); }
  fade(toBlack: boolean) { $('fade').style.opacity = toBlack ? '1' : '0'; }
  setCockpit(on: boolean) { $('cockpit').classList.toggle('hidden', !on); }

  objective(text: string) {
    const el = $('obj-text');
    el.textContent = text;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  radio(name: string, text: string, dur = 4) { this.radioQueue.push({ name, text, dur }); }

  warn(text: string, dur: number) { $('warning').textContent = text; $('warning').classList.remove('hidden'); this.warnTimer = dur; }

  titleCard(small: string, big: string) {
    const tc = $('titlecard');
    $('tc-small').textContent = small; $('tc-big').textContent = big;
    tc.classList.remove('hidden', 'show'); void tc.offsetWidth; tc.classList.add('show');
  }

  killFeed(name: string) {
    const d = document.createElement('div'); d.className = 'kf'; d.innerHTML = `${name}<b>DESTROYED</b>`;
    $('killfeed').appendChild(d); setTimeout(() => d.remove(), 2700);
  }

  hitmarker(kill: boolean) {
    const h = $('hitmarker');
    h.classList.add('on'); h.classList.toggle('kill', kill);
    this.hitTimer = kill ? 0.3 : 0.1;
  }

  damage(amount: number) { this.dmgTimer = Math.min(1, this.dmgTimer + amount / 100); }

  boss(show: boolean, frac = 1) {
    $('boss').classList.toggle('hidden', !show);
    ($('boss-fill') as HTMLElement).style.width = `${frac * 100}%`;
  }

  setWaypoint(p: THREE.Vector3 | null) { this.waypoint = p; }
  getWaypoint() { return this.waypoint; }

  update(dt: number, s: {
    armor: number; heat: number; fuel: number; missileCd: number; laserCd: number; shutdown: boolean;
    yaw: number; camera: THREE.Camera; lockPos: THREE.Vector3 | null; lockDone: boolean; playerPos: THREE.Vector3;
  }) {
    ($('armor-fill') as HTMLElement).style.width = `${s.armor * 100}%`;
    ($('heat-fill') as HTMLElement).style.width = `${Math.min(1, s.heat / 100) * 100}%`;
    ($('jet-fill') as HTMLElement).style.width = `${s.fuel * 100}%`;
    $('w-missile').classList.toggle('cooldown', s.missileCd > 0);
    $('missile-cd').textContent = s.missileCd > 0 ? s.missileCd.toFixed(1) : 'READY';
    $('w-laser').classList.toggle('cooldown', s.laserCd > 0);
    $('laser-cd').textContent = s.laserCd > 0 ? s.laserCd.toFixed(1) : 'READY';
    $('w-cannon').classList.toggle('cooldown', s.shutdown);

    if (this.radioTimer > 0) { this.radioTimer -= dt; if (this.radioTimer <= 0) $('radio').classList.add('hidden'); }
    if (this.radioTimer <= 0 && this.radioQueue.length) {
      const r = this.radioQueue.shift()!;
      $('radio-name').textContent = r.name; $('radio-text').textContent = r.text;
      $('radio').classList.remove('hidden'); this.radioTimer = r.dur;
    }
    if (this.warnTimer > 0) { this.warnTimer -= dt; if (this.warnTimer <= 0) $('warning').classList.add('hidden'); }
    if (this.hitTimer > 0) { this.hitTimer -= dt; if (this.hitTimer <= 0) $('hitmarker').classList.remove('on'); }
    this.dmgTimer = Math.max(0, this.dmgTimer - dt * 0.8);
    ($('damage-vignette') as HTMLElement).style.opacity = `${Math.max(this.dmgTimer, s.armor < 0.2 ? 0.18 + Math.sin(performance.now() * 0.008) * 0.08 : 0)}`;

    const lock = $('lock');
    if (s.lockPos) {
      const p = s.lockPos.clone().project(s.camera);
      if (p.z < 1) {
        lock.classList.remove('hidden'); lock.classList.toggle('locked', s.lockDone);
        lock.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`; lock.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
      } else lock.classList.add('hidden');
    } else lock.classList.add('hidden');

    this.updateCompass(s.yaw, s.playerPos);
  }

  private updateCompass(yaw: number, pos: THREE.Vector3) {
    const strip = $('compass-strip');
    const pxPerDeg = 4;
    if (!this.compassBuilt) {
      const labels: string[] = [];
      for (let d = -360; d <= 720; d += 15) {
        const n = ((d % 360) + 360) % 360;
        const name = ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[n] ?? (n % 45 === 0 ? String(n) : '|');
        labels.push(`<span style="position:absolute;left:${(d + 360) * pxPerDeg}px;transform:translateX(-50%)">${name}</span>`);
      }
      strip.innerHTML = labels.join('');
      this.compassBuilt = true;
    }
    // heading: 0 = north (-Z)
    const heading = ((THREE.MathUtils.radToDeg(Math.PI - yaw) % 360) + 360) % 360;
    strip.style.left = `${210 - (heading + 360) * pxPerDeg}px`;
    const wp = $('waypoint');
    if (this.waypoint) {
      const dx = this.waypoint.x - pos.x, dz = this.waypoint.z - pos.z;
      const wpHeading = ((THREE.MathUtils.radToDeg(Math.atan2(dx, -dz)) % 360) + 360) % 360;
      let rel = wpHeading - heading; rel = ((rel + 540) % 360) - 180;
      wp.style.display = Math.abs(rel) < 52 ? 'block' : 'none';
      wp.style.left = `${210 + rel * pxPerDeg}px`;
    } else wp.style.display = 'none';
  }
}
