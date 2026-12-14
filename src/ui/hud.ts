import * as THREE from 'three';
import type { DamageKind } from '../game/context';

const $ = (id: string) => document.getElementById(id)!;

const PORTRAIT_SVG: Record<string, string> = {
  HASK: `<svg viewBox="0 0 48 48" width="42" height="42"><path d="M10 38 C10 29 14 25 24 25 C34 25 38 29 38 38 Z" fill="rgba(255,181,71,0.16)" stroke="#ffb547" stroke-width="1.4"/><rect x="14" y="10" width="20" height="16" rx="5" fill="rgba(20,24,28,0.9)" stroke="#ffb547" stroke-width="1.4"/><path d="M16 17 H32 V21 H16 Z" fill="#ffb547" opacity="0.85"/><path d="M11 16 V23 M37 16 V23 M37 22 L30 25" stroke="#ffb547" stroke-width="1.6" fill="none"/></svg>`,
  MARA: `<svg viewBox="0 0 48 48" width="42" height="42"><path d="M9 38 C10 29 15 26 24 26 C33 26 38 29 39 38 Z" fill="rgba(127,227,255,0.15)" stroke="#7fe3ff" stroke-width="1.4"/><path d="M15 11 L24 8 L33 11 L35 23 L24 27 L13 23 Z" fill="rgba(16,24,30,0.92)" stroke="#7fe3ff" stroke-width="1.4"/><path d="M16 16 L24 19 L32 16 L31 20 L24 22 L17 20 Z" fill="#7fe3ff" opacity="0.9"/></svg>`,
  VARN: `<svg viewBox="0 0 48 48" width="42" height="42"><path d="M8 38 L13 26 L24 24 L35 26 L40 38 Z" fill="rgba(255,64,40,0.18)" stroke="#ff4028" stroke-width="1.5"/><path d="M13 10 L24 7 L35 10 L36 22 L24 26 L12 22 Z" fill="rgba(24,14,14,0.95)" stroke="#ff4028" stroke-width="1.5"/><path d="M15 16 L23 18 L17 20 Z M33 16 L25 18 L31 20 Z" fill="#ff3820"/></svg>`,
  KORR: `<svg viewBox="0 0 48 48" width="42" height="42"><path d="M7 38 L12 25 L24 23 L36 25 L41 38 Z" fill="rgba(255,120,32,0.18)" stroke="#ff7a20" stroke-width="1.5"/><path d="M12 12 L19 7 H29 L36 12 L35 23 L24 27 L13 23 Z" fill="rgba(26,16,12,0.96)" stroke="#ff7a20" stroke-width="1.5"/><path d="M15 15 H33 V19 L24 21 L15 19 Z" fill="#ffb020"/><path d="M24 7 V14" stroke="#ff7a20" stroke-width="1.4"/></svg>`,
};

interface DmgFloat {
  el: HTMLElement;
  worldPos: THREE.Vector3;
  age: number;
  maxAge: number;
  ox: number;
  oy: number;
}
interface DmgPending {
  pos: THREE.Vector3;
  sum: number;
  kind: DamageKind;
  t: number;
}

export interface RadarBlip { x: number; z: number; kind: 'drone' | 'tank' | 'scout' | 'boss' | 'repair' | 'overdrive' | 'relay' | 'turret' | 'gunship' | 'ally' }
export interface LockInfo { pos: THREE.Vector3; done: boolean; name: string; hpFrac: number; dist: number; progress: number }

export class Hud {
  private root = $('hud');
  private radarCtx = ($('radar') as HTMLCanvasElement).getContext('2d')!;
  private radioTimer = 0;
  private radioQueue: { name: string; text: string; dur: number; voiceId?: string }[] = [];
  onRadioVoice?: (voiceId: string) => void;
  private dmgFloats: DmgFloat[] = [];
  private dmgPending = new Map<object, DmgPending>();
  private _proj = new THREE.Vector3();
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
    document.getElementById('touch-skip')?.classList.toggle('hidden', !(on && skippable));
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

  radio(name: string, text: string, dur = 4, voiceId?: string) { this.radioQueue.push({ name, text, dur, voiceId }); }
  clearRadio() { this.radioQueue.length = 0; this.radioTimer = 0; $('radio').classList.add('hidden'); }

  /** Refined, non-gaudy military damage telemetry (aggregates rapid hits per target over 135ms). */
  pushDamageNumber(target: object, worldPos: THREE.Vector3, amount: number, kind: DamageKind = 'normal') {
    if (amount < 4) return;
    const prev = this.dmgPending.get(target);
    if (prev) {
      prev.sum += amount;
      prev.pos.copy(worldPos);
      if (kind === 'crit' || kind === 'blast' || kind === 'stagger') prev.kind = kind;
    } else {
      this.dmgPending.set(target, { pos: worldPos.clone(), sum: amount, kind, t: 0.135 });
    }
  }

  private spawnDamageFloat(worldPos: THREE.Vector3, amount: number, kind: DamageKind) {
    const layer = $('dmg-layer');
    if (!layer) return;
    while (this.dmgFloats.length >= 12) {
      const old = this.dmgFloats.shift()!;
      old.el.remove();
    }
    const el = document.createElement('div');
    const val = Math.round(amount);
    el.className = `df df-${kind}`;
    el.innerHTML = kind === 'crit' && val >= 35 ? `<i class="df-tag">CRIT</i>${val}` : `${val}`;
    layer.appendChild(el);
    this.dmgFloats.push({
      el,
      worldPos: worldPos.clone(),
      age: 0,
      maxAge: kind === 'crit' || kind === 'blast' ? 0.64 : 0.52,
      ox: (Math.random() - 0.5) * 44,
      oy: -16 - Math.random() * 14,
    });
  }

  private updateDamageFloats(dt: number, cam: THREE.Camera) {
    for (const [k, p] of this.dmgPending) {
      p.t -= dt;
      if (p.t <= 0) {
        this.spawnDamageFloat(p.pos, p.sum, p.kind);
        this.dmgPending.delete(k);
      }
    }
    for (let i = this.dmgFloats.length - 1; i >= 0; i--) {
      const f = this.dmgFloats[i];
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.el.remove();
        this.dmgFloats.splice(i, 1);
        continue;
      }
      const p = this._proj.copy(f.worldPos).project(cam);
      if (p.z > 1) { f.el.style.opacity = '0'; continue; }
      const u = f.age / f.maxAge;
      const sx = (p.x * 0.5 + 0.5) * innerWidth + f.ox;
      const sy = (-p.y * 0.5 + 0.5) * innerHeight + f.oy - u * 24;
      const alpha = u < 0.14 ? u / 0.14 : Math.max(0, 1 - (u - 0.35) / 0.65);
      f.el.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%)`;
      f.el.style.opacity = alpha.toFixed(2);
    }
  }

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

  boss(show: boolean, frac = 1, name?: string, staggerFrac = 0, staggered = false) {
    const el = $('boss');
    el.classList.toggle('hidden', !show);
    el.classList.toggle('staggered', staggered);
    if (name) $('boss-name').textContent = name;
    ($('boss-fill') as HTMLElement).style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
    const sf = $('boss-stagger-fill') as HTMLElement | null;
    if (sf) sf.style.width = `${Math.max(0, Math.min(1, staggerFrac)) * 100}%`;
    const st = $('boss-stagger-tag');
    if (st) st.textContent = staggered ? 'ARMOR BREACHED · 1.5x DMG' : 'STAGGER';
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
    armor: number; heat: number; fuel: number; missileCd: number; laserCd: number; dashCd: number; ventCd: number; shieldCd?: number; shieldActive?: boolean; strikeCharge?: number;
    grounded?: boolean; slamCd?: number;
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
    const shEl = $('w-shield');
    if (shEl) {
      shEl.classList.toggle('cooldown', !s.shieldActive && (s.shieldCd ?? 0) > 0);
      $('shield-cd').textContent = s.shieldActive ? 'ACTIVE' : (s.shieldCd ?? 0) > 0 ? (s.shieldCd ?? 0).toFixed(1) : 'READY';
    }
    const stEl = $('w-strike');
    if (stEl) {
      const ch = Math.floor(s.strikeCharge ?? 0);
      stEl.classList.toggle('cooldown', ch < 100);
      stEl.classList.toggle('ready', ch >= 100);
      $('strike-cd').textContent = ch >= 100 ? 'READY' : `${ch}%`;
    }
    $('w-cannon').classList.toggle('cooldown', s.shutdown);

    // Sync mobile touch combat button states (zero DOM overhead when hidden)
    if (document.body.classList.contains('is-touch')) {
      const syncBtn = (id: string, cdId: string, cd: number, text?: string) => {
        const b = document.getElementById(id);
        if (!b) return;
        b.classList.toggle('cd', cd > 0);
        const em = document.getElementById(cdId);
        if (em) em.textContent = text !== undefined ? text : (cd > 0 ? cd.toFixed(1) : '');
      };
      syncBtn('t-missile', 't-missile-cd', s.missileCd);
      syncBtn('t-laser', 't-laser-cd', s.laserCd);
      syncBtn('t-dash', 't-dash-cd', s.dashCd);
      syncBtn('t-shield', 't-shield-cd', s.shieldActive ? 0 : (s.shieldCd ?? 0), s.shieldActive ? 'ON' : (s.shieldCd ?? 0) > 0 ? (s.shieldCd ?? 0).toFixed(1) : '');
      syncBtn('t-vent', 't-vent-cd', s.ventCd);
      document.getElementById('t-vent')?.classList.toggle('hot', s.heat >= 68 && s.ventCd <= 0);
      const ch = Math.floor(s.strikeCharge ?? 0);
      const stBtn = document.getElementById('t-strike');
      if (stBtn) {
        stBtn.classList.toggle('cd', ch < 100);
        stBtn.classList.toggle('ready', ch >= 100);
        const sem = document.getElementById('t-strike-cd');
        if (sem) sem.textContent = ch >= 100 ? 'GO!' : `${ch}%`;
      }
      document.getElementById('t-slam')?.classList.toggle('hidden', !!s.grounded || (s.slamCd ?? 0) > 0);
      document.getElementById('t-fire')?.classList.toggle('cd', s.shutdown);
    }

    $('score-val').textContent = s.score.toLocaleString();
    const comboEl = $('combo-val');
    comboEl.classList.toggle('hidden', s.combo < 2);
    if (s.combo >= 2) comboEl.textContent = `x${s.combo} COMBO`;

    if (this.radioTimer > 0) { this.radioTimer -= dt; if (this.radioTimer <= 0) $('radio').classList.add('hidden'); }
    if (this.radioTimer <= 0 && this.radioQueue.length) {
      const r = this.radioQueue.shift()!;
      const box = $('radio');
      $('radio-name').textContent = r.name === 'HASK' ? 'CMDR. HASK · LONG NIGHT' : r.name === 'MARA' ? 'CAPT. MARA · WOLF-1' : r.name === 'VARN' ? 'OVERLORD VARN · DOMINION' : r.name === 'KORR' ? 'GEN. KORR · IRON TIDE' : r.name;
      $('radio-text').textContent = r.text;
      const port = $('radio-portrait');
      if (port) port.innerHTML = PORTRAIT_SVG[r.name] ?? PORTRAIT_SVG.HASK;
      box.dataset.who = r.name === 'KORR' ? 'varn' : r.name.toLowerCase();
      box.classList.remove('hidden'); this.radioTimer = r.dur;
      if (r.voiceId) this.onRadioVoice?.(r.voiceId);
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

    this.updateDamageFloats(dt, s.camera);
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
        // Emerald '+' cross
        ctx.strokeStyle = '#4bff9e'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(bx - 4, by); ctx.lineTo(bx + 4, by); ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by + 4); ctx.stroke();
      } else if (b.kind === 'overdrive') {
        // Cyan diamond
        ctx.fillStyle = '#7fe3ff';
        ctx.beginPath(); ctx.moveTo(bx, by - 4.5); ctx.lineTo(bx + 4.5, by); ctx.lineTo(bx, by + 4.5); ctx.lineTo(bx - 4.5, by); ctx.closePath(); ctx.fill();
      } else if (b.kind === 'boss') {
        // Crimson crosshair diamond (Boss / Ironclad)
        ctx.fillStyle = '#ff2818';
        ctx.beginPath(); ctx.moveTo(bx, by - 7); ctx.lineTo(bx + 7, by); ctx.lineTo(bx, by + 7); ctx.lineTo(bx - 7, by); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(bx - 4, by); ctx.lineTo(bx + 4, by); ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by + 4); ctx.stroke();
      } else if (b.kind === 'relay') {
        // Pulsing orange relay box with inner core
        ctx.strokeStyle = '#ff6a30'; ctx.lineWidth = 1.5;
        ctx.strokeRect(bx - 4.5, by - 4.5, 9, 9);
        ctx.fillStyle = '#ffb547'; ctx.fillRect(bx - 1.5, by - 1.5, 3, 3);
      } else if (b.kind === 'drone') {
        // Sharp yellow-amber triangle
        ctx.fillStyle = '#ffd55a';
        ctx.beginPath(); ctx.moveTo(bx, by - 3.6); ctx.lineTo(bx + 3.4, by + 2.8); ctx.lineTo(bx - 3.4, by + 2.8); ctx.closePath(); ctx.fill();
      } else if (b.kind === 'tank') {
        // Armored orange rectangle
        ctx.fillStyle = '#ff7d30';
        ctx.fillRect(bx - 4.5, by - 2.6, 9, 5.2);
      } else if (b.kind === 'ally') {
        // Friendly Allied Wingman (Wolf-2 Kestrel) — crisp bright cyan chevron
        ctx.fillStyle = '#4ee8ff';
        ctx.beginPath(); ctx.moveTo(bx, by - 5.5); ctx.lineTo(bx + 4.5, by + 4); ctx.lineTo(bx, by + 1.8); ctx.lineTo(bx - 4.5, by + 4); ctx.closePath(); ctx.fill();
      } else if (b.kind === 'gunship') {
        // Heavy VTOL Assault Gunship — bold crimson-amber winged triangle
        ctx.fillStyle = '#ff5a22';
        ctx.beginPath(); ctx.moveTo(bx, by - 5.5); ctx.lineTo(bx + 6, by + 2.5); ctx.lineTo(bx - 6, by + 2.5); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#ffd55a'; ctx.lineWidth = 1.2; ctx.stroke();
      } else if (b.kind === 'turret') {
        // Hollow tactical diamond
        ctx.strokeStyle = '#ff9944'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(bx, by - 3.8); ctx.lineTo(bx + 3.8, by); ctx.lineTo(bx, by + 3.8); ctx.lineTo(bx - 3.8, by); ctx.closePath(); ctx.stroke();
      } else {
        // Scout mech crimson chevron
        ctx.strokeStyle = '#ff3a28'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(bx - 4, by - 2); ctx.lineTo(bx, by + 3.5); ctx.lineTo(bx + 4, by - 2); ctx.stroke();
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
