import * as THREE from 'three';
import { Renderer, type Quality } from './core/renderer';
import { Input } from './core/input';
import { Audio } from './core/audio';
import { Assets } from './core/assets';
import { patchFog, createSky, createLights, createAtmosphereMood, createDropship, createDistantWar, createBiomeWeather } from './world/atmosphere';
import { createTerrain, heightAt } from './world/terrain';
import { Level } from './world/level';
import { createScatter } from './world/scatter';
import { Effects } from './vfx/effects';
import { Hud, type RadarBlip, type LockInfo } from './ui/hud';
import { Projectiles } from './game/projectiles';
import { Player } from './game/player';
import { Mission } from './game/mission';
import { Cockpit3D } from './game/cockpit';
import { defaultMods, freshStats, type Game, type GameMode, type PrimaryWeaponId } from './game/context';
import type { FieldUpgrade } from './game/upgrades';
import { loadHangar, saveHangar, applyHangarToMods, paintTint, WEAPONS as H_WEAPONS, PAINTS, HANGAR_UPGRADES } from './game/hangar';
import { loadMedals, saveMedals, unlockMedal, MEDALS } from './game/medals';
import { WORLD } from './config';
import { crazy } from './platform';
import { Autopilot } from './game/autopilot';
import { AegisDrone, AssaultGunship, Drone, Enemy, HoverTank, LaserTurret, MortarTank, RelayBeacon, WalkerMech } from './game/enemies';
import { later, tickSchedule } from './core/schedule';
import { storageGet, storageSet } from './core/storage';

const $ = (id: string) => document.getElementById(id)!;

interface Career { bestScore: number; bestRank: string; maxWave: number; totalKills: number; bestTime: number; maxStage: number }
function loadCareer(): Career {
  try { return Object.assign({ bestScore: 0, bestRank: '-', maxWave: 0, totalKills: 0, bestTime: 0, maxStage: 0 }, JSON.parse(storageGet('iw_career') ?? '{}')); }
  catch { return { bestScore: 0, bestRank: '-', maxWave: 0, totalKills: 0, bestTime: 0, maxStage: 0 }; }
}
const CHAPTERS = [
  { ch: 1, stage: 0, name: 'CHAPTER 1 · HIGHWAY BREACH', zones: 'Ruined Megacity · Highway 9 & East Rail Yard · 3 Relays' },
  { ch: 2, stage: 2, name: 'CHAPTER 2 · REFINERY SIEGE', zones: 'Industrial Core · Refinery & Scorched Approach · Ironclad & Mortar Tank' },
  { ch: 3, stage: 4, name: 'CHAPTER 3 · WARLORD & AQUIFER', zones: 'Flooded Canyon Biome · Comms Plaza & West Aquifer Dam · Warlord Varn' },
  { ch: 4, stage: 6, name: 'CHAPTER 4 · RED CANYON & DEPOT', zones: 'Red Sandstone & Ash Biomes · Shattered Viaduct & Fuel Depot · Ironclad Enforcer' },
  { ch: 5, stage: 8, name: 'CHAPTER 5 · DOMINION CITADEL', zones: 'Volcanic Storm Fortress · Reactor Yard & Citadel · Final Boss: Siegebreaker' },
];
const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
function saveCareer(c: Career) {
  try { storageSet('iw_career', JSON.stringify(c)); } catch { /* ignore */ }
}
function computeRank(s: Game['stats']) {
  const acc = s.shots ? s.hits / s.shots : 0;
  const pts = s.score + Math.round(acc * 2500) - Math.round(s.damageTaken * 0.6);
  if (pts >= 14000) return 'S';
  if (pts >= 9500) return 'A';
  if (pts >= 5500) return 'B';
  return 'C';
}
const RANK_ORDER: Record<string, number> = { '-': 0, C: 1, B: 2, A: 3, S: 4 };

async function boot() {
  patchFog();
  const canvas = $('game') as HTMLCanvasElement;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(WORLD.fogColor, WORLD.fogDensity);
  await crazy.init();
  const renderer = new Renderer(canvas, scene);
  scene.add(renderer.camera);
  const cockpit3D = new Cockpit3D(renderer.camera);
  const input = new Input(canvas);
  const audio = new Audio();
  const assets = new Assets();
  const hud = new Hud();

  let playing = false;
  let upgradeOpen = false;
  let adPausedScale = 1;

  crazy.setHooks({
    onAdPause: (paused) => {
      audio.setAdMuted(paused);
      if (paused && playing) { adPausedScale = g.timeScale || 1; g.timeScale = 0; input.enabled = false; }
      else if (!paused && playing) { g.timeScale = adPausedScale; input.enabled = true; }
    },
    onMuteSetting: (muted) => { audio.setMuted(muted); },
  });

  const fill = $('load-fill') as HTMLElement;
  let pa = 0, pb = 0;
  const prog = () => {
    const f = pa * 0.85 + pb * 0.15;
    fill.style.width = `${f * 100}%`;
    crazy.loadingProgress(f);
  };
  crazy.loadingStart();
  await Promise.all([
    assets.load(renderer.gl, (f) => { pa = f; prog(); }),
    audio.load((f) => { pb = f; prog(); }),
  ]);
  cockpit3D.init(assets);
  $('load-text').textContent = 'COMPILING SHADERS…';

  const pmrem = new THREE.PMREMGenerator(renderer.gl);
  scene.environment = pmrem.fromEquirectangular(assets.envHDR).texture;
  scene.environmentIntensity = 0.48;
  const sky = createSky(assets.textures.get('sky')!);
  scene.add(sky);
  const lights = createLights(scene);
  const atmosphereMood = createAtmosphereMood(scene, sky, lights);
  const dropship = createDropship(scene, assets);
  const distantWar = createDistantWar(scene, assets);
  const biomeWeather = createBiomeWeather(scene);
  renderer.bindSun(lights.sun);
  const dbg = new URLSearchParams(location.search);
  if (dbg.has('nosun')) lights.sun.intensity = 0;
  if (dbg.has('noenv')) scene.environmentIntensity = 0;
  if (dbg.has('noshadow')) lights.sun.castShadow = false;
  const terrain = createTerrain(assets);
  scene.add(terrain.mesh);
  const fx = new Effects(scene);
  const level = new Level(assets, fx);
  level.build();
  scene.add(level.group);
  const scatter = createScatter(level, assets);
  scene.add(scatter.group);
  fx.onDistantBoom = (p) => audio.play('explosion', { pos: p, volume: 0.9, rate: 0.55, range: 260 });
  const embers = { pos: new THREE.Vector3() };
  const emberEmitter = fx.addEmbers(embers.pos, 0.9);
  void emberEmitter;

  const g: Game = {
    scene, fx, audio, level, assets, input, renderer, hud,
    targets: [], timeScale: 1, hitstop: 0, mode: 'campaign',
    mods: defaultMods(), stats: freshStats(),
  };
  const proj = new Projectiles(g);
  const hangar = loadHangar();
  const medals = loadMedals();
  const addScrap = (amt: number) => {
    hangar.scrap += amt;
    saveHangar(hangar);
    const ts = $('title-scrap');
    if (ts) ts.textContent = `${hangar.scrap.toLocaleString()} SCRAP`;
  };
  let medalToastTimer: ReturnType<typeof setTimeout> | null = null;
  const awardMedal = (id: string) => {
    const spec = unlockMedal(medals, id);
    if (!spec) return;
    addScrap(spec.scrap);
    audio.play('ui_beep', { volume: 0.8, rate: 1.55 });
    const el = $('medal-toast');
    if (el) {
      el.innerHTML = `<b>MEDAL UNLOCKED</b> ${spec.name} <em>+${spec.scrap} SCRAP</em>`;
      el.classList.remove('hidden');
      if (medalToastTimer) clearTimeout(medalToastTimer);
      medalToastTimer = setTimeout(() => el.classList.add('hidden'), 3600);
    }
  };
  hud.onRadioVoice = (voiceId) => audio.playVoice(voiceId);

  const player = new Player(g, proj);
  player.body.setPaintTint(paintTint(hangar.paint));
  const syncWeaponHud = (w: PrimaryWeaponId) => {
    const spec = H_WEAPONS.find((x) => x.id === w) ?? H_WEAPONS[0];
    const cn = $('cannon-name');
    if (cn) cn.textContent = spec.name;
    const tw = document.getElementById('t-wpn');
    if (tw) tw.textContent = w === 'railrifle' ? 'RAIL' : w === 'flak' ? 'FLAK' : 'AC/20';
    $('wpn-tabs')?.querySelectorAll('span').forEach((el) => {
      el.classList.toggle('active', el.getAttribute('data-w') === w);
    });
  };
  player.onWeaponChange = syncWeaponHud;
  player.setPrimaryWeapon(hangar.weapon, true);
  input.onCycleWeapon = () => {
    if (!playing || upgradeOpen) return;
    const order: PrimaryWeaponId[] = ['autocannon', 'railrifle', 'flak'];
    const next = order[(order.indexOf(player.primaryWeapon) + 1) % order.length];
    player.setPrimaryWeapon(next);
  };
  g.targets.push(player);
  proj.onPlayerHit = (kill, crit) => {
    hud.hitmarker(kill, crit);
    audio.play('hit_metal', { volume: crit ? 0.42 : 0.25, rate: crit ? 2.1 : 1.6, minGap: 0.05 });
  };
  g.onDamageNumber = (target, pos, dmg, kind) => {
    const isStag = target instanceof WalkerMech && target.staggeredT > 0;
    hud.pushDamageNumber(target, pos, dmg, isStag ? 'stagger' : kind);
  };
  g.onCrit = () => {
    g.stats.score += 45;
    player.addStrikeCharge(7);
    if (g.stats.crits >= 25) awardMedal('sharpshooter');
  };
  g.onKill = (name, boss, baseScore = 200) => {
    g.stats.combo++;
    g.stats.comboTimer = 5.5;
    if (g.stats.combo > g.stats.maxCombo) g.stats.maxCombo = g.stats.combo;
    if (g.stats.combo >= 10) awardMedal('combo_king');
    const pts = Math.round(baseScore * (1 + Math.min(4, (g.stats.combo - 1) * 0.25)));
    g.stats.score += pts;
    addScrap(boss ? 120 : 25);
    player.onEnemyKill(boss);
    hud.killFeed(name, pts);
    audio.play('ui_beep', { volume: 0.5, rate: boss ? 0.7 : 0.95 });
    g.hitstop = boss ? 0.05 : 0.035;
    fx.shake = Math.min(1.2, fx.shake + 0.25);
  };

  // Tactical Air-Support [G]: Call Dropship Long Night for a rolling 7-bomb Kinetic Carpet Strike on aimPoint!
  player.onAirStrike = (target) => {
    const dir = new THREE.Vector3(Math.sin(player.rig.yaw), 0, Math.cos(player.rig.yaw)).normalize();
    const center = target.clone();
    if (center.distanceTo(player.pos) > 145) center.copy(player.pos).addScaledVector(dir, 85);
    center.y = heightAt(center.x, center.z);
    const flyFrom = center.clone().addScaledVector(dir, -170).setY(center.y + 74);
    const flyTo = center.clone().addScaledVector(dir, 195).setY(center.y + 84);
    hud.radio('HASK', 'Long Night on attack vector — kinetic carpet strike inbound! Danger close!', 3.6);
    hud.warn('ORBITAL CARPET STRIKE INBOUND', 2.0);
    audio.play('ui_beep', { volume: 0.85, rate: 1.4 });
    dropship.flyby(flyFrom, flyTo, 4.4);
    for (let i = 0; i < 7; i++) {
      const p = center.clone().addScaledVector(dir, (i - 3) * 14).add(new THREE.Vector3((Math.random() - 0.5) * 10, 0, (Math.random() - 0.5) * 10));
      p.y = heightAt(p.x, p.z);
      fx.telegraph(p, 16, 0.95 + i * 0.17, 0xffaa28);
      later(() => {
        if (!playing) return;
        proj.explode(p.clone().setY(p.y + 1.5), 340, 26, 'enemy', 2.0);
        fx.ring(p, 44, 0.55, 0xffaa38);
        audio.play('explosion', { pos: p, volume: 1.3, rate: 0.65 + Math.random() * 0.2, range: 320 });
      }, 950 + i * 170);
    }
  };
  player.onDamaged = (a, rel) => hud.damage(a, rel);
  player.onShieldBlock = () => {
    medals.shieldBlocks++;
    saveMedals(medals);
    if (medals.shieldBlocks >= 5) awardMedal('aegis_master');
  };
  const mission = new Mission(g, player, proj);
  mission.collectedBoxes = medals.blackBoxes;
  mission.onMedalEvent = (id) => awardMedal(id);
  mission.onBlackBox = (zoneIdx) => {
    if (!medals.blackBoxes.includes(zoneIdx)) {
      medals.blackBoxes.push(zoneIdx);
      saveMedals(medals);
      addScrap(100);
      if (medals.blackBoxes.length >= 5) awardMedal('blackbox_hunter');
    }
  };
  mission.onSectorClear = (bonus) => {
    addScrap(bonus);
    const c = loadCareer();
    if (mission.stage + 1 > c.maxStage) { c.maxStage = mission.stage + 1; saveCareer(c); }
  };
  mission.onDropshipFlyby = (from, to, dur = 7.2, flak = false) => {
    let flakAcc = 0;
    dropship.flyby(from, to, dur, flak ? (pos, frac) => {
      if (frac > 0.15 && frac < 0.85) {
        flakAcc += 1 / 60;
        if (flakAcc > 0.36) {
          flakAcc = 0;
          const burst = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 28, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 28));
          fx.explosion(burst, 0.75, { debris: 0, ground: false });
          audio.play('explosion', { pos: burst, volume: 0.6, rate: 0.8, range: 320 });
        }
      }
    } : undefined);
  };

  const renderCareer = () => {
    const c = loadCareer();
    const ts = $('title-scrap');
    if (ts) ts.textContent = `${hangar.scrap.toLocaleString()} SCRAP`;
    $('career-bar').innerHTML = c.totalKills > 0
      ? `<div>BEST SCORE<b>${c.bestScore.toLocaleString()}</b></div><div>RANK<b>${c.bestRank}</b></div>${c.bestTime > 0 ? `<div>BEST TIME<b>${fmtTime(c.bestTime)}</b></div>` : ''}<div>MAX WAVE<b>${c.maxWave}</b></div><div>TOTAL KILLS<b>${c.totalKills}</b></div>`
      : `<div>5-CHAPTER CAMPAIGN (10 ZONES) · ENDLESS SURVIVAL · BOSS RUSH · HANGAR &amp; 3 WEAPONS</div>`;
  };
  renderCareer();

  // Interactive Mech Hangar Modal (live 3D paint preview, 3 primary weapons, 4 permanent upgrades)
  const renderHangar = () => {
    $('hgr-scrap-val').textContent = hangar.scrap.toLocaleString();
    $('title-scrap').textContent = `${hangar.scrap.toLocaleString()} SCRAP`;
    const wBox = $('hgr-weapons');
    wBox.innerHTML = '';
    for (const w of H_WEAPONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hgr-item' + (hangar.weapon === w.id ? ' active' : '');
      b.innerHTML = `<div class="hgr-item-top"><span>[${w.key}] ${w.short}</span><span class="hgr-tag">${hangar.weapon === w.id ? 'EQUIPPED' : 'SELECT'}</span></div><div class="hgr-item-desc">${w.desc}</div>`;
      b.addEventListener('click', () => {
        hangar.weapon = w.id;
        saveHangar(hangar);
        player.setPrimaryWeapon(w.id);
        renderHangar();
      });
      wBox.appendChild(b);
    }
    const uBox = $('hgr-upgrades');
    uBox.innerHTML = '';
    for (const u of HANGAR_UPGRADES) {
      const lvl = hangar.levels[u.id];
      const maxed = lvl >= 3;
      const cost = maxed ? 0 : u.costs[lvl];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hgr-item' + (maxed ? ' active' : '');
      b.disabled = maxed || hangar.scrap < cost;
      const pips = [0, 1, 2].map((i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('');
      b.innerHTML = `<div class="hgr-item-top"><span>${u.name}</span><span class="hgr-tag">${maxed ? 'MAXED' : `${cost} SCRAP`}</span></div><div class="hgr-item-desc">${u.effect}</div><div class="hgr-pips">${pips}</div>`;
      b.addEventListener('click', () => {
        if (maxed || hangar.scrap < cost) return;
        hangar.scrap -= cost;
        hangar.levels[u.id] = lvl + 1;
        saveHangar(hangar);
        audio.play('ui_beep', { volume: 0.7, rate: 1.45 });
        renderHangar();
      });
      uBox.appendChild(b);
    }
    const pBox = $('hgr-paints');
    pBox.innerHTML = '';
    for (const pt of PAINTS) {
      const owned = hangar.unlockedPaints.includes(pt.id);
      const equipped = hangar.paint === pt.id;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hgr-item' + (equipped ? ' active' : '');
      b.disabled = !owned && hangar.scrap < pt.cost;
      b.innerHTML = `<div class="hgr-item-top"><span><i class="hgr-swatch" style="background:${pt.swatch}"></i>${pt.name}</span></div><div class="hgr-tag">${equipped ? 'EQUIPPED' : owned ? 'APPLY' : `${pt.cost} SCRAP`}</div>`;
      b.addEventListener('click', () => {
        if (!owned) {
          if (hangar.scrap < pt.cost) return;
          hangar.scrap -= pt.cost;
          hangar.unlockedPaints.push(pt.id);
        }
        hangar.paint = pt.id;
        saveHangar(hangar);
        player.body.setPaintTint(pt.tint);
        audio.play('ui_beep', { volume: 0.65, rate: 1.3 });
        renderHangar();
      });
      pBox.appendChild(b);
    }
    const mBox = $('hgr-medals');
    if (mBox) {
      mBox.innerHTML = '';
      for (const m of MEDALS) {
        const got = medals.unlocked.includes(m.id);
        const div = document.createElement('div');
        div.className = 'hgr-item' + (got ? ' active' : '');
        div.style.cursor = 'default';
        div.innerHTML = `<div class="hgr-item-top"><span>${m.name}</span><span class="hgr-tag" style="color:${got ? '#4bff9e' : '#ffb547'}">${got ? 'EARNED' : `+${m.scrap} SCRAP`}</span></div><div class="hgr-item-desc">${m.desc}</div>`;
        mBox.appendChild(div);
      }
    }
  };
  $('btn-hangar').addEventListener('click', () => { audio.resume(); renderHangar(); $('hangar').classList.remove('hidden'); });
  $('btn-hangar-close').addEventListener('click', () => { $('hangar').classList.add('hidden'); renderCareer(); });

  // Title backdrop: hero stands looking north down the burning ruined boulevard
  let titleT = 0;
  const setTitleBackdrop = () => {
    player.spawn(0, 290, Math.PI);
    player.rig.cinematic = (cam, dt) => {
      titleT += dt;
      const p = player.pos, a = 0.42 + Math.sin(titleT * 0.14) * 0.18;
      cam.position.set(p.x + Math.sin(a) * 23, p.y + 5.8, p.z + Math.cos(a) * 23);
      cam.lookAt(p.x - 5.2, p.y + 6.4, p.z - 8);
      cam.fov = 38; cam.updateProjectionMatrix();
    };
  };
  setTitleBackdrop();

  // Warm up shaders for every enemy type so first spawns never hitch
  const warm = [
    new Drone(g, proj, player, new THREE.Vector3(4, heightAt(4, 280) + 8, 280)),
    new HoverTank(g, proj, player, new THREE.Vector3(-6, 0, 280)),
    new WalkerMech(g, proj, player, new THREE.Vector3(10, 0, 275), 'scout'),
    new WalkerMech(g, proj, player, new THREE.Vector3(-12, 0, 270), 'boss'),
  ];
  renderer.gl.compile(scene, renderer.camera);
  renderer.render(0.016);
  fx.explosion(new THREE.Vector3(0, heightAt(0, 285) + 2, 285), 0.5); fx.update(0.016, renderer.camera.position);
  renderer.render(0.016);
  for (const e of warm) e.dispose();
  renderer.render(0.016);

  $('loading').classList.add('hidden');
  $('title').classList.remove('hidden');
  crazy.loadingStop();

  // Field Upgrade Modal Handler (pauses game cleanly, click or 1/2/3 key)
  mission.onUpgradePrompt = (choices: FieldUpgrade[], title: string) => new Promise<FieldUpgrade>((resolve) => {
    upgradeOpen = true;
    const prevScale = g.timeScale || 1;
    g.timeScale = 0;
    input.enabled = false;
    document.exitPointerLock?.();
    $('upg-title').textContent = title;
    const cards = $('upg-cards');
    cards.innerHTML = '';
    const finish = (choice: FieldUpgrade) => {
      if (!upgradeOpen) return;
      upgradeOpen = false;
      removeEventListener('keydown', onKey);
      $('upgrade-screen').classList.add('hidden');
      g.timeScale = prevScale;
      input.enabled = true;
      input.lock();
      resolve(choice);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Digit1' && choices[0]) finish(choices[0]);
      if (e.code === 'Digit2' && choices[1]) finish(choices[1]);
      if (e.code === 'Digit3' && choices[2]) finish(choices[2]);
    };
    addEventListener('keydown', onKey);
    choices.forEach((u, idx) => {
      const card = document.createElement('button');
      card.className = 'upg-card';
      card.type = 'button';
      card.innerHTML = `<div class="upg-key">[${idx + 1}] ${u.tag}</div><div class="upg-name">${u.name}</div><div class="upg-desc">${u.desc}</div>`;
      card.addEventListener('click', () => finish(u));
      cards.appendChild(card);
    });
    $('upgrade-screen').classList.remove('hidden');
  });

  let checkpoint = 0;
  let currentMode: GameMode = 'campaign';
  let ambienceStarted = false;

  const startGame = (stage: number, mode: GameMode = currentMode, resetRun = false) => {
    currentMode = mode;
    audio.resume();
    if (!ambienceStarted) { audio.startAmbience(); ambienceStarted = true; }
    player.startAudio();
    if (resetRun) {
      g.mods = defaultMods();
      applyHangarToMods(hangar, g.mods);
      g.stats = freshStats();
      checkpoint = stage;
    }
    player.body.setPaintTint(paintTint(hangar.paint));
    player.setPrimaryWeapon(hangar.weapon, true);
    $('title').classList.add('hidden');
    $('hangar').classList.add('hidden');
    $('chapters').classList.add('hidden');
    $('end').classList.add('hidden');
    $('settings').classList.add('hidden');
    $('upgrade-screen').classList.add('hidden');
    upgradeOpen = false;
    hud.setCinematic(false);
    hud.clearRadio();
    hud.boss(false);
    hud.show(true); hud.fade(true);
    g.timeScale = 1;
    player.rig.cinematic = null;
    playing = true;
    crazy.gameplayStart();
    setTimeout(() => mission.start(stage, mode), 220);
  };

  // Unified 5-Chapter Campaign Selector (QA mode auto-deploys Chapter 1 for zero-click automation)
  const openChapters = () => {
    const c = loadCareer();
    const bbEl = $('ch-bb-count');
    if (bbEl) bbEl.textContent = `${medals.blackBoxes.length}/10 LOGS`;
    const list = $('ch-list');
    list.innerHTML = '';
    const nextStage = Math.min(8, Math.floor(c.maxStage / 2) * 2);
    const nextCh = Math.floor(nextStage / 2) + 1;
    $('btn-ch-deploy').textContent = c.maxStage >= 2 && c.maxStage < 10 ? `CONTINUE CHAPTER ${nextCh}` : 'START CHAPTER 1';
    for (const ch of CHAPTERS) {
      const done = c.maxStage >= ch.stage + 2;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ch-row' + (done ? ' done' : '');
      b.innerHTML = `<div><div class="ch-num">${ch.name}</div><div class="ch-meta">${ch.zones}</div></div><span class="ch-go">${done ? 'CLEARED · REPLAY' : 'DEPLOY →'}</span>`;
      b.addEventListener('click', () => startGame(ch.stage, 'campaign', true));
      list.appendChild(b);
    }
    $('chapters').classList.remove('hidden');
  };
  $('btn-start').addEventListener('click', () => {
    audio.resume();
    if (input.qa) startGame(0, 'campaign', true);
    else openChapters();
  });
  $('btn-ch-deploy').addEventListener('click', () => {
    const c = loadCareer();
    const st = c.maxStage >= 2 && c.maxStage < 10 ? Math.min(8, Math.floor(c.maxStage / 2) * 2) : 0;
    startGame(st, 'campaign', true);
  });
  $('btn-ch-close').addEventListener('click', () => $('chapters').classList.add('hidden'));
  $('btn-survival').addEventListener('click', () => startGame(0, 'survival', true));
  $('btn-bossrush').addEventListener('click', () => startGame(0, 'bossrush', true));
  $('btn-restart').addEventListener('click', async () => {
    await crazy.requestAd('midgame');
    const isFresh = currentMode !== 'campaign' || checkpoint === 0;
    startGame(currentMode === 'campaign' ? checkpoint : 0, currentMode, isFresh);
  });
  $('btn-revive').addEventListener('click', async () => {
    const btn = $('btn-revive') as HTMLButtonElement;
    if (btn.disabled) return;
    btn.disabled = true;
    const ok = await crazy.requestAd('rewarded');
    btn.disabled = false;
    if (!ok) {
      btn.innerHTML = 'AD UNAVAILABLE <small>USE REDEPLOY</small>';
      return;
    }
    $('end').classList.add('hidden');
    hud.setCinematic(false);
    hud.show(true); hud.fade(false);
    g.timeScale = 1;
    playing = true;
    player.revive();
    input.enabled = true;
    input.lock();
    crazy.gameplayStart();
  });
  const returnToTitle = () => {
    playing = false;
    upgradeOpen = false;
    crazy.gameplayStop();
    input.enabled = false;
    document.exitPointerLock?.();
    hud.show(false);
    $('settings').classList.add('hidden');
    $('upgrade-screen').classList.add('hidden');
    $('end').classList.add('hidden');
    g.timeScale = 1;
    setTitleBackdrop();
    renderCareer();
    $('title').classList.remove('hidden');
  };
  $('btn-end-menu').addEventListener('click', returnToTitle);
  $('btn-quit').addEventListener('click', returnToTitle);

  mission.onEnd = (win) => {
    playing = false;
    crazy.gameplayStop();
    input.enabled = false;
    document.exitPointerLock?.();
    hud.show(false);
    checkpoint = win ? 0 : mission.stage;
    const s = g.stats;
    const acc = s.shots ? Math.min(100, Math.round((s.hits / s.shots) * 100)) : 0;
    const rank = computeRank(s);

    // Update persistent career stats
    const c = loadCareer();
    c.totalKills += s.kills;
    if (s.score > c.bestScore) c.bestScore = s.score;
    if (win && (RANK_ORDER[rank] ?? 0) > (RANK_ORDER[c.bestRank] ?? 0)) c.bestRank = rank;
    if (win && currentMode === 'campaign' && (c.bestTime <= 0 || s.time < c.bestTime)) c.bestTime = Math.round(s.time);
    if (currentMode === 'survival' && s.wave > c.maxWave) c.maxWave = s.wave;
    saveCareer(c);
    crazy.submitScore(s.score);
    crazy.levelEnd(win);

    const rankEl = $('end-rank');
    rankEl.textContent = `RANK ${rank}`;
    rankEl.classList.toggle('hidden', !win && currentMode !== 'survival');
    $('end-title').textContent = win ? 'MISSION COMPLETE' : currentMode === 'survival' ? `FELL ON WAVE ${s.wave}` : 'MECH DESTROYED';
    $('end-sub').textContent = win
      ? 'KESSEL COMPACT VICTORY — TRY SURVIVAL OR BOSS RUSH'
      : currentMode === 'survival'
        ? `HIGHEST WAVE: ${c.maxWave} · BEST SCORE: ${c.bestScore.toLocaleString()}`
        : `CHECKPOINT SAVED · CHAPTER ${Math.floor(mission.stage / 2) + 1}/5 (ZONE ${mission.stage + 1}/10)`;
    $('end-stats').innerHTML =
      `<div><b>SCORE</b>${s.score.toLocaleString()} (MAX x${Math.max(1, s.maxCombo)})</div>` +
      `<div><b>TIME</b>${fmtTime(s.time)}${c.bestTime > 0 ? ` · BEST ${fmtTime(c.bestTime)}` : ''}</div>` +
      `<div><b>KILLS / CRITS</b>${s.kills} / ${s.crits}</div>` +
      `<div><b>ACCURACY</b>${acc}%</div>` +
      `<div><b>DAMAGE TAKEN</b>${Math.round(s.damageTaken)}</div>` +
      `<div><b>SALVAGE SCRAP</b>${hangar.scrap.toLocaleString()} TOTAL</div>`;
    ($('btn-restart') as HTMLElement).textContent = win ? 'PLAY AGAIN' : currentMode === 'campaign' ? 'REDEPLOY CHECKPOINT' : 'TRY AGAIN';
    const revBtn = $('btn-revive') as HTMLButtonElement;
    revBtn.disabled = false;
    revBtn.innerHTML = 'EMERGENCY REVIVE <small>FULL ARMOR + EMP</small>';
    revBtn.classList.toggle('hidden', win);
    $('end').classList.remove('hidden');
    if (win) crazy.happytime();
  };

  // Settings & Auto-Pause Panel (ESC / P / Tab Blur)
  const setEl = $('settings');
  let pausedScale = 1;
  const syncSettings = () => {
    for (const k of ['master', 'ambience', 'sfx'] as const) {
      const inp = $('vol-' + k) as HTMLInputElement;
      inp.value = String(audio.volumes[k]);
      (inp.nextElementSibling as HTMLElement).textContent = `${Math.round(audio.volumes[k] * 100)}`;
    }
    ($('vol-mute') as HTMLInputElement).checked = audio.muted;
    const sensEl = $('set-sens') as HTMLInputElement;
    sensEl.value = String(player.rig.sensitivity);
    (sensEl.nextElementSibling as HTMLElement).textContent = `${Math.round((player.rig.sensitivity / 0.0026) * 100)}%`;
    ($('set-invert') as HTMLInputElement).checked = player.rig.invertY;
    $('q-btns').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-q') === renderer.quality);
    });
    $('btn-quit').classList.toggle('hidden', !playing);
  };
  for (const k of ['master', 'ambience', 'sfx'] as const) {
    $('vol-' + k).addEventListener('input', (e) => { audio.setVolume(k, Number((e.target as HTMLInputElement).value)); syncSettings(); });
  }
  $('vol-mute').addEventListener('change', (e) => audio.setMuted((e.target as HTMLInputElement).checked));
  $('set-sens').addEventListener('input', (e) => { player.rig.setSensitivity(Number((e.target as HTMLInputElement).value)); syncSettings(); });
  $('set-invert').addEventListener('change', (e) => player.rig.setInvertY((e.target as HTMLInputElement).checked));
  $('q-btns').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => { renderer.applyQuality(b.getAttribute('data-q') as Quality); syncSettings(); });
  });

  const openSettings = () => {
    if (upgradeOpen) return;
    input.clearAll();
    syncSettings(); setEl.classList.remove('hidden');
    if (playing) { pausedScale = g.timeScale || 1; g.timeScale = 0; input.enabled = false; document.exitPointerLock?.(); }
  };
  const closeSettings = () => {
    setEl.classList.add('hidden');
    if (playing) { g.timeScale = pausedScale || 1; input.enabled = true; input.lock(); }
  };
  $('btn-settings').addEventListener('click', () => { audio.resume(); openSettings(); });
  $('btn-settings-close').addEventListener('click', closeSettings);

  // CrazyGames QA compliance: auto-pause + silence audio when ESC unlocks pointer or tab loses visibility!
  input.onUnlock = () => {
    if (playing && !upgradeOpen && setEl.classList.contains('hidden')) openSettings();
  };
  input.onPause = () => {
    if (playing && !upgradeOpen) setEl.classList.contains('hidden') ? openSettings() : closeSettings();
  };
  input.onSkip = () => mission.requestSkip();
  document.addEventListener('visibilitychange', () => {
    audio.setHiddenMuted(document.hidden);
    if (document.hidden && playing && !upgradeOpen && setEl.classList.contains('hidden')) openSettings();
  });

  // Dismissible landscape orientation suggestion on narrow portrait mobile screens
  let rotateDismissed = false;
  const syncRotateHint = () => {
    const el = document.getElementById('rotate-hint');
    if (!el) return;
    const show = !rotateDismissed && document.body.classList.contains('is-touch') && innerHeight > innerWidth && innerWidth < 760;
    el.classList.toggle('hidden', !show);
  };
  document.getElementById('rotate-dismiss')?.addEventListener('click', () => { rotateDismissed = true; syncRotateHint(); });
  addEventListener('resize', syncRotateHint);
  addEventListener('orientationchange', () => setTimeout(syncRotateHint, 150));
  syncRotateHint();
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') { audio.setMuted(!audio.muted); syncSettings(); }
    if (e.code === 'KeyP' && playing && !upgradeOpen) setEl.classList.contains('hidden') ? openSettings() : closeSettings();
  });

  if (input.qa) (window as unknown as Record<string, unknown>).__qa = { g, player, mission, proj, startGame, fx, THREE, heightAt, dropship, distantWar, AssaultGunship };
  const autopilot = dbg.has('autopilot') || dbg.has('record') ? new Autopilot(g, player, mission, () => hud.getWaypoint()) : null;
  const recording = dbg.has('record');
  const recEvents: { t: number; name: string; idx: number; vol: number; rate: number }[] = [];
  let simTime = 0;
  if (recording) audio.recorder = (e) => recEvents.push({ t: simTime, ...e });
  const clock = new THREE.Clock();

  const tick = (fixedDt?: number) => {
    if (!recording) requestAnimationFrame(() => tick());
    const rawDt = fixedDt ?? Math.min(clock.getDelta(), 1 / 20);
    simTime += rawDt;
    if (autopilot && playing && g.timeScale > 0) autopilot.update(rawDt * g.timeScale);
    tickSchedule(rawDt * g.timeScale);
    g.hitstop = Math.max(0, g.hitstop - rawDt);
    const dt = rawDt * g.timeScale * (g.hitstop > 0 ? 0.08 : 1);
    if (playing && g.timeScale > 0) {
      g.stats.time += rawDt;
      if (g.stats.comboTimer > 0) {
        g.stats.comboTimer -= rawDt;
        if (g.stats.comboTimer <= 0) g.stats.combo = 0;
      }
    }
    player.update(dt);
    if (playing) mission.update(dt);
    proj.update(dt);
    const rightX = Math.cos(player.rig.yaw), rightZ = -Math.sin(player.rig.yaw);
    const latSpeed = player.vel.x * rightX + player.vel.z * rightZ;
    player.rig.update(rawDt, player.pos, player.body.height, fx.shake, false, player.body.boneWorld('Head', new THREE.Vector3()).add(new THREE.Vector3(0, 0.6, 0)), latSpeed * 0.0012);
    embers.pos.copy(player.pos);
    emberEmitter.scale = playing ? (mission.stage >= 4 ? 2.4 : mission.stage >= 2 ? 1.55 : 0.85) : 0.9;
    fx.ambient(dt, player.pos);
    const nowSec = performance.now() / 1000;
    atmosphereMood.update(rawDt, playing ? mission.stage : 0, !!(mission.boss?.alive && mission.boss.phase === 2));
    distantWar.update(rawDt, nowSec, playing ? mission.stage : 0, atmosphereMood.flash);
    biomeWeather.update(rawDt, player.pos, playing ? mission.stage : 0);
    dropship.update(dt);
    terrain.update(nowSec);
    scatter.update(nowSec);
    level.update(nowSec, playing ? hud.getWaypoint() : null, renderer.camera.position);
    fx.update(dt, renderer.camera.position);
    lights.follow(player.pos);
    audio.setListener(renderer.camera.position);
    const inCockpit = player.rig.cockpit && !player.rig.cinematic;
    cockpit3D.setVisible(inCockpit);
    if (playing) {
      const blips: RadarBlip[] = [];
      for (const e of mission.enemies) {
        if (!e.alive || !e.countsAsHostile) continue;
        const kind: RadarBlip['kind'] = e instanceof AssaultGunship ? 'gunship'
          : e instanceof AegisDrone ? 'overdrive'
            : e instanceof Drone ? 'drone'
              : (e instanceof HoverTank || e instanceof MortarTank) ? 'tank'
                : e instanceof RelayBeacon ? 'relay'
                  : e instanceof LaserTurret ? 'turret'
                    : (e instanceof WalkerMech && e.tier !== 'scout') ? 'boss' : 'scout';
        blips.push({ x: e.pos.x, z: e.pos.z, kind });
      }
      if (mission.wingman?.alive) blips.push({ x: mission.wingman.pos.x, z: mission.wingman.pos.z, kind: 'ally' });
      for (const r of mission.repairs) blips.push({ x: r.pos.x, z: r.pos.z, kind: r.kind === 'blackbox' ? 'overdrive' : r.kind });
      let lock: LockInfo | null = null;
      if (player.lockTarget && player.lockTarget.alive) {
        const lt = player.lockTarget as Enemy;
        const lp = lt.center(new THREE.Vector3());
        lock = { pos: lp, done: player.lockProgress >= 1, progress: player.lockProgress, name: lt.label ?? 'TARGET', hpFrac: lt.maxHp ? lt.hp / lt.maxHp : 1, dist: lp.distanceTo(player.pos) };
      }
      cockpit3D.update(rawDt, input.mouseDX, {
        armor: player.armor / player.maxArmor, heat: player.heat, fuel: player.fuel / player.maxFuel,
        missileCd: Math.max(0, player.missileCd), laserCd: Math.max(0, player.laserCd),
        dashCd: Math.max(0, player.dashCd), shieldCd: Math.max(0, player.shieldCd),
        weaponLabel: player.primaryWeapon === 'railrifle' ? 'HV RAIL' : player.primaryWeapon === 'flak' ? 'M-6 FLAK' : 'AC/20',
        bossStagger: mission.boss?.alive ? mission.boss.staggerFrac : 0,
        shutdown: player.shutdown > 0, lock, blips, yaw: player.rig.yaw, playerPos: player.pos,
        speed: Math.hypot(player.vel.x, player.vel.z),
      });
      hud.update(rawDt, {
        armor: player.armor / player.maxArmor, heat: player.heat, fuel: player.fuel / player.maxFuel,
        missileCd: Math.max(0, player.missileCd), laserCd: Math.max(0, player.laserCd),
        dashCd: Math.max(0, player.dashCd), ventCd: Math.max(0, player.ventCd),
        shieldCd: Math.max(0, player.shieldCd), shieldActive: player.shieldT > 0, strikeCharge: player.strikeCharge,
        grounded: player.isGrounded, slamCd: player.slamCd,
        shutdown: player.shutdown > 0, overcharged: player.overcharged,
        score: g.stats.score, combo: g.stats.combo,
        yaw: player.rig.yaw, legYaw: player.legYaw, camera: renderer.camera, playerPos: player.pos, lock, blips, onTarget: player.aimAssist,
      });
    }
    player.body.setVisible(!inCockpit);
    renderer.render(rawDt);
    input.endFrame();
  };
  if (recording) Object.assign(window as unknown as Record<string, unknown>, {
    __frame: (n: number, dt: number) => { for (let i = 0; i < n; i++) tick(dt); },
    __events: () => recEvents.splice(0),
    __start: (stage: number) => { audio.recorder = (e) => recEvents.push({ t: simTime, ...e }); startGame(stage, 'campaign', true); },
    __time: () => simTime,
  });
  else tick();
  void heightAt;
}

boot().catch((e) => {
  console.error(e);
  $('load-text').textContent = 'FAILED TO START: ' + (e?.message ?? e);
});
