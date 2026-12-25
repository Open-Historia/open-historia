/*! Open Historia — the war room on the forces engine: the weather of the days ahead: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/forcesWeather.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { FORECAST_DAYS, weatherAhead, zoneAt } from "./forcesWeather.js";
import { WEATHER_STATES } from "../../runtime/fronts/weather.js";
import { zoneWeatherFor } from "../../runtime/zoneWeather.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { warWeatherOf } from "../../runtime/forces/warWeather.js";
import { fliesAt } from "../../runtime/forces/air.js";
import { forcesSpan } from "../../runtime/forces/span.js";
import { settingFrom } from "../AI/forcesTurnCore.js";

const here = path.dirname(fileURLToPath(import.meta.url));

// A map of squares from 20 to 22 E and 50 to 52 N (runtime/forces/testKit.js): the Steppe over its northern row, the
// South over its southern one.
const kit = worldOf({ layout: ["AABB", "AABB", "AABB", "AABB"], legend: { A: "Aland", B: "Borduria" } });
const world = {
  climateZones: [
    { id: "steppe", name: "The Steppe", rings: [[[19, 51.5], [23, 51.5], [23, 53], [19, 53], [19, 51.5]]] },
    { id: "south", name: "The South", rings: [[[19, 49], [23, 49], [23, 50.5], [19, 50.5], [19, 49]]] },
  ],
};

test("the weather ahead is the weather the turn will draw for the region the formations stand in, a day a tile, for the days ahead", () => {
  assert.equal(zoneAt(world, [21, 51.75])?.id, "steppe");
  assert.equal(zoneAt(world, [21, 50.25])?.id, "south");
  assert.equal(zoneAt(world, [100, 30]), null);
  const at = kit.place(0, 1);
  const ahead = weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at, atlas: kit.atlas });
  assert.equal(ahead.zone, "The Steppe", "the zone by its name");
  assert.equal(ahead.days.length, FORECAST_DAYS);
  assert.equal(ahead.days[0].d, "1941-06-23", "from the day after today");
  for (const day of ahead.days) {
    assert.ok(WEATHER_STATES.includes(day.w));
    // Exactly what the turn writes for that zone on that day (runtime/zoneWeather.js, world.zoneWeather).
    assert.equal(day.w, zoneWeatherFor(world, { seed: "campaign-1", date: day.d }).zones.find((zone) => zone.id === "steppe").state);
  }
  assert.deepEqual(weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at, atlas: kit.atlas }), ahead, "the same seed, the same weather");
  // Where no zone reaches, the world's own weather by latitude, as the engine fights in it there: told by the region's name.
  const between = weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at: kit.place(1, 1), atlas: kit.atlas });
  assert.equal(between.zone, kit.atlas.regions[kit.region(1, 1)].name);
  assert.equal(weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at: [100, 30], atlas: kit.atlas }), null, "no land there");
  assert.equal(weatherAhead({ ...world, warSettings: { mechanics: { weather: false } } }, { seed: "x", from: "1941-06-22", at, atlas: kit.atlas }), null, "wars with no weather");
});

test("ONE weather: what the war room shows ahead is what the engine fights in and what its aircraft fly in, day for day and place for place", () => {
  // A winter of blizzards, snow and fog over the Steppe; south of it, no zone: the world's own weather by latitude.
  const winter = {
    climateZones: [{
      id: "steppe",
      name: "The Steppe",
      rings: [[[19, 51.5], [23, 51.5], [23, 53], [19, 53], [19, 51.5]]],
      seasons: [{ name: "Winter", kind: "winter", start: "12-01", end: "02-28", weather: { blizzard: 40, snow: 30, fog: 30 }, effects: { cold: 1 } }],
    }],
  };
  const seed = "campaign-9";
  const from = "1941-12-10";
  // The weather the turn's run is given, as the turn makes it (forcesTurnCore.js settingFrom, on the page or in the
  // worker), is the war room's own (warWeather.js).
  const setting = settingFrom({ world: winter, game: { gameDate: from }, campaignId: seed, front: { baseOwners: kit.map.owners, map: { cities: [] } }, atlas: kit.atlas });
  assert.deepEqual(setting.weather, warWeatherOf(winter, { seed, regions: kit.atlas.madeFrom?.regions }));
  const span = forcesSpan({ fromDate: from, requestedDays: FORECAST_DAYS });
  const run = kit.begin({ weather: setting.weather, dateOf: span.dateOf, daysSince: span.daysSince });
  const places = [kit.place(0, 1), kit.place(3, 2)];
  const ahead = places.map((at) => weatherAhead(winter, { seed, from, at, atlas: kit.atlas }));
  assert.equal(ahead[0].zone, "The Steppe");
  assert.equal(ahead[1].zone, kit.atlas.regions[kit.region(3, 2)].name);
  let grounded = 0;
  for (let day = 1; day <= FORECAST_DAYS; day += 1) {
    run.step();
    assert.equal(run.day, day);
    places.forEach((at, index) => {
      const region = kit.atlas.regionAt(at[0], at[1]);
      const sky = run.sky(region);
      assert.equal(ahead[index].days[day - 1].d, span.dateOf(day));
      assert.equal(ahead[index].days[day - 1].w, sky.state, `day ${day}, ${ahead[index].zone}: the war room's ${ahead[index].days[day - 1].w}, the engine's ${sky.state}`);
      // (The air war reads the same skies: grounded where the weather lets nothing fly.)
      assert.equal(fliesAt(run, region), Math.max(0, Math.min(1, sky.air)));
      assert.equal(run.grounded(region), !(sky.air > 0));
      if (run.grounded(region)) grounded += 1;
    });
  }
  assert.ok(grounded > 0, "the winter grounded the aircraft on some of the days");
});

test("the war room shows it in its own style, by the zone's name and the tiles and spells of the old forecast", () => {
  const panel = fs.readFileSync(path.join(here, "forcesRoom.jsx"), "utf8");
  const shown = fs.readFileSync(path.join(here, "forcesWeatherAhead.jsx"), "utf8");
  assert.match(panel, /weatherAhead\(world, \{ seed: clean\(getLibraryState\(\)\?\.activeGameId\), from: clean\(game\?\.gameDate\), at: weatherPlace\.at, atlas: view\?\.atlas \}\)/, "the campaign's own id, as the map and the turn draw it, on the engine's map");
  assert.match(panel, /\{weather && <ForcesWeatherAhead ahead=\{weather\} where=\{weatherPlace\.where\} \/>\}/);
  assert.match(shown, /from "\.\/warRoomLook\.js";/);
  assert.doesNotMatch(shown, /warRoomTheme|gradient/);
});
