import type * as THREE from 'three';
import type { Effects } from '../vfx/effects';
import type { Audio } from '../core/audio';
import type { Level } from '../world/level';
import type { Assets } from '../core/assets';
import type { Input } from '../core/input';
import type { Renderer } from '../core/renderer';
import type { Hud } from '../ui/hud';

export type Team = 'player' | 'enemy';

export interface Damageable {
  team: Team;
  alive: boolean;
  radius: number;
  metal: boolean;
  center(out: THREE.Vector3): THREE.Vector3;
  damage(amount: number, at: THREE.Vector3): void;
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
  onKill?: (name: string, boss: boolean) => void;
  stats: { kills: number; shots: number; hits: number; damageTaken: number; time: number };
}
