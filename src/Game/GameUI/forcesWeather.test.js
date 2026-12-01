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

const here = path.dirname(fileURLToPath(import.meta.url));
const world = {
  climateZones: [
    { id: "steppe", name: "The Steppe", rings: [[[0, 40], [20, 40], [20, 55], [0, 55], [0, 40]]] },
    { id: "south", name: "The South", rings: [[[0, 20], [20, 20], [20, 40], [0, 40], [0, 20]]] },
  ],
};

test("the weather ahead is the weather the turn will draw for the zone the formations stand in, a day a tile, for the days ahead", () => {
  assert.equal(zoneAt(world, [10, 50])?.id, "steppe");
  assert.equal(zoneAt(world, [10, 30])?.id, "south");
  assert.equal(zoneAt(world, [100, 30]), null);
  const ahead = weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at: [10, 50] });
  assert.equal(ahead.zone, "The Steppe", "the zone by its name");
  assert.equal(ahead.days.length, FORECAST_DAYS);
  assert.equal(ahead.days[0].d, "1941-06-23", "from the day after today");
  for (const day of ahead.days) {
    assert.ok(WEATHER_STATES.includes(day.w));
    // Exactly what the turn writes for that zone on that day (runtime/zoneWeather.js, world.zoneWeather).
    assert.equal(day.w, zoneWeatherFor(world, { seed: "campaign-1", date: day.d }).zones.find((zone) => zone.id === "steppe").state);
  }
  assert.deepEqual(weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at: [10, 50] }), ahead, "the same seed, the same weather");
  assert.equal(weatherAhead(world, { seed: "campaign-1", from: "1941-06-22", at: [100, 30] }), null, "no zone reaches it");
  assert.equal(weatherAhead({ ...world, warSettings: { mechanics: { weather: false } } }, { seed: "x", from: "1941-06-22", at: [10, 50] }), null, "wars with no weather");
});

test("the war room shows it in its own style, by the zone's name and the tiles and spells of the old forecast", () => {
  const panel = fs.readFileSync(path.join(here, "forcesRoom.jsx"), "utf8");
  const shown = fs.readFileSync(path.join(here, "forcesWeatherAhead.jsx"), "utf8");
  assert.match(panel, /weatherAhead\(world, \{ seed: clean\(getLibraryState\(\)\?\.activeGameId\), from: clean\(game\?\.gameDate\), at: weatherPlace\.at \}\)/, "the campaign's own id, as the map and the turn draw it");
  assert.match(panel, /\{weather && <ForcesWeatherAhead ahead=\{weather\} where=\{weatherPlace\.where\} \/>\}/);
  assert.match(shown, /from "\.\/warRoomLook\.js";/);
  assert.doesNotMatch(shown, /warRoomTheme|gradient/);
});
