/*! Open Historia — public doctrine in campaign play. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { breakAgreement, turnAgreements } from "./agreementEngine.js";
import { relationBetween } from "../../runtime/groupParties.js";
import { assignedFlight, flightStatus } from "../../runtime/nuclearFlight.js";
import { arsenalBills, arsenalTypes, availableReserve, inventory } from "../../runtime/nuclearArsenal.js";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { clockInterruption } from "../../runtime/continuousDay.js";
import { clockReasons } from "../../runtime/continuousClock.js";
import { transferCommand } from "../../runtime/commandTransfer.js";
import { commanderLeads } from "./advisorAutopilot.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { wingsEvening } from "../../runtime/forces/airWar.js";
import { flightPicture } from "./flightOrder.js";
import { confirmPersonalUse, nuclearPatch } from "./nuclearDecision.js";
import { nuclearReview } from "../../runtime/nuclearReview.js";
import { changeNuclearNames, crisisDays, deterrentOf, nuclearContext, nuclearOpponents,
  reliefIncident, restraintBetween, restraintDays, restraintPartners, withNuclearPolicy } from "../../runtime/nuclearPolicy.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { seedOpeningEconomy } from "../../runtime/modernDayEconomy.js";
import { defenceShortages } from "../../runtime/defenceBudget.js";
import { advanceModernDayFinance, modernDayFinanceView, writeModernDayCash } from "../../runtime/modernDayFinance.js";
import { addGameDays } from "../../runtime/gameDates.js";
import { settleSupply } from "../../runtime/supplyDecisions.js";
import { settleReserves } from "../../runtime/strategicReserves.js";
import { expireCrisisControls, previewSanctions, priceTrade, sanctionsOf, tradeMarkets, RESERVE_DAY } from "../../runtime/modernDayTrade.js";
import { finishSupplyProjects, productionDecision, productionSchedule, quoteExpansion } from "../../runtime/productionProgram.js";
import { wearinessOf } from "../../runtime/warWeariness.js";
import { resourcesOf } from "../../runtime/warResources.js";

const read = k => JSON.parse(readFileSync(new URL("../../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const first = { ...read("game"), country: "France" };
const game = { ...first, gameDate: addGameDays(first.gameDate, 1) };
const scenario = "default", date = game.gameDate;
const source = read("world");
const opening = normalizeWorldState(seedOpeningEconomy(source, source, null, first, scenario));
const t = s => s;
const actor = game.country;
const war = { id: "war1", status: "active", sideA: [actor], sideB: ["United Kingdom", "Portugal"], startedDate: first.gameDate };
// A small fictional chart exercises the same area and flight readers as the map.
const ports = [actor, ...war.sideB];
const regions = ports.map((id, x) => ({ id, name: id, geometry: {
  type: "Polygon", coordinates: [[[x,0],[x+1,0],[x+1,1],[x,1],[x,0]]],
} }));
const atlas = buildAtlas(regions);
const types = ["fighter", "bomber"].map(role => ({ id: role, base: "air", role, range: 450, sees: { aircraft: 175 },
  weapons: [{ hits: role === "fighter" ? "aircraft" : "troops", power: 3 }] }));
const setting = { air: true, atlas, unitTypes: types, readers: { sovereignOf: t, controllerOf: t } };
const airOrders = normalizeForces({ wings: [
  { id: "one", owner: actor, kind: "bomber", unitType: "bomber", base: [.5, .5] },
  ...war.sideB.map((country, i) => ({ id: "cover-" + i, owner: actor, kind: "fighter", unitType: "fighter", base: [.5,.5],
    mission: { kind: "patrol", to: [1.5 + i, .5], by: "player" } })),
] });
const start = () => withNuclearPolicy({ ...opening, forces: airOrders, wars: [war] }, game, scenario);
function plan(world, action, target = "", warId = target ? war.id : "", play = game, service = action === "reduce" ? "sea" : "") {
  const air = ["use", "dispatch"].includes(action) ? flightPicture(world, play, setting) : null;
  const area = air?.zones.find(row => row.country === target)?.key;
  return nuclearReview(world, play, scenario, { action, target, warId, wingId: "one", area, region: air ? target : "", service }, air);
}
const commit = (world, request, play = game) =>
  nuclearPatch({ world, game: play, events: [], chats: [] }, request, scenario, t, t, setting, confirmPersonalUse(request));
const withdrawn = () => { const world = start(); return commit(world, plan(world, "withdraw", "", "", first), first).world; };
function flown(world, flew = true) {
  const wings = world.forces.wings.map(wing => {
    if (wing.id !== "one") return wing;
    const sortie = { ...wing, baseLng: .5, baseLat: .5, key: "france", flew, aloft: flew };
    wingsEvening({ wings: [sortie], atlas, holders: { holder: () => actor }, relations: { together: () => true } });
    return sortie;
  });
  return { ...world, forces: normalizeForces({ ...world.forces, wings }) };
}
const sent = (target = "Portugal") => {
  const world = withdrawn();
  return commit(world, plan(world, "dispatch", target, war.id, first), first).world;
};
const open = target => flown(sent(target));
const total = parts => Object.values(parts).reduce((a, n) => a + BigInt(n), 0n);

test("only the 2016 opening or a scenario's own tags seed a finite reserve once", () => {
  const base = start();
  assert.equal(base.nuclearPolicy.members.length, 9);
  assert.equal(nuclearOpponents(base, actor).length, 2);
  assert.equal(deterrentOf(base, "Portugal"), undefined);
  const old = { ...opening, countryTags: { Portugal: ["nuclear"] } };
  assert.equal(withNuclearPolicy(old, game, "authored"), old);
  assert.equal(withNuclearPolicy(old, { ...game, startDate: "1916-01-01" }, scenario), old);
  const custom = withNuclearPolicy(old, game, "authored", { Portugal: ["Nuclear"] });
  assert.equal(custom.nuclearPolicy.members.length, 1);
  assert.equal(deterrentOf(custom, "Portugal").reserve, 3);
  assert.equal(deterrentOf({ ...custom, polityOverrides: { Portugal: { status: "dissolved" } } }, "Portugal"), undefined);
  assert.equal(plan(base, "use", "Portugal"), null);
  const gone = commit(base, plan(base, "disarm")).world;
  assert.equal(deterrentOf(gone, actor).renounced, true);
  assert.equal(plan(gone, "withdraw"), null);
  assert.equal(plan(gone, "disarm"), null);
  assert.equal(withNuclearPolicy(gone, game, scenario), gone);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(gone))).nuclearPolicy, gone.nuclearPolicy);
});

test("a change of date, government, policy, opponent, allies or war invalidates the review", () => {
  const state = open();
  const choice = plan(state, "use", "Portugal");
  assert.ok(choice);
  assert.equal(plan(state, "use", actor), null);
  assert.equal(plan(state, "use", "Italy"), null);
  assert.equal(plan(state, "use", "Portugal", "missing"), null);
  for (const patch of [{ status: "ceasefire" }, { status: "ended" }, { sideA: [actor, "Austria"] },
    { sideB: ["Italy"] }, { id: "war1-r2" }, { startedDate: "2015-11-12" }]) {
    assert.equal(commit({ ...state, wars: [{ ...war, ...patch }] }, choice), null);
  }
  for (const patch of [{ country: "Portugal" }, { gameDate: addGameDays(date, 1) }, { playerControl: { revision: 3 } }]) {
    assert.equal(commit(state, choice, { ...game, ...patch }), null);
  }
  assert.equal(commit(state, { ...choice, review: null }), null);
  assert.equal(commit(state, { ...choice, target: "United Kingdom" }), null);
  const pledged = commit(state, plan(state, "pledge")).world;
  assert.equal(commit(pledged, choice), null);
  assert.equal(plan(pledged, "withdraw"), null);
  assert.equal(commit({ ...state, activeInteractive: { origin: "player" } }, choice), null);
});

test("doctrine appears exactly once inside defence, and disarmament releases its appropriation", () => {
  const quiet = start();
  const allocation = w => modernDayFinanceView(w, actor, date).allocation;
  const before = allocation({ ...quiet, nuclearPolicy: null });
  const a = allocation(quiet), b = allocation(open()), c = allocation(commit(quiet, plan(quiet, "disarm")).world);
  assert.equal(a.spending.defence, before.spending.defence);
  for (const v of [a, b, c]) assert.equal(total(v.military), BigInt(v.spending.defence));
  assert.ok(BigInt(a.military.nuclear) > 0n);
  assert.ok(BigInt(b.spending.defence) > BigInt(a.spending.defence));
  assert.ok(BigInt(c.spending.defence) < BigInt(a.spending.defence));
  assert.equal(c.military.nuclear, "0");
});

test("a confirmed decision records public news, one private reply and no automatic treaty or territorial transfer", () => {
  const before = open(), target = "Portugal", request = plan(before, "use", target);
  const snap = JSON.stringify(before);
  const { world, chats, events } = commit(before, request);
  assert.equal(JSON.stringify(before), snap);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].concerns, [actor, target]);
  assert.equal(chats[0].messages.length, 1);
  assert.equal(chats[0].messages[0].speaker, target);
  assert.equal(chats[0].messages[0].eventId, events[0].id);
  assert.equal(world.wars, before.wars);
  assert.deepEqual(world.peaceOffers, before.peaceOffers);
  assert.deepEqual(world.regionOwnershipOverrides, before.regionOwnershipOverrides);
  assert.equal(world.internationalReputation[actor], 20);
  assert.equal(world.countryStats[actor].indices.internationalReputation, 20);
  assert.equal(world.countryStats[target].stability, before.countryStats[target].stability - 15);
  assert.equal(resourcesOf(world.warResources, target), 69);
  assert.equal(wearinessOf(world.warWeariness, target), 27);
  assert.equal(deterrentOf(world, actor).reserve, 4);
  assert.equal(world.nuclearPolicy.incidents[0].exchange, false);
  assert.equal(commit(world, request), null);
  assert.equal(crisisDays(world, target, date), 90);
  assert.equal(crisisDays(world, actor, addGameDays(date, 90)), 0);
  assert.equal(productionSchedule(world, target).length, 2);
  assert.equal(productionSchedule(world, actor).length, 0);
  assert.match(nuclearContext(world, [target]), /nuclear use/);
  const anotherDay = { ...game, gameDate: addGameDays(date, 91) };
  const willing = commit(world, plan(world, "withdraw", "", "", anotherDay), anotherDay).world;
  assert.equal(plan(willing, "use", target, war.id, anotherDay), null);
  const renewed = { ...willing, wars: [{ ...war, id: "war1-r2", startedDate: anotherDay.gameDate }] };
  assert.equal(plan(renewed, "use", target, "war1-r2", anotherDay), null);
  assert.ok(plan(renewed, "dispatch", target, "war1-r2", anotherDay));
});

test("a disclosed exchange is one incident, consumes both reserves and leaves reconstruction to the player", () => {
  const before = open("United Kingdom"), target = "United Kingdom";
  const request = plan(before, "use", target);
  assert.equal(request.exchange, true);
  const { world } = commit(before, request);
  const reloaded = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  assert.equal(withNuclearPolicy(reloaded, game, scenario), reloaded);
  assert.equal(reloaded.nuclearPolicy.incidents.length, 1);
  assert.equal(deterrentOf(reloaded, actor).reserve, 4);
  assert.equal(deterrentOf(reloaded, target).reserve, 3);
  assert.equal(productionSchedule(reloaded, actor).length, 0);
  assert.equal(productionSchedule(reloaded, target).length, 2);
  assert.equal(deterrentOf(reloaded, actor).pledged, true);
  const changed = changeNuclearNames(reloaded.nuclearPolicy, actor, "Aland");
  assert.equal(changed.incidents[0].from, "Aland");
  assert.equal(deterrentOf({ nuclearPolicy: changed }, "Aland").reserve, 4);
  assert.match(nuclearContext(reloaded, [target]), /nuclear exchange/);
});

test("industry, reserves, readiness and funded repairs survive peace and obey the same construction dates", () => {
  const before = open(), target = "Portugal";
  const damaged = commit(before, plan(before, "use", target)).world;
  const world = priceTrade({ ...damaged, wars: [] });
  const market = w => tradeMarkets(w).get(target);
  const broken = market(world);
  assert.equal(broken.rows.industry.reconstruction, 20);
  assert.ok(broken.effects.gdpGrowth < 0);
  assert.ok(defenceShortages(world).get(target).land > 0);
  const protectedWorld = { ...world, modernDayTrade: { ...world.modernDayTrade,
    reserves: { [target]: { units: { industry: RESERVE_DAY } } } } };
  assert.equal(market(protectedWorld).rows.industry.shortage, 0);
  assert.ok(!defenceShortages(protectedWorld).has(target));
  const jobs = productionSchedule(world, target);
  const next = advanceModernDayFinance({ world, game, fromDate: date, toDate: addGameDays(date, 1) });
  assert.ok(BigInt(next.modernDayFinance.byPolity[target].constructionMinor) > 0n);
  const complete = (input, end) => finishSupplyProjects(input, end, game, t, t);
  const early = complete(world, addGameDays(jobs[0].due, -1)).world;
  assert.equal(market(early).rows.industry.reconstruction, 20);
  const first = complete(early, jobs[0].due).world;
  assert.equal(market(first).rows.industry.reconstruction, 10);
  const last = complete(first, jobs[1].due);
  assert.equal(last.reports.length, 1);
  assert.equal(market(last.world).rows.industry.reconstruction, undefined);
  assert.equal(market(last.world).rows.industry.domestic, market(opening).rows.industry.domestic);
  assert.equal(complete(last.world, jobs[1].due).reports.length, 0);
  assert.equal(priceTrade(last.world).countryStats[target].economy.gdpGrowth, opening.countryStats[target].economy.gdpGrowth);
});

test("restoration is available even after a country has already reached its normal build limit", () => {
  const state = start();
  const world = { ...state, modernDayTrade: { ...state.modernDayTrade, reconstruction: { [actor]: 20 },
    capacity: { [actor]: { industry: 100 } } } };
  const proposal = quoteExpansion(world, actor, date, "industry");
  assert.equal(proposal.preview.rows.industry.reconstruction, 10);
  const request = { type: "expand", sector: "industry", review: proposal.review };
  assert.ok(productionDecision(world, actor, date, request, t));
  assert.equal(productionDecision(state, actor, date, request, t), null);
});

test("neither turn events nor the older front order format can spend a reserve off-screen", async () => {
  const { unconfirmedUse, decodeFrontOrders } = await import("./nativeFrontLedger.js");
  const baseline = start();
  const events = weapon => [{ id: "e", impacts: { strikes: ["Aland~" + weapon + "~~Borduria~1~0"] } }];
  for (const weapon of ["nuclear bomber", "silo missile", "submarine missile"]) {
    const orders = "strike~Aland~" + weapon + "~~1~Borduria~0~1";
    assert.ok(unconfirmedUse(baseline, events(weapon)));
    assert.ok(unconfirmedUse(baseline, [], orders));
    assert.ok(unconfirmedUse(baseline, [], decodeFrontOrders(orders)));
    assert.equal(unconfirmedUse({ nuclearPolicy: null }, events(weapon), orders), false);
  }
  assert.equal(unconfirmedUse(baseline, events("bombing run")), false);
  assert.equal(unconfirmedUse(baseline, events("missile strike")), false);
  assert.equal(unconfirmedUse(baseline, [{ title: "Nuclear crisis" }]), false);
});

test("rebuilding changes inferred independence without replacing an explicit national score", () => {
  const state = start(), target = "Portugal";
  const market = w => tradeMarkets(w).get(target);
  const draft = n => ({ ...state, modernDayTrade: { ...state.modernDayTrade, reconstruction: { [target]: n } } });
  assert.equal(market(draft(0)).independence - market(draft(20)).independence, 6);
  const marked = draft(20);
  const edited = { ...marked, countryStats: { ...marked.countryStats, [target]: { ...marked.countryStats[target],
    indices: { ...marked.countryStats[target].indices, economicIndependence: 88 } } } };
  assert.equal(market(edited).independence, 88);
});

test("campaign bands migrate a three-mark save once and never refill an old incident or a renunciation", () => {
  const full = start();
  const levels = Object.fromEntries(full.nuclearPolicy.members.map(member => [member.country, member.capacity]));
  assert.deepEqual(levels, { China: 4, France: 5, India: 3, Israel: 2, "North Korea": 1,
    Pakistan: 3, Russia: 8, "United Kingdom": 4, "United States": 8 });
  const old = normalizeWorldState({ ...full, nuclearPolicy: {
    members: [{ country: actor, reserve: 2 }, { country: "Russia", reserve: 3 }, { country: "China", reserve: 0 },
      { country: "Israel", reserve: 2, renounced: true }, { country: "United States", reserve: 5 }],
    incidents: [{ from: actor, to: "Portugal", warId: war.id, date, exchange: false }],
  } });
  const upgraded = withNuclearPolicy(old, game, scenario);
  assert.deepEqual(upgraded.nuclearPolicy.members.map(row => [row.country, row.reserve, row.capacity]), [
    [actor, 2, 5], ["Russia", 8, 8], ["China", 0, 4], ["Israel", 0, 2],
  ]);
  assert.equal(landed(upgraded).nuclearPolicy.incidents[0].to, "Portugal");
  assert.equal(deterrentOf(landed(upgraded), actor).reserve, 2);
  assert.equal(withNuclearPolicy(upgraded, game, scenario), upgraded);
});

function landed(world) {
  return withNuclearPolicy(normalizeWorldState(JSON.parse(JSON.stringify(world))), game, scenario);
}

test("a permanent partial cut changes the detailed budget and the daily treasury without touching other services", () => {
  const base = start(), choice = plan(base, "reduce");
  const after = commit(base, choice).world;
  const finance = state => modernDayFinanceView(state, actor, date);
  const a = finance(base), b = finance(after);
  assert.deepEqual(choice.upkeep, [a.allocation.military.nuclear, b.allocation.military.nuclear]);
  assert.ok(BigInt(a.allocation.spending.defence) > BigInt(b.allocation.spending.defence));
  assert.ok(BigInt(a.dailyBalanceMinor) < BigInt(b.dailyBalanceMinor));
  assert.equal(deterrentOf(after, actor).reserve, 4);
  assert.equal(deterrentOf(after, actor).capacity, 5);
  assert.equal(landed(after).nuclearPolicy.members.find(row => row.country === actor).reserve, 4);
  assert.equal(commit(after, choice), null);
  assert.equal(plan(after, "reduce"), null);
  assert.equal(plan(open(), "reduce"), null);
  const tomorrow = { ...game, gameDate: addGameDays(date, 1) };
  assert.ok(plan(after, "reduce", "", "", tomorrow));
  const balance = world => BigInt(advanceModernDayFinance({ world, game, fromDate: date,
    toDate: tomorrow.gameDate }).modernDayFinance.byPolity[actor].flowMinor);
  assert.ok(balance(after) > balance(base));
});

test("a signed restraint treaty blocks that pair across a restart, stays out of war terms and expires at 180 days", () => {
  const base = open(), other = "United Kingdom";
  const request = plan(base, "accord", other, "");
  const signed = commit(base, request);
  const world = landed(signed.world);
  const pact = restraintBetween(world, actor, other);
  assert.ok(pact);
  assert.equal(signed.chats[0].messages[0].speaker, other);
  assert.equal(signed.events[0].warId || "", "");
  assert.equal(relationBetween(world, actor, other).score, (relationBetween(base, actor, other)?.score ?? 0) + 5);
  assert.equal(plan(world, "use", other), null);
  assert.ok(plan(world, "use", "Portugal"));
  assert.equal(commit(world, request), null);
  assert.match(nuclearContext(world, [other]), /mutual nuclear restraint/);
  assert.equal(world.wars[0].status, "active");
  const step = (w, n, days = n) => turnAgreements({ world: w, days, date: addGameDays(date, n), round: 8 }).world;
  const almost = step(world, 179);
  assert.equal(restraintDays(restraintBetween(almost, actor, other)), 1);
  const expired = step(landed(almost), 180, 1);
  assert.equal(restraintBetween(expired, actor, other), undefined);
  assert.equal(expired.internationalReputation[actor], world.internationalReputation[actor] + 2);
  assert.equal(step(expired, 181, 1).internationalReputation[actor], expired.internationalReputation[actor]);
  const broken = breakAgreement(world, { id: pact.id, by: actor, date, round: 6 }).world;
  assert.equal(broken.internationalReputation[actor], world.internationalReputation[actor] - 8);
  assert.equal(restraintBetween(broken, actor, other), undefined);
  assert.ok(!restraintPartners(broken, actor, date).includes(other));
  assert.ok(restraintPartners(broken, actor, addGameDays(date, 180)).includes(other));
  assert.equal(plan(broken, "use", other), null);
  const recalled = commit(broken, plan(broken, "recall")).world;
  assert.ok(plan(recalled, "dispatch", other));
});

test("unarmed governments can obtain a treaty but cannot commit another player or start an incident", () => {
  const base = start(), country = "Portugal", play = { ...game, country };
  assert.ok(restraintPartners(base, country, date).includes(actor));
  assert.ok(!restraintPartners(open(), country, date).includes(actor));
  const request = plan(base, "accord", actor, "", play);
  const pact = commit(base, request, play).world;
  assert.ok(restraintBetween(pact, actor, country));
  assert.equal(plan(pact, "use", actor, war.id, play), null);
  assert.equal(commit(base, request, { ...play, humanCountries: [actor, country] }), null);
  assert.equal(commit({ ...base, wars: [] }, request, play), null);
  assert.equal(commit(open(), request, play), null);
});

test("emergency measures use real markets, respect diplomatic ties and never lift an independent decision", () => {
  const base = open(), target = "Portugal", issue = row => row.from;
  const request = plan(base, "use", target);
  assert.equal(request.controls.length, 3);
  assert.ok(request.controls.every(row => ![actor, target, "United Kingdom"].includes(issue(row))));
  const [partner, manual, subject] = request.controls.map(issue);
  const pact = { id: "partner", parties: [actor, partner], status: "active", type: "trade_economic" };
  const existing = { from: manual, target: actor, sector: "metals", date };
  const changed = { ...base, agreements: [pact], puppets: [{ puppet: subject, overlord: actor, status: "active" }],
    modernDayTrade: { ...base.modernDayTrade, sanctions: [existing] } };
  assert.equal(commit(changed, request), null);
  const next = plan(changed, "use", target);
  assert.equal(next.controls.length, 3);
  assert.ok(next.controls.every(row => ![partner, manual, subject].includes(issue(row))));
  const after = landed(commit(changed, next).world);
  const end = addGameDays(date, 90);
  assert.deepEqual(sanctionsOf(after), [existing, ...next.controls]);
  assert.ok(tradeMarkets(after).get(actor).undelivered > tradeMarkets(changed).get(actor).undelivered);
  assert.equal(expireCrisisControls(after, addGameDays(date, 89)).world, after);
  const alter = previewSanctions(after, next.controls[0].from, actor, "industry", addGameDays(date, 39)).world;
  const settled = settleSupply(alter, addGameDays(date, 93), game, t, t);
  const news = settled.reports.filter(row => row.title === "Emergency sanctions lifted");
  assert.equal(news.length, 1);
  assert.equal(news[0].date, end);
  assert.equal(news[0].playerRelated, true);
  assert.deepEqual(sanctionsOf(settled.world).map(row => row.sector), ["metals", "industry"]);
  assert.equal(settleSupply(settled.world, addGameDays(date, 94), game, t, t).reports.length, 0);
});

test("stock accounting splits a jump at the same sanctions expiry as a continuous campaign", () => {
  const base = open();
  const after = commit(base, plan(base, "use", "Portugal")).world;
  const add = days => addGameDays(date, days);
  const begin = { ...after, modernDayTrade: { ...after.modernDayTrade,
    reserves: { [actor]: { units: { energy: 7 * RESERVE_DAY, industry: RESERVE_DAY }, date: add(87) } } } };
  const pass = (before, left, right) => {
    const next = settleSupply(before, add(right), game, t, t).world;
    return settleReserves(next, before, add(left), add(right), game, t, t).world;
  };
  const jump = pass(begin, 87, 94);
  let split = begin;
  for (let d = 87; d < 94; d++) split = pass(split, d, d + 1);
  assert.equal(sanctionsOf(jump).length, 0);
  assert.deepEqual(jump.modernDayTrade.reserves[actor], split.modernDayTrade.reserves[actor]);
});

test("only affected civilians can receive emergency funding, once, at the reviewed price even after peace", () => {
  const base = open(), country = "Portugal", play = { ...game, country };
  const after = commit(base, plan(base, "use", country)).world;
  const hit = { ...after, wars: [] };
  assert.equal(plan(hit, "relief", "", war.id), null);
  assert.equal(plan(hit, "relief", "", "another-war", play), null);
  const money = (input, value) => {
    const state = { ...input };
    writeModernDayCash(state, country, value, date);
    return state;
  };
  const empty = money(hit, "0"), request = w => plan(w, "relief", "", war.id, play);
  const short = request(empty);
  assert.equal(short.relief.affordable, false);
  assert.equal(commit(empty, { ...short, relief: { ...short.relief, affordable: true } }, play), null);
  const cost = Math.round(hit.countryStats[country].economy.gdp * .05);
  const paid = money(hit, String(cost + 9));
  assert.equal(commit(paid, short, play), null);
  const review = request(paid);
  assert.equal(review.relief.cost, String(cost));
  assert.equal(review.relief.affordable, true);
  const receipt = commit(paid, review, play);
  assert.equal(receipt.chats, undefined);
  const result = landed(receipt.world);
  assert.equal(BigInt(modernDayFinanceView(result, country, date).cashMinor), 9n);
  assert.equal(result.countryStats[country].stability, paid.countryStats[country].stability + 5);
  assert.equal(wearinessOf(result.warWeariness, country), 19);
  assert.equal(result.modernDayTrade.reconstruction[country], 20);
  assert.equal(request(result), null);
  assert.equal(reliefIncident(paid, country, addGameDays(date, 90)), undefined);
  assert.deepEqual(changeNuclearNames(result.nuclearPolicy, country, "Aland").incidents[0].assisted, ["Aland"]);
});

test("a skip across the sanctions deadline keeps the earlier loss of customs receipts on the books", () => {
  const base = open(), dateAt = days => addGameDays(date, days);
  const controls = plan(base, "use", "Portugal").controls;
  const before = priceTrade({ ...base, modernDayTrade: { ...base.modernDayTrade, sanctions: controls } });
  assert.ok(before.modernDayTrade.effects[actor].customsLoss > 0);
  writeModernDayCash(before, actor, "80000000000000", date);
  const lifted = state => priceTrade(expireCrisisControls(state, dateAt(90)).world);
  const post = (state, from, to, end = state) => advanceModernDayFinance({
    world: end, before: state, fromDate: dateAt(from), toDate: dateAt(to), game,
  });
  const cash = world => BigInt(modernDayFinanceView(world, actor, dateAt(98)).cashMinor);
  const jump = post(before, 0, 98, lifted(before));
  const split = post(lifted(post(before, 0, 90)), 90, 98);
  assert.equal(cash(jump), cash(split));
  assert.ok(cash(jump) < cash(post(lifted(before), 0, 98)));
});

test("each service spends its own reserve and its posted share, including after reload", () => {
  const base = start();
  for (const member of base.nuclearPolicy.members) {
    const arsenal = inventory(member);
    assert.equal(Number(total(arsenal.stock)), member.reserve);
    assert.equal(Number(total(arsenal.slots)), member.capacity);
    const bill = modernDayFinanceView(base, member.country, date).allocation.military.nuclear;
    assert.equal(total(arsenalBills(member, bill)), BigInt(bill));
    assert.equal(total(arsenalBills(member, "9007199254740993")), 9007199254740993n);
  }
  assert.equal(availableReserve(deterrentOf(base, "United Kingdom"), "air"), 0);
  assert.equal(availableReserve(deterrentOf(base, actor), "land"), 0);
  assert.equal(plan(base, "reduce", "", "", game, "land"), null);
  const draw = plan(base, "reduce", "", "", game, "air");
  assert.equal(commit(base, { ...draw, service: "sea" }), null);
  const cut = landed(commit(base, draw).world);
  assert.deepEqual(inventory(deterrentOf(cut, actor)).stock, { air: 1, land: 0, sea: 3 });
  assert.equal(availableReserve(deterrentOf(cut, actor), "air"), 1);
  const spent = landed(commit(cut, plan(cut, "disarm")).world);
  assert.ok(arsenalTypes.every(type => availableReserve(deterrentOf(spent, actor), type) === 0));
  const before = open("United Kingdom");
  const after = landed(commit(before, plan(before, "use", "United Kingdom")).world);
  assert.deepEqual(inventory(deterrentOf(after, "United Kingdom")).stock, { air: 0, land: 0, sea: 3 });
  assert.deepEqual(inventory(deterrentOf(after, actor)).stock, { air: 1, land: 0, sea: 3 });
  assert.equal(assignedFlight(after, actor), null);
});

test("standing down is reversible but cannot supply a flight or a response until the service returns", () => {
  const base = start(), tomorrow = { ...game, gameDate: addGameDays(date, 1) };
  const adjust = (world, action, play, service) => plan(world, action, "", "", play, service);
  const quote = adjust(base, "standDown", game, "air");
  assert.ok(BigInt(quote.upkeep[1]) < BigInt(quote.upkeep[0]));
  const paused = landed(commit(base, quote).world);
  assert.equal(deterrentOf(paused, actor).reserve, 5);
  assert.equal(availableReserve(deterrentOf(paused, actor), "air"), 0);
  assert.equal(adjust(paused, "restore", game, "air"), null);
  assert.equal(adjust(paused, "standDown", tomorrow, "air"), null);
  const restored = landed(commit(paused, adjust(paused, "restore", tomorrow, "air"), tomorrow).world);
  assert.equal(availableReserve(deterrentOf(restored, actor), "air"), 2);
  const armed = commit(paused, plan(paused, "withdraw", "", "", tomorrow), tomorrow).world;
  assert.equal(plan(armed, "dispatch", "Portugal", war.id, tomorrow), null);
  const foreign = { ...game, country: "United Kingdom" };
  const ready = open(foreign.country);
  const quiet = commit(ready, adjust(ready, "standDown", foreign, "sea"), foreign).world;
  const impact = plan(quiet, "use", foreign.country);
  assert.equal(impact.exchange, false);
  assert.equal(deterrentOf(commit(quiet, impact).world, foreign.country).reserve, 4);
});

test("the order is private and a completed flight needs its own fresh decision on the following day", () => {
  const base = withdrawn();
  const request = plan(base, "dispatch", "Portugal", war.id, first);
  assert.ok(request);
  assert.equal(nuclearReview(base, first, scenario, request), null);
  assert.equal(nuclearPatch({ world: base, game: first }, request, scenario, t, t), null);
  assert.equal(plan(base, "use", "Portugal"), null);
  const patch = commit(base, request, first);
  assert.deepEqual(Object.keys(patch), ["world"]);
  const pending = landed(patch.world);
  assert.equal(flightStatus(assignedFlight(pending, actor), first), "pending");
  assert.equal(commit(pending, request, first), null);
  assert.equal(plan(pending, "use", "Portugal"), null);
  assert.equal(plan(pending, "dispatch", "Portugal"), null);
  assert.equal(clockInterruption(base, pending, actor), "");
  for (const flew of [false, true]) {
    const after = landed(flown(pending, flew));
    assert.equal(flightStatus(assignedFlight(after, actor), game), flew ? "ready" : "failed");
    assert.equal(clockInterruption(pending, after, actor), clockReasons.flight);
    assert.equal(clockInterruption(pending, after, "Portugal"), "");
    assert.equal(!!plan(after, "use", "Portugal"), flew);
    assert.equal(plan(after, "use", "United Kingdom"), null);
    assert.equal(plan(after, "use", "Portugal", war.id, { ...game, gameDate: addGameDays(date, 1) }), null);
    assert.equal(deterrentOf(after, actor).reserve, 5);
    assert.equal(after.nuclearPolicy.incidents.length, 0);
    const cancelled = commit(after, plan(after, "recall")).world;
    assert.equal(assignedFlight(cancelled, actor), null);
    assert.equal(plan(cancelled, "use", "Portugal"), null);
    assert.ok(plan(cancelled, "dispatch", "Portugal"));
  }
});

test("a new wing order, transfer, ceasefire, lost cover, a switched government or a different war invalidate the flight", () => {
  const base = open(), request = plan(base, "use", "Portugal");
  const alter = fn => ({ ...base, forces: { ...base.forces, wings: base.forces.wings.map(fn).filter(Boolean) } });
  assert.ok(request.flight.balance >= 60);
  for (const state of [
    alter(wing => wing.id === "one" ? null : wing),
    alter(wing => wing.id === "one" ? { ...wing, ready: 0 } : wing),
    alter(wing => wing.id === "one" ? { ...wing, owner: "Portugal" } : wing),
    alter(wing => wing.id === "one" ? wing : { ...wing, mission: null }),
    alter(wing => wing.id === "one" ? wing : { ...wing, strength: 10 }),
    alter(wing => wing.id === "one" ? { ...wing, mission: { ...wing.mission, to: [0,0] } } : wing),
    { ...base, wars: [{ ...war, status: "ceasefire" }] },
    { ...base, wars: [{ ...war, startedDate: date }] },
    { ...base, wars: [{ ...war, id: "another" }] },
    commit(base, plan(base, "accord", "Portugal", "")).world,
    transferCommand({ world: base, game }, { war: true }).world,
  ]) {
    assert.equal(commit(state, request), null);
    assert.equal(plan(state, "use", "Portugal"), null);
  }
  for (const op of [{ op: "rebase", to: [.7,.4] }, { op: "wing", mission: request.flight.order }]) {
    const next = applyForcesOp(base.forces, { ...op, wings: ["one"] }, { player: actor, date, unitTypes: types });
    assert.ok(!next.error);
    assert.equal(assignedFlight({ forces: next.forces }, actor), null);
  }
  const changed = { ...game, playerControl: { revision: 1 } };
  assert.equal(plan(base, "use", "Portugal", war.id, changed), null);
  assert.equal(nuclearPatch({ world: base, game }, request, scenario, t, t, { ...setting, air: false }), null);
});

test("a personal flight only transfers the air force back to the player", () => {
  const base = withdrawn();
  const led = transferCommand({ world: base, game: first }, { war: true }).game;
  const request = plan(base, "dispatch", "Portugal", war.id, led);
  const patch = commit(base, request, led);
  assert.deepEqual(commanderLeads(patch.game), { army: true, navy: true, air: false });
});

test("funded services and resilient markets soften disruption, and the defender's allies can lead the response", () => {
  const before = open(), target = "Portugal";
  const set = (health, works) => ({ ...before, modernDayFinance: { ...before.modernDayFinance,
    policy: { [target]: { health, welfare: health, works } } } });
  const loss = state => plan(state, "use", target).effects.find(row => row.country === target);
  const helped = loss(set(175, 200)), strained = loss(set(50, 25));
  assert.ok(helped.stability[1] > strained.stability[1]);
  assert.ok(helped.weariness[1] < strained.weariness[1]);
  assert.ok(helped.resources[1] > strained.resources[1]);
  assert.equal(helped.reconstruction[1], 10);
  assert.equal(strained.reconstruction[1], 30);
  const partner = "Brazil";
  const protectedWorld = { ...before, agreements: [{ type: "mutual_defense", parties: [partner, target], status: "active" }] };
  assert.ok(plan(protectedWorld, "use", target).controls.some(row => row.from === partner));
});

test("clicking one of two regions under the same air zone binds a single region through return and save", () => {
  const local = [...regions, { id: "coast", name: "Outer Coast", geometry: {
    type: "Polygon", coordinates: [[[3,0],[4,0],[4,1],[3,1],[3,0]]],
  } }];
  const sovereignOf = id => id === "coast" ? "Portugal" : id;
  const theater = { ...setting, atlas: buildAtlas(local), readers: { sovereignOf, controllerOf: sovereignOf } };
  const state = withdrawn();
  const picture = flightPicture(state, first, theater);
  const zone = picture.zones.find(row => row.country === "Portugal");
  assert.equal(picture.region("coast").area, zone.key);
  const request = { action: "dispatch", target: "Portugal", warId: war.id, area: zone.key, wingId: "one", region: "coast" };
  const send = nuclearReview(state, first, scenario, request, picture);
  assert.ok(send);
  assert.equal(send.flight.nameOfArea, "Outer Coast");
  assert.notDeepEqual(send.flight.to, zone.at);
  for (const region of ["", "water", actor, war.sideB[0]]) {
    assert.equal(nuclearReview(state, first, scenario, { ...request, region }, picture), null);
  }
  const submit = (world, game, choice, map = theater) => nuclearPatch({ world, game }, choice, scenario, t, t, map, confirmPersonalUse(choice));
  assert.equal(submit(state, first, { ...send, region: "Portugal" }), null);
  const other = { ...theater, readers: { sovereignOf, controllerOf: id => id === "coast" ? actor : id } };
  assert.equal(submit(state, first, send, other), null);
  const arrived = landed(flown(submit(state, first, send).world));
  assert.equal(assignedFlight(arrived, actor).mission.clearance.region, "coast");
  const returned = flightPicture(arrived, game, theater);
  const use = nuclearReview(arrived, game, scenario, { ...request, action: "use" }, returned);
  assert.ok(use);
  assert.equal(nuclearReview(arrived, game, scenario, { ...request, action: "use", region: "Portugal" }, returned), null);
  assert.equal(submit(arrived, game, use, other), null);
  const confirmed = submit(arrived, game, use);
  assert.deepEqual(confirmed.events[0].places, [{ kind: "region", name: "Outer Coast", regionId: "coast" }]);
  assert.equal(landed(confirmed.world).nuclearPolicy.incidents[0].region, "coast");
  assert.match(confirmed.events[0].description, /Outer Coast/);
  assert.match(confirmed.events[0].description, /Damaged industrial capacity 0% → 20%/);
  assert.doesNotMatch(confirmed.events[0].description, /clearance|cover-1|bomber/);
  assert.equal(confirmed.world.nuclearPolicy.incidents.length, 1);
});

test("emergency sanctions also end with their own war, including uniquely identified old incidents", () => {
  const base = open(), request = plan(base, "use", "Portugal");
  const draft = landed(commit(base, request).world);
  const lifted = { ...draft, wars: [{ ...war, status: "ended", endedDate: date }] };
  assert.ok(sanctionsOf(draft).every(r => r.warId === war.id));
  assert.equal(sanctionsOf(lifted).length, 0);
  const old = { ...lifted, modernDayTrade: { ...draft.modernDayTrade,
    sanctions: request.controls.map(r => ({ ...r, warId: undefined, opponent: undefined })) } };
  assert.deepEqual(sanctionsOf(old), []);
  assert.equal(sanctionsOf({ ...old, nuclearPolicy: {} }).length, 3);
  assert.equal(sanctionsOf({ ...draft, wars: [{ ...war, status: "ceasefire" }] }).length, 3);
});
