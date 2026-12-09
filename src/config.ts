import * as THREE from 'three';

const SUN_AZIMUTH = Math.atan2(0.612, 0.79);
const SUN_ELEVATION = THREE.MathUtils.degToRad(14);
export const SUN_DIR = new THREE.Vector3(
  Math.cos(SUN_ELEVATION) * Math.cos(SUN_AZIMUTH),
  Math.sin(SUN_ELEVATION),
  Math.cos(SUN_ELEVATION) * Math.sin(SUN_AZIMUTH),
).normalize();

export const WORLD = {
  size: 1120,
  playRadius: 465,
  fogColor: new THREE.Color(0x7c6f66),
  fogDensity: 0.00155,
};

export const PLAYER = {
  height: 11,
  walkSpeed: 10.5,
  runSpeed: 18.5,
  accel: 13.5,
  legTurnRate: 3.5,
  maxTorsoTwist: THREE.MathUtils.degToRad(105),
  armor: 2200,
  jetFuel: 100,
  jetForce: 29,
  gravity: 22,
  dashSpeed: 54,
  dashDur: 0.28,
  dashFuel: 28,
  dashCd: 1.35,
  ventCd: 9.0,
};

export const WEAPONS = {
  cannon: { rate: 8.0, damage: 24, speed: 320, heat: 1.3, spread: 0.004 },
  missile: { count: 12, damage: 68, cooldown: 6.2, heat: 15, speed: 82, turn: 4.1 },
  laser: { duration: 1.05, dps: 330, cooldown: 3.6, heat: 22, range: 460 },
  heatDissipation: 17,
  overheatShutdown: 2.4,
  overchargeHeat: 70, // 70..99% heat grants +25% Overcharge weapon damage
};
