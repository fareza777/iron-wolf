import type { PlayerMods, PrimaryWeaponId } from './context';
import { storageGet, storageSet } from '../core/storage';

export type PaintId = 'olive' | 'dune' | 'obsidian';

export interface HangarSave {
  scrap: number;
  weapon: PrimaryWeaponId;
  paint: PaintId;
  unlockedPaints: PaintId[];
  levels: {
    chassis: number;
    cooling: number;
    ordnance: number;
    thrusters: number;
  };
}

export interface WeaponSpec {
  id: PrimaryWeaponId;
  key: '1' | '2' | '3';
  name: string;
  short: string;
  desc: string;
}

export const WEAPONS: WeaponSpec[] = [
  { id: 'autocannon', key: '1', name: 'AC/20 AUTOCANNON', short: 'AC/20', desc: 'Balanced rapid-fire kinetic cannon · reliable DPS at all ranges.' },
  { id: 'railrifle', key: '2', name: 'HV RAIL-RIFLE', short: 'RAIL', desc: 'Instant hypersonic slug · 2.2x boss stagger & deadly weakpoint crits.' },
  { id: 'flak', key: '3', name: 'M-6 FLAK SCATTER', short: 'FLAK', desc: '6-pellet flak burst · shreds drone swarms & rushing Jackals up close.' },
];

export interface PaintSpec {
  id: PaintId;
  name: string;
  cost: number;
  swatch: string;
  tint: number;
}

export const PAINTS: PaintSpec[] = [
  { id: 'olive', name: 'KESSEL OLIVE', cost: 0, swatch: '#8b8758', tint: 0xffffff },
  { id: 'dune', name: 'DUNE OCHRE', cost: 300, swatch: '#cfa876', tint: 0xf2cfa0 },
  { id: 'obsidian', name: 'OBSIDIAN OPS', cost: 600, swatch: '#4a535e', tint: 0x6e7884 },
];

export interface HangarUpgradeSpec {
  id: keyof HangarSave['levels'];
  name: string;
  effect: string;
  costs: [number, number, number];
}

export const HANGAR_UPGRADES: HangarUpgradeSpec[] = [
  { id: 'chassis', name: 'REINFORCED CHASSIS', effect: '+160 Max Armor / lvl', costs: [200, 450, 800] },
  { id: 'cooling', name: 'CRYO HEATSINKS', effect: '+14% Heat Cooling / lvl', costs: [200, 450, 800] },
  { id: 'ordnance', name: 'TUNGSTEN ORDNANCE', effect: '+10% Weapon Damage / lvl', costs: [250, 550, 950] },
  { id: 'thrusters', name: 'THRUSTER CAPACITOR', effect: '+18 Jet Fuel & Lock Speed / lvl', costs: [200, 450, 800] },
];

const KEY = 'iw_hangar_v1';

export function loadHangar(): HangarSave {
  const def: HangarSave = {
    scrap: 0,
    weapon: 'autocannon',
    paint: 'olive',
    unlockedPaints: ['olive'],
    levels: { chassis: 0, cooling: 0, ordnance: 0, thrusters: 0 },
  };
  try {
    const raw = JSON.parse(storageGet(KEY) ?? '{}');
    return {
      scrap: Math.max(0, Number(raw.scrap) || 0),
      weapon: WEAPONS.some((w) => w.id === raw.weapon) ? raw.weapon : 'autocannon',
      paint: PAINTS.some((p) => p.id === raw.paint) ? raw.paint : 'olive',
      unlockedPaints: Array.isArray(raw.unlockedPaints) && raw.unlockedPaints.length ? raw.unlockedPaints : ['olive'],
      levels: {
        chassis: Math.min(3, Math.max(0, Number(raw.levels?.chassis) || 0)),
        cooling: Math.min(3, Math.max(0, Number(raw.levels?.cooling) || 0)),
        ordnance: Math.min(3, Math.max(0, Number(raw.levels?.ordnance) || 0)),
        thrusters: Math.min(3, Math.max(0, Number(raw.levels?.thrusters) || 0)),
      },
    };
  } catch {
    return def;
  }
}

export function saveHangar(h: HangarSave) {
  try { storageSet(KEY, JSON.stringify(h)); } catch { /* ignore */ }
}

export function applyHangarToMods(h: HangarSave, mods: PlayerMods) {
  mods.maxArmor += h.levels.chassis * 160;
  mods.cooling *= 1 + h.levels.cooling * 0.14;
  mods.cannonDmg *= 1 + h.levels.ordnance * 0.10;
  mods.laserDmg *= 1 + h.levels.ordnance * 0.10;
  mods.jetFuel += h.levels.thrusters * 18;
  mods.lockSpeed *= 1 + h.levels.thrusters * 0.12;
}

export function paintTint(id: PaintId): number {
  return PAINTS.find((p) => p.id === id)?.tint ?? 0xffffff;
}
