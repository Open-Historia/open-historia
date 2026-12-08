/*! Open Historia — forces: the one weather a world's war is fought in, and what of it is ahead © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// ONE weather. The land war is fought in it (conditions.js skyOn: marches,
// attacks, tiredness, attrition, ice), the air war flies in it (run.js
// weatherAt, air.js fliesAt), and the war room shows the days of it ahead
// (Game/GameUI/forcesWeather.js): each reads the same skies, made here from the
// same world and the same seed, region by region and day by day. There is no
// second weather model to drift from it.
//
//   warWeatherOf    what a run is told of the weather (its `weather` input), as
//                   plain data: made on the page or in the land war's worker
//                   from the world, the campaign's seed and the map's regions
//   weatherAheadAt  the weather of the days ahead where a place lies, as the
//                   run will fight in it on those days
//
// Pure, the same on every machine, and runs in bare node.

import { addGameDays } from "../gameDates.js";
import { normalizeClimateZones, normalizeFreezingRegions } from "../warGeography.js";
import { warSettingsOf } from "../warSettings.js";
import { climateZonesOf } from "../worldGeographyDefaults.js";
import { createSkies, skyOn } from "./conditions.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// The water a scenario lets freeze (world.freezingRegions), each by the box its shape lies in: [{ id, box }]. (Water is
// no region of the engine's map: its shapes are those the map was read from, atlas.madeFrom.regions.)
const freezingOf = (world, regions) => {
  const wanted = new Set(normalizeFreezingRegions(world?.freezingRegions));
  if (wanted.size === 0) return [];
  return list(regions).filter((region) => wanted.has(region?.id) && Array.isArray(region.bbox)).map((region) => ({ id: region.id, box: region.bbox }));
};

// The weather a world's war is fought in: { seed, zones, freezing }, or null where the scenario's wars have none (its
// weather mechanic off) or there is no seed to draw it from.
//   seed      the campaign's own (the map's weather and the turn's are drawn from it: runtime/zoneWeather.js)
//   regions   the regions the engine's map was made from (atlas.madeFrom.regions), for the water that freezes
export const warWeatherOf = (world, { seed = "", regions = [] } = {}) => {
  if (warSettingsOf(world).mechanics.weather !== true || !clean(seed)) return null;
  return { seed: clean(seed), zones: normalizeClimateZones(climateZonesOf(world)), freezing: freezingOf(world, regions) };
};

// The weather of the days after `from` where a place lies, as the run fights in it there: { zone, region, days: [{ d,
// w }] } (`zone` the name of the climate zone its region lies in, "" where none does and the world's own weather by
// latitude is there; `region` the region's name; { d } the date, { w } the weather), or null where the war has no
// weather or the place is on no land.
//   atlas   the engine's map (forces/atlas.js)
//   at      [lng, lat]
export const weatherAheadAt = (world, { seed = "", atlas = null, at = null, from = "", days = 14 } = {}) => {
  if (!atlas || !Array.isArray(at)) return null;
  const weather = warWeatherOf(world, { seed, regions: atlas.madeFrom?.regions });
  const skies = weather ? createSkies(atlas, weather) : null;
  if (!skies) return null;
  const region = atlas.regionAt(Number(at[0]), Number(at[1]));
  if (region < 0) return null;
  const zone = skies.zoneOf[region] >= 0 ? clean(skies.zones[skies.zoneOf[region]]?.name) : "";
  const ahead = [];
  for (let step = 1; step <= days; step += 1) {
    const date = addGameDays(from, step);
    if (!date) break;
    ahead.push({ d: date, w: skyOn(skies, region, date).state });
  }
  return ahead.length > 0 ? { zone, region: clean(atlas.regions[region].name), days: ahead } : null;
};
