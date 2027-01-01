/*! Open Historia — the builder pays, the host operates. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { industrialPlaces, siteCountries, siteResults, statusOf } from "../Game/GameUI/industryPlaces.js";
import { addGameDays } from "./gameDates.js";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { renamedGovernment } from "./modernDayNames.js";
import { allFactoryAreas, availableSlots, factoryAreas, plantWeights } from "./factoryAtlas.js";
import { plantWork, capacityOf } from "./factoryLine.js";
import { factoryRegions } from "./factoryRegions.js";
import { constructionHosts, projectSite } from "./factoryMandates.js";
import { constructionAt, factoryReport, industryDecision, productionOrder } from "./industryOrders.js";
import { forecastProduction, industryDesk, industryInputs } from "./industryForecast.js";
import { postedIndustry, productionBill } from "./industry.js";
import { industryProduct } from "./industryProduct.js";
import { intervalWorld } from "./supplyCalendar.js";
import { nameKey } from "./forces/parties.js";
import { deliverStores, openFactories, productionResult } from "./forces/production.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Spain", host = "Portugal", other = "France";
const game = { ...read("game"), country: owner };
const day = n => addGameDays(game.gameDate, n);
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const tie = { id: "p1", puppet: host, overlord: owner, kind: "satellite", loyalty: 65, secrecy: "open", knownTo: [],
  status: "active", startedDate: day(0) };
const access = { enabled: true, air: true, navy: true, port: true, hostPorts: [host] };
const linked = { ...origin, puppets: [tie] };
const copy = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const release = w => ({ ...w, puppets: [{ ...tie, status: "released", endedDate: day(1) }] });
const coastal = factoryAreas(host).find(a => a.coast && availableSlots(a) >= 3);
const inland = factoryAreas(host).find(a => !a.coast);
const home = factoryAreas(owner).find(a => availableSlots(a));
const ask = (area = coastal, kind = "civil", count = 1) => ({ op: "build", kind, count, region: area.id });
const order = (w, proposal = ask(), payer = owner, rights = access) => productionOrder(w, payer, day(0), proposal, rights);
const desk = (w, country = owner, from = 0) => industryDesk(w, country, day(from), access);
const plan = (w, days, from) => forecastProduction(desk(w, owner, from), days);
const book = w => factoryRegions(w);
const at = (w, area = coastal) => book(w).areas.get(area.id);
const ledger = (w, country = owner) => w.modernDayTrade.industry[country];
const t = s => s;
const title = [{ id: coastal.id, name: "Port" }];

test("only the satellite's current government can be given a plant, by an explicit regional order", () => {
  const saved = copy(linked);
  assert.deepEqual(constructionHosts(book(saved), owner), [host]);
  assert.ok(order(saved));
  assert.equal(order(origin), null);
  assert.equal(order(saved, ask(), other), null);
  assert.equal(order(saved, { ...ask(), host: other }), null);
  assert.equal(order(saved, { ...ask(home), host }), null);
  assert.equal(order(saved, { ...ask(), host, region: undefined }), null);
  assert.equal(order(saved, { ...ask(), region: undefined }).location.title, owner);
  for (const kind of ["client", "protectorate", "unknown"]) assert.equal(order({ ...saved, puppets: [{ ...tie, kind }] }), null);
  for (const status of ["released", "revolted", "annexed"]) assert.equal(order({ ...saved, puppets: [{ ...tie, status }] }), null);
  assert.equal(order({ ...saved, puppets: [tie, { ...tie, overlord: other }] }), null);
  assert.equal(order({ ...saved, puppets: [], intelligence: { puppets: [tie] } }), null);
  assert.equal(order({ ...saved, wars: [{ status: "active", sideA: [owner], sideB: [host] }] }), null);
  assert.equal(order({ ...saved, polityOverrides: { [host]: { status: "dissolved" } } }), null);
  assert.equal(order({ ...saved, groupAreas: { [coastal.id]: "Movement" } }), null);
  assert.equal(order({ ...saved, forces: { ...saved.forces, shares: { [coastal.id]: { [host]: .6, [owner]: .4 } },
    bases: { [coastal.id]: host } } }), null);
  assert.equal(order(saved, ask(inland, "docks")), null);
  assert.equal(order(saved, ask(coastal, "docks"), owner, { ...access, hostPorts: [] }), null);
  assert.equal(order(saved, ask(coastal, "docks"), owner, { ...access, navy: false }), null);
  assert.ok(order(saved, ask(coastal, "docks"), owner, { ...access, port: false }));
});

test("the two queues compete for the same slots and the preview cannot outlive a change of government", () => {
  const saved = copy(linked);
  const local = order(saved, ask(coastal, "military"), host).world;
  const region = at(local);
  const { order: fill } = constructionAt(region, "civil", { control: true, port: true, fill: true });
  assert.equal(fill.count, availableSlots(coastal) - 1);
  const draft = order(local, fill);
  const reserved = copy(draft.world);
  assert.equal(at(reserved).reserved, fill.count + 1);
  assert.equal(order(reserved), null);
  assert.equal(order(reserved, ask(), host), null);
  const cancel = { op: "cancel", group: "civil", at: 0 };
  assert.ok(order(order(reserved, cancel).world, ask(), host));
  const later = order(local, ask(), host).world;
  assert.equal(industryDecision(later, owner, day(0), { sector: fill, review: draft.review }, access, t, t, title), null);
  local.puppets[0].status = "released";
  assert.equal(industryDecision(local, owner, day(0), { sector: fill, review: draft.review }, access, t, t, title), null);
});

test("a halt keeps paid work, an independent host recovers slots and a new sovereign never gets a free order", () => {
  const scheduled = order(linked).world;
  const midway = copy(postedIndustry(scheduled, [plan(scheduled, 2).site]));
  const [job] = ledger(midway).builds;
  assert.equal(job.host, host);
  assert.ok(job.work > 0);
  const taken = { ...midway, regionOwnershipOverrides: { ...midway.regionOwnershipOverrides, [coastal.id]: other },
    regionSovereigntyOverrides: { [coastal.id]: host } };
  const lost = { ...taken, regionSovereigntyOverrides: {} };
  const transferred = { ...lost, puppets: [tie, { ...tie, id: "p2", puppet: other }] };
  for (const next of [release(midway), taken, lost, transferred]) {
    const forecast = plan(next, 20, 2);
    assert.deepEqual(forecast.site.state.builds, [job]);
    assert.ok(forecast.site.access.closed.includes(projectSite(job)));
    assert.equal(forecast.total, 0n);
    assert.equal(at(next).reserved, next === taken ? 1 : 0);
    assert.ok(order(next, { op: "cancel", group: "civil", at: 0 }));
  }
  assert.ok(plan(midway, 1, 2).site.state.builds[0].work > job.work);
  const rename = renamedGovernment(midway, host, "New name");
  assert.equal(ledger(rename).builds[0].host, "New name");
  assert.equal(ledger(midway).builds[0].host, host);
});

test("a sponsor pays alone, each kind of plant is operated by the host, even after independence", () => {
  for (const kind of ["civil", "military", "docks"]) {
    const sector = ask(coastal, kind);
    const draft = order(linked, sector);
    const issue = industryDecision(linked, owner, day(0), { sector, review: draft.review }, access, t, t, title);
    assert.ok(issue.description.includes(host + " · Port"));
    const w = issue.world;
    const run = plan(w, 200);
    assert.equal(run.site.state.builds.length, 0);
    const end = copy(postedIndustry(w, [run.site]));
    const separate = release(end);
    assert.equal(Number(productionBill(end.modernDayTrade, owner, day(0), day(200))), draft.cost);
    assert.equal(productionBill(end.modernDayTrade, host, day(0), day(200)), 0n);
    assert.equal(ledger(end, host).locations[coastal.id][kind], 1);
    assert.equal(ledger(end)[kind], 0);
    assert.equal(at(end)[kind], coastal[kind] + 1);
    assert.equal(at(end).reserved, 0);
    for (const state of [end, separate]) {
      assert.deepEqual(capacityOf(desk(state).site), capacityOf(desk(origin).site));
      assert.equal(capacityOf(desk(state, host).site)[kind], capacityOf(desk(origin, host).site)[kind] + 1);
      const change = country => industryProduct(state, country).value - industryProduct(origin, country).value;
      assert.equal(change(owner), 0);
      assert.ok(Math.abs(change(host) - coastal.unit * plantWeights[kind]) <= 1);
    }
    const report = factoryReport(end, game, day(0), day(200), t, t, title);
    assert.ok(report.description.includes(host + " · Port"));
    assert.deepEqual(report.audience, [owner]);
    const renamed = renamedGovernment(end, host, "New name");
    assert.equal(ledger(renamed).bills.at(-1).recipients[0], "New name");
  }
});

const regions = [...allFactoryAreas()];
const indexOf = new Map(regions.map(({ id }, index) => [id, index]));
const atlas = { regions, indexOf };
const region = indexOf.get(coastal.id);
const pair = w => industryInputs(w, game, [owner], true, false).filter(site => site.owner === owner || site.owner === host);
function simulate(inputs, controllers, start = 0) {
  const factories = openFactories(inputs, start);
  let date = start;
  for (const holder of controllers) {
    const split = Array.isArray(holder);
    const home = i => regions[i].home;
    const current = i => i === region && !split ? holder : home(i);
    deliverStores({ factories, atlas, day: date++, dateOf: day, troops: [], callups: [], hangars: [], yards: [],
      relations: { atWar: () => false }, holders: { holder: current, sovereign: home },
      ground: { regions: () => split ? [region] : [], presentIn: () => holder } });
  }
  return productionResult(factories, day(date)).production;
}

test("production hands over at close in either processing order, even while the recipient is building", () => {
  const placing = order(order(linked).world, ask(coastal, "military"), host).world;
  const inputs = pair(placing);
  const local = inputs.find(r => r.owner === host);
  const homeJob = local.state.builds[0];
  const remoteJob = inputs.find(r => r.owner === owner).state.builds[0];
  remoteJob.work = plantWork("civil") - 1;
  homeJob.work = plantWork("military") - 1;
  const result = simulate(inputs, [host]);
  const reversed = simulate([...inputs].reverse(), [host]);
  const end = postedIndustry(placing, result);
  assert.deepEqual(end, postedIndustry(placing, reversed));
  assert.equal(ledger(end, host).locations[coastal.id].civil, 1);
  assert.equal(ledger(end, host).locations[coastal.id].military, 1);
  assert.deepEqual(ledger(end, host).bills.at(-1).completed, ["military"]);
  assert.deepEqual(ledger(end).bills.at(-1).completed, ["civil"]);
  assert.equal(ledger(end, host).productionDates.length, 2);
  assert.equal(ledger(end, host).productionDates.at(-1)[0], day(1));
  assert.equal(ledger(end, host).productionDates.at(-1)[1], Math.round(industryProduct(end, host).value));
  assert.equal(homeJob.work, plantWork("military") - 1);
  assert.equal(remoteJob.work, plantWork("civil") - 1);
  assert.equal(at(end).reserved, 0);
  assert.equal(ledger(end).locations, undefined);
});

test("interrupted construction waits for physical and legal control and for a present recipient", () => {
  const w = order(linked).world;
  const inputs = pair(w);
  inputs.find(r => r.owner === owner).state.builds[0].work = plantWork("civil") - 1;
  const divided = [{ owner: host, share: .75 }, { owner: other, share: .25 }];
  const halt = simulate(inputs, [other, divided]);
  const missing = simulate(inputs.filter(r => r.owner === owner), [host]);
  for (const rows of [halt, missing]) {
    const suspended = rows.find(row => row.owner === owner);
    assert.equal(suspended.bills, undefined);
    assert.equal(suspended.state.builds.length, 1);
  }
  const done = simulate(inputs, [other, divided, host]);
  const end = postedIndustry(w, done);
  assert.equal(ledger(end).bills[0].date, day(3));
  assert.equal(ledger(end, host).locations[coastal.id].civil, 1);
  assert.equal(ledger(end, host).productionDates.at(-1)[0], day(3));
});

test("one receipt may include domestic and foreign deliveries, with no phantom capacity before completion", () => {
  const w = order(order(order(linked, ask(home)).world).world, ask(coastal, "military")).world;
  const inputs = pair(w);
  const sponsor = inputs.find(r => r.owner === owner);
  for (const [i, job] of sponsor.state.builds.entries()) job.work = plantWork(job.kind) - (i < 2 ? 1 : 14500);
  const done = simulate(inputs, Array(16).fill(host));
  const end = copy(postedIndustry(w, done));
  const [first, ...later] = ledger(end).bills;
  assert.deepEqual(first.completed, ["civil", "civil"]);
  assert.deepEqual(first.recipients, [null, host]);
  const finished = later.find(b => b.completed?.includes("military")).date;
  const before = intervalWorld(w, end, day(0));
  const during = intervalWorld(w, end, day(1));
  const after = intervalWorld(w, end, finished);
  assert.equal(ledger(before).civil, 0);
  assert.equal(ledger(before, host)?.civil ?? 0, 0);
  assert.equal(ledger(during).civil, 1);
  assert.equal(ledger(during, host).civil, 1);
  assert.equal(ledger(during, host).military, 0);
  assert.equal(ledger(after, host).military, 1);
  assert.equal(ledger(after).military, 0);
});

test("the builder can find the host in several languages without changing an investment or country view", () => {
  const ordinary = industrialPlaces(linked, owner, atlas, "en");
  const places = industrialPlaces(linked, owner, atlas, "en", desk(linked).site);
  assert.equal(ordinary.some(r => r.id === coastal.id), false);
  assert.deepEqual(siteCountries(places).map(r => r.country), [owner, host]);
  for (const language of ["Portugal", "Португалия", "葡萄牙", "ポルトガル"]) {
    assert.ok(siteResults(places, language).some(r => r.id === coastal.id), language);
  }
  const port = places.find(r => r.id === coastal.id);
  assert.equal(statusOf(port, "docks", 1), "open");
  assert.equal(port.product.value, industryProduct(linked, host).value);
  const local = industrialPlaces(linked, owner, atlas, "en", { ...desk(linked).site, port: false });
  assert.equal(statusOf(local.find(r => r.id === coastal.id), "docks", 1), "open");
  assert.equal(statusOf(local.find(r => !r.host && r.area.coast), "docks", 1), "port");
  assert.equal(order(linked, { ...ask(coastal), host: "" }), null);
});

test("restoring a mandate honours local orders placed during independence and grants only the unclaimed slots", () => {
  const started = order(linked, ask(coastal, "civil", 2)).world;
  const midway = postedIndustry(started, [plan(started, 2).site]);
  const paid = ledger(midway).builds[1].work;
  const released = release(midway);
  const local = order(released, ask(coastal, "military", availableSlots(coastal) - 1), host).world;
  const restored = copy({ ...local, puppets: [tie] });
  assert.equal(availableSlots(at(restored)), 0);
  assert.equal(at(restored).reserved, availableSlots(coastal));
  const forecast = plan(restored, 90);
  assert.equal(forecast.site.state.builds.length, 1);
  assert.equal(forecast.site.state.builds[0].work, paid);
  assert.ok(forecastProduction(desk(restored, host), 1).total > 0n);
  const next = simulate(pair(restored), [host]);
  const bills = next.find(row => row.owner === host).bills;
  assert.ok(bills[0].work.civil > 0);
  const [first, second] = next.find(row => row.owner === owner).state.builds;
  assert.ok(first.work > paid);
  assert.equal(second.work, paid);
  const freed = order(restored, { op: "cancel", group: "civil", at: 0 }, host).world;
  // The second plant is ready to start once the first leaves the line.
  const running = plan(freed, 1);
  assert.equal(running.site.state.builds[1].work, paid);
  assert.ok(plan(freed, 90).lines[1].finish > 0);
});
