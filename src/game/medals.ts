import { storageGet, storageSet } from '../core/storage';

/** Deterministic Tactical Medals / Achievements (localStorage, zero gacha) awarding bonus Salvage Scrap. */
export interface MedalSpec {
  id: string;
  name: string;
  desc: string;
  scrap: number;
}

export const MEDALS: MedalSpec[] = [
  { id: 'first_blood', name: 'HIGHWAY BREAKER', desc: 'Clear Chapter 1 · Highway 9 & East Rail Yard.', scrap: 150 },
  { id: 'titan_slayer', name: 'TITAN SLAYER', desc: 'Defeat Warlord Varn at Kessel Comms Plaza.', scrap: 250 },
  { id: 'citadel_hero', name: 'KESSEL LIBERATOR', desc: 'Defeat Siegebreaker & liberate all 5 Chapters.', scrap: 400 },
  { id: 'sharpshooter', name: 'WEAKPOINT ACE', desc: 'Land 25 critical weakpoint strikes in one run.', scrap: 200 },
  { id: 'aegis_master', name: 'AEGIS GUARDIAN', desc: 'Absorb 5 enemy hits with Aegis Shield [F].', scrap: 150 },
  { id: 'combo_king', name: 'IRON FURY', desc: 'Reach a x10 combat kill combo streak.', scrap: 200 },
  { id: 'blackbox_hunter', name: '7TH LANCE ARCHIVIST', desc: 'Recover 5 fallen 7th Lance Black-Box beacons.', scrap: 250 },
  { id: 'wave_survivor', name: 'IRON TIDE VETERAN', desc: 'Clear Wave 5 in Endless Survival mode.', scrap: 300 },
];

export interface MedalSave {
  unlocked: string[];
  blackBoxes: number[]; // recovered zone indices 0..9
  shieldBlocks: number;
}

const KEY = 'iw_medals_v1';

export function loadMedals(): MedalSave {
  try {
    const raw = JSON.parse(storageGet(KEY) ?? '{}');
    return {
      unlocked: Array.isArray(raw.unlocked) ? raw.unlocked : [],
      blackBoxes: Array.isArray(raw.blackBoxes) ? raw.blackBoxes : [],
      shieldBlocks: Number(raw.shieldBlocks) || 0,
    };
  } catch {
    return { unlocked: [], blackBoxes: [], shieldBlocks: 0 };
  }
}

export function saveMedals(m: MedalSave) {
  try { storageSet(KEY, JSON.stringify(m)); } catch { /* ignore */ }
}

export function unlockMedal(save: MedalSave, id: string): MedalSpec | null {
  if (save.unlocked.includes(id)) return null;
  const spec = MEDALS.find((x) => x.id === id);
  if (!spec) return null;
  save.unlocked.push(id);
  saveMedals(save);
  return spec;
}
