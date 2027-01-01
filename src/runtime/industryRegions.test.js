/*! Open Historia — construction sites, occupation and national accounts. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { addGameDays } from "./gameDates.js";
import { answerPeaceProposal } from "../Game/AI/warAndPeace.js";
import { diplomacyPatch } from "../Game/AI/diplomacyReports.js";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { capacityOf, plantWork } from "./factoryLine.js";
import { allFactoryAreas, availableSlots, factoryArea, factoryAreas, manufacturingShare, plantCount, plantKinds, startingPlants } from "./factoryAtlas.js";
import { factoryRegions, occupationRate } from "./factoryRegions.js";
import { industryProduct } from "./industryProduct.js";
import { postedIndustry } from "./industry.js";
import { constructionAt, factoryReport, industryDecision, productionOrder } from "./industryOrders.js";
import { nameKey } from "./forces/parties.js";
import { refreshFactoryControl } from "./forces/factoryControl.js";
import { openFactories, productionResult } from "./forces/production.js";
import { forecastProduction, industryDesk, industryInputs } from "./industryForecast.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Portugal" };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const player = game.country;
const enemy = "Spain";
const area = factoryAreas(player).find(row => row.coast && row.civil && row.docks);
const inland = factoryAreas(player).find(row => !row.coast);
const day = n => addGameDays(game.gameDate, n);
const copy = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const access = { enabled: true, air: true, port: true };
const t = s => s;
const proposal = (region, kind = "civil", count = 1) => ({ op: "build", kind, count, region });
const order = (w, region, kind, count) => productionOrder(w, player, day(0), proposal(region, kind, count), access);
const capture = (w, lawful = false) => ({ ...w,
  regionOwnershipOverrides: { ...w.regionOwnershipOverrides, [area.id]: enemy },
  regionSovereigntyOverrides: lawful ? {} : { [area.id]: player },
});
const release = w => ({ ...w, regionOwnershipOverrides: seed.regionOwnershipOverrides, regionSovereigntyOverrides: {} });
const output = (w, country = player) => industryProduct(w, country);
const gdp = (w, country = player) => w.countryStats[country].economy.gdp;
const settle = (before, world, start = 0, days = 1) => settleSupplyPeriod({
  before, world, fromDate: day(start), toDate: day(start + days), game: { ...game, gameDate: day(start) },
}, t, t).world;
const capacity = (w, owner = player) => capacityOf(industryDesk(w, owner, day(0)).site);
const work = (w, start, days) => forecastProduction(industryDesk(w, player, day(start)), days);

test("each opening plant has one home, every dockyard has water, and opening GDP already includes their output", () => {
  const regions = [...allFactoryAreas()];
  assert.equal(regions.length, 3662);
  assert.equal(new Set(regions.map(r => r.id)).size, regions.length);
  assert.equal(factoryRegions(origin).nations.size, 202);
  for (const country of Object.keys(origin.countryStats)) {
    const rows = factoryAreas(country);
    for (const row of rows) {
      assert.equal(seed.regionOwnershipOverrides[row.id], country);
      assert.ok(availableSlots(row) >= 1);
      assert.ok(row.coast || !row.docks);
    }
    const base = startingPlants(country);
    for (const kind of plantKinds) assert.equal(rows.reduce((n, row) => n + row[kind], 0), base[kind]);
    const expected = Math.round(gdp(origin, country) * manufacturingShare(country).value);
    assert.ok(Math.abs(output(origin, country).value - expected) <= 1, country);
  }
  assert.equal(startingPlants("Belarus").docks, 0);
  assert.equal(factoryArea("__proto__"), undefined);
  const closed = settle(origin, origin);
  for (const country of Object.keys(origin.countryStats)) assert.equal(gdp(closed, country), gdp(origin, country), country);
});

test("construction reserves shared slots, requires a real coast and revalidates the map at confirmation", () => {
  const slots = availableSlots(area);
  const plan = order(origin, area.id, "docks", slots - 1);
  assert.equal(plan.location.id, area.id);
  const once = copy(plan.world);
  assert.equal(availableSlots(factoryRegions(once).areas.get(area.id)), 1);
  const full = order(once, area.id, "military").world;
  assert.equal(order(full, area.id), null);
  const cancel = productionOrder(full, player, day(0), { op: "cancel", group: "civil", at: 0 }, access);
  assert.ok(order(cancel.world, area.id));
  for (const id of ["", "invalid", "__proto__", [area.id], null, factoryAreas(enemy)[0].id, inland.id]) {
    assert.equal(order(origin, id, "docks"), null);
  }
  assert.equal(industryDecision(capture(origin), player, day(0), { sector: proposal(area.id, "docks", slots - 1),
    review: plan.review }, access, t, t), null);
  assert.equal(order(capture(origin), area.id), null);
  assert.equal(productionOrder(capture(origin), enemy, day(0), proposal(area.id), access), null);
  assert.ok(productionOrder(capture(origin, true), enemy, day(0), proposal(area.id), access));
});

test("losing a site freezes the exact paid work, returning opens it once and the new plant stays on the map", () => {
  const started = order(origin, area.id, "civil").world;
  const partial = postedIndustry(started, [work(started, 0, 7).site]);
  const captured = copy(capture(partial));
  const pending = captured.modernDayTrade.industry[player].builds[0];
  const idle = work(captured, 7, 45);
  assert.equal(idle.total, 0n);
  assert.deepEqual(idle.site.state.builds[0], pending);
  const back = release(captured);
  const active = work(back, 52, 65);
  assert.equal(active.lines[0].total, plantWork("civil"));
  assert.equal(active.lines[0].finish, 16);
  const made = copy(postedIndustry(back, [active.site]));
  assert.equal(made.modernDayTrade.industry[player].locations[area.id].civil, 1);
  assert.equal(capacity(made).civil, capacity(origin).civil + 1);
  assert.equal(capacity(capture(made)).civil, capacity(origin).civil - area.civil);
  assert.equal(capacity(capture(made, true), enemy).civil, capacity(origin, enemy).civil + area.civil + 1);
  assert.equal(output(made).value - output(origin).value, output(origin).expansion(area, "civil"));
});

test("occupation, liberation and cession move production and GDP without a repeating levy", () => {
  const change = output(origin).area(area);
  const occupied = settle(origin, capture(origin));
  assert.equal(capacity(occupied).civil, capacity(origin).civil - area.civil);
  assert.equal(capacity(occupied, enemy).civil, capacity(origin, enemy).civil + area.civil * occupationRate);
  assert.ok(Math.abs(gdp(origin) - gdp(occupied) - change) <= 1);
  assert.ok(Math.abs(gdp(occupied, enemy) - gdp(origin, enemy) - change * occupationRate) <= 2);
  assert.ok(Math.abs(output(occupied).lost - change) <= 1);
  const still = settle(occupied, copy(occupied), 1, 21);
  assert.equal(gdp(still), gdp(occupied));
  const recovered = settle(still, release(still), 22);
  for (const country of [player, enemy]) {
    assert.ok(Math.abs(gdp(recovered, country) - gdp(origin, country)) <= 1);
    assert.deepEqual(capacity(recovered, country), capacity(origin, country));
  }
  const treaty = settle(occupied, capture(occupied, true), 1);
  assert.equal(gdp(treaty), gdp(occupied));
  assert.ok(Math.abs(gdp(treaty, enemy) - gdp(origin, enemy) - change) <= 2);
  assert.equal(capacity(treaty, enemy).civil, capacity(origin, enemy).civil + area.civil);
  assert.equal(output(treaty, enemy).occupied, 0);
});

test("shared control is fractional until a handover, and a group holding the site blocks a new project", () => {
  const split = { ...origin, forces: { ...origin.forces, shares: { [area.id]: { [player]: .75, [enemy]: .25 } },
    bases: { [area.id]: player } } };
  assert.equal(capacity(split).civil, capacity(origin).civil - area.civil / 4);
  assert.equal(capacity(split, enemy).civil, capacity(origin, enemy).civil + area.civil * occupationRate / 4);
  assert.equal(order(split, area.id), null);
  const handed = capture(split, true);
  assert.equal(capacity(handed, enemy).civil, capacity(origin, enemy).civil + area.civil);
  assert.equal(order({ ...origin, groupAreas: { [area.id]: "Movement" } }, area.id), null);
});

test("a completed plant increases the current edited GDP, with equal principal and correct per capita output", () => {
  const edited = copy(origin);
  const sheet = edited.countryStats[player];
  sheet.economy.gdp = Math.round(sheet.economy.gdp * .6);
  // Fund the programme in cash so incremental borrowing and interest
  // cannot obscure a spurious write to principal at commissioning.
  writeModernDayCash(edited, player, "4000000000000", day(0));
  const before = order(edited, area.id).world;
  const estimate = output(edited).expansion(area, "civil");
  const baseline = output(origin).expansion(area, "civil");
  assert.ok(baseline > 0 && baseline <= order(origin, area.id).cost / 100);
  assert.ok(output(origin).expansion(area, "military") < baseline);
  assert.ok(estimate < baseline);
  // Compare cash at opening, before the next day's extra tax receipts.
  const finish = work(before, 0, 40).lines[0].finish;
  assert.ok(finish > 0);
  const completed = work(before, 0, finish);
  const built = settle(before, postedIndustry(before, [completed.site]), 0, finish);
  const plain = settle(edited, edited, 0, finish);
  assert.ok(Math.abs(gdp(built) - gdp(edited) - estimate) <= 1);
  const record = built.countryStats[player];
  assert.equal(record.economy.gdpPerCapita, Math.round(record.economy.gdp / record.population.total * 100) / 100);
  const view = w => modernDayFinanceView(w, player, day(finish));
  assert.equal(view(built).debtMinor, view(plain).debtMinor);
  assert.equal(BigInt(view(plain).cashMinor) - BigInt(view(built).cashMinor), completed.total);
  assert.ok(BigInt(view(built).revenueMinor) > BigInt(view(plain).revenueMinor));
  const reset = copy(built);
  reset.countryStats[player].economy.gdp = 1234567890;
  assert.equal(gdp(settle(reset, reset, finish)), 1234567890);
});

test("unlocated legacy plants are placed once, and a custom map or territorial valuation retains its own rules", () => {
  const legacy = { ...origin, modernDayTrade: { version: 1, industry: { [player]: {
    civil: 6, military: 3, docks: 1, builds: [{ kind: "military", work: 3000 }] } } } };
  const old = JSON.stringify(legacy);
  const a = industryDesk(legacy, player, day(0)).site;
  const b = industryDesk(copy(postedIndustry(legacy, [a])), player, day(0)).site;
  assert.deepEqual(a.state, b.state);
  assert.equal(Object.values(b.state.locations).reduce((n, r) => n + plantCount(r), 0), 10);
  assert.ok(factoryArea(b.state.builds[0].region));
  assert.equal(JSON.stringify(legacy), old);
  assert.equal(factoryRegions({ ...origin, customRegions: { one: {} } }), null);
  assert.equal(factoryRegions({ ...origin, regionOwnershipOverrides: { [area.id]: player } }), null);
  const covered = copy(origin);
  covered.countryStats[player].territorialComponents = [];
  assert.equal(output(covered), null);
  assert.equal(gdp(settle(covered, capture(covered))), gdp(covered));
});

test("losing a manufacturing hub has more weight at talks than losing an empty region", async () => {
  const { peaceOutlook } = await import("./peaceOutlook.js");
  const war = { id: "coast", sideA: [player], sideB: [enemy] };
  const sites = factoryAreas(player);
  const evaluate = row => peaceOutlook({
    ...origin, wars: [war], regionOwnershipOverrides: { ...origin.regionOwnershipOverrides, [row.id]: enemy },
    regionSovereigntyOverrides: { [row.id]: player },
  }, war, player, { lost: 1 / sites.length, taken: 0 }, day(0));
  const hub = evaluate(area), empty = evaluate(sites.find(row => !plantCount(row)));
  assert.equal(empty.industryLost, 0);
  assert.ok(hub.industryLost > hub.lost);
  assert.ok(hub.respite > empty.respite);
  assert.ok(hub.margin({ territory: "restored" }) > empty.margin({ territory: "restored" }));
});

test("the morning shift follows changing control, including commissioned sites and an absent founder", () => {
  const planned = order(origin, area.id).world;
  const built = postedIndustry(planned, [work(planned, 0, 36).site]);
  const again = order(built, area.id, "military").world;
  const inputs = industryInputs(again, game, [player], true, true);
  const regions = [...allFactoryAreas()];
  const indexOf = new Map(regions.map(({ id }, index) => [id, index]));
  const region = indexOf.get(area.id);
  const atlas = { regions, indexOf };
  const make = sites => {
    const factories = openFactories(sites);
    let at = 0;
    const shift = (owner, shares, title = player) => {
      const current = i => i === region ? owner : regions[i].home;
      const run = { factories, atlas, day: at++, dateOf: day, relations: { atWar: () => true },
        holders: { holder: current, sovereign: i => i === region ? title : regions[i].home },
        ground: { regions: () => shares ? [region] : [], presentIn: () => shares } };
      refreshFactoryControl(run, new Map());
    };
    return { shift, factories };
  };
  const subset = inputs.filter(({ owner }) => owner === enemy || owner === player);
  const { shift, factories } = make(subset);
  const us = factories.get(nameKey(player)), them = factories.get(nameKey(enemy));
  const initial = capacityOf(us);
  const output = us.product;
  shift(player);
  assert.deepEqual(capacityOf(us), initial);
  assert.ok(Math.abs(us.product - output) < 1);
  shift(enemy);
  assert.deepEqual(capacityOf(us), capacity(capture(again)));
  assert.deepEqual(capacityOf(them), capacity(capture(again), enemy));
  assert.ok(us.access.closed.includes(area.id));
  const paid = us.state.builds[0].work;
  const otherTheatre = make(subset.filter(r => r.owner === enemy));
  otherTheatre.shift(enemy);
  const lone = otherTheatre.factories.get(nameKey(enemy));
  assert.deepEqual(capacityOf(lone), capacityOf(them));
  assert.ok(Math.abs(lone.product - them.product) < 1);
  shift(player, [{ owner: player, share: .75 }, { owner: enemy, share: .25 }]);
  assert.ok(us.access.closed.includes(area.id));
  assert.equal(capacityOf(us).civil, initial.civil - (area.civil + 1) * .25);
  shift(player);
  assert.deepEqual(capacityOf(us), initial);
  assert.ok(Math.abs(us.product - output) < 1);
  assert.equal(us.state.builds[0].work, paid);
  assert.deepEqual(us.access.closed, []);
  const rows = productionResult(factories, day(4)).production;
  const record = rows.find(row => row.owner === player);
  assert.equal(record.productionThrough, day(4));
  assert.deepEqual(record.productionDates.map(row => row[0]), [day(0), day(1), day(2), day(3)]);
  const full = copy(again);
  const stock = full.modernDayTrade.industry[player];
  stock.civil = stock.locations[area.id].civil = availableSlots(area);
  const overbooked = make(industryInputs(full, game, [player], true, true).filter(r => r.owner === player));
  overbooked.shift(player);
  assert.ok(overbooked.factories.get(nameKey(player)).access.closed.includes(area.id));
  assert.equal(work(full, 0, 7).total, 0n);
});

test("the private order and delivery identify the actual site, including a later rename", () => {
  const draft = order(origin, area.id, "civil");
  const catalog = [{ id: area.id, name: "First Port" }];
  const issued = industryDecision(origin, player, day(0), { sector: proposal(area.id, "civil", 1),
    review: draft.review }, access, t, t, catalog);
  assert.match(issued.description, /First Port/);
  const made = copy(postedIndustry(issued.world, [work(issued.world, 0, 60).site]));
  const renamed = { ...made, regionRenames: { [area.id]: "New Port" } };
  const report = factoryReport(renamed, game, day(0), day(60), t, t, catalog);
  assert.match(report.description, /New Port × 1/);
  assert.deepEqual(report.audience, [player]);
  assert.ok(!factoryReport(made, game, day(0), day(60), t, t).description.includes(area.id));
});

test("successive patches on one turn keep all orders and recheck a border on confirmation", () => {
  const turn = copy(origin);
  const first = order(turn, area.id, "military");
  Object.assign(turn, first.world);
  const second = order(turn, area.id, "civil");
  Object.assign(turn, second.world);
  const saved = factoryRegions(turn);
  assert.equal(saved, factoryRegions(turn));
  assert.equal(saved.areas.get(area.id).reserved, 2);
  assert.deepEqual(turn.modernDayTrade.industry[player].builds.map(q => q.kind), ["military", "civil"]);
  const draft = order(turn, area.id, "docks");
  turn.regionOwnershipOverrides[area.id] = enemy;
  (turn.regionSovereigntyOverrides ??= {})[area.id] = player;
  assert.equal(industryDecision(turn, player, day(0), { sector: proposal(area.id, "docks", 1),
    review: draft.review }, access, t, t), null);
  assert.equal(factoryRegions(turn).areas.get(area.id).secure, false);
  assert.equal(turn.modernDayTrade.industry[player].builds.length, 2);
});

test("a signed peace resolves factory ownership and paid work through the next fiscal day and reload", () => {
  const regions = Object.entries(seed.regionOwnershipOverrides).map(([id, bakedOwner]) => ({ id, name: id, bakedOwner }));
  const war = { id: "peace", sideA: [player], sideB: [enemy], status: "active", startedDate: day(0) };
  const ordered = order(origin, area.id).world;
  const partial = postedIndustry(ordered, [work(ordered, 0, 3).site]);
  const working = settle(ordered, partial, 0, 3);
  const occupied = settle(working, { ...capture(working), wars: [war] }, 3);
  const pending = occupied.modernDayTrade.industry[player].builds[0];
  const now = { ...game, gameDate: day(4), round: 8 };
  for (const territory of ["as held", "restored"]) {
    const terms = { territory, puppet: { subject: player, overlord: enemy, kind: "satellite" } };
    const world = { ...occupied, peaceOffers: [{ from: player, to: enemy, terms, id: "p", warId: war.id,
      status: "open", round: 8, source: "player" }] };
    const result = answerPeaceProposal(world, { from: enemy, to: player, players: [player], regions, date: day(4),
      round: 8, verdict: { verdict: "accept" }, reply: "We accept the offer as written." });
    assert.equal(result.outcome, "peace");
    const patch = diplomacyPatch({ game: now, world, events: [] }, result.world, "default", t, t, regions);
    const signed = copy(patch.world);
    assert.equal(signed.wars[0].status, "ended");
    assert.equal(signed.peaceOffers[0].status, "accepted");
    assert.equal(signed.peaceTreaties.at(-1).terms.territory, territory);
    assert.ok(signed.puppets.some(p => p.status === "active" && p.kind === "satellite"));
    const next = settle(signed, signed, 4);
    const ceded = territory === "as held";
    const site = factoryRegions(next).areas.get(area.id);
    assert.equal(site.owner, ceded ? enemy : player);
    assert.equal(site.title, site.owner);
    assert.equal(site.secure, true);
    assert.equal(output(next, enemy).occupied, 0);
    assert.equal(capacity(next, enemy).civil, capacity(origin, enemy).civil + (ceded ? area.civil : 0));
    assert.equal(capacity(next).civil, capacity(origin).civil - (ceded ? area.civil : 0));
    const shift = work(next, 5, 1);
    if (ceded) {
      assert.equal(shift.total, 0n);
      assert.deepEqual(shift.site.state.builds[0], pending);
      assert.ok(gdp(next, enemy) > gdp(occupied, enemy));
    } else {
      assert.ok(shift.total > 0n);
      assert.ok(gdp(next) > gdp(occupied));
      assert.ok(gdp(next, enemy) < gdp(occupied, enemy));
    }
  }
});

test("map placement counts every occupied or reserved slot and fills only the remaining places", () => {
  const site = { id: "p", slots: 12, civil: 1, military: 1, docks: 2, reserved: 1, coast: true, secure: true };
  const make = (fill, queued = 1, row = site, options = {}) => constructionAt(row, "civil", { queued, fill, control: true, port: true, ...options });
  assert.equal(make(false).used, 5);
  assert.deepEqual(make(false).order, proposal(site.id));
  assert.deepEqual(make(true).order, proposal(site.id, "civil", 7));
  // Other regions cannot exhaust this region's queue.
  assert.equal(make(true, 18).order.count, 7);
  assert.equal(make(true, 200).order.count, 7);
  assert.equal(make(true, 0, { ...site, secure: false }).order, null);
  assert.equal(make(true, 0, site, { control: false }).order, null);
  assert.equal(make(true, 0, { ...site, slots: 5 }).order, null);
  assert.equal(constructionAt({ ...site, coast: false }, "docks", { control: true, port: true }).order, null);
  assert.equal(constructionAt(site, "docks", { control: true, port: false }).order, null);
});

test("a map click uses the regular construction ledger, including a capture before confirmation", () => {
  const begin = order(origin, area.id, "military").world;
  const { order: sector } = constructionAt(factoryRegions(begin).areas.get(area.id), "civil",
    { queued: 1, fill: true, control: true, port: true });
  const inc = productionOrder(begin, player, day(0), sector, access);
  assert.ok(inc);
  const issue = world => industryDecision(world, player, day(0), { sector, review: inc.review }, access, s => s, s => s, []);
  const after = copy(issue(begin).world);
  assert.equal(availableSlots(factoryRegions(after).areas.get(area.id)), 0);
  assert.equal(issue(after), null);
  assert.equal(issue(capture(begin)), null);
  assert.equal(after.modernDayTrade.industry[player].builds.length, availableSlots(area));
});
