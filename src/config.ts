import * as THREE from 'three';

// Sun direction derived from the HDRI's brightest pixel azimuth, raised for readable gameplay shadows.
const SUN_AZIMUTH = Math.atan2(0.612, 0.79);
const SUN_ELEVATION = THREE.MathUtils.degToRad(16);
export const SUN_DIR = new THREE.Vector3(
  Math.cos(SUN_ELEVATION) * Math.cos(SUN_AZIMUTH),
  Math.sin(SUN_ELEVATION),
  Math.cos(SUN_ELEVATION) * Math.sin(SUN_AZIMUTH),
).normalize();

export const WORLD = {
  size: 900,
  playRadius: 330,
  fogColor: new THREE.Color(0x7d7268),
  fogDensity: 0.0021,
};

export const PLAYER = {
  height: 11,
  walkSpeed: 7.5,
  runSpeed: 14,
  accel: 9,
  legTurnRate: 1.5,
  maxTorsoTwist: THREE.MathUtils.degToRad(110),
  armor: 1400,
  jetFuel: 100,
  jetForce: 26,
  gravity: 22,
};

export const WEAPONS = {
  cannon: { rate: 7, damage: 18, speed: 260, heat: 1.6, spread: 0.006 },
  missile: { count: 10, damage: 55, cooldown: 7, heat: 18, speed: 70, turn: 3.2 },
  laser: { duration: 1.1, dps: 260, cooldown: 4, heat: 26, range: 420 },
  heatDissipation: 14,
  overheatShutdown: 3.2,
};
