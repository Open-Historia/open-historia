/*! Open Historia — Modern Day resource coverage. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { openingFigures } from "./modernDayEconomyData.js";
import { resourceFigures as resources } from "./modernDayResourcesData.js";

const categories = ["energy", "food", "metals", "industry"];

test("every Modern Day economy has a complete domestic coverage index and explicit fallback flags", () => {
  const keys = Object.keys(resources);
  assert.equal(keys.length, 202);
  assert.deepEqual(keys.sort(), Object.keys(openingFigures).sort());
  const missing = { energy: 0, food: 0, metals: 0, industry: 0 };
  for (const [country, row] of Object.entries(resources)) {
    assert.deepEqual(Object.keys(row), [...categories, "estimated"], country);
    assert.deepEqual(row.estimated, categories.filter(key => row.estimated.includes(key)), country);
    for (const key of categories) {
      assert.ok(Number.isInteger(row[key]) && row[key] >= 0 && row[key] <= 300, country + " " + key);
      if (row.estimated.includes(key)) missing[key]++;
    }
  }
  assert.deepEqual(missing, { energy: 73, food: 30, metals: 40, industry: 41 });
  assert.deepEqual(resources.Taiwan.estimated, ["energy", "metals", "industry"]);
  assert.deepEqual(resources.Transnistria.estimated, categories);
  assert.deepEqual(resources.Russia.estimated, []);
});

test("2016 production profiles distinguish exporters from importers and use 100 as domestic demand", () => {
  assert.equal(resources.Norway.energy, 300);
  assert.equal(resources.Japan.energy, 6);
  assert.ok(resources["Saudi Arabia"].energy > 200 && resources["Saudi Arabia"].food < 40);
  assert.ok(resources.Australia.food > 150 && resources.Australia.metals > 150);
  assert.ok(resources.Ukraine.food > 100 && resources.Ukraine.energy < 100);
  assert.ok(resources.Chile.metals >= 200 && resources["South Korea"].metals < 100);
  assert.ok(resources.China.industry > 100 && resources.China.metals < 100);
  assert.ok(resources.Germany.industry > 100 && resources.Germany.energy < 100);
  assert.equal(resources.India.industry, 100);
  assert.ok(resources["United States"].energy < 100);
  assert.ok(resources.Singapore.food < 20);
  assert.ok(resources.Seychelles.food < 100 && resources.Botswana.industry < 100);
  assert.ok(resources.Botswana.estimated.includes("industry"));
});
