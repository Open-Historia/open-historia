// The built-in's countries' people and military figures, and the older worlds made without them given them once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { needsShippedFigures, shippedFiguresOf, takeShippedFigures } from "./shippedFigures.js";

const seedWorld = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "seed", "default", "world.json"), "utf8"));

test("the built-in Modern Day ships its countries' people and military figures", () => {
  const table = shippedFiguresOf(seedWorld);
  assert.equal(table.map, seedWorld.builtInMap);
  const polities = Object.keys(seedWorld.polityOverrides);
  const peopled = polities.filter((name) => table.polities[name]?.population > 0);
  // (One, Nagorno-Karabakh, has none: it is counted at the middle of the others' until the AI gives it its own.)
  assert.ok(peopled.length >= polities.length - 1, `${polities.length - peopled.length} countries ship no people`);
  assert.ok(table.polities.China.population > table.polities["United States"].population);
  assert.ok(table.polities["United States"].population > table.polities.Andorra.population * 1000);
  assert.ok(Number.isFinite(table.polities.Mexico.military.land));
});

test("an older Modern Day world is given what it has not, once, and its armies raised on a guess are marked", () => {
  const table = {
    map: "the-map",
    polities: {
      Aland: { population: 9000000, military: { land: 60, manpowerShare: 10 } },
      Borduria: { population: 40000, military: { land: 5 } },
      Cisland: { population: 1000000 },
    },
  };
  const world = {
    builtInMap: "the-map",
    polityOverrides: {
      Aland: { name: "Aland" },
      // Its author gave Borduria its people and one figure: they stay.
      Borduria: { name: "Borduria", population: 12345, military: { land: 70 } },
      Cisland: { name: "Cisland" },
    },
    // Cisland's sheet of statistics says its people already.
    countryStats: { Cisland: { population: { total: 2000000 } } },
    forces: { formations: [], mustered: ["Aland", "Borduria", "Cisland"] },
  };
  assert.equal(needsShippedFigures(world, { scenarioId: "default", table }), true);
  assert.equal(needsShippedFigures(world, { scenarioId: "modern-day-edited", table }), true, "a kept copy of the built-in");
  assert.equal(needsShippedFigures(world, { scenarioId: "my-own-scenario", table }), false, "any other scenario keeps what its designer gave it");
  assert.equal(needsShippedFigures({ ...world, builtInMap: "another-map" }, { scenarioId: "default", table }), false);
  const given = takeShippedFigures(world, table);
  assert.equal(given.polityOverrides.Aland.population, 9000000);
  assert.deepEqual(given.polityOverrides.Aland.military, { land: 60, manpowerShare: 10 });
  assert.equal(given.polityOverrides.Borduria.population, 12345);
  assert.deepEqual(given.polityOverrides.Borduria.military, { land: 70 });
  assert.equal(given.polityOverrides.Cisland.population, undefined);
  assert.deepEqual(given.forces.guessed, ["Aland"], "only the army raised while nobody knew its people is to be put right");
  assert.equal(needsShippedFigures(given, { scenarioId: "default", table }), false, "once");
  assert.equal(world.polityOverrides.Aland.population, undefined, "the world handed in is left as it was");
});
