/*! Open Historia — supply and sanctions regression checks. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { previewSanctions, priceTrade, sectors, tradeMarkets, sanctionsOf } from "./modernDayTrade.js";
import { marketEdition } from "./supplyReports.js";
import { quoteExpansion } from "./productionProgram.js";
import { settleSupply, finishSupplyProjects, localInvestment, supplyDecision } from "./supplyDecisions.js";
import { normalizeWorldState, normalizeEventEntry } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { changesBetween, clockPatch, dayPlan } from "./continuousDay.js";
import { addGameDays } from "./gameDates.js";
import { buildRanking, rankingMetricsFor } from "../Game/GameUI/countryRanking.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "United States" };
const scenarioId = "default", date = game.gameDate, tomorrow = addGameDays(date, 1);
const seeded = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seeded, seeded, null, game, scenarioId));
const issuer = game.country, target = "Japan";
const action = (world, scope = "all", to = target, by = issuer) => previewSanctions(world, by, to, scope, date);
const text = k => k;
const base = { game, world: origin, events: [], colors: {} };
const review = action(origin).review;
const request = { type: "sanction", actor: issuer, target, sector: "all", review, revision: 0 };
const decide = (state, order = request, id = scenarioId) => supplyDecision(state, order, id, text, text);
const step = (world, day = game.gameDate) => advanceDailyEconomy({ world, baseWorld: world, game: { ...game, gameDate: day },
  scenarioId, fromDate: day, toDate: addGameDays(day, 1) });

test("all starting economies have four balanced supply accounts, with absent imports fully covered at home", () => {
  const market = tradeMarkets(origin);
  assert.equal(market.size, 202);
  for (const data of market.values()) {
    assert.ok(data.independence >= 0 && data.independence <= 100);
    assert.equal(data.pressure, 0);
    for (const k of Object.keys(sectors)) {
      const row = data.rows[k];
      assert.ok(Math.abs(Math.min(row.domestic, 100) + row.delivered + row.shortage - 100) < 1e-8);
      assert.ok(row.shortage >= 0 && row.delivered >= 0);
    }
  }
  for (const metric of rankingMetricsFor({ world: origin, revenueBudget: true }).filter(m => m.market)) {
    const countries = [...market.keys()].map(key => ({ key }));
    assert.equal(buildRanking({ world: origin, countries, metric }).rows.length, 202);
  }
});

test("restricted energy supplies reduce output and orders and raise prices and unemployment, without compounding twice", () => {
  const before = structuredClone(origin);
  const a = action(origin, "energy");
  assert.deepEqual(before, origin);
  assert.ok(a.after.pressure > 0 && a.after.rows.energy.shortage > 0);
  assert.equal(a.after.rows.food.shortage, 0);
  assert.ok(a.after.competitiveness < a.before.competitiveness && a.own.exportLoss > 0);
  assert.deepEqual(priceTrade(a.world), a.world);
  const control = step(origin).countryStats[target].economy;
  const affected = step(a.world);
  const economy = affected.countryStats[target].economy;
  assert.ok(economy.gdp < control.gdp && economy.inflation > control.inflation && economy.unemployment > control.unemployment);
  assert.ok(economy.gdpGrowth < control.gdpGrowth);
  const reloaded = normalizeWorldState(JSON.parse(JSON.stringify(affected)));
  assert.equal(sanctionsOf(reloaded).length, 1);
  assert.equal(step(reloaded, tomorrow).countryStats[target].economy.gdp, step(affected, tomorrow).countryStats[target].economy.gdp);
  const lifted = previewSanctions(reloaded, issuer, target, "none", tomorrow);
  assert.equal(lifted.after.pressure, 0);
  assert.equal(lifted.world.countryStats[target].economy.gdp, economy.gdp);
  assert.ok(Math.abs(lifted.world.countryStats[target].economy.gdpGrowth - control.gdpGrowth) < .001);
});

test("a score of 100 or full local production shields imports, edited zeroes remain valid", () => {
  const source = structuredClone(origin);
  for (const rating of [0, 50, 100]) {
    const indices = source.countryStats[target].indices;
    indices.economicIndependence = rating;
    indices.energyAutonomy = 0;
    const a = action(source, "energy");
    assert.equal(a.after.independence, rating);
    assert.equal(a.after.rows.energy.domestic, 0);
    assert.equal(a.after.pressure === 0, rating === 100);
    if (rating === 100) assert.equal(a.after.competitiveness, a.before.competitiveness);
    indices.energyAutonomy = 100;
    assert.equal(action(source, "energy").after.pressure, 0);
  }
  assert.equal(action(origin, "energy", "Russia").after.pressure, 0);
});

test("trade partners, active wars, port access, occupation and multiple suppliers change supply once", () => {
  const pact = { status: "active", type: "trade_economic", parties: [target, "Russia"] };
  const traded = { ...origin, agreements: [pact] };
  assert.ok(action(traded, "energy").after.pressure < action(origin, "energy").after.pressure);
  assert.equal(action({ ...origin, agreements: [{ ...pact, secret: true }] }, "energy").after.pressure,
    action(origin, "energy").after.pressure);
  const conflict = { status: "active", sideA: [issuer], sideB: [target] };
  const war = { ...origin, wars: [conflict] };
  const regular = action(origin).after.shortage;
  assert.ok(tradeMarkets(war).get(target).shortage > 0);
  assert.equal(action(war), null);
  assert.ok(tradeMarkets(war).get(target).shortage > regular);
  assert.equal(tradeMarkets({ ...war, wars: [{ ...conflict, status: "ended" }] }).get(target).shortage, 0);
  const blocked = action({ ...origin, blockades: [{ country: target, pressure: 1 }] });
  assert.equal(blocked.after.pressure, 0);
  assert.equal(blocked.after.rows.food.delivered, 0);
  const occupied = { ...origin, regionOwnershipOverrides: { A: issuer }, regionSovereigntyOverrides: { A: target } };
  assert.ok(tradeMarkets(occupied).get(target).independence < tradeMarkets(origin).get(target).independence);
  assert.ok(action(action(origin).world, "all", target, "Russia").after.pressure > regular);
});

test("decisions require a current preview, a live target, the same country, the stock scenario and the same write fence", () => {
  const done = decide(base);
  assert.deepEqual(normalizeEventEntry(done.event).concerns, [target, issuer]);
  assert.equal(decide(base, request, "copy"), null);
  for (const patch of [{ sector: "oil" }, { actor: target }, { target: issuer }, { revision: 2 }, { review: "" }])
    assert.equal(decide(base, { ...request, ...patch }), null);
  assert.equal(decide({ ...base, world: done.world }), null);
  assert.equal(action({ ...origin, polityOverrides: { [target]: { status: "dissolved" } } }), null);
  const plan = dayPlan(game, origin), world = step(origin);
  const prepared = { plan, base, world, colors: {}, changes: changesBetween(origin, world), events: [] };
  assert.deepEqual(clockPatch({ ...base, world: done.world }, prepared), { retry: true });
  const doc = { ...base, world: done.world, events: [done.event] };
  const saved = decide(doc, { ...request, sector: "none", review: action(done.world, "none").review });
  assert.equal(sanctionsOf(saved.world).length, 0);
  assert.match(saved.event.title, /lifted/);
});

test("domestic investment locks the reviewed price, persists, and supplies the same capacity on a skip", () => {
  const local = { ...game, country: "Portugal" };
  const actor = local.country, world = structuredClone(origin);
  const before = tradeMarkets(world).get(actor);
  const offer = quoteExpansion(world, actor, date, "energy");
  const buy = doc => decide(doc, { actor, target: actor, type: "expand", sector: "energy", review: offer.review, revision: 0 });
  const change = buy({ world, game: local, events: [] });
  const view = modernDayFinanceView(change.world, actor, date);
  assert.equal(view.cashMinor, modernDayFinanceView(world, actor, date).cashMinor);
  assert.equal(view.allocation.dailyConstructionMinor, offer.dailyMinor);
  assert.equal(buy({ ...base, game: local, world: change.world }), null);
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(change.world)));
  const finish = (source, days) => finishSupplyProjects(source, addGameDays(date, days), local, text, text);
  assert.equal(finish(saved, 89).world, saved);
  const result = finish(saved, 90);
  assert.equal(result.reports.length, 1);
  assert.equal(result.reports[0].playerRelated, true);
  assert.equal(finish(result.world, 99).reports.length, 0);
  assert.deepEqual(finish(saved, 100), result);
  const after = tradeMarkets(result.world).get(actor);
  assert.equal(after.rows.energy.domestic, before.rows.energy.domestic + 10);
  assert.ok(after.independence > before.independence);
});

test("foreign reports are based on current conditions and cannot spend the player's cash", () => {
  const done = action(origin);
  const country = target, market = done.after;
  const report = marketEdition({ world: done.world, market, country, date, round: 2, t: text, nameOf: text, player: issuer }).event;
  assert.equal(report.source, "clock");
  assert.deepEqual(report.concerns, [target, issuer]);
  assert.match(report.title, /Sanctions restrict imports/);
  assert.ok(report.playerRelated);
  const world = structuredClone(origin);
  world.countryStats[target].economy.budgetBalance = 3;
  writeModernDayCash(world, target, 1e14, date);
  assert.equal(localInvestment(world, target, market, { ...game, country: target }, text, text), null);
  const plan = localInvestment(world, target, market, game, text, text);
  assert.ok(plan.world.modernDayTrade.projects[target]);
  const book = modernDayFinanceView(plan.world, target, date);
  assert.equal(BigInt(book.cashMinor), 100000000000000n);
  assert.ok(book.allocation.dailyConstructionMinor > 0);
  assert.equal(modernDayFinanceView(plan.world, issuer, date).allocation.dailyConstructionMinor, 0);
});

test("war closes every bilateral route immediately, including allies entering later, until the last peace", () => {
  const agreement = { status: "active", type: "trade_economic", parties: [issuer, target, "Portugal"] };
  const war = { id: "example", status: "active", startedDate: date, sideA: ["USA"], sideB: [target] };
  const other = { ...war, id: "second", sideA: ["united states", "Portugal"] };
  const conflict = { ...origin, wars: [war], agreements: [agreement] };
  const settle = (world, day) => settleSupply(world, addGameDays(date, day), game, text, text);
  const applied = settle(conflict, 0);
  assert.equal(applied.reports.length, 1);
  assert.equal(applied.reports[0].playerRelated, true);
  assert.match(applied.reports[0].description, /all deliveries/);
  const markets = tradeMarkets(conflict);
  for (const [a, b] of [[issuer, target], [target, issuer]]) {
    const market = markets.get(a);
    assert.deepEqual(market.enemies, [b]);
    assert.ok(!market.partners.includes(b));
    assert.deepEqual(market.partners, ["Portugal"]);
    assert.ok(market.orders.has(b));
    for (const [key, row] of Object.entries(market.rows)) {
      if (row.imports && markets.get(b).rows[key].domestic) assert.ok(row.stopped > 0);
      assert.equal(row.denied, 0);
      assert.ok(row.delivered <= row.imports && row.delivered >= 0);
    }
    assert.equal(previewSanctions(conflict, a, b, "all", date), null);
  }
  assert.ok(markets.get(target).shortage > tradeMarkets({ ...conflict, agreements: [] }).get(target).shortage);
  assert.equal(markets.get("Portugal").shortage, 0);
  assert.equal(settle(applied.world, 1).reports.length, 0);
  const joined = settle({ ...applied.world, wars: [war, other] }, 1);
  assert.deepEqual(joined.reports[0].concerns, ["Japan", "Portugal"]);
  const truce = settle({ ...joined.world, wars: [{ ...other, status: "ceasefire" }] }, 2);
  assert.equal(truce.reports.length, 0);
  assert.equal(tradeMarkets(truce.world).get(target).enemies.length, 2);
  const peace = settle({ ...truce.world, wars: [{ ...other, status: "ended" }] }, 3);
  assert.deepEqual(peace.reports.map(e => e.playerRelated), [true, false]);
  assert.deepEqual(peace.reports[0].concerns, ["Japan", "United States"]);
  assert.deepEqual(peace.reports[1].concerns, ["Japan", "Portugal"]);
  assert.equal(tradeMarkets(peace.world).get(target).shortage, 0);
  assert.equal(settle(peace.world, 4).reports.length, 0);
});

test("war suspends imports despite independence without doubling sanctions or cancelling them at peace", () => {
  const paid = action(origin, "metals");
  const war = { id: "example", status: "active", sideA: [issuer], sideB: [target] };
  const atWar = { ...paid.world, wars: [war] };
  const single = tradeMarkets({ ...origin, wars: [war] });
  const country = tradeMarkets(atWar).get(target);
  assert.equal(country.pressure, 0);
  assert.equal(country.shortage, single.get(target).shortage);
  assert.ok(country.shortage > paid.after.shortage);
  const independent = structuredClone(atWar);
  independent.countryStats[target].indices.economicIndependence = 100;
  assert.equal(tradeMarkets(independent).get(target).shortage, country.shortage);
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(priceTrade(atWar))));
  const peace = priceTrade({ ...saved, wars: [] });
  assert.equal(sanctionsOf(peace).length, 1);
  assert.equal(tradeMarkets(peace).get(target).pressure, paid.after.pressure);
  assert.equal(action(atWar, "none").after.shortage, country.shortage);
});

test("foreign editions explain real employment, fiscal and parliamentary conditions in full paragraphs", () => {
  const world = structuredClone(origin);
  const economy = world.countryStats[target].economy;
  Object.assign(economy, { gdpGrowth: -1.75, inflation: 11, unemployment: 17 });
  const market = tradeMarkets(world).get(target);
  const t = (key, values) => key.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]);
  const editions = Array.from({ length: 8 }, (_, draw) => marketEdition({ world, market, country: target,
    date, round: 2, t, nameOf: text, player: issuer, draw }).event);
  const all = editions.map(e => e.description).join("\n");
  assert.match(all, /325 of 475 seats/);
  assert.match(all, /annual rate of 11%/);
  assert.match(all, /Unemployment stands at 17%/);
  assert.match(all, /lose 1.75%/);
  for (const e of editions) {
    assert.equal(e.playerRelated, false);
    assert.equal(e.date, date);
    assert.ok(normalizeEventEntry(e).description.includes("\n\n"));
    assert.doesNotMatch(e.description, /undefined|NaN|\{\{/);
  }
});


test("consecutive editions rotate available leads across a reload but never bury a shortage", () => {
  const snapshot = structuredClone(origin);
  Object.assign(snapshot.countryStats[target].economy, { gdpGrowth: -2, inflation: 10, unemployment: 12 });
  const edition = world => marketEdition({ world, market: tradeMarkets(world).get(target), country: target,
    date, round: 2, t: text, nameOf: text, player: issuer });
  const first = edition(snapshot);
  const second = edition(normalizeWorldState(JSON.parse(JSON.stringify(first.world))));
  const third = edition(second.world);
  assert.equal(new Set([first, second, third].map(r => r.event.title)).size, 3);
  assert.equal(third.world.countryStats, second.world.countryStats);
  assert.equal(third.world.modernDayTrade.topics.length, 2);
  const embargo = action(third.world).world;
  const repeat = edition(edition(embargo).world);
  assert.match(repeat.event.title, /Sanctions restrict imports/);
  assert.equal(embargo.countryStats, repeat.world.countryStats);
});

test("domestic capacity follows fractional occupation before a regional flip, then returns on liberation", () => {
  const before = { ...origin, regionOwnershipOverrides: { r1: "Japan", r2: "Japan" }, regionSovereigntyOverrides: {} };
  const production = world => tradeMarkets(world).get("Japan").rows.food.capacity;
  const opening = production(before);
  assert.ok(opening > 0);
  const split = { ...before, forces: { bases: { r2: "Japan" }, shares: { r2: { Japan: .4, China: .6 } } } };
  const occupied = { ...before, regionOwnershipOverrides: { r1: "Japan", r2: "China" }, regionSovereigntyOverrides: { r2: "Japan" } };
  assert.equal(production(split), opening * (1 - .75 * .3));
  assert.equal(production({ ...occupied, forces: { ...split.forces, bases: { r2: "China" } } }), production(split));
  assert.equal(production({ ...occupied, forces: split.forces }), production(occupied), "a stale split cannot override a whole transfer");
  assert.equal(production(occupied), opening * (1 - .75 * .5));
  assert.equal(production({ ...split, forces: {} }), opening);
});

test("a loss of wartime deliveries affects either side until peace, even at full independence", () => {
  const countryStats = { ...origin.countryStats, Japan: { ...origin.countryStats.Japan, indices: { economicIndependence: 100 } } };
  const opponent = { id: "ab", sideA: ["United States"], sideB: ["Japan"] };
  const market = status => tradeMarkets({ ...origin, countryStats, wars: [{ ...opponent, status }] }).get("Japan");
  const affected = market("active");
  assert.ok(affected.readinessLoss.air > 0);
  assert.deepEqual(market("ceasefire").readinessLoss, affected.readinessLoss);
  assert.deepEqual(market("ended").readinessLoss, { land: 0, navy: 0, air: 0 });
});

test("foreign disruptions and reopened routes follow world alerts even on the same day as domestic changes", () => {
  const wars = [[issuer, target], ["France", "Italy"]].map(([a,b], i) => ({
    id: "test-" + i, status: "active", startedDate: date, sideA: [a], sideB: [b],
  }));
  const closed = settleSupply({ ...origin, wars }, date, game, text, text);
  const open = settleSupply({ ...closed.world, wars: [] }, tomorrow, game, text, text);
  for (const { reports } of [closed, open]) {
    const [mine, abroad] = reports;
    assert.equal(reports.length, 2);
    assert.ok(mine.playerRelated && !abroad.playerRelated);
    assert.ok(mine.concerns.includes(issuer) && !abroad.concerns.includes(issuer));
    assert.deepEqual(abroad.concerns, ["France", "Italy"]);
    assert.notEqual(mine.id, abroad.id);
    assert.doesNotMatch(mine.description, /France|Italy/);
    assert.doesNotMatch(abroad.description, /Japan|United States/);
  }
  assert.equal(settleSupply(open.world, tomorrow, game, text, text).reports.length, 0);
});

test("wartime orders preview just one reopened route, stay neutral until peace and reject stale confirmations", () => {
  const active = { id: "one", status: "active", sideA: [issuer], sideB: [target] };
  const truce = { ...active, id: "two", status: "ceasefire" };
  const third = { ...active, id: "third", sideA: ["Portugal"] };
  const start = priceTrade({ ...origin, wars: [active, truce, third] });
  const blocked = tradeMarkets(start).get(target);
  const plan = (world, scope) => previewSanctions(world, issuer, target, scope, date, { afterWar: true });
  const dry = plan(start, "energy");
  const order = { ...request, type: "sanctionAfterWar", sector: "energy", review: dry.review };
  assert.deepEqual(dry.before.enemies, ["Portugal"]);
  assert.ok(dry.before.rows.energy.delivered > dry.after.rows.energy.delivered);
  assert.equal(decide(base, order), null);
  assert.equal(decide({ ...base, world: start }, { ...order, type: "sanction" }), null);
  const change = decide({ ...base, world: start }, order);
  assert.match(change.event.description, /when trade resumes/);
  assert.deepEqual(change.world.wars, start.wars);
  assert.deepEqual(change.world.countryStats, start.countryStats);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(change.world)));
  assert.equal(decide({ ...base, world: loaded }, order), null);
  const { shortage, pressure } = tradeMarkets(loaded).get(target);
  assert.equal(shortage, blocked.shortage);
  assert.equal(pressure, blocked.pressure);
  const waiting = priceTrade({ ...loaded, wars: [truce, third] });
  assert.equal(tradeMarkets(waiting).get(target).shortage, blocked.shortage);
  const replace = plan(waiting, "metals");
  assert.equal(sanctionsOf(replace.world).length, 1);
  assert.equal(sanctionsOf(replace.world)[0].sector, "metals");
  assert.equal(sanctionsOf(plan(replace.world, "none").world).length, 0);
  const signed = priceTrade({ ...waiting, wars: [third] });
  assert.equal(plan(signed, "none"), null);
  assert.deepEqual(tradeMarkets(signed).get(target), dry.after);
  assert.deepEqual(priceTrade(signed), signed);
});

test("a paused national sheet keeps its embargo and price receipt until assessment resumes", () => {
  const applied = action(origin, "all").world;
  const paused = structuredClone(applied);
  paused.countryStats[target].continuity = { ...paused.countryStats[target].continuity, progressionBlocked: true };
  const held = priceTrade(paused);
  assert.equal(sanctionsOf(held).length, 1);
  assert.equal(action(held, "food"), null);
  assert.equal(tradeMarkets(held).has(target), false);
  assert.deepEqual(held.countryStats[target].economy, applied.countryStats[target].economy);
  const second = action(held, "metals", "Spain").world;
  assert.equal(sanctionsOf(second).length, 2);
  second.countryStats[target].continuity.progressionBlocked = false;
  const ready = priceTrade(second);
  assert.equal(sanctionsOf(ready).length, 2);
  assert.deepEqual(ready.countryStats[target].economy, applied.countryStats[target].economy);
  assert.deepEqual(priceTrade(ready), ready);
});

test("third-party sanctions for one war end on peace, not a ceasefire or a different peace", async () => {
  const { applyWarUpdates } = await import("../Game/AI/nativeWarLedger.js");
  const war = { id: "w1", title: "First", status: "active", startedDate: date, sideA: ["Portugal"], sideB: [target] };
  const second = { ...war, id: "w2", title: "Second", sideA: ["France"] };
  const during = priceTrade({ ...origin, wars: [war, second] });
  const put = previewSanctions(during, issuer, target, "energy", date, { warId: war.id });
  const third = { ...request, sector: "energy", warId: war.id, review: put.review };
  assert.equal(decide({ ...base, world: during }, { ...third, warId: second.id }), null);
  const added = decide({ ...base, world: during }, third).world;
  const [row] = sanctionsOf(added);
  assert.equal(row.warId, war.id);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(added)));
  const cease = { ...loaded, wars: [{ ...war, status: "ceasefire" }, { ...second, status: "ended" }] };
  assert.equal(sanctionsOf(cease).length, 1);
  const stop = state => applyWarUpdates({ world: state, updates: [{ op: "end", id: "w1" }], stopDate: addGameDays(date, 1), round: 1 }).world;
  const ended = stop(loaded);
  assert.equal(ended.wars.find(w => w.id === war.id).status, "ended");
  assert.deepEqual(sanctionsOf(ended), []);
  assert.deepEqual(ended.modernDayTrade.sanctions, []);
  assert.equal(decide({ ...base, world: ended }, third), null);
  assert.deepEqual(ended.modernDayTrade.effects, priceTrade({ ...origin, wars: [second] }).modernDayTrade.effects);
  assert.ok(previewSanctions(ended, issuer, target, "energy", date));
  const separate = previewSanctions(loaded, issuer, target, "metals", date).world;
  assert.equal(sanctionsOf(stop(separate))[0].sector, "metals");
  const left = { ...loaded, wars: [{ ...war, sideB: ["Germany"] }, second] };
  assert.deepEqual(sanctionsOf(left), []);
  assert.equal(previewSanctions(during, issuer, "Germany", "all", date, { warId: war.id }), null);
});
