/*! Open Historia — commodity exchange checks. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { addGameDays } from "./gameDates.js";
import { tradeMarkets, dailySurplus, priceTrade, inputMarkets, RESERVE_DAY, previewSanctions } from "./modernDayTrade.js";
import { settleReserves, stockQuote, stockValue } from "./strategicReserves.js";
import { commodityKeys, openingVolume } from "./resourceDemand.js";
import { resourceFigures } from "../../server/modernDayResourcesData.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Denmark" };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const date = game.gameDate;
const identity = x => x;
const only = (...names) => ({ ...origin, countryStats: Object.fromEntries(names.map(n => [n, origin.countryStats[n]])) });
const near = (x, y, error = 1e-7) => assert.ok(Math.abs(x - y) < error, x + " vs " + y);
const embargo = (world, supplier, key = "energy") => previewSanctions(world, supplier, "Denmark", key, date);
const energy = (world, name = "Denmark") => tradeMarkets(world).get(name).rows.energy;

function conserved(markets) {
  for (const key of commodityKeys) {
    let imports = 0, exports = 0, cost = 0, income = 0;
    for (const [name, m] of markets) {
      const row = m.rows[key];
      assert.ok(row.demand > 0 && row.price > 0);
      assert.ok(row.exported <= Math.max(0, row.domestic - 100));
      assert.ok(row.bought >= 0 && row.sold >= 0 && row.shortage >= 0 && row.delivered >= 0);
      near(row.bought, row.demand * row.delivered / 100);
      near(row.sold, row.demand * row.exported / 100);
      near(Math.min(row.domestic, 100) + row.delivered + row.covered + row.shortage, 100);
      assert.ok(dailySurplus(row) * 100 / RESERVE_DAY + row.exported <= Math.max(0, row.domestic - 100) + 1e-9);
      assert.equal(new Set(row.suppliers.map(order => order.name)).size, row.suppliers.length);
      for (const order of row.suppliers) {
        assert.notEqual(order.name, name);
        assert.ok(!m.enemies.includes(order.name));
        const seller = markets.get(order.name).rows[key];
        assert.equal(seller.price, row.price);
        assert.deepEqual(seller.customers.find(other => other.name === name), { ...order, name });
      }
      imports += row.bought;
      exports += row.sold;
      cost += row.importBill;
      income += row.receipts;
    }
    near(imports, exports);
    assert.equal(cost, income);
  }
}

test("all four markets clear across 202 economies and every purchase has exactly one seller", () => {
  const opening = tradeMarkets(origin);
  conserved(opening);
  assert.equal(opening.size, 202);
  assert.equal(opening.get("Denmark").rows.energy.price, 30);
  assert.equal(opening.get("Denmark").rows.energy.estimated, false);
  assert.ok(opening.get("Norway").rows.energy.domestic > 700);
  near(opening.get("Denmark").rows.energy.demand, 192.59, .01);
  assert.equal(opening.get("Abkhazia").rows.energy.estimated, true);
  assert.deepEqual(priceTrade(origin), origin);
  assert.deepEqual(tradeMarkets({ ...origin, countryStats: Object.fromEntries(Object.entries(origin.countryStats).reverse()) }), opening);
});

test("buying stops immediately on the chosen route. Unrestricted sectors and other sources are still available", () => {
  const proposal = embargo(origin, "Russia");
  const row = proposal.after.rows.energy;
  assert.ok(proposal.before.rows.energy.suppliers.some(s => s.name === "Russia"));
  assert.deepEqual(row.interrupted.map(s => s.name), ["Russia"]);
  const { buyer, seller, values: [opening, barred] } = proposal.energy;
  assert.equal(buyer, "Denmark");
  assert.equal(seller, "Russia");
  assert.equal(barred.direct, 0);
  assert.ok(opening.direct > 0 && barred.others > opening.others);
  near(barred.others + barred.shortage + barred.reserves, opening.direct + opening.others);
  const reverse = previewSanctions(origin, "Denmark", "Russia", "energy", date);
  assert.equal(reverse.energy.buyer, buyer);
  assert.equal(reverse.energy.seller, seller);
  near(reverse.energy.values[0].direct, opening.direct);
  assert.equal(reverse.energy.values[1].direct, 0);
  assert.ok(row.shortage > 0 && row.bought > 0);
  assert.ok(row.suppliers.every(s => s.name !== "Russia"));
  assert.ok(!proposal.own.rows.energy.customers.some(c => c.name === "Denmark"));
  assert.ok(proposal.after.rows.industry.domestic < proposal.before.rows.industry.domestic);
  assert.ok(proposal.after.costIndex > 100 && proposal.after.competitiveness < 100);
  assert.ok(proposal.after.effects.inflation > 0 && proposal.after.effects.gdpGrowth < 0);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(proposal.world)));
  const markets = tradeMarkets(loaded);
  conserved(markets);
  assert.deepEqual(markets.get("Denmark"), proposal.after);
  assert.deepEqual(inputMarkets(loaded, ["Denmark"]), new Map([["Denmark", proposal.after]]));
  const lifted = embargo(loaded, "Russia", "none");
  assert.deepEqual(lifted.after, proposal.before);
  assert.deepEqual(lifted.energy.values, [barred, opening]);
  const hostile = { ...origin, wars: [{ id: "w", status: "active", sideA: ["Russia"], sideB: ["Denmark"] }] };
  const war = tradeMarkets(hostile);
  for (const key of commodityKeys) {
    const { customers, suppliers } = war.get("Denmark").rows[key];
    assert.ok(![...customers, ...suppliers].some(x => x.name === "Russia"));
  }
  conserved(war);
});

test("only supplier lost. Even perfect brokerage cannot invent imports once the strategic reserve is gone", () => {
  const small = structuredClone(only("Norway", "Denmark"));
  small.countryStats.Denmark.indices.economicIndependence = 100;
  const stock = { units: { energy: RESERVE_DAY * .30 }, date };
  small.modernDayTrade = { version: 1, reserves: { Denmark: stock } };
  const before = energy(small);
  near(before.delivered, 15);
  assert.deepEqual(before.suppliers.map(s => s.name), ["Norway"]);
  const closed = embargo(small, "Norway").world;
  const initial = energy(closed);
  assert.equal(initial.bought, 0);
  assert.equal(initial.shortage, 0);
  near(initial.covered, 15);
  assert.equal(stockQuote(closed, "Denmark", date, "energy", 7), null);
  const settled = settleReserves(closed, closed, date, addGameDays(date, 92), game, identity, identity).world;
  const current = energy(settled);
  near(current.shortage, 15);
  assert.equal(current.bought, 0);
  assert.equal(current.suppliers.length, 0);
  assert.equal(energy(settled, "Norway").receipts, 0);
  conserved(tradeMarkets(settled));
  near(energy(embargo(settled, "Norway", "none").world).shortage, 0);
});

test("scarcity, new generation and factory demand move prices, reserve costs and export income", () => {
  const world = capacity => ({ ...origin, modernDayTrade: { version: 1, capacity } });
  const flush = world({ "United States": { energy: 55 } });
  const tight = { ...origin, blockades: [{ country: "Russia", pressure: .99 }] };
  const base = energy(origin);
  assert.ok(energy(flush).price < base.price && energy(tight).price > base.price);
  assert.ok(stockValue(flush, "Denmark", "energy", RESERVE_DAY) < stockValue(origin, "Denmark", "energy", RESERVE_DAY));
  const trading = tradeMarkets(flush);
  const newlySold = trading.get("United States").rows.energy;
  assert.ok(newlySold.receipts > 0 && newlySold.exportChange > 0);
  near(newlySold.receipts, newlySold.sold * newlySold.price * 1e6, newlySold.customers.length);
  conserved(trading);
  conserved(tradeMarkets(tight));
  const commissioning = builds => ({ ...origin, modernDayTrade: { industry: { Denmark: builds } } });
  near(energy(commissioning({ builds: [{ kind: "military" }] })).demand, base.demand);
  const plant = energy(commissioning({ military: 4 }));
  assert.ok(plant.demand > base.demand);
  near(plant.domestic * plant.demand, base.domestic * base.demand);
  assert.ok(plant.bought > base.bought);
});

test("buyers honour a trade agreement but cannot allocate the same last supply twice", () => {
  const world = only("Denmark", "Norway", "Australia", "Sweden");
  const pact = { type: "trade_economic", status: "active", parties: ["Denmark", "Australia"] };
  const regional = { ...world, agreements: [pact] };
  const figures = { ...resourceFigures };
  // An equal bid by two differently sized economies for the last TWh.
  for (const [n, diff] of [["Denmark", -1], ["Norway", 1], ["Sweden", -1], ["Australia", 0]]) {
    figures[n] = { ...figures[n], energy: 100 + 100 * diff / openingVolume(n, "energy") };
  }
  const rationed = tradeMarkets(regional, figures);
  near(rationed.get("Norway").rows.energy.sold, .98);
  for (const n of ["Denmark", "Sweden"]) near(rationed.get(n).rows.energy.bought, .49);
  conserved(rationed);
  const preferred = { ...origin, agreements: [{ ...pact, parties: ["Denmark", "Algeria"] }] };
  assert.ok(energy(preferred).suppliers.some(row => row.name === "Algeria"));
  assert.ok(!energy(origin).suppliers.some(row => row.name === "Algeria"));
});
