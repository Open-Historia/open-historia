/*! Open Historia — limited offers for strategic supplies. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addGameDays } from "./gameDates.js";
import { applyEventImpactsToWorld, normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { previewSanctions, RESERVE_DAY, stockUnits, tradeMarkets } from "./modernDayTrade.js";
import { settleReserves, stockQuote } from "./strategicReserves.js";
import { supplyDecision } from "./supplyDecisions.js";
import { joinAccounts } from "./unionEconomy.js";
import { amendTradeRule } from "./tradeRules.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", seller = "Norway", neighbour = "Denmark";
const game = { ...read("game"), country: owner };
const first = game.gameDate, tomorrow = addGameDays(first, 1);
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const t = s => s;
const reload = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const row = (w, name) => tradeMarkets(w).get(name).rows.energy;
const volume = (w, name, amount) => row(w, name).demand * amount / (365 * RESERVE_DAY);
const cash = (w, name) => modernDayFinanceView(w, name, first).cashMinor;
const quote = (w, name = owner, days = "max", date = first) => stockQuote(w, name, date, "energy", days);
const order = (world, country, { review, days }) => supplyDecision({ world, game: { ...game, country }, events: [] },
  { actor: country, target: country, type: "stock", revision: 0, sector: { key: "energy", days }, review }, "default", t, t);
const units = (w, name) => stockUnits(w.modernDayTrade.reserves[name], "energy", row(w, name));
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + " vs " + y);

// Each country supplies its home market. Only one supplier has an extra
// ten days of Portuguese demand available for overseas buyers.
function limited(days = 10) {
  const w = structuredClone(origin);
  const names = [owner, seller, neighbour];
  w.countryStats = Object.fromEntries(names.map(name => [name, w.countryStats[name]]));
  for (const name of names) {
    w.countryStats[name].indices.energyAutonomy = 100;
    writeModernDayCash(w, name, 30000000000000, first);
  }
  const energy = 100 * volume(w, owner, days * RESERVE_DAY) / (.98 * row(w, seller).demand);
  w.modernDayTrade = { ...w.modernDayTrade, capacity: { [seller]: { energy } } };
  return w;
}

test("a fresh quote cannot buy the same energy twice. Maximum buys the remainder at its actual price", () => {
  const initial = limited();
  const original = structuredClone(initial);
  const short = quote(initial, owner, 7);
  assert.equal(quote(initial).added, 10 * RESERVE_DAY);
  assert.deepEqual(short.lots.map(lot => lot.name), [seller]);
  const w = reload(order(initial, owner, short).world);
  assert.deepEqual(initial, original);
  assert.equal(quote(w, owner, 7), null);
  const rest = quote(w);
  assert.equal(rest.added, 3 * RESERVE_DAY);
  const filled = order(w, owner, rest).world;
  assert.equal(quote(filled), null);
  assert.equal(order(filled, owner, rest), null);
  assert.equal(units(filled, owner), 10 * RESERVE_DAY);
  assert.equal(cash(initial, owner) - cash(filled, owner), short.cost + rest.cost);
  assert.equal(cash(initial, seller), cash(filled, seller));
  const sales = filled.modernDayTrade.spot.sales.energy;
  assert.equal(sales.length, 1);
  near(sales[0].quantity, volume(filled, owner, 10 * RESERVE_DAY));
  assert.equal(quote(w).added, 3 * RESERVE_DAY);
});

test("foreign and home buyers share one physical remainder across governments and saved games", () => {
  const initial = limited();
  const stale = quote(initial, neighbour);
  const w = reload(order(initial, owner, quote(initial, owner, 7)).world);
  assert.equal(order(w, neighbour, stale), null);
  const next = quote(w, neighbour);
  assert.ok(next.added < stale.added);
  const delivered = order(w, neighbour, next).world;
  const local = quote(delivered, seller);
  const final = reload(order(delivered, seller, local).world);
  const total = [seller, owner, neighbour].reduce((n, name) => n + volume(final, name, units(final, name)), 0);
  const left = row(initial, seller).spot - total;
  assert.ok(left >= 0 && left < volume(initial, seller, 1), "less than one local unit left after rounding down");
  assert.equal(quote(final, seller), null);
  assert.equal(quote(final, owner), null);
  const closed = settleReserves(final, final, first, tomorrow, game, t, t).world;
  assert.equal(closed.modernDayTrade.spot, undefined);
  assert.equal(quote(closed, owner, "max", tomorrow).added, 10 * RESERVE_DAY);
  assert.equal(units(closed, owner), 7 * RESERVE_DAY);
});

test("a partial import instruction cannot be reset by splitting a purchase or switching routes", () => {
  const initial = limited(20);
  const restrict = (w, share, partner = seller) => amendTradeRule(w, owner, "energy", "buy", { share, partner });
  const w = restrict(initial, 50);
  assert.equal(quote(w).added, 10 * RESERVE_DAY);
  const bought = order(w, owner, quote(w, owner, 7)).world;
  assert.equal(quote(bought).added, 3 * RESERVE_DAY);
  assert.equal(quote(restrict(bought, 100, neighbour)), null);
  assert.equal(quote(restrict(bought, 100, "")).added, 13 * RESERVE_DAY);
  assert.equal(quote({ ...bought, blockades: [{ country: owner, pressure: .5 }] }), null);
  assert.equal(quote({ ...bought, wars: [{ id: "w", sideA: [seller], sideB: [owner], status: "active" }] }), null);
  assert.equal(quote(previewSanctions(bought, seller, owner, "energy", first).world), null);
  const shut = amendTradeRule(bought, seller, "energy", "sell", { share: 100, partner: neighbour });
  assert.equal(quote(shut), null);
  assert.ok(quote(shut, neighbour));
});

test("a supplier rename preserves sold lots and invalidates a preview showing the former name", () => {
  const initial = limited();
  const paid = order(initial, owner, quote(initial, owner, 7)).world;
  const pending = quote(paid);
  const name = "Kingdom of Norway";
  const { world } = applyEventImpactsToWorld({ world: paid, events: [
    { date: first, title: "New name", description: "New name", impacts: { polityChanges: [{ code: seller, name }] } },
  ] });
  const loaded = reload(world);
  assert.equal(order(loaded, owner, pending), null);
  const fresh = quote(loaded);
  assert.equal(fresh.lots[0].name, name);
  assert.equal(fresh.added, pending.added);
  assert.equal(quote(order(loaded, owner, fresh).world), null);
});

test("a successor inherits the seller's outstanding deliveries and the buyer's stored quantity", () => {
  const opening = limited();
  const paid = order(opening, owner, quote(opening, owner, 7)).world;
  const merge = (w, host, source) => reload(joinAccounts(w, host, source, w.countryStats[source], first));
  const acquired = merge(paid, neighbour, seller);
  const rest = quote(acquired);
  assert.equal(rest.lots[0].name, neighbour);
  // A union rounds its weighted production share. Use the resulting
  // physical offer and subtract everything already delivered.
  const offer = row(acquired, owner);
  const available = Math.floor(offer.spot / offer.demand * 365 * RESERVE_DAY);
  assert.equal(rest.added, available - 7 * RESERVE_DAY);
  assert.ok(Math.abs(rest.added - 3 * RESERVE_DAY) <= 1);
  const received = merge(paid, neighbour, owner);
  const fuel = volume(received, neighbour, units(received, neighbour));
  assert.ok(Math.abs(fuel - volume(paid, owner, 7 * RESERVE_DAY)) <= volume(received, neighbour, 1));
  assert.equal(quote(received, neighbour).lots[0].seller, seller);
  assert.ok(quote(received, neighbour).added < 3 * RESERVE_DAY);
});

test("a local order takes the home surplus first and keeps every import under its own supplier", () => {
  const w = limited();
  w.modernDayTrade.capacity[owner] = { energy: 100 / 365 };
  w.modernDayTrade.capacity[neighbour] = { energy: 4 };
  const draft = quote(w, owner, 7);
  assert.equal(draft.lots.length, 3);
  assert.equal(draft.lots[0].name, owner);
  near(draft.lots[0].quantity, volume(w, owner, RESERVE_DAY));
  near(draft.lots.reduce((sum, lot) => sum + lot.quantity, 0), volume(w, owner, 7 * RESERVE_DAY));
  const result = order(w, owner, draft);
  assert.deepEqual(result.event.audience, [owner]);
  assert.equal(result.world.modernDayTrade.spot.sales.energy.length, 3);
  assert.equal(units(result.world, owner), 7 * RESERVE_DAY);
  assert.ok(quote(result.world).lots.every(lot => lot.name !== owner));
});
