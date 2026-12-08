/*! Open Historia — the war room on the forces engine: the weather of the days ahead © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Weather forecast in the War Room. The weather is already decided by the campaign's seed, so the next week's
// weather can be shown. Players could time offensives around mud and snow" (the owner's list, 2026-10-16).
//
// On the forces engine there is ONE weather (runtime/forces/warWeather.js): each climate zone's, drawn from the
// campaign's own seed (the same weather the map paints as patches and the turn writes, world.zoneWeather), and where no
// zone reaches, the world's own by latitude. The engine fights in it region by region (conditions.js skyOn) and the air
// war flies in it (run.js weatherAt). So what will come is known: for each of the days ahead, the weather of the region
// a place lies in, read from the very skies the turn's run will read then. Not a guess, and not another model.
//
// Pure, and runs in bare node.

import { normalizeClimateZones } from "../../runtime/warGeography.js";
import { climateZonesOf } from "../../runtime/worldGeographyDefaults.js";
import { weatherAheadAt } from "../../runtime/forces/warWeather.js";

export const FORECAST_DAYS = 14;
const list = (value) => (Array.isArray(value) ? value : []);

// Whether a place lies inside a zone's rings (one inside an even number of them is outside: a hole).
const insideRings = (rings, lng, lat) => {
  let odd = false;
  for (const ring of list(rings)) {
    for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
      const [x1, y1] = ring[before];
      const [x2, y2] = ring[at];
      if ((y1 > lat) === (y2 > lat)) continue;
      if (lng < x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1)) odd = !odd;
    }
  }
  return odd;
};

// The climate zone a place lies in, of a world's own (or, on the built-in basemaps, the real world's): { id, name },
// or null where none reaches it. (Its longitude is tried a turn either way too, for a zone drawn past 180.)
export const zoneAt = (world, [lng, lat]) => {
  const zones = normalizeClimateZones(climateZonesOf(world));
  return zones.find((zone) => [lng, lng - 360, lng + 360].some((x) => insideRings(zone.rings, x, lat))) ?? null;
};

// The weather of the days after `from` where a place lies: { zone: the name of its climate zone, or of its region where
// no zone reaches it, days: [{ d, w }] } ({ d } the date, { w } the weather), as the war room's tiles read it
// (warRoomWeather.jsx spellsOf), or null where the scenario's wars have no weather or the place is on no land.
//   seed    the campaign's own id, as the turn draws the weather from it
//   atlas   the engine's map, as the war room has it (forcesApply.js forcesSetting): the regions the run fights in
export const weatherAhead = (world, { seed = "", from = "", at = null, atlas = null, days = FORECAST_DAYS } = {}) => {
  const ahead = weatherAheadAt(world, { seed, atlas, at, from, days });
  return ahead ? { zone: ahead.zone || ahead.region, days: ahead.days } : null;
};
