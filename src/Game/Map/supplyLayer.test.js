/*! Open Historia — the regional supply overlay. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { materialFigures } from "../../../server/modernDayMaterialsData.js";
import { factoryAreas, factoryAreaCount } from "../../runtime/factoryAtlas.js";
import { goodsKeys } from "../../runtime/industrialGoods.js";
import { industryBounds } from "../GameUI/industryPlaces.js";
import { bandLabels, producingRegions, productionLayer, supplyInk, supplyPalette } from "./supplyLayer.js";

const world = JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url), "utf8"));
const markets = new Map(Object.keys(materialFigures).map(home => [home, { home, members: [] }]));
const sites = producingRegions(world, markets);

test("each layer sums to the exchange and the largest local supplier is independent of the global ranking", () => {
  for (const [i, key] of goodsKeys.entries()) {
    const { total, largest, ranked, byId, leaders } = productionLayer(sites, key, "Denmark");
    const expected = Object.values(materialFigures).reduce((sum, f) => sum + f[i], 0);
    assert.ok(Math.abs(total / expected - 1) < 1e-10);
    assert.equal(ranked.length, factoryAreaCount);
    assert.equal(byId.size, factoryAreaCount);
    assert.deepEqual(leaders.get("Denmark"), largest);
    assert.ok(ranked[0].annual > 0);
    assert.equal(ranked.at(-1).status, "inland");
    for (const [name, figures] of Object.entries(materialFigures)) {
      if (!figures[i]) assert.equal(leaders.has(name), false);
      else {
        const peak = Math.max(...factoryAreas(name).map(r => byId.get(r.id).annual));
        assert.equal(leaders.get(name).annual, peak);
      }
    }
  }
  assert.equal(productionLayer(sites, "fuel", "Denmark").largest.id, "DNK.5_1");
});

test("sharing a district ranks each participant by its available share", () => {
  const available = productionLayer(sites, "rubber", "Thailand");
  const rich = available.largest;
  const shared = { ...world, forces: { bases: { [rich.id]: "Thailand" },
    shares: { [rich.id]: { Thailand: .1, Denmark: .9 } } } };
  const layer = productionLayer(producingRegions(shared, markets), "rubber", "Denmark");
  assert.equal(layer.largest.id, rich.id);
  assert.notEqual(layer.leaders.get("Thailand").id, rich.id);
  assert.ok(Math.abs(layer.largest.domestic / rich.annual - .9 * .35) < 1e-10);
  assert.ok(layer.total < available.total);
});

test("hovering or selecting changes outlines without replacing a region's output band", () => {
  const { ranked } = productionLayer(sites, "copper", "Chile");
  const paint = supplyInk(ranked);
  const a = paint("", ""), b = paint(ranked[0].id, ranked[1].id);
  assert.equal(a.filter, b.filter);
  assert.equal(a.fill["fill-color"], b.fill["fill-color"]);
  assert.notDeepEqual(a.line, b.line);
  const match = a.fill["fill-color"];
  const colors = new Map();
  for (let i = 2; i < match.length - 1; i += 2) {
    for (const id of match[i]) colors.set(id, match[i + 1]);
  }
  assert.equal(colors.size, factoryAreaCount);
  for (const row of ranked) assert.equal(colors.get(row.id), supplyPalette[row.status]);
  assert.match(bandLabels("ru")[1], /0,01/);
  assert.match(bandLabels("en")[2], /0\.01–0\.1/);
});

test("opening a domestic map fits the mainland while an explicit outlying region remains visible", () => {
  const west = { id: "DNK.5_1", at: [9, 55], area: { grade: 1 } };
  const east = { id: "DNK.1_1", at: [12, 56], area: { grade: 3 } };
  const island = { id: "GRL.4_1", at: [-46, 65], area: { grade: 0 } };
  const rows = [west, east, island];
  assert.deepEqual(industryBounds(rows), industryBounds([west, east]));
  assert.deepEqual(industryBounds(rows, { ...island }), industryBounds([island]));
  assert.equal(industryBounds([]), null);
  const across = industryBounds([{ ...west, at: [179, 15] }, { ...east, at: [-179, 16] }]);
  assert.ok(across[1][0] - across[0][0] < 3);
});
