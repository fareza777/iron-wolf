import type { Game } from './context';
import type { Player } from './player';

export interface FieldUpgrade {
  id: string;
  tag: string;
  name: string;
  desc: string;
  apply: (g: Game, p: Player) => void;
}

export const UPGRADES: FieldUpgrade[] = [
  {
    id: 'twin_cannon', tag: 'BALLISTIC', name: 'TWIN-LINKED AC/20',
    desc: '+25% Autocannon fire rate and +20% shell damage.',
    apply: (g) => { g.mods.cannonRate *= 1.25; g.mods.cannonDmg *= 1.2; },
  },
  {
    id: 'lrm_rack', tag: 'ORDNANCE', name: 'EXPANDED LRM RACK',
    desc: '+4 homing missiles per salvo and -20% LRM cooldown.',
    apply: (g) => { g.mods.missileCount += 4; g.mods.missileCd *= 0.8; },
  },
  {
    id: 'beam_core', tag: 'ENERGY', name: 'OVERCLOCKED BEAM CORE',
    desc: '+35% ER Heavy Laser DPS against armor and bosses.',
    apply: (g) => { g.mods.laserDmg *= 1.35; },
  },
  {
    id: 'cryo_sinks', tag: 'THERMAL', name: 'CRYO HEAT SINKS',
    desc: '+35% heat dissipation and instant reactor cooldown.',
    apply: (g, p) => { g.mods.cooling *= 1.35; p.heat = 0; p.shutdown = 0; },
  },
  {
    id: 'armor_plate', tag: 'DEFENSE', name: 'COMPOSITE PLATING',
    desc: '+550 max armor and immediate +750 field repair.',
    apply: (g, p) => { g.mods.maxArmor += 550; p.heal(750); },
  },
  {
    id: 'vectored_jets', tag: 'MOBILITY', name: 'VECTORED THRUSTERS',
    desc: '+45 max jet fuel for longer flights and extra dashes.',
    apply: (g, p) => { g.mods.jetFuel += 45; p.fuel = p.maxFuel; },
  },
  {
    id: 'target_cpu', tag: 'FIRE CONTROL', name: 'TARGETING OVERDRIVE',
    desc: '2x faster missile lock-on and +30% weakpoint CRIT damage.',
    apply: (g) => { g.mods.lockSpeed *= 2.0; g.mods.critMul += 0.3; },
  },
  {
    id: 'combat_salvage', tag: 'TACTICAL', name: 'COMBAT OVERCLOCK',
    desc: 'Every kill shaves 1.2s off weapon cooldowns + full armor repair.',
    apply: (g, p) => { g.mods.killCooldown = true; p.heal(p.maxArmor); },
  },
];

export function pickUpgradeChoices(count = 3): FieldUpgrade[] {
  const pool = [...UPGRADES];
  const out: FieldUpgrade[] = [];
  while (out.length < count && pool.length) {
    const idx = Math.floor(Math.random() * pool.length);
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}
