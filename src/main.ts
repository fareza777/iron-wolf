import * as THREE from 'three';
import { Renderer, type Quality } from './core/renderer';
import { Input } from './core/input';
import { Audio } from './core/audio';
import { Assets } from './core/assets';
import { patchFog, createSky, createLights, createSunShafts } from './world/atmosphere';
import { createTerrain, heightAt } from './world/terrain';
import { Level } from './world/level';
import { createScatter } from './world/scatter';
import { Effects } from './vfx/effects';
import { Hud, type RadarBlip, type LockInfo } from './ui/hud';
import { Projectiles } from './game/projectiles';
import { Player } from './game/player';
import { Mission } from './game/mission';
import { Cockpit3D } from './game/cockpit';
import { DetachedArmorPool } from './game/armor';
import { defaultMods, freshStats, type Game, type GameMode } from './game/context';
import type { FieldUpgrade } from './game/upgrades';
import { WORLD } from './config';
import { crazy } from './platform';
import { Autopilot } from './game/autopilot';
import { Drone, Enemy, HoverTank, LaserTurret, RelayBeacon, WalkerMech } from './game/enemies';
import { tickSchedule } from './core/schedule';

const $ = (id: string) => document.getElementById(id)!;

interface Career { bestScore: number; bestRank: string; maxWave: number; totalKills: number }
function loadCareer(): Career {
  try { return Object.assign({ bestScore: 0, bestRank: '-', maxWave: 0, totalKills: 0 }, JSON.parse(localStorage.getItem('iw_career') ?? '{}')); }
  catch { return { bestScore: 0, bestRank: '-', maxWave: 0, totalKills: 0 }; }
}
function saveCareer(c: Career) {
  try { localStorage.setItem('iw_career', JSON.stringify(c)); } catch { /* ignore */ }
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

  await crazy.init({
    onAdPause: (paused) => {
      audio.setAdMuted(paused);
      if (paused && playing) { adPausedScale = g.timeScale || 1; g.timeScale = 0; input.enabled = false; }
      else if (!paused && playing) { g.timeScale = adPausedScale; input.enabled = true; }
    },
    onMuteSetting: (muted) => { audio.setMuted(muted); },
  });

  const fill = $('load-fill') as HTMLElement;
  let pa = 0, pb = 0;
  const prog = () => { fill.style.width = `${(pa * 0.85 + pb * 0.15) * 100}%`; };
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
  scene.add(createSky(assets.textures.get('sky')!));
  const lights = createLights(scene);
  renderer.bindSun(lights.sun);
  const dbg = new URLSearchParams(location.search);
  if (dbg.has('nosun')) lights.sun.intensity = 0;
  if (dbg.has('noenv')) scene.environmentIntensity = 0;
  if (dbg.has('noshadow')) lights.sun.castShadow = false;
  scene.add(createTerrain(assets));
  const fx = new Effects(scene);
  const armorPool = new DetachedArmorPool(scene);
  const sunShafts = createSunShafts();
  scene.add(sunShafts.group);
  const level = new Level(assets, fx);
  level.build();
  scene.add(level.group);
  const scatter = createScatter(level, assets);
  scene.add(scatter.group);
  fx.onDistantBoom = (p) => audio.play('explosion', { pos: p, volume: 0.9, rate: 0.55, range: 260 });
  const embers = { pos: new THREE.Vector3() };
  fx.addEmbers(embers.pos);

  const g: Game = {
    scene, fx, audio, level, assets, input, renderer, hud, armorPool,
    targets: [], timeScale: 1, hitstop: 0, mode: 'campaign',
    mods: defaultMods(), stats: freshStats(),
  };
  const proj = new Projectiles(g);
  const player = new Player(g, proj);
  g.targets.push(player);
  proj.onPlayerHit = (kill, crit) => {
    hud.hitmarker(kill, crit);
    audio.play('hit_metal', { volume: crit ? 0.42 : 0.25, rate: crit ? 2.1 : 1.6, minGap: 0.05 });
  };
  g.onCrit = () => { g.stats.score += 45; };
  g.onKill = (name, boss, baseScore = 200) => {
    g.stats.combo++;
    g.stats.comboTimer = 5.5;
    if (g.stats.combo > g.stats.maxCombo) g.stats.maxCombo = g.stats.combo;
    const pts = Math.round(baseScore * (1 + Math.min(4, (g.stats.combo - 1) * 0.25)));
    g.stats.score += pts;
    player.onEnemyKill();
    hud.killFeed(name, pts);
    audio.play('ui_beep', { volume: 0.5, rate: boss ? 0.7 : 0.95 });
    g.hitstop = boss ? 0 : 0.05;
    fx.shake = Math.min(1.2, fx.shake + 0.25);
  };
  player.onDamaged = (a, rel) => hud.damage(a, rel);
  const mission = new Mission(g, player, proj);

  const renderCareer = () => {
    const c = loadCareer();
    $('career-bar').innerHTML = c.totalKills > 0
      ? `<div>BEST SCORE<b>${c.bestScore.toLocaleString()}</b></div><div>RANK<b>${c.bestRank}</b></div><div>MAX WAVE<b>${c.maxWave}</b></div><div>TOTAL KILLS<b>${c.totalKills}</b></div>`
      : `<div>5-SECTOR CAMPAIGN · ENDLESS SURVIVAL · BOSS RUSH · FIELD UPGRADES</div>`;
  };
  renderCareer();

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
      g.stats = freshStats();
      checkpoint = stage;
    }
    $('title').classList.add('hidden');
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

  $('btn-start').addEventListener('click', () => startGame(0, 'campaign', true));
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
    if (currentMode === 'survival' && s.wave > c.maxWave) c.maxWave = s.wave;
    saveCareer(c);

    const rankEl = $('end-rank');
    rankEl.textContent = `RANK ${rank}`;
    rankEl.classList.toggle('hidden', !win && currentMode !== 'survival');
    $('end-title').textContent = win ? 'MISSION COMPLETE' : currentMode === 'survival' ? `FELL ON WAVE ${s.wave}` : 'MECH DESTROYED';
    $('end-sub').textContent = win
      ? 'KESSEL COMPACT VICTORY — TRY SURVIVAL OR BOSS RUSH'
      : currentMode === 'survival'
        ? `HIGHEST WAVE: ${c.maxWave} · BEST SCORE: ${c.bestScore.toLocaleString()}`
        : `CHECKPOINT SAVED AT SECTOR ${mission.stage + 1}/5`;
    $('end-stats').innerHTML =
      `<div><b>SCORE</b>${s.score.toLocaleString()} (MAX x${Math.max(1, s.maxCombo)})</div>` +
      `<div><b>TIME</b>${Math.floor(s.time / 60)}:${String(Math.floor(s.time % 60)).padStart(2, '0')}</div>` +
      `<div><b>KILLS / CRITS</b>${s.kills} / ${s.crits}</div>` +
      `<div><b>ACCURACY</b>${acc}%</div>` +
      `<div><b>DAMAGE TAKEN</b>${Math.round(s.damageTaken)}</div>`;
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
    syncSettings(); setEl.classList.remove('hidden');
    if (playing) { pausedScale = g.timeScale || 1; g.timeScale = 0; input.enabled = false; document.exitPointerLock?.(); }
  };
  const closeSettings = () => {
    setEl.classList.add('hidden');
    if (playing) { g.timeScale = pausedScale || 1; input.enabled = true; input.lock(); }
  };
  $('btn-settings').addEventListener('click', () => { audio.resume(); openSettings(); });
  $('btn-settings-close').addEventListener('click', closeSettings);

  // CrazyGames QA compliance: auto-pause when ESC unlocks pointer or tab loses visibility!
  input.onUnlock = () => {
    if (playing && !upgradeOpen && setEl.classList.contains('hidden')) openSettings();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing && !upgradeOpen && setEl.classList.contains('hidden')) openSettings();
  });
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') { audio.setMuted(!audio.muted); syncSettings(); }
    if (e.code === 'KeyP' && playing && !upgradeOpen) setEl.classList.contains('hidden') ? openSettings() : closeSettings();
  });

  if (input.qa) (window as unknown as Record<string, unknown>).__qa = { g, player, mission, startGame, fx, THREE, heightAt };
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
    fx.ambient(dt, player.pos);
    const nowSec = performance.now() / 1000;
    scatter.update(nowSec);
    sunShafts.update(nowSec);
    level.update(nowSec, playing ? hud.getWaypoint() : null, renderer.camera.position);
    armorPool.update(dt, fx);
    fx.update(dt, renderer.camera.position);
    lights.follow(player.pos);
    audio.setListener(renderer.camera.position);
    const inCockpit = player.rig.cockpit && !player.rig.cinematic;
    cockpit3D.setVisible(inCockpit);
    if (playing) {
      const blips: RadarBlip[] = [];
      for (const e of mission.enemies) {
        if (!e.alive || !e.countsAsHostile) continue;
        const kind: RadarBlip['kind'] = e instanceof Drone ? 'drone'
          : e instanceof HoverTank ? 'tank'
            : e instanceof RelayBeacon ? 'relay'
              : e instanceof LaserTurret ? 'turret'
                : (e instanceof WalkerMech && e.tier !== 'scout') ? 'boss' : 'scout';
        blips.push({ x: e.pos.x, z: e.pos.z, kind });
      }
      for (const r of mission.repairs) blips.push({ x: r.pos.x, z: r.pos.z, kind: r.kind });
      let lock: LockInfo | null = null;
      if (player.lockTarget && player.lockTarget.alive) {
        const lt = player.lockTarget as Enemy;
        const lp = lt.center(new THREE.Vector3());
        lock = { pos: lp, done: player.lockProgress >= 1, progress: player.lockProgress, name: lt.label ?? 'TARGET', hpFrac: lt.maxHp ? lt.hp / lt.maxHp : 1, dist: lp.distanceTo(player.pos) };
      }
      cockpit3D.update(rawDt, input.mouseDX, {
        armor: player.armor / player.maxArmor, heat: player.heat, fuel: player.fuel / player.maxFuel,
        missileCd: Math.max(0, player.missileCd), laserCd: Math.max(0, player.laserCd),
        shutdown: player.shutdown > 0, lock, blips, yaw: player.rig.yaw, playerPos: player.pos,
        speed: Math.hypot(player.vel.x, player.vel.z),
      });
      hud.update(rawDt, {
        armor: player.armor / player.maxArmor, heat: player.heat, fuel: player.fuel / player.maxFuel,
        missileCd: Math.max(0, player.missileCd), laserCd: Math.max(0, player.laserCd),
        dashCd: Math.max(0, player.dashCd), ventCd: Math.max(0, player.ventCd),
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
