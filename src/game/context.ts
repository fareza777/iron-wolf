import type * as THREE from 'three';
import type { Effects } from '../vfx/effects';
import type { Audio } from '../core/audio';
import type { Level } from '../world/level';
import type { Assets } from '../core/assets';
import type { Input } from '../core/input';
import type { Renderer } from '../core/renderer';
import type { Hud } from '../ui/hud';

export type Team = 'player' | 'enemy';
export type GameMode = 'campaign' | 'survival' | 'bossrush';
export type DamageKind = 'normal' | 'crit' | 'blast' | 'stagger';
export type PrimaryWeaponId = 'autocannon' | 'railrifle' | 'flak';

export interface PlayerMods {
  cannonDmg: number;
  cannonRate: number;
  missileCount: number;
  missileCd: number;
  laserDmg: number;
  cooling: number;
  maxArmor: number;
  jetFuel: number;
  lockSpeed: number;
  critMul: number;
  killCooldown: boolean;
}

export function defaultMods(): PlayerMods {
  return {
    cannonDmg: 1, cannonRate: 1, missileCount: 0, missileCd: 1, laserDmg: 1,
    cooling: 1, maxArmor: 0, jetFuel: 0, lockSpeed: 1, critMul: 1.6, killCooldown: false,
  };
}

export interface Damageable {
  team: Team;
  alive: boolean;
  radius: number;
  metal: boolean;
  label?: string;
  hp?: number;
  maxHp?: number;
  center(out: THREE.Vector3): THREE.Vector3;
  /** Optional world Y threshold above which hits count as critical weakpoint strikes. */
  critY?(): number;
  damage(amount: number, at: THREE.Vector3, isCrit?: boolean, staggerMul?: number): void;
}

export interface GameStats {
  kills: number;
  shots: number;
  hits: number;
  crits: number;
  damageTaken: number;
  time: number;
  score: number;
  combo: number;
  maxCombo: number;
  comboTimer: number;
  wave: number;
}

export function freshStats(): GameStats {
  return { kills: 0, shots: 0, hits: 0, crits: 0, damageTaken: 0, time: 0, score: 0, combo: 0, maxCombo: 0, comboTimer: 0, wave: 1 };
}

export interface Game {
  scene: THREE.Scene;
  fx: Effects;
  audio: Audio;
  level: Level;
  assets: Assets;
  input: Input;
  renderer: Renderer;
  hud: Hud;
  targets: Damageable[];
  timeScale: number;
  hitstop: number;
  mode: GameMode;
  mods: PlayerMods;
  onKill?: (name: string, boss: boolean, score?: number) => void;
  onCrit?: (pos: THREE.Vector3, dmg: number) => void;
  onDamageNumber?: (target: Damageable, pos: THREE.Vector3, dmg: number, kind: DamageKind) => void;
  stats: GameStats;
}
