/*! Open Historia — the war room on the forces engine: the weather of the days ahead © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Weather forecast in the War Room. The weather is already decided by the campaign's seed, so the next week's
// weather can be shown. Players could time offensives around mud and snow" (the owner's list, 2026-10-16).
//
// On the forces engine the weather is each climate zone's (runtime/zoneWeather.js zoneWeatherFor): ONE weather a
// zone at a time, drawn from the campaign's own seed, the same weather the map paints as patches and the turn writes
// (world.zoneWeather), and the weather the engine fights in. So what will come is known: for each of the days ahead,
// the weather of the zone a place lies in, worked out as the turn will work it out then. Not a guess.
//
// Pure, and runs in bare node.

import { addGameDays } from "../../runtime/gameDates.js";
import { normalizeClimateZones } from "../../runtime/warGeography.js";
import { climateZonesOf } from "../../runtime/worldGeographyDefaults.js";
import { zoneWeatherFor } from "../../runtime/zoneWeather.js";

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

// The weather of the days after `from` where a place lies: { zone: its name, days: [{ d, w }] } ({ d } the date, { w }
// the weather), as the war room's tiles read it (warRoomWeather.jsx spellsOf), or null where the scenario's wars have
// no weather or no zone reaches the place.
//   seed   the campaign's own id, as the turn draws the weather from it
export const weatherAhead = (world, { seed = "", from = "", at = null, days = FORECAST_DAYS } = {}) => {
  if (!Array.isArray(at)) return null;
  const zone = zoneAt(world, at);
  if (!zone) return null;
  const ahead = [];
  for (let step = 1; step <= days; step += 1) {
    const date = addGameDays(from, step);
    const skies = date ? zoneWeatherFor(world, { seed, date }) : null;
    const sky = skies?.zones.find((entry) => entry.id === zone.id);
    if (!sky) break;
    ahead.push({ d: date, w: sky.state });
  }
  return ahead.length > 0 ? { zone: zone.name, days: ahead } : null;
};
