import * as THREE from 'three';
import { Renderer } from './core/renderer';
import { Input } from './core/input';
import { Audio } from './core/audio';
import { Assets } from './core/assets';
import { patchFog, createSky, createLights } from './world/atmosphere';
import { createTerrain, heightAt } from './world/terrain';
import { Level } from './world/level';
import { createScatter } from './world/scatter';
import { Effects } from './vfx/effects';
import { Hud, type RadarBlip, type LockInfo } from './ui/hud';
import { Projectiles } from './game/projectiles';
import { Player } from './game/player';
import { Mission } from './game/mission';
import { Cockpit3D } from './game/cockpit';
import type { Game } from './game/context';
import { WORLD, PLAYER } from './config';
import { crazy } from './platform';
import { Autopilot } from './game/autopilot';
import { Drone, Enemy, HoverTank, WalkerMech } from './game/enemies';
import { tickSchedule } from './core/schedule';

const $ = (id: string) => document.getElementById(id)!;

async function boot() {
  patchFog();
  await crazy.init();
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
  scene.environmentIntensity = 0.45;
  scene.add(createSky(assets.textures.get('sky')!));
  const lights = createLights(scene);
  const dbg = new URLSearchParams(location.search);
  if (dbg.has('nosun')) lights.sun.intensity = 0;
  if (dbg.has('noenv')) scene.environmentIntensity = 0;
  if (dbg.has('noshadow')) lights.sun.castShadow = false;
  scene.add(createTerrain(assets));
  const fx = new Effects(scene);
  const level = new Level(assets, fx);
  level.build();
  scene.add(level.group);
  const scatter = createScatter(level, assets);
  scene.add(scatter.group);
  fx.onDistantBoom = (p) => audio.play('explosion', { pos: p, volume: 0.9, rate: 0.55, range: 260 });
  const embers = { pos: new THREE.Vector3() };
  fx.addEmbers(embers.pos);

  const g: Game = { scene, fx, audio, level, assets, input, renderer, hud, targets: [], timeScale: 1, hitstop: 0, stats: { kills: 0, shots: 0, hits: 0, damageTaken: 0, time: 0 } };
  const proj = new Projectiles(g);
  const player = new Player(g, proj);
  g.targets.push(player);
  proj.onPlayerHit = (kill) => { hud.hitmarker(kill); audio.play('hit_metal', { volume: 0.25, rate: 1.6, minGap: 0.06 }); };
  g.onKill = (name, boss) => { hud.killFeed(name); audio.play('ui_beep', { volume: 0.5, rate: 0.8 }); g.hitstop = boss ? 0 : 0.06; fx.shake = Math.min(1.2, fx.shake + 0.25); };
  player.onDamaged = (a, rel) => hud.damage(a, rel);
  const mission = new Mission(g, player, proj);

  // Title backdrop: hero stands on the right half looking north down the burning ruined boulevard
  player.spawn(0, 290, Math.PI);
  let titleT = 0;
  player.rig.cinematic = (cam, dt) => {
    titleT += dt;
    const p = player.pos, a = 0.42 + Math.sin(titleT * 0.14) * 0.18;
    cam.position.set(p.x + Math.sin(a) * 23, p.y + 5.8, p.z + Math.cos(a) * 23);
    cam.lookAt(p.x - 5.2, p.y + 6.4, p.z - 8);
    cam.fov = 38; cam.updateProjectionMatrix();
  };
  // warm up shaders for every enemy type so first spawns don't hitch
  const warm = [new Drone(g, proj, player, new THREE.Vector3(4, heightAt(4, 280) + 8, 280)), new HoverTank(g, proj, player, new THREE.Vector3(-6, 0, 280)), new WalkerMech(g, proj, player, new THREE.Vector3(10, 0, 275), false), new WalkerMech(g, proj, player, new THREE.Vector3(-12, 0, 270), true)];
  renderer.gl.compile(scene, renderer.camera);
  renderer.render(0.016);
  fx.explosion(new THREE.Vector3(0, heightAt(0, 285) + 2, 285), 0.5); fx.update(0.016, renderer.camera.position);
  renderer.render(0.016);
  for (const e of warm) e.dispose();
  renderer.render(0.016);

  $('loading').classList.add('hidden');
  $('title').classList.remove('hidden');
  crazy.loadingStop();

  let checkpoint = 0;
  let playing = false;
  const startGame = (stage: number) => {
    audio.resume();
    player.startAudio();
    $('title').classList.add('hidden'); $('end').classList.add('hidden');
    hud.show(true); hud.fade(true);
    g.timeScale = 1;
    player.rig.cinematic = null;
    playing = true;
    crazy.gameplayStart();
    setTimeout(() => mission.start(stage), 300);
  };
  let scoreStarted = false;
  $('btn-start').addEventListener('click', () => {
    if (!scoreStarted) { audio.resume(); audio.startScore(); scoreStarted = true; }
    g.stats = { kills: 0, shots: 0, hits: 0, damageTaken: 0, time: 0 };
    startGame(0);
  });
  $('btn-restart').addEventListener('click', () => startGame(checkpoint));
  mission.onEnd = (win) => {
    playing = false;
    crazy.gameplayStop();
    input.enabled = false;
    document.exitPointerLock?.();
    hud.show(false);
    checkpoint = win ? 0 : mission.stage;
    const s = g.stats;
    $('end-title').textContent = win ? 'MISSION COMPLETE' : 'MECH DESTROYED';
    $('end-stats').innerHTML = win
      ? `<div><b>TIME</b>${Math.floor(s.time / 60)}:${String(Math.floor(s.time % 60)).padStart(2, '0')}</div><div><b>KILLS</b>${s.kills}</div><div><b>ACCURACY</b>${s.shots ? Math.round((s.hits / s.shots) * 100) : 0}%</div><div><b>DAMAGE TAKEN</b>${Math.round(s.damageTaken)}</div>`
      : `<div>Redeploy from the last checkpoint.</div>`;
    ($('btn-restart') as HTMLElement).textContent = win ? 'PLAY AGAIN' : 'REDEPLOY';
    $('end').classList.remove('hidden');
    if (win) crazy.happytime();
  };
  // Sound settings panel (title button or P in game, auto-pauses)
  const setEl = $('settings');
  let pausedScale = 1;
  const syncSettings = () => {
    for (const k of ['master', 'music', 'sfx'] as const) {
      const inp = $('vol-' + k) as HTMLInputElement;
      inp.value = String(audio.volumes[k]);
      (inp.nextElementSibling as HTMLElement).textContent = `${Math.round(audio.volumes[k] * 100)}`;
    }
    ($('vol-mute') as HTMLInputElement).checked = audio.muted;
  };
  for (const k of ['master', 'music', 'sfx'] as const) {
    $('vol-' + k).addEventListener('input', (e) => { audio.setVolume(k, Number((e.target as HTMLInputElement).value)); syncSettings(); });
  }
  $('vol-mute').addEventListener('change', (e) => audio.setMuted((e.target as HTMLInputElement).checked));
  const openSettings = () => {
    syncSettings(); setEl.classList.remove('hidden');
    if (playing) { pausedScale = g.timeScale; g.timeScale = 0; input.enabled = false; document.exitPointerLock?.(); }
  };
  const closeSettings = () => {
    setEl.classList.add('hidden');
    if (playing) { g.timeScale = pausedScale || 1; input.enabled = true; input.lock(); }
  };
  $('btn-settings').addEventListener('click', () => { audio.resume(); openSettings(); });
  $('btn-settings-close').addEventListener('click', closeSettings);
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') { audio.setMuted(!audio.muted); syncSettings(); }
    if (e.code === 'KeyP' && playing) setEl.classList.contains('hidden') ? openSettings() : closeSettings();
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
    if (autopilot && playing) autopilot.update(rawDt * g.timeScale);
    tickSchedule(rawDt * g.timeScale);
    g.hitstop = Math.max(0, g.hitstop - rawDt);
    const dt = rawDt * g.timeScale * (g.hitstop > 0 ? 0.08 : 1);
    if (playing) g.stats.time += rawDt;
    player.update(dt);
    if (playing) mission.update(dt);
    proj.update(dt);
    player.rig.update(rawDt, player.pos, player.body.height, fx.shake, false, player.body.boneWorld('Head', new THREE.Vector3()).add(new THREE.Vector3(0, 0.6, 0)));
    embers.pos.copy(player.pos);
    fx.ambient(dt, player.pos);
    const nowSec = performance.now() / 1000;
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
        if (!e.alive) continue;
        const kind = e instanceof Drone ? 'drone' : e instanceof HoverTank ? 'tank' : (e instanceof WalkerMech && e.boss) ? 'boss' : 'scout';
        blips.push({ x: e.pos.x, z: e.pos.z, kind });
      }
      for (const r of mission.repairs) blips.push({ x: r.pos.x, z: r.pos.z, kind: 'repair' });
      let lock: LockInfo | null = null;
      if (player.lockTarget && player.lockTarget.alive) {
        const lt = player.lockTarget as Enemy;
        const lp = lt.center(new THREE.Vector3());
        lock = { pos: lp, done: player.lockProgress >= 1, progress: player.lockProgress, name: lt.label ?? 'TARGET', hpFrac: lt.maxHp ? lt.hp / lt.maxHp : 1, dist: lp.distanceTo(player.pos) };
      }
      cockpit3D.update(rawDt, input.mouseDX, {
        armor: player.armor / PLAYER.armor, heat: player.heat, fuel: player.fuel / PLAYER.jetFuel, missileCd: Math.max(0, player.missileCd),
        laserCd: Math.max(0, player.laserCd), shutdown: player.shutdown > 0, lock, blips, yaw: player.rig.yaw, playerPos: player.pos,
        speed: Math.hypot(player.vel.x, player.vel.z),
      });
      hud.update(rawDt, {
        armor: player.armor / PLAYER.armor, heat: player.heat, fuel: player.fuel / PLAYER.jetFuel,
        missileCd: Math.max(0, player.missileCd), laserCd: Math.max(0, player.laserCd), shutdown: player.shutdown > 0,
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
    __start: (stage: number) => { audio.recorder = (e) => recEvents.push({ t: simTime, ...e }); g.stats = { kills: 0, shots: 0, hits: 0, damageTaken: 0, time: 0 }; startGame(stage); },
    __time: () => simTime,
  });
  else tick();
  void heightAt;
}

boot().catch((e) => {
  console.error(e);
  $('load-text').textContent = 'FAILED TO START: ' + (e?.message ?? e);
});
