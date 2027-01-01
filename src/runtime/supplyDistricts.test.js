/*! Open Historia — the material map, financial preview and settlement. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { materialFigures } from "../../server/modernDayMaterialsData.js";
import { districtSignals } from "../../server/modernDaySupplyDistricts.js";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { factoryAreas, factoryAreaCount } from "./factoryAtlas.js";
import { factoryRegions, occupationRate } from "./factoryRegions.js";
import { goodsKeys, manufacturingDelays } from "./industrialGoods.js";
import { tradeMarkets, marketsWithoutDistrict } from "./modernDayTrade.js";
import { districtSupply, districtEvidence, regionalOutput } from "./supplyDistricts.js";
import { amendTradeRule } from "./tradeRules.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Denmark" };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const markets = tradeMarkets(origin);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8 * Math.max(1, x, y), x + " vs " + y);
const best = (country, key) => factoryAreas(country).map(r => r.id)
  .sort((a, b) => regionalOutput(b, key) - regionalOutput(a, key))[0];
const rich = best("Thailand", "rubber");
const occupied = { ...origin, regionOwnershipOverrides: { ...origin.regionOwnershipOverrides, [rich]: "Denmark" },
  regionSovereigntyOverrides: { [rich]: "Thailand" } };
const split = { ...origin, forces: { bases: { [rich]: "Thailand" }, shares: { [rich]: { Thailand: .6, Denmark: .4 } } } };
const settled = { ...split, peaceTreaties: [{ date: game.gameDate, sides: [["Denmark"], ["Thailand"]],
  terms: { territory: "as held" } }] };

test("opening district volumes reconcile to the national books for all 202 countries, including those with no local supply", () => {
  const regions = new Map();
  const supplied = districtSupply(origin, markets, regions);
  assert.equal(regions.size, factoryAreaCount);
  assert.equal(Object.keys(districtSignals).length, factoryAreaCount);
  assert.equal(supplied.size, 202);
  for (const [country, volumes] of supplied) {
    const sites = factoryAreas(country);
    for (const [index, key] of goodsKeys.entries()) {
      let total = 0, located = 0;
      for (const { id } of sites) {
        const value = regionalOutput(id, key);
        assert.ok(Number.isFinite(value) && value >= 0);
        total += value;
        located += districtSignals[id][index + 1] ?? 0;
        assert.ok(regions.has(id));
      }
      assert.ok(located <= 1_000_000);
      near(total, materialFigures[country][index]);
      assert.equal(volumes[index], materialFigures[country][index]);
      assert.equal(markets.get(country).goods[key].production, volumes[index]);
    }
  }
  assert.equal(districtEvidence(rich, "rubber"), "Plantation cover");
  assert.ok(regionalOutput(rich, "rubber") > materialFigures.Thailand[5] / 15);
  assert.ok(regionalOutput(best("Chile", "copper"), "copper") > materialFigures.Chile[3] / 3);
  assert.equal(regionalOutput(best("Denmark", "gold"), "gold"), 0);
  assert.equal(regionalOutput("missing", "unknown"), 0);
});

test("districts and factories keep the same operating rights during occupation, peace as held and a new war", () => {
  const rematch = { ...settled, wars: [{ status: "active", sideA: ["Denmark"], sideB: ["Thailand"] }] };
  const full = regionalOutput(rich, "rubber");
  for (const [w, held, used] of [[occupied, 1, occupationRate], [split, .4, .4 * occupationRate], [settled, .4, .4], [rematch, .4, .4 * occupationRate]]) {
    const current = tradeMarkets(w);
    const districts = new Map();
    districtSupply(w, current, districts);
    const access = districts.get(rich).allocations.find(part => part.country === "Denmark");
    near(access.share, held);
    near(access.used, used);
    if (held < 1) near(factoryRegions(w).areas.get(rich).parts.get("denmark"), used);
    near(current.get("Thailand").goods.rubber.production, materialFigures.Thailand[5] - full * held);
    near(current.get("Denmark").goods.rubber.production, full * used);
    near(marketsWithoutDistrict(w, rich).get("Denmark").goods.rubber.production, 0);
  }
  assert.equal(markets.get("Denmark").goods.rubber.production, 0);
});

test("reoccupying a ceded district does not grant the original owner full extraction rights", () => {
  const w = { ...origin, regionSovereigntyOverrides: { [rich]: "Denmark" } };
  const lost = regionalOutput(rich, "rubber") * (1 - occupationRate);
  near(tradeMarkets(w).get("Thailand").goods.rubber.production, materialFigures.Thailand[5] - lost);
});

test("cutting off a district in a preview respects import limits and existing agreements without saving an order", () => {
  const name = "Denmark", key = "fuel";
  const id = best(name, key);
  const closed = amendTradeRule(origin, name, key, "buy", { share: 0, partner: "" });
  const snapshot = JSON.stringify(closed);
  const before = tradeMarkets(closed);
  const stopped = marketsWithoutDistrict(closed, id);
  const row = stopped.get(name).goods.fuel;
  near(row.production, before.get(name).goods.fuel.production - regionalOutput(id, key));
  assert.equal(row.bought, 0);
  assert.ok(row.shortage > before.get(name).goods.fuel.shortage);
  assert.ok(manufacturingDelays(stopped.get(name).goods).civil.idle > manufacturingDelays(before.get(name).goods).civil.idle);
  const alternative = marketsWithoutDistrict(origin, id).get(name).goods.fuel;
  near(alternative.production, row.production);
  near(alternative.shortage, 0);
  assert.ok(alternative.bought > markets.get(name).goods.fuel.bought);
  assert.equal(JSON.stringify(closed), snapshot);
  assert.deepEqual(tradeMarkets(closed).get(name).goods, before.get(name).goods);
});

test("undocumented output stays in its reporting territory and loss of the last supplier is an exact zero", () => {
  for (const { id } of factoryAreas("Denmark").filter(r => !r.id.startsWith("DNK"))) {
    for (const key of goodsKeys) assert.equal(regionalOutput(id, key), 0);
  }
  const records = { ...origin.regionOwnershipOverrides };
  for (const name of markets.keys()) {
    for (const region of factoryAreas(name)) records[region.id] = "Denmark";
  }
  const held = districtSupply({ ...origin, regionOwnershipOverrides: records }, markets);
  for (const [country, amounts] of held) {
    if (country !== "Denmark") assert.deepEqual(amounts, goodsKeys.map(() => 0));
    else amounts.forEach((value, i) => near(value, Object.values(materialFigures).reduce((sum, f) => sum + f[i], 0)));
  }
});

test("even with only one ledger after unification, the territory and the combined output are counted once", () => {
  const members = [...markets.keys()].filter(name => name !== "Denmark");
  const merged = new Map([["Denmark", { home: "Denmark", members }]]);
  const rows = new Map();
  const totals = districtSupply(origin, merged, rows).get("Denmark");
  assert.ok([...rows.values()].every(row => row.allocations[0].country === "Denmark"));
  for (const [i, key] of goodsKeys.entries()) {
    const total = Object.values(materialFigures).reduce((sum, f) => sum + f[i], 0);
    near(totals[i], total);
    near(districtSupply(origin, merged, null, rich).get("Denmark")[i], total - regionalOutput(rich, key));
  }
});

test("alternate maps cannot quietly assign default districts to a different territory", () => {
  const different = { ...origin.regionOwnershipOverrides, other: "Denmark" };
  delete different[rich];
  assert.equal(districtSupply({ ...origin, regionOwnershipOverrides: different }, markets), null);
  assert.equal(districtSupply({ ...origin, customRegions: { one: {} } }, markets), null);
});
