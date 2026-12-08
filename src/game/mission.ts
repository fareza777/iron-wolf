import * as THREE from 'three';
import type { Game } from './context';
import type { Player } from './player';
import type { Projectiles } from './projectiles';
import { Drone, Enemy, HoverTank, WalkerMech } from './enemies';
import { heightAt } from '../world/terrain';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const ease = (t: number) => t * t * (3 - 2 * t);

interface Waiter { t: number; resolve: () => void }
interface RepairDrop { mesh: THREE.Group; pos: THREE.Vector3; life: number }

export class Mission {
  enemies: Enemy[] = [];
  repairs: RepairDrop[] = [];
  boss: WalkerMech | null = null;
  stage = 0;
  private waiters: Waiter[] = [];
  private conds: { fn: () => boolean; resolve: () => void }[] = [];
  private runId = 0;
  private skipRequested = false;
  onEnd?: (win: boolean) => void;

  constructor(private g: Game, private player: Player, private proj: Projectiles) {
    player.onDeath = () => this.fail();
    addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Escape') this.skipRequested = true; });
  }

  private wait(sec: number, skippable = false) {
    return new Promise<void>((resolve) => {
      if (skippable && this.skipRequested) { resolve(); return; }
      const w: Waiter = { t: sec, resolve };
      this.waiters.push(w);
      if (skippable) {
        this.conds.push({ fn: () => this.skipRequested, resolve: () => { const idx = this.waiters.indexOf(w); if (idx >= 0) this.waiters.splice(idx, 1); resolve(); } });
      }
    });
  }
  private until(fn: () => boolean) { return new Promise<void>((resolve) => this.conds.push({ fn, resolve })); }
  private guard(id: number) { if (id !== this.runId) throw new Error('aborted'); }

  private spawnRepair(pos: THREE.Vector3) {
    const grp = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.4, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3aff96).multiplyScalar(2.4), toneMapped: false }),
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.0, 2.5, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3aff96).multiplyScalar(1.8), side: THREE.DoubleSide, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }),
    );
    ring.position.y = -1.2;
    grp.add(core, ring);
    const p = pos.clone(); p.y = heightAt(p.x, p.z) + 1.8;
    grp.position.copy(p);
    this.g.scene.add(grp);
    this.repairs.push({ mesh: grp, pos: p, life: 45 });
  }

  update(dt: number) {
    for (let i = this.waiters.length - 1; i >= 0; i--) { const w = this.waiters[i]; w.t -= dt; if (w.t <= 0) { this.waiters.splice(i, 1); w.resolve(); } }
    for (let i = this.conds.length - 1; i >= 0; i--) { const c = this.conds[i]; if (c.fn()) { this.conds.splice(i, 1); c.resolve(); } }
    for (const e of this.enemies) e.update(dt);

    // Update repair salvage drops
    const t = performance.now() * 0.003;
    for (let i = this.repairs.length - 1; i >= 0; i--) {
      const r = this.repairs[i];
      r.life -= dt;
      r.mesh.rotation.y += dt * 1.8;
      r.mesh.position.y = r.pos.y + Math.sin(t + i) * 0.4;
      const d = Math.hypot(this.player.pos.x - r.pos.x, this.player.pos.z - r.pos.z);
      if (d < 13 && this.player.alive) {
        this.player.heal(400);
        this.g.audio.play('ui_beep', { volume: 0.7, rate: 1.4 });
        this.g.hud.warn('ARMOR REPAIRED +400', 1.4);
        this.g.scene.remove(r.mesh);
        this.repairs.splice(i, 1);
      } else if (r.life <= 0) {
        this.g.scene.remove(r.mesh);
        this.repairs.splice(i, 1);
      }
    }

    if (this.boss) this.g.hud.boss(this.boss.alive, this.boss.hp / this.boss.maxHp);
    const alive = this.enemies.filter((e) => e.alive).length;
    this.g.audio.setIntensity(Math.min(1, alive / 4 + (this.boss?.alive ? 0.6 : 0)));
  }

  private spawn<T extends Enemy>(e: T, dropsRepair = false) {
    this.enemies.push(e); this.g.targets.push(e);
    if (dropsRepair) e.onDeath = () => this.spawnRepair(e.pos);
    return e;
  }
  private drone(x: number, z: number) { return this.spawn(new Drone(this.g, this.proj, this.player, V(x, heightAt(x, z) + 36, z))); }
  private tank(x: number, z: number) { return this.spawn(new HoverTank(this.g, this.proj, this.player, V(x, heightAt(x, z) + 2, z)), true); }
  private scout(x: number, z: number) { return this.spawn(new WalkerMech(this.g, this.proj, this.player, V(x, 0, z), false), true); }
  private aliveCount() { return this.enemies.filter((e) => e.alive).length; }

  private clearEnemies() {
    for (const e of this.enemies) e.dispose();
    for (const r of this.repairs) this.g.scene.remove(r.mesh);
    this.enemies = []; this.repairs = []; this.boss = null;
    this.g.targets = this.g.targets.filter((t) => t === this.player);
    this.proj.clear();
    this.g.hud.boss(false);
  }

  start(fromStage = 0) {
    const id = ++this.runId;
    this.waiters.length = 0; this.conds.length = 0; this.skipRequested = false;
    this.clearEnemies();
    this.run(id, fromStage).catch((e) => { if (e?.message !== 'aborted') console.error(e); });
  }

  private async run(id: number, from: number) {
    const g = this.g, p = this.player, hud = g.hud;
    const spawns = [V(0, 0, 290), V(0, 0, 125), V(16, 0, -90)];
    this.stage = from;
    p.spawn(spawns[from].x, spawns[from].z, Math.PI);
    if (from === 0) await this.intro(id);
    else { hud.fade(false); p.controllable = true; g.input.enabled = true; }
    this.guard(id);

    // === ZONE 1: HIGHWAY CHECKPOINT (clean, tactical opening) ===
    if (from <= 0) {
      this.stage = 0;
      hud.objective('Clear the highway checkpoint');
      hud.setWaypoint(V(0, 0, 145));
      hud.radio('HASK', 'Dominion patrol on Highway 9. Lock missiles with RMB — and watch those railguns.', 4.5);
      this.drone(-20, 170); this.drone(22, 160);
      this.tank(0, 130);
      await this.until(() => this.aliveCount() <= 1); this.guard(id);
      hud.radio('HASK', 'Second wave moving up from the outpost!', 3);
      this.drone(-26, 115); this.drone(26, 110);
      this.tank(-22, 105);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      hud.radio('HASK', 'Checkpoint clear. Push north into the refinery.', 3.5);
      await this.wait(2.0); this.guard(id);
    }

    // === ZONE 2: INDUSTRIAL REFINERY AMBUSH ===
    if (from <= 1) {
      this.stage = 1;
      hud.objective('Breach the industrial refinery');
      hud.setWaypoint(V(8, 0, 10));
      await this.until(() => p.pos.distanceTo(V(8, p.pos.y, 10)) < 55); this.guard(id);
      hud.radio('HASK', 'Ambush! Enemy Scout Mechs flanking from the refinery yard!', 4);
      hud.warn('ENEMY MECHS DETECTED', 1.8);
      g.audio.play('ui_beep', { volume: 0.6, rate: 0.7 });
      this.scout(-30, -30); this.scout(38, -22);
      this.drone(0, -45);
      await this.until(() => this.aliveCount() <= 1); this.guard(id);
      this.tank(16, -80); this.drone(-25, -70);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      hud.radio('HASK', 'Refinery clear. Massive reactor signature ahead at Kessel Comms Plaza…', 4);
      await this.wait(2.2); this.guard(id);
    }

    // === ZONE 3: KESSEL COMMS PLAZA — WARLORD BOSS ===
    this.stage = 2;
    hud.objective('Advance to Kessel Comms Plaza');
    hud.setWaypoint(V(22, 0, -170));
    await this.until(() => p.pos.distanceTo(V(22, p.pos.y, -185)) < 68); this.guard(id);
    await this.bossIntro(id);
    hud.objective('Destroy the WARLORD');
    hud.setWaypoint(null);
    this.boss!.onPhase2 = () => {
      hud.radio('VARN', 'Enough games. Burn him.', 3.8);
      hud.warn('WARLORD ENRAGED', 1.8);
      this.drone(this.boss!.pos.x - 40, this.boss!.pos.z + 25);
      this.drone(this.boss!.pos.x + 40, this.boss!.pos.z + 25);
    };
    await this.until(() => !this.boss!.alive); this.guard(id);
    await this.victory(id);
  }

  private cine(fn: (cam: THREE.PerspectiveCamera, dt: number) => void) { this.player.rig.cinematic = fn; }

  /** Punchy, dramatic 7-second hot-drop intro (skippable with SPACE). */
  private async intro(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.controllable = false; g.input.enabled = false; this.skipRequested = false;
    hud.setCinematic(true, true);
    const land = p.pos.clone();
    p.pos.y += 120; p.body.root.position.copy(p.pos);
    p.invulnerable = true;
    // Cold open: black screen + radio from the dropship
    hud.radio('HASK', 'Seventh Lance is gone, Mara. Kessel falls tonight unless you hold it.', 3.0);
    await this.wait(3.0, true); this.guard(id);
    hud.fade(false);
    hud.titleCard('OPERATION', 'IRON WOLF');

    let t = 0;
    const dropT = 2.8;
    p.body.setJetting(true);
    this.cine((cam, dt) => {
      t += dt;
      const k = Math.min(1, t / dropT);
      p.pos.y = land.y + 120 * (1 - k * k);
      p.body.root.position.copy(p.pos);
      for (const s of ['L_Foot', 'R_Foot']) {
        const f = p.body.boneWorld(s, new THREE.Vector3());
        g.fx.fire.spawn({ pos: f, vel: V(0, -28, 0), life: 0.16, size: 2.2, sizeEnd: 0.8, color: 0x9fd8ff, colorEnd: 0xff6a20, alpha: 1.4, alphaEnd: 0 });
      }
      cam.position.set(land.x + 18, land.y + 5, land.z - 28);
      cam.lookAt(p.pos.clone().setY(p.pos.y + 6));
      cam.fov = 48; cam.updateProjectionMatrix();
    });
    g.audio.play('jumpjet_loop', { volume: 0.7, rate: 0.85 });
    await this.wait(dropT, true); this.guard(id);

    p.pos.copy(land); p.body.setJetting(false); p.body.rig.squash(1.2);
    g.fx.explosion(land.clone().setY(land.y + 0.8), 0.75, { debris: 10 });
    g.fx.shake = 0.9;
    g.audio.play('step', { volume: 1.3, rate: 0.6 });

    if (!this.skipRequested) {
      t = 0;
      g.renderer.setCinematic(true, land.clone().setY(land.y + 7));
      this.cine((cam, dt) => {
        t += dt;
        const a = 2.4 + t * 0.22;
        cam.position.set(land.x + Math.sin(a) * 23, land.y + 4 + t * 0.7, land.z + Math.cos(a) * 23);
        cam.lookAt(land.clone().setY(land.y + 7));
        cam.fov = 40; cam.updateProjectionMatrix();
      });
      hud.radio('MARA', 'Wolf-1 on the ground. Reactor online. Weapons hot.', 3.0);
      await this.wait(3.2, true); this.guard(id);
    }

    g.renderer.setCinematic(false);
    this.player.rig.cinematic = null;
    p.rig.yaw = Math.PI; p.rig.pitch = -0.05;
    p.rig.snap(p.pos, p.body.height);
    hud.setCinematic(false);
    p.invulnerable = false;
    p.controllable = true; g.input.enabled = true; g.input.lock();
  }

  private async bossIntro(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.controllable = false; p.vel.set(0, 0, 0); p.laserT = 0; this.skipRequested = false;
    hud.setCinematic(true, true);
    for (const e of this.enemies) if (e.alive && !(e instanceof WalkerMech)) e.damage(9999, e.pos);
    const bp = V(22, 0, -230);
    const boss = this.spawn(new WalkerMech(g, this.proj, p, bp, true));
    this.boss = boss;
    boss.intro = true;
    const bpos = boss.pos.clone();
    const dur = Math.min(4.2, boss.body.playOnce('intro', 0.2) || 4.0);
    let t = 0;
    g.renderer.setCinematic(true, bpos.clone().setY(bpos.y + 11));
    this.cine((cam, dt) => {
      t += dt;
      const k = ease(Math.min(1, t / dur));
      cam.position.set(bpos.x - 10 + k * 6, bpos.y + 4 + k * 2, bpos.z + 32 - k * 6);
      cam.lookAt(bpos.clone().setY(bpos.y + 12));
      cam.fov = 42 - k * 6; cam.updateProjectionMatrix();
    });
    g.audio.play('explosion', { volume: 0.7, rate: 0.5 });
    hud.titleCard('ASSAULT-CLASS  ·  PILOT: "BUTCHER" VARN', 'WARLORD');
    g.fx.shake = 0.6;
    await this.wait(dur, true); this.guard(id);
    hud.radio('VARN', 'Kessel belongs to me, little wolf.', 3.2);
    boss.body.endOneShot(0.3);
    g.renderer.setCinematic(false);
    p.rig.cinematic = null;
    p.rig.yaw = Math.atan2(bpos.x - p.pos.x, bpos.z - p.pos.z); p.rig.pitch = 0.02;
    p.rig.snap(p.pos, p.body.height);
    hud.setCinematic(false);
    boss.intro = false;
    p.controllable = true;
  }

  private async victory(id: number) {
    const g = this.g, p = this.player, hud = g.hud, boss = this.boss!;
    p.controllable = false; p.invulnerable = true;
    for (const e of this.enemies) if (e.alive) e.damage(9999, e.pos);
    hud.setCinematic(true);
    g.timeScale = 0.28;
    const c = boss.pos.clone();
    let t = 0;
    g.renderer.setCinematic(true, c.clone().setY(c.y + 9));
    this.cine((cam, dt) => {
      t += dt;
      const a = t * 0.35;
      cam.position.set(c.x + Math.sin(a) * 34, c.y + 7 + t * 0.8, c.z + Math.cos(a) * 34);
      cam.lookAt(c.clone().setY(c.y + 8));
      cam.fov = 42; cam.updateProjectionMatrix();
    });
    await this.wait(0.8); this.guard(id);
    g.timeScale = 1;
    await this.wait(3.8); this.guard(id);
    hud.radio('HASK', 'Kessel is ours. Mara — the Dominion has a hundred more of those.', 4.5);
    t = 0;
    const pp = p.pos.clone();
    this.cine((cam, dt) => {
      t += dt;
      cam.position.set(pp.x - 18 - t * 1.2, pp.y + 5 + t * 2.0, pp.z + 22 + t * 1.2);
      cam.lookAt(pp.clone().setY(pp.y + 8));
      cam.fov = 44; cam.updateProjectionMatrix();
    });
    g.renderer.setCinematic(true, pp.clone().setY(pp.y + 8));
    hud.radio('MARA', 'Then send me a hundred more targets.', 3.5);
    await this.wait(4.5); this.guard(id);
    hud.fade(true);
    await this.wait(1.2); this.guard(id);
    g.renderer.setCinematic(false);
    this.onEnd?.(true);
  }

  private async fail() {
    const id = this.runId, g = this.g;
    g.hud.radio('HASK', 'Wolf-1 is down! Wolf-1, respond!', 3);
    g.timeScale = 0.4;
    await this.wait(1.2);
    if (id !== this.runId) return;
    g.timeScale = 1;
    g.hud.fade(true);
    await this.wait(1.4);
    if (id !== this.runId) return;
    this.onEnd?.(false);
  }
}
