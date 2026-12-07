import * as THREE from 'three';

const SUN_AZIMUTH = Math.atan2(0.612, 0.79);
const SUN_ELEVATION = THREE.MathUtils.degToRad(14);
export const SUN_DIR = new THREE.Vector3(
  Math.cos(SUN_ELEVATION) * Math.cos(SUN_AZIMUTH),
  Math.sin(SUN_ELEVATION),
  Math.cos(SUN_ELEVATION) * Math.sin(SUN_AZIMUTH),
).normalize();

export const WORLD = {
  size: 850,
  playRadius: 330,
  fogColor: new THREE.Color(0x7c6f66),
  fogDensity: 0.0016,
};

export const PLAYER = {
  height: 11,
  walkSpeed: 9,
  runSpeed: 16.5,
  accel: 12,
  legTurnRate: 3.2,
  maxTorsoTwist: THREE.MathUtils.degToRad(105),
  armor: 2000,
  jetFuel: 100,
  jetForce: 28,
  gravity: 22,
};

export const WEAPONS = {
  cannon: { rate: 7.5, damage: 22, speed: 300, heat: 1.4, spread: 0.0045 },
  missile: { count: 10, damage: 65, cooldown: 6.5, heat: 16, speed: 78, turn: 3.8 },
  laser: { duration: 1.0, dps: 300, cooldown: 3.8, heat: 24, range: 440 },
  heatDissipation: 16,
  overheatShutdown: 2.8,
};
