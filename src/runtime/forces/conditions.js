/*! Open Historia — forces: the conditions a war is fought in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the land a formation stands on does to it, the same for every formation on it:
//
//   the ground     every region's own type, as the Workshop sets its Pathfinding Speed (runtime/regionTypes.js),
//                  and the hard ground a scenario drew over it (its terrain areas, by level: runtime/warGeography.js).
//                  Slow ground slows a march and is worth more to whoever stands on it and defends it, up to
//                  GROUND_DEFENCE_MOST; fast ground is marched over the faster, up to GROUND_PACE_MOST. Ground no
//                  unit may enter is not entered. The type of a region counts whatever the scenario's terrain
//                  switch says, as it did in the old engine (fronts/arena.js speedOfType); the areas only with it on.
//
// And what the days do to the formations themselves:
//
//   tiredness      marching tires a formation, attacking more than defending; resting freshens it, the faster dug in
//                  and the slower short of supply or cut off. Tired, it hits less hard, stands a little less well
//                  and goes slower (tireDay, punchLeft, guardLeft, legsLeft)
//
// Pure, and runs in bare node.

import { isWaterType } from "../regionTypes.js";
import { ADVANCE_KM, FORCED_COST, LOW_STOCK_DAYS, GROUND_DEFENCE_MOST, GROUND_PACE_LEAST, GROUND_PACE_MOST, GROUND_SLOW_DEFENCE, GROUND_SLOW_MOST, MARCH_KM, STILL_KM, TERRAIN_BARRED_LEVEL, TERRAIN_DEFENCE_PER_LEVEL, TERRAIN_SLOW_PER_LEVEL, TIRED_ADVANCE, TIRED_ATTACK, TIRED_DEFEND, TIRED_GUARD, TIRED_LEGS, TIRED_MARCH, TIRED_PUNCH, TIRED_REST, TIRED_REST_CUT, TIRED_REST_DUG } from "./constants.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A region type's pace as the engine reads it: the Workshop's Pathfinding Speed held to what a front can live with,
// and 0 for ground no unit may enter (a water type never is a region of the map's land: atlas.js).
export const paceOfType = (type) => {
  if (!type) return 1;
  const speed = Number(type.pathfindingSpeed);
  if (type.passable === false || speed === 0 || isWaterType(type)) return 0;
  if (!Number.isFinite(speed)) return 1;
  return Math.min(GROUND_PACE_MOST, Math.max(GROUND_PACE_LEAST, speed));
};

// The ground of every region, read once a run: { pace, defence, barred }, each by the region's place in the atlas.
//   pace      what the ground makes of a day's march (its type's pace, and slower by the level of hard ground)
//   defence   what it is worth to those standing on it: 1 + (1 - its type's pace, at most GROUND_SLOW_MOST) *
//             GROUND_SLOW_DEFENCE, the old engine's (fronts/combat.js terrainDefence), with what the level adds, at
//             most GROUND_DEFENCE_MOST in all
//   barred    1 where nobody goes: a type no unit enters, or hard ground of TERRAIN_BARRED_LEVEL
//   levels    the scenario's level of hard ground of each region (0 to 10: run.js terrainOf)
//   types     the scenario's region types (world.regionTypes)
export const groundOf = (atlas, { levels, types = [] } = {}) => {
  const count = atlas.regions.length;
  const byId = new Map();
  for (const type of Array.isArray(types) ? types : []) {
    const id = clean(type?.id);
    if (id && !byId.has(id)) byId.set(id, type);
  }
  const pace = new Float64Array(count);
  const defence = new Float64Array(count);
  const barred = new Uint8Array(count);
  for (let region = 0; region < count; region += 1) {
    const typeId = clean(atlas.regions[region].typeId);
    const own = typeId ? paceOfType(byId.get(typeId)) : 1;
    const level = levels ? levels[region] : 0;
    if (!(own > 0) || level >= TERRAIN_BARRED_LEVEL) barred[region] = 1;
    pace[region] = own > 0 ? own / (1 + TERRAIN_SLOW_PER_LEVEL * level) : 0;
    const slow = Math.min(GROUND_SLOW_MOST, Math.max(0, 1 - own));
    defence[region] = Math.min(GROUND_DEFENCE_MOST, (1 + slow * GROUND_SLOW_DEFENCE) * (1 + TERRAIN_DEFENCE_PER_LEVEL * level));
  }
  return { pace, defence, barred };
};

// ---- tiredness -----------------------------------------------------------------------------------------------------

// What a formation's tiredness leaves it of its attack, its defence and its pace.
const spent = (tired) => (tired > 0 ? (tired < 1 ? tired : 1) : 0);
export const punchLeft = (tired) => 1 - TIRED_PUNCH * spent(tired);
export const guardLeft = (tired) => 1 - TIRED_GUARD * spent(tired);
export const legsLeft = (tired) => 1 - TIRED_LEGS * spent(tired);

// The evening: what a formation's day did to its tiredness. A day it fought or went somewhere tires it (a day's
// advance of its kind with the enemy about, or a day's march on the road, or its share of one, the more on a forced
// march; an attack pressed more than a fight stood); a day of neither rests it, the faster behind works, the slower
// the less supply reaches it.
//   era        the run's
//   advancing  whether it went with the enemy about (march.js markDanger)
export const tireDay = (troop, era, advancing = false) => {
  if (troop.fought || troop.moved > STILL_KM) {
    const kind = Object.hasOwn(MARCH_KM, troop.kind) ? troop.kind : "infantry";
    const full = (advancing ? ADVANCE_KM : MARCH_KM)[kind][era];
    const marched = full > 0 ? Math.min(1, troop.moved / full) * (troop.forced ? FORCED_COST : 1) : 0;
    const rise = (advancing ? TIRED_ADVANCE : TIRED_MARCH) * marched + (troop.pressed > 0 ? TIRED_ATTACK : troop.fought ? TIRED_DEFEND : 0);
    troop.tired = Math.min(1, troop.tired + rise);
    return;
  }
  // (Short of supply: by what it has in hand, below LOW_STOCK_DAYS; cut off, with nothing reaching it at all.)
  const fed = troop.feed > 0 ? Math.max(TIRED_REST_CUT, Math.min(1, troop.stock / LOW_STOCK_DAYS)) : TIRED_REST_CUT;
  troop.tired = Math.max(0, troop.tired - TIRED_REST * (troop.works > 0 ? TIRED_REST_DUG : 1) * fed);
};
