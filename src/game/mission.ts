import * as THREE from 'three';
import type { Game, GameMode } from './context';
import type { Player } from './player';
import type { Projectiles } from './projectiles';
import { AegisDrone, AlliedWingman, AmmoCache, AssaultGunship, Drone, DropPodSystem, Enemy, ExplosiveBarrel, HoverTank, LaserTurret, MortarTank, RelayBeacon, WalkerMech } from './enemies';
import { pickUpgradeChoices, type FieldUpgrade } from './upgrades';
import { heightAt } from '../world/terrain';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const ease = (t: number) => t * t * (3 - 2 * t);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

interface Waiter { t: number; resolve: () => void }
export interface PickupDrop { mesh: THREE.Group; pos: THREE.Vector3; life: number; kind: 'repair' | 'overdrive' | 'blackbox'; boxId?: number; logText?: string }

const BLACK_BOXES: { zone: number; x: number; z: number; log: string }[] = [
  { zone: 0, x: -24, z: 245, log: 'WOLF-4 LOG: "Overpass is blown. Holding Highway 9 so the civ transports clear east..."' },
  { zone: 1, x: 132, z: 42, log: 'WOLF-6 LOG: "Dominion jammers locked our comms in the rail yard. Do not trust the radar."' },
  { zone: 2, x: 38, z: 20, log: 'WOLF-2 LOG: "Jackals ambushed us inside the refinery. Aim high — their head sensors crack fast."' },
  { zone: 3, x: -16, z: -150, log: 'WOLF-5 LOG: "AA flak tore through Long Night\'s escort. Pushing north to Comms Plaza alone."' },
  { zone: 4, x: 54, z: -165, log: 'WOLF-3 LOG: "Varn\'s Warlord took a full LRM salvo and kept walking. Jump when he slams the ground!"' },
  { zone: 5, x: -192, z: -156, log: 'COMPACT SCOUT LOG: "General Korr rigged the West Aquifer dam pumps with chemical injectors."' },
  { zone: 6, x: -208, z: 4, log: 'RECON LOG: "Korr\'s Mortar Tanks hold the red canyon viaduct. Keep moving or their shells box you in."' },
  { zone: 7, x: -186, z: 148, log: 'SABOTEUR LOG: "Ashen Fuel Depot feeds their orbital drop fleet. Blow the four silos to ground them."' },
  { zone: 8, x: 184, z: -162, log: 'INTEL LOG: "Sunken Reactor Yard powers the Dominion Citadel AA grid. Drop the three shield nodes."' },
  { zone: 9, x: 268, z: -240, log: 'CAPT. ILYIN LOG: "Seventh Lance ends here — or the Varn Dominion does. Reactor online."' },
];

export class Mission {
  enemies: Enemy[] = [];
  repairs: PickupDrop[] = [];
  boss: WalkerMech | null = null;
  wingman: AlliedWingman | null = null;
  readonly dropPods: DropPodSystem;
  private pendingDrops = 0;
  stage = 0;
  mode: GameMode = 'campaign';
  private waiters: Waiter[] = [];
  private conds: { fn: () => boolean; resolve: () => void }[] = [];
  private runId = 0;
  private skipRequested = false;
  private trackLabel = '';
  private trackFilter: ((e: Enemy) => boolean) | null = null;
  private trackGuideStationary = false;
  private lastTrackedCount = -1;
  onEnd?: (win: boolean) => void;
  onUpgradePrompt?: (choices: FieldUpgrade[], title: string) => Promise<FieldUpgrade>;
  onDropshipFlyby?: (from: THREE.Vector3, to: THREE.Vector3, dur?: number, flak?: boolean) => void;
  onSectorClear?: (scrapBonus: number) => void;
  onBlackBox?: (zoneIdx: number) => void;
  onMedalEvent?: (medalId: string) => void;
  collectedBoxes: number[] = [];

  constructor(private g: Game, private player: Player, private proj: Projectiles) {
    this.dropPods = new DropPodSystem(g);
    player.onDeath = () => this.fail();
    addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Escape') this.skipRequested = true; });
  }

  requestSkip() { this.skipRequested = true; }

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

  private spawnPickup(pos: THREE.Vector3, kind: 'repair' | 'overdrive' | 'blackbox' = 'repair', boxId?: number, logText?: string) {
    const grp = new THREE.Group();
    const col = kind === 'blackbox' ? 0xffc84a : kind === 'overdrive' ? 0x6ce8ff : 0x3aff96;
    const core = new THREE.Mesh(
      kind === 'blackbox' ? new THREE.BoxGeometry(1.7, 1.7, 1.7) : new THREE.OctahedronGeometry(1.5, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2.6), toneMapped: false }),
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.1, 2.7, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(1.9), side: THREE.DoubleSide, transparent: true, opacity: 0.78, depthWrite: false, toneMapped: false }),
    );
    ring.position.y = -1.2;
    grp.add(core, ring);
    const p = pos.clone(); p.y = heightAt(p.x, p.z) + 1.9;
    grp.position.copy(p);
    this.g.scene.add(grp);
    this.repairs.push({ mesh: grp, pos: p, life: kind === 'blackbox' ? 9999 : 55, kind, boxId, logText });
  }

  private spawnBlackBoxes() {
    for (const bb of BLACK_BOXES) {
      if (this.collectedBoxes.includes(bb.zone)) continue;
      this.spawnPickup(V(bb.x, 0, bb.z), 'blackbox', bb.zone, bb.log);
    }
  }

  update(dt: number) {
    for (let i = this.waiters.length - 1; i >= 0; i--) { const w = this.waiters[i]; w.t -= dt; if (w.t <= 0) { this.waiters.splice(i, 1); w.resolve(); } }
    for (let i = this.conds.length - 1; i >= 0; i--) { const c = this.conds[i]; if (c.fn()) { this.conds.splice(i, 1); c.resolve(); } }
    for (const e of this.enemies) e.update(dt);
    this.dropPods.update(dt);
    this.wingman?.update(dt, this.enemies);

    // Update battlefield pickups (Repair Cores & Overdrive Cells)
    const t = performance.now() * 0.003;
    for (let i = this.repairs.length - 1; i >= 0; i--) {
      const r = this.repairs[i];
      r.life -= dt;
      r.mesh.rotation.y += dt * (r.kind === 'overdrive' ? 2.6 : 1.8);
      r.mesh.position.y = r.pos.y + Math.sin(t + i) * 0.45;
      const d = Math.hypot(this.player.pos.x - r.pos.x, this.player.pos.z - r.pos.z);
      if (d < 15 && this.player.alive) {
        if (r.kind === 'blackbox') {
          this.g.audio.play('ui_beep', { volume: 0.85, rate: 1.65 });
          this.g.hud.warn('7TH LANCE BLACK-BOX RECOVERED · +100 SCRAP', 2.4);
          if (r.logText) this.g.hud.radio('MARA', r.logText, 4.8);
          if (r.boxId !== undefined) this.onBlackBox?.(r.boxId);
        } else if (r.kind === 'overdrive') {
          this.player.activateOverdrive(8);
        } else {
          this.player.heal(480);
          this.g.audio.play('ui_beep', { volume: 0.7, rate: 1.4 });
          this.g.hud.warn('ARMOR REPAIRED +480', 1.4);
        }
        this.g.scene.remove(r.mesh);
        this.repairs.splice(i, 1);
      } else if (r.life <= 0) {
        this.g.scene.remove(r.mesh);
        this.repairs.splice(i, 1);
      }
    }

    if (this.boss) {
      const bTitle = this.boss.tier === 'dreadnought' ? 'APEX DREADNOUGHT · SIEGEBREAKER'
        : this.boss.tier === 'boss' ? 'WARLORD-CLASS ASSAULT MECH' : 'IRONCLAD SIEGE MECH';
      this.g.hud.boss(this.boss.alive, this.boss.hp / this.boss.maxHp, bTitle, this.boss.staggerFrac, this.boss.staggeredT > 0);
    }
    const alive = this.aliveCount();
    this.g.audio.setIntensity(Math.min(1, alive / 5 + (this.boss?.alive ? 0.6 : 0)));

    // Live remaining target counter in top-left HUD; guide icon ONLY attaches to stationary objective structures (Relays / Pumps / Silos / AA Nodes), NEVER moving enemies!
    if (this.trackFilter) {
      let count = 0;
      let nearest: Enemy | null = null, bestD = Infinity;
      for (const e of this.enemies) {
        if (!e.alive || !this.trackFilter(e)) continue;
        count++;
        if (this.trackGuideStationary) {
          const d = e.pos.distanceToSquared(this.player.pos);
          if (d < bestD) { bestD = d; nearest = e; }
        }
      }
      if (count !== this.lastTrackedCount) {
        this.lastTrackedCount = count;
        this.g.hud.objectiveSilent(count > 0 ? `${this.trackLabel} · ${count} LEFT` : this.trackLabel);
      }
      if (this.trackGuideStationary) this.g.hud.setWaypoint(nearest ? nearest.pos : null);
    }
  }

  private setCombatTracking(label: string, filter: ((e: Enemy) => boolean) | null, guideStationary = false) {
    this.trackLabel = label;
    this.trackFilter = filter;
    this.trackGuideStationary = guideStationary;
    this.lastTrackedCount = -1;
    if (filter && !guideStationary) this.g.hud.setWaypoint(null);
    this.g.hud.objective(label);
  }

  private spawn<T extends Enemy>(e: T, drop: 'none' | 'repair' | 'overdrive' = 'none') {
    this.enemies.push(e); this.g.targets.push(e);
    if (drop !== 'none') e.onDeath = () => this.spawnPickup(e.pos, drop);
    return e;
  }
  private drone(x: number, z: number, hpScale = 1) { return this.spawn(new Drone(this.g, this.proj, this.player, V(x, heightAt(x, z) + 34, z), hpScale)); }
  private aegis(x: number, z: number, hpScale = 1) { return this.spawn(new AegisDrone(this.g, this.proj, this.player, V(x, heightAt(x, z) + 26, z), hpScale), 'overdrive'); }
  private tank(x: number, z: number, drop: 'repair' | 'overdrive' = 'repair', hpScale = 1) { return this.spawn(new HoverTank(this.g, this.proj, this.player, V(x, heightAt(x, z) + 2, z), hpScale), drop); }
  private mortar(x: number, z: number, drop: 'repair' | 'overdrive' = 'repair', hpScale = 1) { return this.spawn(new MortarTank(this.g, this.proj, this.player, V(x, heightAt(x, z) + 2, z), hpScale), drop); }
  private scout(x: number, z: number, drop: 'repair' | 'overdrive' = 'repair', hpScale = 1) { return this.spawn(new WalkerMech(this.g, this.proj, this.player, V(x, 0, z), 'scout', hpScale), drop); }
  private ironclad(x: number, z: number, hpScale = 1) { return this.spawn(new WalkerMech(this.g, this.proj, this.player, V(x, 0, z), 'ironclad', hpScale), 'overdrive'); }
  private turret(x: number, z: number, hpScale = 1) { return this.spawn(new LaserTurret(this.g, this.proj, this.player, V(x, 0, z), hpScale)); }
  private relay(x: number, z: number, label = 'DOMINION RELAY', hpScale = 1, explosive = false) {
    return this.spawn(new RelayBeacon(this.g, this.proj, this.player, V(x, 0, z), label, hpScale, explosive), 'repair');
  }
  private barrel(x: number, z: number) { return this.spawn(new ExplosiveBarrel(this.g, this.proj, this.player, V(x, 0, z))); }
  private ammo(x: number, z: number) { return this.spawn(new AmmoCache(this.g, this.proj, this.player, V(x, 0, z))); }
  private gunship(x: number, z: number, drop: 'repair' | 'overdrive' = 'overdrive', hpScale = 1, bonusScrap = 0) {
    const gs = this.spawn(new AssaultGunship(this.g, this.proj, this.player, V(x, heightAt(x, z) + 28, z), hpScale), drop);
    if (bonusScrap > 0) {
      const prev = gs.onDeath;
      gs.onDeath = (e) => {
        prev?.(e);
        this.onSectorClear?.(bonusScrap);
        this.g.hud.warn(`HIGH-VALUE GUNSHIP DOWN · +${bonusScrap} SCRAP!`, 2.2);
      };
    }
    return gs;
  }
  private dropIn(x: number, z: number, spawnFn: () => void) {
    this.pendingDrops++;
    this.dropPods.drop(V(x, 0, z), () => {
      this.pendingDrops = Math.max(0, this.pendingDrops - 1);
      spawnFn();
    });
  }
  private deployWingman(x: number, z: number) {
    if (this.wingman) return;
    this.dropPods.drop(V(x, 0, z), () => {
      if (this.wingman) return;
      this.wingman = new AlliedWingman(this.g, this.proj, this.player, V(x, 0, z));
      this.g.hud.warn('ALLY DEPLOYED: WOLF-2 KESTREL', 2.2);
      this.g.hud.radio('HASK', 'Wolf-2 Kestrel has dropped on your flank, Mara! Push together!', 3.8);
    });
  }

  private aliveCount() { return this.pendingDrops + this.enemies.filter((e) => e.alive && e.countsAsHostile).length; }

  private clearEnemies() {
    for (const e of this.enemies) e.dispose();
    for (const r of this.repairs) this.g.scene.remove(r.mesh);
    this.dropPods.clear();
    this.pendingDrops = 0;
    this.wingman?.dispose();
    this.wingman = null;
    this.enemies = []; this.repairs = []; this.boss = null;
    this.trackFilter = null; this.lastTrackedCount = -1;
    this.g.targets = this.g.targets.filter((t) => t === this.player);
    this.proj.clear();
    this.g.hud.boss(false);
  }

  private async offerUpgrade(id: number, title: string) {
    // Between-sector field repair (+25% armor) keeps momentum fun and prevents frustrating low-HP starts!
    this.player.heal(Math.round(this.player.maxArmor * 0.25));
    if (!this.onUpgradePrompt) return;
    const choices = pickUpgradeChoices(3);
    if (this.g.input.qa) {
      choices[0].apply(this.g, this.player);
      return;
    }
    const picked = await this.onUpgradePrompt(choices, title);
    this.guard(id);
    picked.apply(this.g, this.player);
    this.g.audio.play('ui_beep', { volume: 0.75, rate: 1.5 });
    this.g.hud.warn(`INSTALLED: ${picked.name}`, 1.8);
  }

  start(fromStage = 0, mode: GameMode = 'campaign') {
    const id = ++this.runId;
    this.mode = mode;
    this.g.mode = mode;
    this.waiters.length = 0; this.conds.length = 0; this.skipRequested = false;
    this.clearEnemies();
    const runner = mode === 'survival'
      ? this.runSurvival(id)
      : mode === 'bossrush'
        ? this.runBossRush(id)
        : this.runCampaign(id, fromStage);
    runner.catch((e) => { if (e?.message !== 'aborted') console.error(e); });
  }

  // =========================================================================
  // MODE 1: MASSIVE 10-SECTOR CAMPAIGN — CHAPTER 1 (KESSEL FRONT) + CHAPTER 2 (IRON TIDE)
  // =========================================================================
  private async runCampaign(id: number, from: number) {
    const g = this.g, p = this.player, hud = g.hud;
    const spawns = [
      V(0, 0, 290),     // S1: Highway 9
      V(12, 0, 118),    // S2: East Rail Yard
      V(8, 0, 42),      // S3: Kessel Refinery Core
      V(12, 0, -70),    // S4: Scorched Approach
      V(18, 0, -135),   // S5: Kessel Comms Plaza (Warlord)
      V(-95, 0, -190),  // S6: West Aquifer Basin (Chapter 2 Start!)
      V(-222, 0, -110), // S7: Shattered Viaduct
      V(-212, 0, 92),   // S8: Ashen Fuel Depot
      V(168, 0, -52),   // S9: Sunken Reactor Yard
      V(218, 0, -195),  // S10: Dominion Citadel (Siegebreaker)
    ];
    this.stage = Math.min(from, spawns.length - 1);
    p.spawn(spawns[this.stage].x, spawns[this.stage].z, Math.PI);
    if (this.stage === 0) await this.intro(id);
    else { hud.fade(false); p.controllable = true; g.input.enabled = true; g.input.lock(); }
    this.guard(id);
    this.spawnBlackBoxes();

    // === SECTOR 1: HIGHWAY 9 OVERPASS (Fast, empowering CrazyGames opener!) ===
    if (this.stage <= 0) {
      this.stage = 0;
      hud.sector('CH 1/5 · HIGHWAY 9');
      this.setCombatTracking('Clear Highway 9 checkpoint', (e) => e.countsAsHostile);
      hud.radio('HASK', 'Wolf-4 is down by the overpass. Shoot red FUEL RACKS for chain blasts — clear the checkpoint!', 4.8, 'v_s1_wreck');
      hud.radio('MARA', 'I see Wolf-4. Rest easy, Davin. I have the highway.', 3.2, 'v_mara_s1');
      // Wide-open, clearly visible spawns (zero overlap with cover/containers!)
      this.barrel(-3, 152); this.barrel(6, 128); this.barrel(-8, 118);
      this.ammo(10, 148); this.ammo(-11, 134);
      this.drone(-16, 174, 0.9); this.drone(16, 168, 0.9); this.drone(0, 154, 0.9);
      this.turret(-7, 148, 0.9);
      await this.until(() => this.aliveCount() <= 1); this.guard(id);
      hud.radio('HASK', 'Razorback Hover Tank rolling in — lock missiles (RMB), or press 2 for Rail-Rifle!', 4.4, 'v_s1_tank');
      this.drone(-18, 122, 0.95); this.drone(18, 118, 0.95);
      this.tank(0, 126, 'repair', 0.95);
      this.turret(9, 124, 0.95);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      this.setCombatTracking('Highway 9 secured', null);
      this.onSectorClear?.(150);
      this.onDropshipFlyby?.(V(-140, 115, 220), V(160, 130, 40), 7.0, false);
      hud.radio('HASK', 'Highway clear! Field mod pod inbound — choose an upgrade.', 3.2);
      await this.wait(1.2); this.guard(id);
      await this.offerUpgrade(id, 'SECTOR 1 CLEARED — SELECT FIELD MOD');
    }

    // === SECTOR 2: EAST RAIL YARD — SABOTAGE 3 DOMINION RELAY BEACONS ===
    if (this.stage <= 1) {
      this.stage = 1;
      hud.sector('CH 1/5 · EAST RAIL YARD');
      this.setCombatTracking('Advance to East Rail Yard', null);
      hud.setWaypoint(V(105, 0, 68));
      hud.radio('HASK', 'Dominion jammers are up in the East Rail Yard. Push east and wreck all 3 Relay Beacons!', 4.5, 'v_s2_start');
      await this.until(() => p.pos.distanceTo(V(105, p.pos.y, 68)) < 90); this.guard(id);
      const r1 = this.relay(88, 92);
      const r2 = this.relay(134, 70);
      const r3 = this.relay(108, 32);
      this.barrel(94, 88); this.barrel(128, 68); this.barrel(104, 38);
      this.ammo(116, 76); this.ammo(92, 52);
      this.turret(82, 74); this.turret(124, 48);
      this.drone(108, 82); this.drone(120, 50);
      this.gunship(118, 64, 'repair', 0.9, 300);
      this.tank(106, 62, 'overdrive');
      // Stationary objective guide icon points directly to the nearest remaining Relay Beacon!
      this.setCombatTracking('Destroy 3 Dominion Relays', (e) => e instanceof RelayBeacon, true);
      hud.warn('DESTROY ALL 3 RELAY BEACONS', 2.0);
      await this.until(() => !r1.alive && !r2.alive && !r3.alive); this.guard(id);
      // Grid collapse: automatically overload & destroy remaining Sector 2 turrets so there is zero tedious cleanup!
      for (const e of this.enemies) if (e.alive && e instanceof LaserTurret) e.damage(9999, e.pos);
      hud.radio('VARN', 'One rusted relic from 7th Lance? Amusing. Send the Ironclad to the refinery gate.', 4.8, 'v_s2_varn');
      if (this.aliveCount() > 0) {
        this.setCombatTracking('Finish remaining patrols', (e) => e.countsAsHostile);
        await this.until(() => this.aliveCount() === 0); this.guard(id);
      }
      this.setCombatTracking('Rail Yard secured', null);
      this.onSectorClear?.(200);
      this.onMedalEvent?.('first_blood');
      this.onDropshipFlyby?.(V(220, 125, 160), V(-60, 135, -40), 7.0, false);
      await this.wait(1.4); this.guard(id);
      await this.offerUpgrade(id, 'SECTOR 2 CLEARED — SELECT FIELD MOD');
    }

    // === SECTOR 3: KESSEL REFINERY — JACKAL AMBUSH, COOLANT VALVE & IRONCLAD MINI-BOSS ===
    if (this.stage <= 2) {
      this.stage = 2;
      hud.sector('CH 2/5 · REFINERY CORE');
      this.setCombatTracking('Breach Kessel Refinery', null);
      hud.setWaypoint(V(10, 0, 5));
      await this.until(() => p.pos.distanceTo(V(10, p.pos.y, 5)) < 75); this.guard(id);
      hud.radio('HASK', 'Ambush! Jackal Scout Mechs flanking from the refinery! Hold the yard!', 4.0, 'v_s3_ambush');
      hud.warn('SCOUT MECH AMBUSH', 1.8);
      g.audio.play('ui_beep', { volume: 0.6, rate: 0.7 });
      this.barrel(-10, -18); this.barrel(18, -22); this.barrel(6, -54);
      this.ammo(-4, -36); this.ammo(22, -46);
      this.dropIn(-24, -26, () => this.scout(-24, -26, 'repair'));
      this.dropIn(30, -20, () => this.scout(30, -20, 'repair'));
      this.drone(0, -40); this.gunship(22, -38, 'overdrive', 1.0);
      this.setCombatTracking('Eliminate Jackal ambush', (e) => e.countsAsHostile);
      await this.until(() => this.aliveCount() <= 1); this.guard(id);

      // Brief tactical Coolant Valve Hold (12s, skipped fast in ?qa=1) to break up pacing before Ironclad arrives!
      if (!g.input.qa) {
        const valve = V(8, 0, -28);
        hud.setWaypoint(valve);
        this.setCombatTracking('Hold Coolant Valve (12s)', null);
        hud.radio('HASK', 'Hold the coolant valve for 12 seconds to vent their pressure grid — keep moving!', 4.4, 'v_s3_valve');
        this.drone(-16, -42); this.drone(26, -44);
        let hold = 12;
        await this.until(() => {
          const near = Math.hypot(p.pos.x - valve.x, p.pos.z - valve.z) < 42;
          if (near) {
            hold -= 1 / 60;
            hud.objectiveSilent(`Hold Coolant Valve · ${Math.max(0, Math.ceil(hold))}s`);
          } else {
            hud.objectiveSilent(`Return to Coolant Valve · ${Math.ceil(hold)}s`);
          }
          return hold <= 0;
        });
        this.guard(id);
        hud.setWaypoint(null);
        g.fx.ring(valve, 45, 0.7, 0x7fe3ff);
        g.audio.play('servo', { volume: 1.0, rate: 0.7 });
      }

      // Mini-Boss: IRONCLAD SIEGE MECH + NEW Aegis Shield Drone!
      hud.radio('HASK', 'Heavy seismic contact! IRONCLAD Siege Mech at the north gate — aim for the head to stagger it!', 5.0, 'v_s3_ironclad');
      hud.radio('MARA', 'Watch the shield drones, Hask — taking them out first.', 3.2, 'v_mara_s3');
      hud.warn('MINI-BOSS: IRONCLAD + AEGIS SHIELD DRONE', 2.4);
      const mini = this.ironclad(14, -74);
      this.boss = mini;
      this.aegis(4, -68);
      this.turret(-10, -64); this.drone(28, -68);
      this.setCombatTracking('Destroy IRONCLAD Siege Mech', (e) => e.countsAsHostile);
      mini.onPhase2 = () => {
        hud.warn('IRONCLAD OVERCLOCKED', 1.8);
        this.drone(-20, -72); this.drone(34, -66);
      };
      await this.until(() => !mini.alive && this.aliveCount() === 0); this.guard(id);
      this.boss = null;
      hud.boss(false);
      this.setCombatTracking('Refinery Core cleared', null);
      this.onSectorClear?.(250);
      hud.radio('HASK', 'Ironclad is scrap! One more push before Kessel Comms Plaza.', 3.4);
      await this.wait(1.2); this.guard(id);
      await this.offerUpgrade(id, 'SECTOR 3 CLEARED — SELECT FIELD MOD');
    }

    // === SECTOR 4: SCORCHED APPROACH — LONG NIGHT TAKES AA FLAK & COMBINED ARMS GAUNTLET ===
    if (this.stage <= 3) {
      this.stage = 3;
      hud.sector('CH 2/5 · SCORCHED APPROACH');
      this.setCombatTracking('Advance to Scorched Approach', null);
      hud.setWaypoint(V(18, 0, -130));
      // Dramatic story beat: Dropship Long Night gets hit by AA flak and has to break orbit!
      this.onDropshipFlyby?.(V(-110, 96, -80), V(180, 145, -240), 8.2, true);
      hud.radio('HASK', 'Long Night is taking heavy flak! We have to pull out of orbit — you are on your own, Wolf-1!', 4.6, 'v_s4_aa');
      hud.radio('MARA', 'Copy, Command. Get clear. I will finish this.', 3.0, 'v_s4_mara');
      await this.until(() => p.pos.distanceTo(V(18, p.pos.y, -115)) < 80); this.guard(id);
      this.barrel(6, -124); this.barrel(26, -134); this.barrel(14, -148);
      this.ammo(22, -120);
      this.turret(-2, -132); this.turret(34, -130);
      this.mortar(16, -148, 'repair');
      this.dropIn(-12, -146, () => this.scout(-12, -146, 'overdrive'));
      this.gunship(14, -136, 'overdrive', 1.05);
      this.drone(0, -128); this.drone(28, -136);
      this.setCombatTracking('Break Dominion defense line', (e) => e.countsAsHostile);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      this.setCombatTracking('Defense line shattered', null);
      this.onSectorClear?.(250);
      hud.radio('HASK', 'Defense line shattered! Massive reactor signature ahead at Comms Plaza…', 3.6);
      await this.wait(1.2); this.guard(id);
      await this.offerUpgrade(id, 'FINAL PREP — SELECT FIELD MOD');
    }

    // === SECTOR 5: KESSEL COMMS PLAZA — OVERLORD VARN ("WARLORD") ===
    if (this.stage <= 4) {
      this.stage = 4;
      hud.sector('CH 3/5 · COMMS PLAZA');
      this.setCombatTracking('Advance to Kessel Comms Plaza', null);
      hud.setWaypoint(V(22, 0, -180));
      await this.until(() => p.pos.distanceTo(V(22, p.pos.y, -185)) < 72); this.guard(id);
      await this.bossIntro(id, 'boss', V(22, 0, -230));
      this.setCombatTracking('Destroy OVERLORD VARN', null);
      hud.setWaypoint(null);
      this.barrel(-8, -212); this.barrel(52, -214); this.barrel(4, -186); this.barrel(24, -248);
      this.boss!.onPhase2 = () => {
        hud.radio('VARN', 'Enough games! Burn in the ash!', 3.8, 'v_boss_p2');
        hud.warn('WARLORD ENRAGED — JUMP THE SHOCKWAVE!', 2.2);
        this.drone(this.boss!.pos.x - 36, this.boss!.pos.z + 24);
        this.aegis(this.boss!.pos.x + 30, this.boss!.pos.z + 18);
        this.spawnPickup(V(22, 0, -178), 'overdrive');
        this.spawnPickup(V(-4, 0, -206), 'repair');
        this.spawnPickup(V(48, 0, -206), 'repair');
      };
      await this.until(() => !this.boss!.alive); this.guard(id);
      for (const e of this.enemies) if (e.alive && e.countsAsHostile) e.damage(9999, e.pos);
      this.boss = null;
      hud.boss(false);
      this.onSectorClear?.(450);
      this.onMedalEvent?.('titan_slayer');
      hud.titleCard('WARLORD DESTROYED', 'WEST AQUIFER NEXT');
      hud.warn('WARLORD DESTROYED — PUSH TO WEST AQUIFER!', 2.6);
      await this.wait(2.2); this.guard(id);
      await this.offerUpgrade(id, 'WARLORD DEFEATED — SELECT FIELD MOD');
    }

    // =========================================================================
    // CHAPTER 2: IRON TIDE — 5 BRAND-NEW LOCATIONS (SECTORS 6–10)
    // =========================================================================

    // === SECTOR 6: WEST AQUIFER BASIN — SABOTAGE 3 PRESSURE PUMPS ===
    if (this.stage <= 5) {
      this.stage = 5;
      hud.sector('CH 3/5 · WEST AQUIFER BASIN');
      this.setCombatTracking('Advance to West Aquifer Basin', null);
      hud.setWaypoint(V(-175, 0, -175));
      hud.radio('HASK', 'Warlord is scrap, but General Korr seized the West Aquifer Basin! Wreck all 3 Pressure Pumps!', 5.2, 'v_s6_start');
      hud.radio('MARA', 'Flooded canyon ahead. I will drop Korr\'s pumps myself.', 3.2, 'v_mara_s6');
      await this.until(() => p.pos.distanceTo(V(-175, p.pos.y, -175)) < 85); this.guard(id);
      hud.titleCard('LOCATION 6 / 10', 'WEST AQUIFER BASIN');
      const p1 = this.relay(-152, -166, 'PRESSURE PUMP', 1.15);
      const p2 = this.relay(-204, -184, 'PRESSURE PUMP', 1.15);
      const p3 = this.relay(-176, -206, 'PRESSURE PUMP', 1.15);
      this.barrel(-160, -170); this.barrel(-198, -178); this.barrel(-178, -196);
      this.ammo(-168, -186); this.ammo(-190, -168);
      this.deployWingman(-158, -152);
      this.tank(-172, -178, 'repair', 1.15);
      this.aegis(-178, -184, 1.1);
      this.gunship(-182, -172, 'overdrive', 1.1);
      this.turret(-144, -184, 1.15); this.turret(-202, -160, 1.15);
      this.drone(-164, -160, 1.15); this.drone(-190, -192, 1.15);
      this.setCombatTracking('Destroy 3 Pressure Pumps', (e) => e instanceof RelayBeacon, true);
      hud.warn('DESTROY ALL 3 AQUIFER PRESSURE PUMPS', 2.2);
      await this.until(() => !p1.alive && !p2.alive && !p3.alive); this.guard(id);
      for (const e of this.enemies) if (e.alive && e instanceof LaserTurret) e.damage(9999, e.pos);
      if (this.aliveCount() > 0) {
        this.setCombatTracking('Clear Basin patrols', (e) => e.countsAsHostile);
        await this.until(() => this.aliveCount() === 0); this.guard(id);
      }
      this.setCombatTracking('West Aquifer secured', null);
      this.onSectorClear?.(280);
      await this.wait(1.2); this.guard(id);
      await this.offerUpgrade(id, 'SECTOR 6 CLEARED — SELECT FIELD MOD');
    }

    // === SECTOR 7: SHATTERED VIADUCT — GENERAL KORR'S JACKAL HUNTER PACK ===
    if (this.stage <= 6) {
      this.stage = 6;
      hud.sector('CH 4/5 · SHATTERED VIADUCT');
      this.setCombatTracking('Advance to Shattered Viaduct', null);
      hud.setWaypoint(V(-230, 0, -20));
      hud.radio('KORR', 'Varn was reckless. Let us see how your relic handles my Hunter Pack in the Shattered Viaduct.', 4.8, 'v_s7_viaduct');
      await this.until(() => p.pos.distanceTo(V(-230, p.pos.y, -20)) < 85); this.guard(id);
      hud.titleCard('LOCATION 7 / 10', 'SHATTERED VIADUCT');
      hud.warn('JACKAL HUNTER PACK AMBUSH', 2.0);
      this.barrel(-224, -32); this.barrel(-238, -8); this.barrel(-218, 12);
      this.ammo(-232, -18);
      this.dropIn(-212, -34, () => this.scout(-212, -34, 'repair', 1.2));
      this.dropIn(-248, -14, () => this.scout(-248, -14, 'overdrive', 1.2));
      this.scout(-226, 18, 'repair', 1.2);
      this.mortar(-234, -44, 'repair', 1.2);
      this.gunship(-228, -22, 'repair', 1.15, 300);
      this.turret(-212, 8, 1.2); this.turret(-246, 14, 1.2);
      this.drone(-220, -18, 1.2); this.drone(-240, -26, 1.2);
      this.setCombatTracking('Eliminate Viaduct Hunter Pack', (e) => e.countsAsHostile);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      this.setCombatTracking('Shattered Viaduct cleared', null);
      this.onSectorClear?.(320);
      await this.wait(1.2); this.guard(id);
      await this.offerUpgrade(id, 'SECTOR 7 CLEARED — SELECT FIELD MOD');
    }

    // === SECTOR 8: ASHEN FUEL DEPOT — DETONATE 4 EXPLOSIVE FUEL SILOS + IRONCLAD ENFORCER ===
    if (this.stage <= 7) {
      this.stage = 7;
      hud.sector('CH 4/5 · ASHEN FUEL DEPOT');
      this.setCombatTracking('Advance to Ashen Fuel Depot', null);
      hud.setWaypoint(V(-165, 0, 165));
      hud.radio('HASK', 'Push into the Ashen Fuel Depot, Mara! Detonate all 4 Fuel Silos — starve their drop fleet!', 4.6, 'v_s8_depot');
      hud.radio('MARA', 'Four fuel silos, one match. Stand back, Command.', 3.2, 'v_mara_s8');
      await this.until(() => p.pos.distanceTo(V(-165, p.pos.y, 165)) < 85); this.guard(id);
      hud.titleCard('LOCATION 8 / 10', 'ASHEN FUEL DEPOT');
      const s1 = this.relay(-182, 148, 'FUEL SILO', 1.0, true);
      const s2 = this.relay(-142, 152, 'FUEL SILO', 1.0, true);
      const s3 = this.relay(-186, 184, 'FUEL SILO', 1.0, true);
      const s4 = this.relay(-146, 186, 'FUEL SILO', 1.0, true);
      this.barrel(-166, 156); this.barrel(-162, 178);
      this.turret(-164, 144, 1.2); this.turret(-168, 192, 1.2);
      this.mortar(-152, 168, 'repair', 1.2);
      this.drone(-176, 166, 1.2); this.drone(-148, 174, 1.2);
      this.setCombatTracking('Detonate 4 Fuel Silos', (e) => e instanceof RelayBeacon, true);
      hud.warn('DETONATE ALL 4 EXPLOSIVE FUEL SILOS', 2.2);
      await this.until(() => [s1, s2, s3, s4].filter((x) => x.alive).length <= 1); this.guard(id);

      // Ironclad Enforcer + Aegis Shield Drone drops from orbit to defend the last silo!
      hud.warn('ORBITAL DROP: IRONCLAD ENFORCER + AEGIS DRONE!', 2.2);
      this.dropIn(-165, 170, () => {
        const enf = this.ironclad(-165, 170, 1.15);
        this.boss = enf;
      });
      this.aegis(-158, 166, 1.15);
      await this.until(() => !s1.alive && !s2.alive && !s3.alive && !s4.alive); this.guard(id);
      for (const e of this.enemies) if (e.alive && e instanceof LaserTurret) e.damage(9999, e.pos);
      if (this.aliveCount() > 0) {
        this.setCombatTracking('Destroy Ironclad Enforcer', (e) => e.countsAsHostile);
        await this.until(() => this.aliveCount() === 0); this.guard(id);
      }
      this.boss = null; hud.boss(false);
      this.setCombatTracking('Fuel Depot destroyed', null);
      this.onSectorClear?.(360);
      await this.wait(1.2); this.guard(id);
      await this.offerUpgrade(id, 'SECTOR 8 CLEARED — SELECT FIELD MOD');
    }

    // === SECTOR 9: SUNKEN REACTOR YARD — DESTROY 3 AA SHIELD NODES + LONG NIGHT RESUPPLY ===
    if (this.stage <= 8) {
      this.stage = 8;
      hud.sector('CH 5/5 · SUNKEN REACTOR YARD');
      this.setCombatTracking('Advance to Sunken Reactor Yard', null);
      hud.setWaypoint(V(205, 0, -145));
      hud.radio('HASK', 'Long Night is back on approach, but Korr\'s anti-air grid has the sky locked! Destroy those 3 Shield Nodes!', 5.0, 'v_s9_reactor');
      await this.until(() => p.pos.distanceTo(V(205, p.pos.y, -145)) < 88); this.guard(id);
      hud.titleCard('LOCATION 9 / 10', 'SUNKEN REACTOR YARD');
      const a1 = this.relay(184, -138, 'AA SHIELD NODE', 1.25);
      const a2 = this.relay(230, -144, 'AA SHIELD NODE', 1.25);
      const a3 = this.relay(208, -172, 'AA SHIELD NODE', 1.25);
      this.barrel(194, -142); this.barrel(220, -152); this.barrel(206, -162);
      this.ammo(198, -156); this.ammo(216, -138);
      this.deployWingman(192, -124);
      this.mortar(204, -150, 'repair', 1.25);
      this.scout(186, -158, 'overdrive', 1.25);
      this.aegis(212, -152, 1.2);
      this.gunship(206, -146, 'overdrive', 1.2);
      this.turret(228, -128, 1.25); this.turret(192, -168, 1.25);
      this.drone(208, -132, 1.25); this.drone(218, -164, 1.25);
      this.setCombatTracking('Destroy 3 AA Shield Nodes', (e) => e instanceof RelayBeacon, true);
      hud.warn('DESTROY ALL 3 AA SHIELD NODES', 2.2);
      await this.until(() => !a1.alive && !a2.alive && !a3.alive); this.guard(id);
      for (const e of this.enemies) if (e.alive && e instanceof LaserTurret) e.damage(9999, e.pos);
      if (this.aliveCount() > 0) {
        this.setCombatTracking('Clear Reactor Yard', (e) => e.countsAsHostile);
        await this.until(() => this.aliveCount() === 0); this.guard(id);
      }
      // Long Night swoops overhead victorious & drops Overdrive + Repair before the Citadel showdown!
      this.onDropshipFlyby?.(V(80, 108, -40), V(340, 128, -260), 7.5, false);
      this.spawnPickup(V(205, 0, -145), 'overdrive');
      this.spawnPickup(V(212, 0, -152), 'repair');
      hud.radio('MARA', 'Shield grid is down. Drop the resupply — I am heading for the Citadel.', 3.8, 'v_s9_mara');
      this.setCombatTracking('Reactor Yard secured', null);
      this.onSectorClear?.(400);
      await this.wait(1.5); this.guard(id);
      await this.offerUpgrade(id, 'FINAL CITADEL PREP — SELECT FIELD MOD');
    }

    // === SECTOR 10: DOMINION CITADEL — FINAL BOSS: APEX DREADNOUGHT "SIEGEBREAKER" (GEN. KORR) ===
    this.stage = 9;
    hud.sector('CH 5/5 · DOMINION CITADEL');
    this.setCombatTracking('Assault Dominion Citadel', null);
    hud.setWaypoint(V(245, 0, -262));
    hud.radio('HASK', 'Dominion Citadel ahead, Mara. Use Aegis Shield [F] when Siegebreaker fires its thermal beam!', 4.8, 'v_hask_s10');
    await this.until(() => p.pos.distanceTo(V(245, p.pos.y, -262)) < 80); this.guard(id);
    await this.bossIntro(id, 'dreadnought', V(245, 0, -304));
    this.setCombatTracking('Destroy SIEGEBREAKER', null);
    hud.setWaypoint(null);
    this.barrel(218, -278); this.barrel(272, -278); this.barrel(230, -252); this.barrel(260, -296);
    this.ammo(214, -260); this.ammo(276, -260);
    this.deployWingman(228, -248);
    this.aegis(230, -294, 1.2);
    this.boss!.onPhase2 = () => {
      hud.radio('KORR', 'Full reactor output! Tear Wolf-1 apart!', 3.8, 'v_s10_p2');
      hud.warn('SIEGEBREAKER OVERDRIVE — SHIELD [F] OR JUMP JETS!', 2.6);
      this.aegis(222, -274, 1.25); this.gunship(275, -268, 'overdrive', 1.2);
      this.dropIn(245, -242, () => this.scout(245, -242, 'repair', 1.15));
      this.spawnPickup(V(245, 0, -244), 'overdrive');
      this.spawnPickup(V(212, 0, -282), 'repair');
      this.spawnPickup(V(278, 0, -282), 'repair');
    };
    await this.until(() => !this.boss!.alive); this.guard(id);
    this.onSectorClear?.(800);
    this.onMedalEvent?.('citadel_hero');
    await this.victory(id, true);
  }

  // =========================================================================
  // MODE 2: ENDLESS SURVIVAL — IRON TIDE (Kessel Comms Plaza Infinite Waves)
  // =========================================================================
  private async runSurvival(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.spawn(22, -170, Math.PI);
    hud.fade(false);
    p.controllable = true; g.input.enabled = true; g.input.lock();
    hud.setWaypoint(null);
    hud.radio('HASK', 'IRON TIDE protocol active. Hold Kessel Plaza as long as you can, Wolf-1!', 4.0);

    let wave = 1;
    while (true) {
      g.stats.wave = wave;
      hud.sector(`SURVIVAL · WAVE ${wave}`);
      hud.objective(`Eliminate Wave ${wave} hostiles`);
      hud.titleCard('IRON TIDE · SURVIVAL', `WAVE ${wave}`);
      g.audio.play('ui_beep', { volume: 0.7, rate: 0.9 });

      // Refresh explosive fuel racks & volatile ammo caches each wave
      for (const [bx, bz] of [[-10, -210], [54, -210], [4, -190], [22, -248]]) {
        this.barrel(bx + rnd(-4, 4), bz + rnd(-4, 4));
      }
      this.ammo(44, -194); this.ammo(0, -234);
      if (wave >= 3 && !this.wingman) this.deployWingman(38, -174);

      const ringSpawn = (rMin = 56, rMax = 88) => {
        const a = Math.random() * Math.PI * 2;
        const r = rnd(rMin, rMax);
        return [22 + Math.cos(a) * r, -210 + Math.sin(a) * r] as const;
      };

      const hpScale = 1 + Math.max(0, wave - 2) * 0.12;
      const nDrones = Math.min(7, 2 + Math.floor(wave * 0.8));
      const nTanks = Math.min(4, Math.floor((wave + 1) / 2));
      const nScouts = wave >= 2 ? Math.min(4, Math.floor(wave / 2)) : 0;
      const nTurrets = wave >= 2 ? Math.min(3, Math.floor(wave / 2)) : 0;

      for (let i = 0; i < nDrones; i++) { const [x, z] = ringSpawn(48, 84); this.drone(x, z, hpScale); }
      for (let i = 0; i < nTanks; i++) { const [x, z] = ringSpawn(58, 86); if (wave >= 3 && i === 0) this.mortar(x, z, 'overdrive', hpScale); else this.tank(x, z, i === 0 ? 'overdrive' : 'repair', hpScale); }
      for (let i = 0; i < nScouts; i++) { const [x, z] = ringSpawn(62, 90); this.dropIn(x, z, () => this.scout(x, z, 'repair', hpScale)); }
      for (let i = 0; i < nTurrets; i++) { const [x, z] = ringSpawn(42, 66); this.turret(x, z, hpScale); }
      if (wave >= 2) { const [ax, az] = ringSpawn(46, 70); this.aegis(ax, az, hpScale); }
      if (wave >= 2) { const [gx, gz] = ringSpawn(58, 86); this.gunship(gx, gz, 'overdrive', hpScale); }

      if (wave % 5 === 0) {
        const [bx, bz] = ringSpawn(64, 78);
        const w = this.spawn(new WalkerMech(g, this.proj, p, V(bx, 0, bz), 'boss', hpScale), 'overdrive');
        this.boss = w;
        hud.warn(`WAVE ${wave} BOSS: WARLORD DEPLOYED!`, 2.4);
      } else if (wave % 3 === 0) {
        const [bx, bz] = ringSpawn(62, 76);
        const m = this.ironclad(bx, bz, hpScale);
        this.boss = m;
        hud.warn(`WAVE ${wave} ELITE: IRONCLAD SIEGE MECH!`, 2.2);
      } else {
        this.boss = null;
        hud.boss(false);
      }

      this.setCombatTracking(`Wave ${wave} hostiles`, (e) => e.countsAsHostile);
      await this.until(() => this.aliveCount() === 0); this.guard(id);
      this.setCombatTracking(`Wave ${wave} cleared`, null);
      hud.setWaypoint(null);
      this.boss = null;
      hud.boss(false);
      g.stats.score += wave * 1000;
      this.onSectorClear?.(100 + wave * 35);
      if (wave >= 5) this.onMedalEvent?.('wave_survivor');
      hud.warn(`WAVE ${wave} CLEARED! +${wave * 1000} PTS`, 1.8);
      await this.wait(1.6); this.guard(id);
      await this.offerUpgrade(id, `WAVE ${wave} CLEARED — SELECT FIELD MOD`);
      wave++;
    }
  }

  // =========================================================================
  // MODE 3: BOSS RUSH — TITANS OF KESSEL
  // =========================================================================
  private async runBossRush(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.spawn(22, -168, Math.PI);
    hud.fade(false);
    p.controllable = true; g.input.enabled = true; g.input.lock();
    hud.setWaypoint(null);
    hud.radio('HASK', 'BOSS RUSH engaged. Three Dominion heavy titans back-to-back. Show them no mercy!', 4.0);

    // ROUND 1: IRONCLAD SIEGE MECH + AEGIS SHIELD DRONE
    hud.sector('BOSS RUSH · 1/3');
    hud.titleCard('ROUND 1 / 3', 'IRONCLAD');
    this.barrel(-8, -212); this.barrel(52, -212); this.barrel(22, -245);
    const b1 = this.ironclad(22, -232);
    this.boss = b1;
    this.aegis(12, -226);
    this.turret(-6, -230); this.turret(50, -230);
    this.setCombatTracking('Destroy IRONCLAD SIEGE MECH', (e) => e.countsAsHostile);
    await this.until(() => !b1.alive && this.aliveCount() === 0); this.guard(id);
    this.setCombatTracking('Round 1 cleared', null);
    hud.setWaypoint(null);
    this.boss = null; hud.boss(false);
    await this.wait(1.6); this.guard(id);
    await this.offerUpgrade(id, 'ROUND 1 CLEARED — SELECT FIELD MOD');

    // ROUND 2: OVERLORD VARN ("WARLORD") + SIEGE MORTAR TANK
    hud.sector('BOSS RUSH · 2/3');
    this.barrel(-8, -206); this.barrel(52, -206); this.barrel(22, -248);
    await this.bossIntro(id, 'boss', V(22, 0, -232));
    this.mortar(-10, -236, 'repair');
    this.boss!.onPhase2 = () => {
      hud.radio('VARN', 'Enough games! Burn in the ash!', 3.6, 'v_boss_p2');
      hud.warn('WARLORD ENRAGED — JUMP THE SHOCKWAVE!', 2.2);
      this.aegis(40, -220);
      this.spawnPickup(V(22, 0, -178), 'overdrive');
      this.spawnPickup(V(-6, 0, -200), 'repair');
    };
    this.setCombatTracking('Destroy OVERLORD VARN', (e) => e.countsAsHostile);
    await this.until(() => !this.boss!.alive && this.aliveCount() === 0); this.guard(id);
    this.setCombatTracking('Round 2 cleared', null);
    hud.setWaypoint(null);
    this.boss = null; hud.boss(false);
    await this.wait(1.6); this.guard(id);
    await this.offerUpgrade(id, 'ROUND 2 CLEARED — SELECT FIELD MOD');

    // ROUND 3 (FINAL): APEX DREADNOUGHT "SIEGEBREAKER" (GEN. KORR) + AEGIS ESCORT
    hud.sector('BOSS RUSH · FINAL');
    this.barrel(-10, -212); this.barrel(54, -212); this.barrel(4, -188); this.barrel(22, -248);
    await this.bossIntro(id, 'dreadnought', V(22, 0, -234));
    this.aegis(6, -226);
    this.boss!.onPhase2 = () => {
      hud.radio('KORR', 'Full reactor output! Tear Wolf-1 apart!', 3.8, 'v_s10_p2');
      hud.warn('SIEGEBREAKER OVERDRIVE — SHIELD [F] OR JUMP JETS!', 2.4);
      this.aegis(42, -222); this.drone(-16, -210);
      this.spawnPickup(V(22, 0, -178), 'overdrive');
      this.spawnPickup(V(-6, 0, -200), 'repair');
      this.spawnPickup(V(48, 0, -200), 'repair');
    };
    this.setCombatTracking('Destroy SIEGEBREAKER', (e) => e === this.boss);
    await this.until(() => !this.boss!.alive); this.guard(id);
    this.setCombatTracking('Siegebreaker destroyed', null);
    hud.setWaypoint(null);
    await this.victory(id, true);
  }

  private cine(fn: (cam: THREE.PerspectiveCamera, dt: number) => void) { this.player.rig.cinematic = fn; }

  /** Snappy 3.4-second hot-drop intro (zero black-screen dead time, skippable with SPACE). */
  private async intro(id: number) {
    const g = this.g, p = this.player, hud = g.hud;
    p.controllable = false; g.input.enabled = false; this.skipRequested = false;
    hud.setCinematic(true, true);
    const land = p.pos.clone();
    p.pos.y += 110; p.body.root.position.copy(p.pos);
    p.invulnerable = true;

    // Instant visual open straight into hot-drop (clean unobstructed drop corridor!)
    hud.fade(false);
    this.onDropshipFlyby?.(V(-90, 128, 360), V(110, 140, 140), 6.2, false);
    hud.titleCard('5-CHAPTER CAMPAIGN · 10 ZONES', 'IRON WOLF');
    hud.radio('HASK', 'Seventh Lance is gone, Mara. Kessel Refinery falls tonight unless you hold it — hot-drop live!', 4.4, 'v_intro');

    let t = 0;
    const dropT = 2.3;
    p.body.setJetting(true);
    this.cine((cam, dt) => {
      t += dt;
      const k = Math.min(1, t / dropT);
      p.pos.y = land.y + 110 * (1 - k * k);
      p.body.root.position.copy(p.pos);
      for (const s of ['L_Foot', 'R_Foot']) {
        const f = p.body.boneWorld(s, new THREE.Vector3());
        g.fx.fire.spawn({ pos: f, vel: V(0, -28, 0), life: 0.16, size: 2.2, sizeEnd: 0.8, color: 0x9fd8ff, colorEnd: 0xff6a20, alpha: 1.4, alphaEnd: 0 });
      }
      // Keep drop camera centered cleanly inside the wide Highway 9 avenue so zero buildings ever block the frame
      cam.position.set(land.x + 13, land.y + 7.5, land.z - 28);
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
        const a = 2.7 + t * 0.32;
        cam.position.set(land.x + Math.sin(a) * 22, land.y + 4.5 + t * 1.1, land.z + Math.cos(a) * 22);
        cam.lookAt(land.clone().setY(land.y + 7));
        cam.fov = 42; cam.updateProjectionMatrix();
      });
      await this.wait(1.1, true); this.guard(id);
    }

    g.renderer.setCinematic(false);
    this.player.rig.cinematic = null;
    p.rig.yaw = Math.PI; p.rig.pitch = -0.05;
    p.rig.snap(p.pos, p.body.height);
    hud.setCinematic(false);
    p.invulnerable = false;
    p.controllable = true; g.input.enabled = true; g.input.lock();
  }

  private async bossIntro(id: number, tier: 'boss' | 'dreadnought' = 'boss', bp = V(22, 0, -230)) {
    const g = this.g, p = this.player, hud = g.hud;
    p.controllable = false; p.vel.set(0, 0, 0); p.laserT = 0; this.skipRequested = false;
    hud.setCinematic(true, true);
    for (const e of this.enemies) if (e.alive && !(e instanceof WalkerMech) && e.countsAsHostile) e.damage(9999, e.pos);
    const boss = this.spawn(new WalkerMech(g, this.proj, p, bp, tier));
    this.boss = boss;
    boss.intro = true;
    const bpos = boss.pos.clone();
    const dur = Math.min(3.5, boss.body.playOnce('intro', 0.2) || 3.4);
    let t = 0;
    g.renderer.setCinematic(true, bpos.clone().setY(bpos.y + 12));
    this.cine((cam, dt) => {
      t += dt;
      const k = ease(Math.min(1, t / dur));
      cam.position.set(bpos.x - 10 + k * 6, bpos.y + 5 + k * 2, bpos.z + 34 - k * 6);
      cam.lookAt(bpos.clone().setY(bpos.y + 12));
      cam.fov = 42 - k * 6; cam.updateProjectionMatrix();
    });
    g.audio.play('explosion', { volume: 0.7, rate: 0.5 });
    if (tier === 'dreadnought') {
      hud.titleCard('APEX DREADNOUGHT  ·  GEN. KORR', 'SIEGEBREAKER');
    } else {
      hud.titleCard('ASSAULT-CLASS  ·  PILOT: "BUTCHER" VARN', 'WARLORD');
    }
    g.fx.shake = 0.65;
    await this.wait(dur, true); this.guard(id);
    if (tier === 'dreadnought') {
      hud.radio('KORR', 'You burned my relays, my pumps, and my fuel. Now face Siegebreaker at the Dominion Citadel!', 5.0, 'v_s10_korr');
    } else {
      hud.radio('VARN', 'Kessel belongs to me, little wolf.', 3.2, 'v_boss_intro');
    }
    boss.body.endOneShot(0.3);
    g.renderer.setCinematic(false);
    p.rig.cinematic = null;
    p.rig.yaw = Math.atan2(bpos.x - p.pos.x, bpos.z - p.pos.z); p.rig.pitch = 0.02;
    p.rig.snap(p.pos, p.body.height);
    hud.setCinematic(false);
    boss.intro = false;
    p.controllable = true;
  }

  private async victory(id: number, grandFinale = false) {
    const g = this.g, p = this.player, hud = g.hud, boss = this.boss!;
    p.controllable = false; p.invulnerable = true;
    for (const e of this.enemies) if (e.alive && e.countsAsHostile) e.damage(9999, e.pos);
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
    await this.wait(3.2); this.guard(id);
    if (grandFinale) {
      hud.radio('HASK', 'Siegebreaker is down! All 10 sectors of Kessel are free! Outstanding work, Captain Mara!', 4.6, 'v_s10_win');
      hud.titleCard('ALL 10 SECTORS LIBERATED', 'KESSEL IS FREE');
    } else {
      hud.radio('HASK', 'Kessel is ours! Mara… the Dominion has a hundred more of those.', 4.0, 'v_win_hask');
      hud.titleCard('VICTORY', 'IRON WOLF');
    }
    t = 0;
    const pp = p.pos.clone();
    this.cine((cam, dt) => {
      t += dt;
      cam.position.set(pp.x - 18 - t * 1.2, pp.y + 5 + t * 2.0, pp.z + 22 + t * 1.2);
      cam.lookAt(pp.clone().setY(pp.y + 8));
      cam.fov = 44; cam.updateProjectionMatrix();
    });
    g.renderer.setCinematic(true, pp.clone().setY(pp.y + 8));
    hud.radio('MARA', 'Then send me a hundred more targets.', 3.0, 'v_win_mara');
    await this.wait(3.6); this.guard(id);
    hud.fade(true);
    await this.wait(1.0); this.guard(id);
    g.renderer.setCinematic(false);
    this.onEnd?.(true);
  }

  private async fail() {
    const id = this.runId, g = this.g;
    g.hud.radio('HASK', 'Wolf-1 is down! Wolf-1, respond!', 3);
    g.timeScale = 0.4;
    await this.wait(1.1);
    if (id !== this.runId) return;
    g.timeScale = 1;
    g.hud.fade(true);
    await this.wait(1.2);
    if (id !== this.runId) return;
    this.onEnd?.(false);
  }
}
