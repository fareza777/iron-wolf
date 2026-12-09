import * as THREE from 'three';

const $ = (id: string) => document.getElementById(id)!;

export interface RadarBlip { x: number; z: number; kind: 'drone' | 'tank' | 'scout' | 'boss' | 'repair' | 'overdrive' | 'relay' | 'turret' }
export interface LockInfo { pos: THREE.Vector3; done: boolean; name: string; hpFrac: number; dist: number; progress: number }

export class Hud {
  private root = $('hud');
  private radarCtx = ($('radar') as HTMLCanvasElement).getContext('2d')!;
  private radioTimer = 0;
  private radioQueue: { name: string; text: string; dur: number }[] = [];
  private warnTimer = 0;
  private hitTimer = 0;
  private critTimer = 0;
  private dmgTimer = 0;
  private dmgDirTimer = 0;
  private dmgDirAngle = 0;
  private compassBuilt = false;
  private waypoint: THREE.Vector3 | null = null;

  show(v: boolean) { this.root.classList.toggle('hidden', !v); }
  setCinematic(on: boolean, skippable = false) {
    this.root.classList.toggle('cinematic', on);
    $('skip-hint').classList.toggle('hidden', !(on && skippable));
  }
  fade(toBlack: boolean) { $('fade').style.opacity = toBlack ? '1' : '0'; }
  setCockpit(on: boolean) { $('cockpit').classList.toggle('hidden', !on); this.root.classList.toggle('in-cockpit', on); }

  sector(label: string) { $('sector-label').textContent = label; }

  objective(text: string) {
    const el = $('obj-text');
    el.textContent = text;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }
  objectiveSilent(text: string) { $('obj-text').textContent = text; }

  radio(name: string, text: string, dur = 4) { this.radioQueue.push({ name, text, dur }); }
  clearRadio() { this.radioQueue.length = 0; this.radioTimer = 0; $('radio').classList.add('hidden'); }

  warn(text: string, dur: number) { $('warning').textContent = text; $('warning').classList.remove('hidden'); this.warnTimer = dur; }

  titleCard(small: string, big: string) {
    const tc = $('titlecard');
    $('tc-small').textContent = small; $('tc-big').textContent = big;
    tc.classList.remove('hidden', 'show'); void tc.offsetWidth; tc.classList.add('show');
  }

  killFeed(name: string, pts = 0) {
    const d = document.createElement('div'); d.className = 'kf';
    d.innerHTML = `${name}<b>DESTROYED</b>${pts > 0 ? `<em>+${pts}</em>` : ''}`;
    $('killfeed').appendChild(d); setTimeout(() => d.remove(), 2500);
  }

  hitmarker(kill: boolean, crit = false) {
    const h = $('hitmarker');
    h.classList.add('on');
    h.classList.toggle('kill', kill);
    h.classList.toggle('crit', crit && !kill);
    this.hitTimer = kill ? 0.28 : crit ? 0.16 : 0.1;
    if (crit) {
      $('crit-pop').classList.add('show');
      this.critTimer = 0.32;
    }
  }

  damage(amount: number, relAngle?: number) {
    this.dmgTimer = Math.min(0.85, this.dmgTimer + amount / 130);
    if (relAngle !== undefined) { this.dmgDirAngle = relAngle; this.dmgDirTimer = 0.75; }
  }

  boss(show: boolean, frac = 1, name?: string) {
    $('boss').classList.toggle('hidden', !show);
    if (name) $('boss-name').textContent = name;
    ($('boss-fill') as HTMLElement).style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  }

  setWaypoint(p: THREE.Vector3 | null) { this.waypoint = p; }

  private updateObjective(cam: THREE.PerspectiveCamera, pos: THREE.Vector3, hasLock: boolean) {
    const el = $('obj-marker');
    if (!this.waypoint) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const p = this.waypoint.clone(); p.y += 16;
    const v = p.clone().applyMatrix4(cam.matrixWorldInverse);
    const behind = v.z > 0;
    const ndc = p.clone().project(cam);
    let x = ndc.x, y = ndc.y;
    if (behind) { x = -x; y = -y; }
    const m = 0.9;
    const off = behind || Math.abs(x) > m || Math.abs(y) > m;
    if (off) { const k = m / Math.max(Math.abs(x), Math.abs(y), 1e-3); x *= k; y *= k; }
    const sx = (x * 0.5 + 0.5) * innerWidth;
    const sy = (-y * 0.5 + 0.5) * innerHeight;
    // Dim smoothly near center crosshair or during active lock so it never overlaps the lock-on reticle!
    const nearCenter = Math.hypot(sx - innerWidth * 0.5, sy - innerHeight * 0.5) < 150;
    el.classList.toggle('dim', !off && (nearCenter || hasLock));
    el.classList.toggle('edge', off);
    el.style.left = `${sx}px`;
    el.style.top = `${sy}px`;
    if (off) (el.querySelector('.om-arrow') as HTMLElement).style.transform = `rotate(${Math.atan2(x, y)}rad) translateY(-26px)`;
    $('obj-dist').textContent = `${Math.round(Math.hypot(this.waypoint.x - pos.x, this.waypoint.z - pos.z))} M`;
  }
  getWaypoint() { return this.waypoint; }

  update(dt: number, s: {
    armor: number; heat: number; fuel: number; missileCd: number; laserCd: number; dashCd: number; ventCd: number;
    shutdown: boolean; overcharged: boolean; score: number; combo: number;
    yaw: number; legYaw: number; camera: THREE.Camera; lock: LockInfo | null; playerPos: THREE.Vector3; blips: RadarBlip[]; onTarget?: boolean;
  }) {
    $('crosshair').classList.toggle('on-target', !!s.onTarget);
    ($('armor-fill') as HTMLElement).style.width = `${Math.max(0, Math.min(1, s.armor)) * 100}%`;
    ($('heat-fill') as HTMLElement).style.width = `${Math.min(1, s.heat / 100) * 100}%`;
    ($('jet-fill') as HTMLElement).style.width = `${Math.max(0, Math.min(1, s.fuel)) * 100}%`;
    $('overcharge-tag').classList.toggle('hidden', !s.overcharged);

    $('w-missile').classList.toggle('cooldown', s.missileCd > 0);
    $('missile-cd').textContent = s.missileCd > 0 ? s.missileCd.toFixed(1) : 'READY';
    $('w-laser').classList.toggle('cooldown', s.laserCd > 0);
    $('laser-cd').textContent = s.laserCd > 0 ? s.laserCd.toFixed(1) : 'READY';
    $('w-dash').classList.toggle('cooldown', s.dashCd > 0);
    $('dash-cd').textContent = s.dashCd > 0 ? s.dashCd.toFixed(1) : 'READY';
    $('w-vent').classList.toggle('cooldown', s.ventCd > 0);
    $('vent-cd').textContent = s.ventCd > 0 ? s.ventCd.toFixed(1) : 'READY';
    $('w-cannon').classList.toggle('cooldown', s.shutdown);

    $('score-val').textContent = s.score.toLocaleString();
    const comboEl = $('combo-val');
    comboEl.classList.toggle('hidden', s.combo < 2);
    if (s.combo >= 2) comboEl.textContent = `x${s.combo} COMBO`;

    if (this.radioTimer > 0) { this.radioTimer -= dt; if (this.radioTimer <= 0) $('radio').classList.add('hidden'); }
    if (this.radioTimer <= 0 && this.radioQueue.length) {
      const r = this.radioQueue.shift()!;
      $('radio-name').textContent = r.name; $('radio-text').textContent = r.text;
      $('radio').classList.remove('hidden'); this.radioTimer = r.dur;
    }
    if (this.warnTimer > 0) { this.warnTimer -= dt; if (this.warnTimer <= 0) $('warning').classList.add('hidden'); }
    if (this.hitTimer > 0) { this.hitTimer -= dt; if (this.hitTimer <= 0) $('hitmarker').classList.remove('on', 'crit'); }
    if (this.critTimer > 0) { this.critTimer -= dt; if (this.critTimer <= 0) $('crit-pop').classList.remove('show'); }
    this.dmgTimer = Math.max(0, this.dmgTimer - dt * 1.1);
    ($('damage-vignette') as HTMLElement).style.opacity = `${Math.max(this.dmgTimer, s.armor < 0.2 ? 0.16 + Math.sin(performance.now() * 0.008) * 0.07 : 0)}`;

    const dirEl = $('dmg-dir');
    if (this.dmgDirTimer > 0) {
      this.dmgDirTimer -= dt;
      dirEl.style.opacity = `${Math.min(1, this.dmgDirTimer * 1.5)}`;
      dirEl.style.transform = `rotate(${THREE.MathUtils.radToDeg(this.dmgDirAngle)}deg)`;
    } else dirEl.style.opacity = '0';

    this.updateObjective(s.camera as THREE.PerspectiveCamera, s.playerPos, !!s.lock);
    const lock = $('lock');
    if (s.lock) {
      const p = s.lock.pos.clone().project(s.camera);
      if (p.z < 1) {
        lock.classList.remove('hidden'); lock.classList.toggle('locked', s.lock.done);
        lock.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
        lock.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
        $('lock-name').textContent = s.lock.name;
        $('lock-dist').textContent = `${Math.round(s.lock.dist)}M`;
        ($('lock-hp') as HTMLElement).style.width = `${Math.max(0, s.lock.hpFrac) * 100}%`;
        const pr = THREE.MathUtils.clamp(s.lock.progress, 0, 1);
        ($('lock-arc') as unknown as SVGCircleElement).style.strokeDashoffset = `${238.8 * (1 - pr)}`;
        if (!s.lock.done) ($('lock-brackets') as unknown as SVGGElement).style.transform = `scale(${1.9 - pr * 0.9})`;
        else ($('lock-brackets') as unknown as SVGGElement).style.transform = '';
      } else lock.classList.add('hidden');
    } else lock.classList.add('hidden');

    this.updateCompass(s.yaw, s.playerPos);
    this.drawRadar(s.playerPos, s.yaw, s.legYaw, s.blips);
  }

  private drawRadar(pos: THREE.Vector3, torsoYaw: number, legYaw: number, blips: RadarBlip[]) {
    const ctx = this.radarCtx, R = 80, range = 240;
    ctx.clearRect(0, 0, 160, 160);
    ctx.strokeStyle = 'rgba(255,181,71,0.18)'; ctx.lineWidth = 1;
    for (const r of [26, 52, 76]) { ctx.beginPath(); ctx.arc(R, R, r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(R, 4); ctx.lineTo(R, 156); ctx.moveTo(4, R); ctx.lineTo(156, R); ctx.stroke();

    const sweep = (performance.now() * 0.002) % (Math.PI * 2);
    ctx.beginPath(); ctx.moveTo(R, R); ctx.arc(R, R, 76, sweep - 0.35, sweep); ctx.closePath();
    ctx.fillStyle = 'rgba(255,181,71,0.08)'; ctx.fill();

    ctx.beginPath(); ctx.moveTo(R, R); ctx.arc(R, R, 74, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45); ctx.closePath();
    ctx.fillStyle = 'rgba(127,227,255,0.14)'; ctx.fill();

    const legRel = torsoYaw - legYaw;
    const lx = R + Math.sin(legRel) * 20, ly = R - Math.cos(legRel) * 20;
    ctx.strokeStyle = '#7fe3ff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(R, R); ctx.lineTo(lx, ly); ctx.stroke();

    const sin = Math.sin(torsoYaw), cos = Math.cos(torsoYaw);
    const toRadar = (wx: number, wz: number) => {
      const dx = wx - pos.x, dz = wz - pos.z;
      const fwd = dx * sin + dz * cos;
      const right = -dx * cos + dz * sin;
      const scale = 72 / range;
      let rx = right * scale, ry = -fwd * scale;
      const d = Math.hypot(rx, ry);
      if (d > 72) { rx *= 72 / d; ry *= 72 / d; }
      return [R + rx, R + ry] as const;
    };

    if (this.waypoint) {
      const [wx, wy] = toRadar(this.waypoint.x, this.waypoint.z);
      ctx.fillStyle = '#ffb547';
      ctx.beginPath(); ctx.moveTo(wx, wy - 5); ctx.lineTo(wx + 5, wy); ctx.lineTo(wx, wy + 5); ctx.lineTo(wx - 5, wy); ctx.closePath(); ctx.fill();
    }

    for (const b of blips) {
      const [bx, by] = toRadar(b.x, b.z);
      if (b.kind === 'repair') {
        ctx.fillStyle = '#4bff9e'; ctx.fillRect(bx - 3, by - 3, 6, 6);
      } else if (b.kind === 'overdrive') {
        ctx.fillStyle = '#7fe3ff'; ctx.fillRect(bx - 3.5, by - 3.5, 7, 7);
      } else if (b.kind === 'boss') {
        ctx.fillStyle = '#ff2818';
        ctx.beginPath(); ctx.moveTo(bx, by - 7); ctx.lineTo(bx + 7, by); ctx.lineTo(bx, by + 7); ctx.lineTo(bx - 7, by); ctx.closePath(); ctx.fill();
      } else if (b.kind === 'relay') {
        ctx.fillStyle = '#ff6a30';
        ctx.fillRect(bx - 4, by - 4, 8, 8);
      } else {
        ctx.fillStyle = b.kind === 'drone' ? '#ffda55' : b.kind === 'tank' ? '#ff7d30' : b.kind === 'turret' ? '#ff9944' : '#ff3a28';
        ctx.beginPath(); ctx.arc(bx, by, b.kind === 'drone' ? 3 : 4.2, 0, Math.PI * 2); ctx.fill();
      }
    }

    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(R, R - 5); ctx.lineTo(R + 4, R + 4); ctx.lineTo(R - 4, R + 4); ctx.closePath(); ctx.fill();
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
