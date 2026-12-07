import * as THREE from 'three';
import type { Game } from './context';
import type { Player } from './player';
import type { Projectiles } from './projectiles';
import { Drone, Enemy, HoverTank, WalkerMech } from './enemies';
import { heightAt } from '../world/terrain';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const ease = (t: number) => t * t * (3 - 2 * t);

interface Waiter { t: number; resolve: () => void }

export class Mission {
  enemies: Enemy[] = [];
  boss: WalkerMech | null = null;
  stage = 0;
  private waiters: Waiter[] = [];
  private conds: { fn: () => boolean; resolve: () => void }[] = [];
  private runId = 0;
  onEnd?: (win: boolean) => void;

  constructor(private g: Game, private player: Player, private proj: Projectiles) {
    player.onDeath = () => this.fail();
  }

  private wait(sec: number) { return new Promise<void>((resolve) => this.waiters.push({ t: sec, resolve })); }
  private until(fn: () => boolean) { return new Promise<void>((resolve) => this.conds.push({ fn, resolve })); }
  private guard(id: number) { if (id !== this.runId) throw new Error('aborted'); }

  update(dt: number) {
    for (let i = this.waiters.length - 1; i >= 0; i--) { const w = this.waiters[i]; w.t -= dt; if (w.t <= 0) { this.waiters.splice(i, 1); w.resolve(); } }
    for (let i = this.conds.length - 1; i >= 0; i--) { const c = this.conds[i]; if (c.fn()) { this.conds.splice(i, 1); c.resolve(); } }
    for (const e of this.enemies) e.update(dt);
    if (this.boss) this.g.hud.boss(this.boss.alive, this.boss.hp / this.boss.maxHp);
    const alive = this.enemies.filter((e) => e.alive).length;
    this.g.audio.setIntensity(Math.min(1, alive / 5 + (this.boss?.alive ? 0.6 : 0)));
  }

  private spawn<T extends Enemy>(e: T) {
    this.enemies.push(e); this.g.targets.push(e);
    return e;
  }
  private drone(x: number, z: number) { return this.spawn(new Drone(this.g, this.proj, this.player, V(x, heightAt(x, z) + 60, z))); }
  private tank(x: number, z: number) { return this.spawn(new HoverTank(this.g, this.proj, this.player, V(x, heightAt(x, z) + 2, z))); }
  private scout(x: number, z: number) { return this.spawn(new WalkerMech(this.g, this.proj, this.player, V(x, 0, z), false)); }
  private aliveCount() { return this.enemies.filter((e) => e.alive).length; }

  private clearEnemies() {
    for (const e of this.enemies) e.dispose();
    this.enemies = []; this.boss = null;
    this.g.targets = this.g.targets.filter((t) => t === this.player);
    this.proj.clear();
    this.g.hud.boss(false);
  }

  start(fromStage = 0) {
    const id = ++this.runId;
    this.waiters.length = 0; this.conds.length = 0;
    this.clearEnemies();
    this.run(id, fromStage).catch((e) => { if (e?.message !== 'aborted') console.error(e); });
  }

  private async run(id: number, from: number) {
    const g = this.g, p = this.player, hud = g.hud;
    const spawns = [V(4, 0, 300), V(0, 0, 150), V(10, 0, -10)];
    this.stage = from;
    p.spawn(spawns[from].x, spawns[from].z, Math.PI);
    if (from === 0) await this.intro(id);
    else { hud.fade(false); p.controllable = true; g.input.enabled = true; }
    this.guard(id);

    if (from <= 0) {
      this.stage = 0;
      hud.objective('Destroy the enemy forward patrol');
      hud.setWaypoint(V(0, 0, 130));
      hud.radio('COMMAND', 'Wolf-1, drones and hover armor at the outpost ahead. Clear them out.', 4.5);
      for (const [x, z] of [[-30, 170], [25, 160], [0, 140], [-15, 125], [35, 120], [-40, 140]]) this.drone(x, z);
      await this.wait(5); this.guard(id);
      this.tank(-50, 120); this.tank(45, 110); this.tank(0, 90);
      hud.radio('COMMAND', 'Hover tanks charging railguns — watch for the blue glow and break line of sight.', 5);
      await this.until(() => this.aliveCount() <= 2); this.guard(id);
      hud.radio('COMMAND', 'Reinforcements inbound from the north!', 3);
      for (const [x, z] of [[-20, 90], [20, 85], [0, 70]]) this.drone(x, z);
      this.tank(30, 70);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      hud.radio('COMMAND', 'Outpost clear. Good shooting, Wolf.', 3.5);
      await this.wait(2.5); this.guard(id);
    }
    if (from <= 1) {
      this.stage = 1;
      hud.objective('Advance to the refinery district');
      hud.setWaypoint(V(12, 0, 10));
      await this.until(() => p.pos.distanceTo(V(12, p.pos.y, 10)) < 45); this.guard(id);
      hud.radio('COMMAND', 'Contact! Enemy mechs decloaking on your flanks — ambush!', 4);
      hud.warn('AMBUSH', 2);
      g.audio.play('ui_beep', { volume: 0.6, rate: 0.7 });
      this.scout(-40, -30); this.scout(55, -15); this.scout(10, -60);
      for (const [x, z] of [[-20, -50], [30, -60], [0, -70], [-35, -10]]) this.drone(x, z);
      await this.wait(7); this.guard(id);
      this.tank(-60, -80); this.tank(50, -70);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      hud.radio('COMMAND', 'Refinery secure. Something big is moving at the comms plaza…', 4);
      await this.wait(3); this.guard(id);
    }
    this.stage = 2;
    hud.objective('Push to the comms plaza');
    hud.setWaypoint(V(30, 0, -200));
    await this.until(() => p.pos.distanceTo(V(30, p.pos.y, -200)) < 70); this.guard(id);
    await this.bossIntro(id);
    hud.objective('Destroy the WARLORD');
    hud.setWaypoint(null);
    this.boss!.onPhase2 = () => {
      hud.radio('VARN', 'You think you can stop me? Swarm, tear him apart!', 4);
      hud.warn('WARLORD ENRAGED', 2);
      for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; this.drone(this.boss!.pos.x + Math.cos(a) * 50, this.boss!.pos.z + Math.sin(a) * 50); }
    };
    await this.until(() => !this.boss!.alive); this.guard(id);
    await this.victory(id);
  }

  private cine(fn: (cam: THREE.PerspectiveCamera, dt: number) => void) { this.player.rig.cinematic = fn; }

  private async intro(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.controllable = false; g.input.enabled = false;
    hud.setCinematic(true);
    const land = p.pos.clone();
    p.pos.y += 160; p.body.root.position.copy(p.pos);
    let t = 0;
    // shot 1: slow push over the burning city toward the drop zone
    this.cine((cam, dt) => {
      t += dt;
      const k = ease(Math.min(1, t / 9));
      cam.position.lerpVectors(V(70, 14, 250), V(42, 7, 282), k);
      cam.lookAt(V(-20, 22, 300).lerp(land.clone().setY(land.y + 24), k));
      cam.fov = 42; cam.updateProjectionMatrix();
    });
    hud.fade(false);
    await this.wait(1.5); this.guard(id);
    hud.titleCard('OPERATION', 'IRON WOLF');
    await this.wait(3); this.guard(id);
    hud.radio('COMMAND', 'Kessel Front, 0600. Dropship on approach — Wolf-1, prepare for hot drop.', 4.5);
    await this.wait(4); this.guard(id);
    // shot 2: the mech plummets from the sky, jets burning
    t = 0;
    const dropT = 3.2;
    p.invulnerable = true;
    this.cine((cam, dt) => {
      t += dt;
      const k = Math.min(1, t / dropT);
      p.pos.y = land.y + 160 * (1 - k * k);
      p.body.root.position.copy(p.pos);
      for (const s of ['L_Foot', 'R_Foot']) {
        const f = p.body.boneWorld(s, new THREE.Vector3());
        g.fx.fire.spawn({ pos: f, vel: V(0, -30, 0), life: 0.2, size: 3, sizeEnd: 1, color: 0x9fd8ff, colorEnd: 0xff6a20, alpha: 1.6, alphaEnd: 0 });
        g.fx.smoke.spawn({ pos: f, vel: V((Math.random() - 0.5) * 2, 4, (Math.random() - 0.5) * 2), life: 2.5, size: 2, sizeEnd: 7, color: 0x6a645c, alpha: 0.5, alphaEnd: 0, drag: 0.8 });
      }
      cam.position.set(land.x - 5, land.y + 4, land.z - 48);
      cam.lookAt(p.pos.clone().setY(p.pos.y + 6));
      cam.fov = 50; cam.updateProjectionMatrix();
    });
    g.audio.play('jumpjet_loop', { volume: 0.8, rate: 0.8 });
    await this.wait(dropT); this.guard(id);
    p.pos.copy(land);
    g.fx.explosion(land.clone().setY(land.y + 1), 0.8, { debris: 14 });
    g.fx.shake = 1.6;
    g.audio.play('step', { volume: 1.4, rate: 0.6 });
    g.renderer.pulseChroma(0.8);
    // shot 3: low hero orbit as the dust settles
    t = 0;
    g.renderer.setCinematic(true, land.clone().setY(land.y + 8));
    this.cine((cam, dt) => {
      t += dt;
      const a = 2.3 + t * 0.12;
      cam.position.set(land.x + Math.sin(a) * 30, land.y + 4 + t * 0.6, land.z + Math.cos(a) * 30);
      cam.lookAt(land.clone().setY(land.y + 8));
      cam.fov = 38; cam.updateProjectionMatrix();
    });
    await this.wait(1); this.guard(id);
    hud.radio('WOLF-1', 'Wolf-1 is down and operational. Weapons hot.', 3.5);
    await this.wait(3.5); this.guard(id);
    g.renderer.setCinematic(false);
    this.player.rig.cinematic = null;
    p.rig.yaw = Math.PI; p.rig.pitch = -0.06;
    p.rig.snap(p.pos, p.body.height);
    hud.setCinematic(false);
    p.invulnerable = false;
    p.controllable = true; g.input.enabled = true; g.input.lock();
  }

  private async bossIntro(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.controllable = false; p.vel.set(0, 0, 0); p.laserT = 0;
    hud.setCinematic(true);
    for (const e of this.enemies) if (e.alive && !(e instanceof WalkerMech)) e.damage(9999, e.pos);
    const bp = V(32, 0, -238);
    const boss = this.spawn(new WalkerMech(g, this.proj, p, bp, true));
    this.boss = boss;
    boss.intro = true;
    const bpos = boss.pos.clone();
    const dur = boss.body.playOnce('intro', 0.2) || 4;
    let t = 0;
    g.renderer.setCinematic(true, bpos.clone().setY(bpos.y + 12));
    const base = Math.atan2(p.pos.x - bpos.x, p.pos.z - bpos.z);
    let camA = base;
    for (let i = 0; i < 24; i++) {
      const a = base + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.26;
      let clear = true;
      for (let d = 6; d <= 36; d += 3) { const q = V(bpos.x + Math.sin(a) * d, 0, bpos.z + Math.cos(a) * d); q.y = heightAt(q.x, q.z) + 4; if (g.level.inside(q)) { clear = false; break; } }
      if (clear) { camA = a; break; }
    }
    this.cine((cam, dt) => {
      t += dt;
      const k = ease(Math.min(1, t / dur));
      const dir = V(Math.sin(camA), 0, Math.cos(camA));
      const side = V(dir.z, 0, -dir.x);
      cam.position.copy(bpos).addScaledVector(dir, 32 - k * 8).addScaledVector(side, 5).setY(heightAt(bpos.x + dir.x * 30, bpos.z + dir.z * 30) + 2.5 + k * 2);
      cam.lookAt(bpos.clone().setY(bpos.y + 13));
      cam.fov = 40 - k * 6; cam.updateProjectionMatrix();
    });
    g.audio.play('explosion', { volume: 0.8, rate: 0.5 });
    await this.wait(0.8); this.guard(id);
    hud.titleCard('ASSAULT-CLASS  ·  PILOT: "BUTCHER" VARN', 'WARLORD');
    g.fx.shake = 0.8;
    await this.wait(Math.max(2.5, dur - 0.8)); this.guard(id);
    hud.radio('VARN', 'Kessel belongs to me, little wolf.', 3.5);
    boss.body.endOneShot(0.5);
    await this.wait(1); this.guard(id);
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
    g.timeScale = 0.25;
    const c = boss.pos.clone();
    let t = 0;
    g.renderer.setCinematic(true, c.clone().setY(c.y + 9));
    this.cine((cam, dt) => {
      t += dt;
      const a = t * 0.35;
      cam.position.set(c.x + Math.sin(a) * 36, c.y + 6 + t * 0.8, c.z + Math.cos(a) * 36);
      cam.lookAt(c.clone().setY(c.y + 8));
      cam.fov = 42; cam.updateProjectionMatrix();
    });
    await this.wait(0.8); this.guard(id);
    g.timeScale = 1;
    await this.wait(4); this.guard(id);
    hud.radio('COMMAND', 'WARLORD is down! Kessel Front is ours. Outstanding, Wolf-1.', 4.5);
    t = 0;
    const pp = p.pos.clone();
    this.cine((cam, dt) => {
      t += dt;
      cam.position.set(pp.x - 20 - t * 1.5, pp.y + 4 + t * 2.4, pp.z + 22 + t * 1.2);
      cam.lookAt(pp.clone().setY(pp.y + 8 + t * 0.6));
      cam.fov = 45; cam.updateProjectionMatrix();
    });
    g.renderer.setCinematic(true, pp.clone().setY(pp.y + 8));
    await this.wait(5); this.guard(id);
    hud.fade(true);
    await this.wait(1.4); this.guard(id);
    g.renderer.setCinematic(false);
    this.onEnd?.(true);
  }

  private async fail() {
    const id = this.runId, g = this.g;
    g.hud.radio('COMMAND', 'Wolf-1 is down! Wolf-1, respond!', 3);
    g.timeScale = 0.4;
    await this.wait(1.2);
    if (id !== this.runId) return;
    g.timeScale = 1;
    g.hud.fade(true);
    await this.wait(1.5);
    if (id !== this.runId) return;
    this.onEnd?.(false);
  }
}
