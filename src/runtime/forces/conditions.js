/*! Open Historia — forces: the conditions a war is fought in © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the land a formation stands on does to it, the same for every formation on it:
//
//   the ground     every region's own type, as the Workshop sets its Pathfinding Speed (runtime/regionTypes.js),
//                  and the hard ground a scenario drew over it (its terrain areas, by level: runtime/warGeography.js).
//                  Slow ground slows a march and is worth more to whoever stands on it and defends it, up to
//                  GROUND_DEFENCE_MOST; fast ground is marched over the faster, up to GROUND_PACE_MOST. Ground no
//                  unit may enter is not entered. The type of a region counts whatever the scenario's terrain
//                  switch says, as it did in the old engine (fronts/arena.js speedOfType); the areas only with it on.
//   the weather    each day's, where the scenario has seasons and weather: the very weather the map draws, each of its
//                  climate zones' (runtime/zoneWeather.js, fronts/climate.js), and where no zone reaches, the world's
//                  own by latitude, in squares of five degrees as the naval engine reads the sea's (fronts/weather.js).
//                  Mud, snow and blizzards slow a march and blunt an attack; cold and heat wear troops out in them
//                  (attrition, the worse tired and short of supply, the less dug in); storms, blizzards and fog
//                  ground aircraft (skyOn, weatherLossOf)
//
// And what the days do to the formations themselves:
//
//   tiredness      marching tires a formation, attacking more than defending; resting freshens it, the faster dug in
//                  and the slower short of supply or cut off. Tired, it hits less hard, stands a little less well
//                  and goes slower (tireDay, punchLeft, guardLeft, legsLeft)
//
// Pure, and runs in bare node.

import { WEATHER, climateOf, seasonOf, weatherOn } from "../fronts/weather.js";
import { curvedRings, zoneMixOn, zoneNeighbours, zoneWeathersOn, zoneLatOf } from "../fronts/climate.js";
import { parseGameDate } from "../gameDates.js";
import { kmBetween } from "./globe.js";
import { isWaterType } from "../regionTypes.js";
import { ATTRITION_DUG, ATTRITION_SHORT, ATTRITION_TIRED, ATTRITION_WEATHER, ADVANCE_KM, FORCED_COST, FULL_STRENGTH, ICE_CROSS_MOST_KM, ICE_SHORE_KM, LOW_STOCK_DAYS, GROUND_DEFENCE_MOST, GROUND_PACE_LEAST, GROUND_PACE_MOST, GROUND_SLOW_DEFENCE, GROUND_SLOW_MOST, MARCH_KM, STILL_KM, TERRAIN_BARRED_LEVEL, TERRAIN_DEFENCE_PER_LEVEL, TERRAIN_SLOW_PER_LEVEL, TIRED_ADVANCE, TIRED_ATTACK, TIRED_DEFEND, TIRED_GUARD, TIRED_LEGS, TIRED_MARCH, TIRED_PUNCH, TIRED_REST, TIRED_REST_CUT, TIRED_REST_DUG } from "./constants.js";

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
//   sky        the day's weather where it is (skyOn): what a busy day in it adds (`wear`), and what is left of a rest
export const tireDay = (troop, era, advancing = false, sky = CALM) => {
  if (troop.fought || troop.moved > STILL_KM) {
    const kind = Object.hasOwn(MARCH_KM, troop.kind) ? troop.kind : "infantry";
    const full = (advancing ? ADVANCE_KM : MARCH_KM)[kind][era];
    const marched = full > 0 ? Math.min(1, troop.moved / full) * (troop.forced ? FORCED_COST : 1) : 0;
    const rise = (advancing ? TIRED_ADVANCE : TIRED_MARCH) * marched + (troop.pressed > 0 ? TIRED_ATTACK : troop.fought ? TIRED_DEFEND : 0) + sky.wear;
    troop.tired = Math.min(1, troop.tired + rise);
    return;
  }
  // (Short of supply: by what it has in hand, below LOW_STOCK_DAYS; cut off, with nothing reaching it at all.)
  const fed = troop.feed > 0 ? Math.max(TIRED_REST_CUT, Math.min(1, troop.stock / LOW_STOCK_DAYS)) : TIRED_REST_CUT;
  troop.tired = Math.max(0, troop.tired - TIRED_REST * (troop.works > 0 ? TIRED_REST_DUG : 1) * fed * sky.rest);
};

// ---- the weather ---------------------------------------------------------------------------------------------------

// A day with no weather to speak of: what a run with none reads everywhere.
export const CALM = Object.freeze({ state: "clear", pace: 1, attack: 1, wear: 0, rest: 1, air: 1, cold: 0, heat: 0, freezes: false });

// Whether a place lies inside a climate zone's outline, rounded off as the engine and the map read it
// (fronts/climate.js curvedRings): its weather is the zone's.
const insideZone = (zone, lng, lat) => {
  let inside = false;
  for (const ring of curvedRings(zone)) {
    for (let at = 0, back = ring.length - 1; at < ring.length; back = at, at += 1) {
      const [ax, ay] = ring[back];
      const [bx, by] = ring[at];
      if ((by > lat) !== (ay > lat) && lng < ((ax - bx) * (lat - by)) / (ay - by) + bx) inside = !inside;
    }
  }
  return inside;
};

// The weather of a run: what is kept to read each region's day by. null where the run has none (no seed, or the
// scenario's weather mechanic is off: the caller gives none).
//   weather   { seed, zones }: the campaign's own seed, as the map's weather is drawn from (runtime/zoneWeather.js),
//             and the scenario's climate zones as warGeography.js normalizes them (none: the world's own everywhere)
// Every region is in the zone its inside place lies in (the first of them, where zones overlap), or in none.
// (Kept with the map for the same zones, told by what the zones are, every point of them: a commander's copies of the
// war read the same. Told by each zone's id and how many points it has, a zone a designer reshaped point for point kept
// its old regions for as long as the map was kept, and the war was fought in the old zones' weather under the new.)
const ZONE_OF_KEPT = new WeakMap();
const zonesMark = (zones) => {
  const text = JSON.stringify(zones);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${zones.length}:${text.length}:${hash >>> 0}`;
};
export const createSkies = (atlas, weather) => {
  const seed = clean(weather?.seed);
  if (!seed) return null;
  const zones = Array.isArray(weather?.zones) ? weather.zones.filter((zone) => zone && Array.isArray(zone.rings)) : [];
  const mark = zonesMark(zones);
  const kept = ZONE_OF_KEPT.get(atlas) ?? ZONE_OF_KEPT.set(atlas, new Map()).get(atlas);
  let zoneOf = kept.get(mark);
  if (!zoneOf) {
    zoneOf = new Int16Array(atlas.regions.length).fill(-1);
    for (let region = 0; region < atlas.regions.length; region += 1) {
      const [lng, lat] = atlas.regions[region].at;
      for (let at = 0; at < zones.length; at += 1) {
        if (!insideZone(zones[at], lng, lat)) continue;
        zoneOf[region] = at;
        break;
      }
    }
    if (kept.size > 8) kept.delete(kept.keys().next().value);
    kept.set(mark, zoneOf);
  }
  return { atlas, seed, zones, zoneOf, neighbours: zones.length > 0 ? zoneNeighbours(zones) : null, date: "", today: new Map() };
};

// A region's weather on a date: { state, pace, attack, wear, rest, air, cold, heat, freezes }. The weather's own
// effects (fronts/weather.js WEATHER) with what its zone's season does there (pace and attack times, wear, cold and
// heat added, air times, whether water freezes); outside every zone, the world's own weather by latitude in its
// square of five degrees, freezing in a polar or continental winter. CALM with no weather, or on a date the calendar
// cannot read. Worked out once a day for each zone and each square.
export const skyOn = (skies, region, date) => {
  if (!skies || region < 0) return CALM;
  if (skies.date !== date) {
    skies.date = date;
    skies.today = new Map();
    skies.zoned = null;
  }
  const zone = skies.zoneOf[region];
  const key = zone >= 0 ? `z${zone}` : (() => {
    const [lng, lat] = skies.atlas.regions[region].at;
    return `s${Math.round(lng / SKY_SQUARE)}|${Math.round(lat / SKY_SQUARE)}`;
  })();
  const known = skies.today.get(key);
  if (known) return known;
  const parsed = parseGameDate(date);
  let sky = CALM;
  if (parsed) {
    if (zone >= 0) {
      if (!skies.zoned) skies.zoned = zoneWeathersOn({ seed: skies.seed, zones: skies.zones, date, neighbours: skies.neighbours });
      const state = skies.zoned[zone]?.state ?? "clear";
      const own = zoneMixOn(skies.zones[zone], date, zoneLatOf(skies.zones[zone])).effects;
      sky = effectsOf(state, own);
    } else {
      const [lng, lat] = skies.atlas.regions[region].at;
      const square = [Math.round(lng / SKY_SQUARE), Math.round(lat / SKY_SQUARE)];
      const middle = square[1] * SKY_SQUARE;
      const { state, season, climate } = weatherOn({ seed: skies.seed, place: `land ${square[0]} ${square[1]}`, lat: middle, date });
      sky = effectsOf(state, null, season === "winter" && (climate === "polar" || climate === "continental"));
    }
  }
  skies.today.set(key, sky);
  return sky;
};
// How many degrees a side the squares are that the world's own weather is drawn for, outside every zone.
const SKY_SQUARE = 5;
const effectsOf = (state, own, winter = false) => {
  const base = WEATHER[state] ?? WEATHER.clear;
  return Object.freeze({
    state,
    pace: base.pace * (own ? own.pace : 1),
    attack: base.attack * (own ? own.attack : 1),
    wear: base.wear + (own ? own.wear : 0),
    rest: base.rest,
    air: base.air * (own ? own.air : 1),
    cold: base.cold + (own ? own.cold : 0),
    heat: base.heat + (own ? own.heat : 0),
    freezes: own ? own.freezes >= 0.5 : winter,
  });
};

// Modern formations lose a share of the personnel still in the field.
// Quality includes equipment and training. Bound its effect even in custom scenarios.
export const exposedStrength = (troop) =>
  Math.max(0, troop.strength ?? FULL_STRENGTH) / FULL_STRENGTH / Math.max(.5, Math.min(2, troop.quality || 1));

// What a day of its weather takes from a formation out in it, in strength: ATTRITION_WEATHER a point of cold or heat,
// up to (1 + ATTRITION_TIRED) times that spent, ATTRITION_DUG of it behind works, and up to (1 + ATTRITION_SHORT)
// times short of supply (none reaching it, the whole of that). At sea, nothing: that is the fleets' weather.
export const weatherLossOf = (troop, sky, era = 2) => {
  const harsh = sky.cold + sky.heat;
  if (!(harsh > 0) || troop.region < 0) return 0;
  const short = troop.feed > 0 ? 1 - Math.min(1, troop.feed) : 1;
  // Carried supplies protect a modern force against exposure even when the
  // road behind it is cut. Mud, fatigue and visibility still apply in full.
  const exposed = era === 3 ? exposedStrength(troop) * Math.max(0, 1 - (troop.stock || 0) / LOW_STOCK_DAYS) : 1;
  return exposed * harsh * ATTRITION_WEATHER * (1 + ATTRITION_TIRED * spent(troop.tired)) * (troop.works > 0 ? ATTRITION_DUG : 1) * (1 + ATTRITION_SHORT * short);
};

// ---- ice -----------------------------------------------------------------------------------------------------------

// The water a scenario lets freeze (world.freezingRegions, each with the box its shape lies in) is no region of the
// map's land: it is crossed by ships. Frozen, it is crossed on foot (the old engine's, fronts/climate.js freezesAt
// and fronts/arena.js): between two of its shores, from a coast place of one region to one of another, where the way
// between them runs over the water and is no longer than ICE_CROSS_MOST_KM, at ICE_SPEED of a march. Read once for a
// map and its freezing water: { crossings: [{ water, a, b, from, to, km }] }, or null where there is none.
const ICE_KEPT = new WeakMap();
export const iceOf = (atlas, freezing) => {
  const waters = (Array.isArray(freezing) ? freezing : []).filter((water) => Array.isArray(water?.box) && water.box.length >= 4 && water.box.every(Number.isFinite));
  if (waters.length === 0) return null;
  const mark = waters.map((water) => `${water.id}:${water.box.join(",")}`).join("|");
  const kept = ICE_KEPT.get(atlas) ?? ICE_KEPT.set(atlas, new Map()).get(atlas);
  if (kept.has(mark)) return kept.get(mark);
  const { measure } = atlas;
  const crossings = [];
  waters.forEach((water, index) => {
    const [west, south, east, north] = water.box;
    // (Its shores: the coast places of the regions round it, within ICE_SHORE_KM of its box.)
    const padY = ICE_SHORE_KM / 111;
    const inBox = (place, pad) => place[0] >= west - pad * 2 && place[0] <= east + pad * 2 && place[1] >= south - pad && place[1] <= north + pad;
    const shores = [];
    for (const region of atlas.regions) {
      const places = region.coast.filter((place) => inBox(place, padY));
      if (places.length > 0) shores.push({ region: region.index, places });
    }
    for (let one = 0; one < shores.length; one += 1) {
      for (let other = one + 1; other < shores.length; other += 1) {
        let best = null;
        for (const from of shores[one].places) {
          for (const to of shores[other].places) {
            const km = kmBetween(from[0], from[1], to[0], to[1], measure);
            if (km > ICE_CROSS_MOST_KM || (best && km >= best.km)) continue;
            // (Over the water: the way's middle lies in its box, not round by land.)
            const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
            if (!inBox(middle, 0) || atlas.regionAt(middle[0], middle[1]) >= 0) continue;
            best = { from, to, km };
          }
        }
        if (best) crossings.push({ water: index, a: shores[one].region, b: shores[other].region, from: best.from, to: best.to, km: best.km });
      }
    }
  });
  const made = crossings.length > 0 ? { waters, crossings } : null;
  if (kept.size > 4) kept.delete(kept.keys().next().value);
  kept.set(mark, made);
  return made;
};

// Whether a water is frozen on a date: by the climate zone over its middle, where one is (its season's `freezes`), else
// by the world's own winter there, in a polar or continental climate (fronts/climate.js freezesAt). Not with no weather.
export const frozenOn = (skies, water, date) => {
  if (!skies || !water) return false;
  const parsed = parseGameDate(date);
  if (!parsed) return false;
  const [west, south, east, north] = water.box;
  const lng = (west + east) / 2;
  const lat = (south + north) / 2;
  for (const zone of skies.zones) if (insideZone(zone, lng, lat)) return zoneMixOn(zone, date, zoneLatOf(zone)).effects.freezes >= 0.5;
  const climate = climateOf(lat);
  return seasonOf(parsed.month, lat) === "winter" && (climate === "polar" || climate === "continental");
};
