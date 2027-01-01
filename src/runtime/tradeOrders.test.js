/*! Open Historia — the material ledger from opening figures through delivery. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { materialFigures } from "../../server/modernDayMaterialsData.js";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { factoryAreas } from "./factoryAtlas.js";
import { regionalOutput } from "./supplyDistricts.js";
import { factoryDay, priceOf } from "./factoryLine.js";
import { emptyDemand, productionSite } from "./industry.js";
import { manufacturingDelays, goodsKeys, inputMix } from "./industrialGoods.js";
import { tradeMarkets, priceTrade, previewSanctions } from "./modernDayTrade.js";
import { responsesFor } from "./sanctionPolicy.js";
import { supplyDecision } from "./supplyDecisions.js";
import { listing, partnersFor, tradeQuote } from "./tradeOrders.js";
import { tradeRule, amendTradeRule } from "./tradeRules.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Denmark" };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const markets = tradeMarkets(origin);
const date = game.gameDate;
const same = x => x;
const load = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8 * Math.max(1, x, y), x + " vs " + y);
const quote = (world, country, key, side, partner, share = 100) => tradeQuote(world, country, { key, side, share, partner });
const war = { id: "test", status: "active", sideA: ["Denmark"], sideB: ["Russia"], startedDate: date };
function check(all, key) {
  let total = 0, money = 0;
  for (const [name, market] of all) {
    const row = listing(market, key);
    assert.ok(row.sold <= row.offer + 1e-5 && row.bought <= row.deficit + 1e-5);
    assert.ok(row.production >= 0 && row.demand > 0 && row.price > 0);
    for (const order of row.suppliers) {
      assert.notEqual(order.name, name);
      assert.ok(!market.enemies.includes(order.name));
      const other = listing(all.get(order.name), key);
      assert.equal(other.price, row.price);
      assert.deepEqual(other.customers.find(x => x.name === name), { ...order, name });
    }
    total += row.bought - row.sold;
    money += row.importBill - row.receipts;
  }
  assert.ok(Math.abs(total) < 1e-4);
  assert.equal(money, 0);
}

test("every opening map country uses its own industrial geography and all eight finite exchanges clear", () => {
  assert.deepEqual([...markets.keys()].sort(), Object.keys(materialFigures).sort());
  assert.equal(markets.size, 202);
  for (const key of goodsKeys) check(markets, key);
  for (const [name, market] of markets) {
    assert.equal(market.tradeTax, 0);
    assert.equal(manufacturingDelays(market.goods), undefined);
    for (const [i, key] of goodsKeys.entries()) near(market.goods[key].production, materialFigures[name][i]);
  }
  assert.equal(markets.get("Denmark").goods.steel.production, 0);
  assert.equal(markets.get("Thailand").goods.rubber.production, 4519000);
  assert.equal(markets.get("DR Congo").goods.copper.production, 1023274);
  assert.ok(markets.get("Russia").goods.fuel.production > 16000);
  assert.equal(markets.get("Sweden").goods.fuel.production, 0);
  assert.ok(markets.get("Taiwan").goods.chips.offer > 0);
});

test("one reviewed instruction, only the acting owner, real deliveries and a private receipt after reload", () => {
  const sector = { key: "fuel", side: "buy", share: 70, partner: "Russia" };
  const proposal = tradeQuote(origin, game.country, sector, markets);
  const request = { actor: game.country, target: game.country, type: "trade", sector,
    review: proposal.review, revision: 0 };
  const act = (world, patch = {}) => supplyDecision({ world, game, events: [] }, { ...request, ...patch }, "default", same, same);
  const { world, event } = act(origin);
  assert.deepEqual(event.audience, [game.country]);
  assert.equal(world.nationalTreasury, origin.nationalTreasury);
  const saved = load(world);
  const book = tradeMarkets(saved);
  check(book, "fuel");
  const row = book.get(game.country).goods.fuel;
  assert.deepEqual(row.suppliers.map(x => x.name), ["Russia"]);
  near(row.bought, row.deficit * .7);
  assert.ok(row.unmet > 0);
  assert.equal(act(saved), null);
  for (const patch of [{ target: "Italy" }, { actor: "France" }, { review: "" }, { revision: 1 }]) assert.equal(act(origin, patch), null);
  for (const edit of [{ key: "constructor" }, { share: 110 }, { share: 1.2 }, { side: "x" }, { partner: "Denmark" },
    { partner: "Germany" }, { partner: "nowhere" }, { share: 0 }, { share: 80 }]) {
    assert.equal(act(origin, { sector: { ...sector, ...edit } }), null);
  }
  const automatic = quote(saved, game.country, "fuel", "buy", "");
  assert.deepEqual(automatic.after, proposal.before);
  assert.equal(automatic.world.modernDayTrade.routes.Denmark, undefined);
});

test("a monopoly contract fails during sanctions and war, respects both sides, and resumes only when open", () => {
  const opening = quote(origin, "Denmark", "fuel", "buy", "Russia").world;
  const closed = { ...opening, wars: [war] };
  const ban = previewSanctions(opening, "Denmark", "Russia", "energy", date).world;
  for (const world of [closed, ban]) {
    const all = tradeMarkets(world);
    const row = all.get("Denmark").goods.fuel;
    assert.equal(row.bought, 0);
    near(row.unmet, row.deficit);
    const stopped = row.interrupted.find(r => r.name === "Russia");
    assert.equal(stopped.enemy, world === closed);
    assert.deepEqual(all.get("Russia").goods.fuel.cancelled.find(r => r.name === "Denmark"), { ...stopped, name: "Denmark" });
    assert.ok(stopped.quantity > 0 && stopped.value > 0);
    check(all, "fuel");
    assert.equal(quote(world, "Denmark", "fuel", "buy", "Russia", 50), null);
    assert.ok(partnersFor(world, all, "Denmark", "fuel", "buy").some(p => p.name === "Russia" && p.reason));
    const other = quote(world, "Denmark", "fuel", "buy", "");
    assert.ok(other.after.bought > 0);
    assert.ok(!other.after.suppliers.some(row => row.name === "Russia"));
  }
  assert.equal(tradeMarkets({ ...closed, wars: [] }).get("Denmark").goods.fuel.unmet, 0);
  const reserved = quote(origin, "Russia", "fuel", "sell", "Denmark", 20);
  assert.deepEqual(reserved.after.customers.map(o => o.name), ["Denmark"]);
  assert.ok(reserved.after.sold <= reserved.after.offer * .2);
  assert.ok(reserved.after.sold <= reserved.before.demand);
  const held = quote(opening, "Russia", "fuel", "sell", "", 0);
  assert.equal(held.after.sold, 0);
  assert.equal(tradeMarkets(held.world).get("Denmark").goods.fuel.bought, 0);
});

test("closed export books affect the corporate receipts actually posted, without paying twice on a reprice", () => {
  const open = priceTrade(origin);
  const closed = quote(open, "Russia", "fuel", "sell", "", 0);
  const balance = world => BigInt(modernDayFinanceView(world, "Russia", date).allocation.income.business);
  const change = balance(closed.world) - balance(open);
  assert.ok(change < 0n);
  assert.ok(BigInt(modernDayFinanceView(closed.world, "Russia", date).allocation.tradeTaxMinor) < 0n);
  assert.equal(balance(priceTrade(load(closed.world))), balance(closed.world));
  assert.equal(balance(quote(closed.world, "Russia", "fuel", "sell", "").world), balance(open));
  assert.ok(closed.after.price > closed.before.price);
});

test("the four domestic baskets respect exclusive import and export orders too", () => {
  const local = quote(origin, "Denmark", "energy", "buy", "Russia", 40);
  near(local.after.bought, local.after.deficit * .4);
  assert.deepEqual(local.after.suppliers.map(row => row.name), ["Russia"]);
  const foreign = quote(local.world, "Russia", "energy", "sell", "Germany");
  const all = tradeMarkets(foreign.world);
  check(all, "energy");
  assert.equal(all.get("Denmark").rows.energy.bought, 0);
  assert.equal(all.get("Denmark").rows.energy.spot, 0);
  const reserved = amendTradeRule(origin, "Russia", "energy", "sell", { share: 100, partner: "Denmark" });
  assert.equal(tradeRule(load(reserved), "Russia", "energy", "sell").partner, "Denmark");
});

test("closing an aluminium route slows aircraft more than shipbuilding and charges only productive time", () => {
  for (const mix of Object.values(inputMix)) assert.equal(Object.values(mix).reduce((a,b) => a+b, 0), 100);
  const closed = quote(origin, "Denmark", "aluminium", "buy", "", 0);
  function work(market) {
    const site = productionSite(origin, game.country, market);
    site.state.airShare = 100;
    const run = factoryDay(site, emptyDemand(), [{ work: 0, days: 100 }], [{ work: 0, days: 100 }]);
    assert.equal(run.cost, priceOf("air", run.work.air) + priceOf("sea", run.work.sea));
    return run;
  }
  const before = work(markets.get(game.country)), after = work(closed.market);
  assert.ok(after.work.air < before.work.air && after.work.air > 0);
  assert.equal(after.work.sea, before.work.sea);
  assert.equal(after.delays.air.missing[0].key, "aluminium");
  assert.ok(after.cost < before.cost);
});

test("mines stay on the original map, including a split and the end of occupation", () => {
  const sites = factoryAreas("Thailand");
  const id = sites.find(row => regionalOutput(row.id, "rubber") > 0).id;
  const output = regionalOutput(id, "rubber"), total = markets.get("Thailand").goods.rubber.production;
  assert.ok(output > 0 && output !== total / sites.length);
  const taken = { ...origin, regionOwnershipOverrides: { ...origin.regionOwnershipOverrides, [id]: "Denmark" } };
  const contested = { ...origin, forces: { bases: { [id]: "Thailand" }, shares: { [id]: { Thailand: .6, Denmark: .4 } } } };
  for (const [world, loss, capture] of [[taken, 1, 1], [contested, .4, .14],
    [{ ...taken, regionSovereigntyOverrides: { [id]: "Thailand" } }, 1, .35]]) {
    const all = tradeMarkets(world);
    near(all.get("Denmark").goods.rubber.production, output * capture);
    near(all.get("Thailand").goods.rubber.production, total - output * loss);
  }
});

test("foreign policy distinguishes replaceable orders from a factory tied to a sole supplier", () => {
  const exportDeal = quote(origin, "Norway", "fuel", "sell", "Denmark", 65).world;
  const exclusive = quote(exportDeal, "Denmark", "fuel", "buy", "Norway").world;
  const response = world => responsesFor(world, { ...game, country: "Norway" }, "Norway", "Ukraine")
    .find(r => r.from === "Denmark");
  const embargo = world => previewSanctions(world, "Norway", "Denmark", "energy", date);
  const a = embargo(exportDeal), b = embargo(exclusive);
  // Same price, delivery and embargo. Only one buyer has trading rights
  // with another producer. A lost shipment need not mean a lost shift.
  near(a.before.goods.fuel.bought, b.before.goods.fuel.bought);
  assert.deepEqual(a.plants.flows, b.plants.flows);
  assert.notEqual(a.review, b.review);
  assert.notEqual(response(exportDeal).sector, "none");
  assert.equal(a.after.goods.fuel.shortage, 0);
  assert.deepEqual(a.plants.impact, []);
  const answer = response(exclusive);
  assert.equal(answer.sector, "none");
  assert.equal(answer.reason, "supply");
  assert.equal(answer.key, "fuel");
  const fuel = b.before.goods.fuel;
  assert.equal(answer.percent, Math.round(1000 * fuel.bought / fuel.demand) / 10);
  const slow = b.plants.impact.find(r => r.country === "Denmark");
  const actual = tradeMarkets(load(b.world)).get("Denmark").goods;
  const losses = manufacturingDelays(actual);
  assert.equal(slow.shortages.length, 1);
  assert.equal(slow.shortages[0].key, "fuel");
  for (const { key, pair } of slow.lines) {
    assert.equal(pair[0], 0);
    assert.equal(pair[1], Number(losses[key].idle.toFixed(2)));
  }
  assert.ok(slow.lines.some(r => r.key === "air"));
  assert.ok(slow.lines.some(r => r.key === "civil"));
  assert.ok(slow.lines.some(r => r.key === "sea"));
  assert.deepEqual(embargo(load(exclusive)).plants, b.plants);
  const lifted = previewSanctions(b.world, "Norway", "Denmark", "none", date);
  assert.deepEqual(lifted.plants.flows, [...b.plants.flows].reverse());
  assert.equal(lifted.after.goods.fuel.interrupted, undefined);
});
