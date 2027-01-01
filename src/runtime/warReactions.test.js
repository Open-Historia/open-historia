/*! Open Historia — public responses, private choices and trade. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rankingValue } from "../Game/GameUI/countryRanking.js";
import { supplyDescription } from "./supplyReports.js";
import { declarationPatch, declarationForecast } from "../Game/AI/declareWar.js";
import { responseSummary, tradeBrief } from "../Game/AI/tradeBrief.js";
import { renamedGovernment } from "./modernDayNames.js";
import { applyWarUpdates } from "../Game/AI/nativeWarLedger.js";
import { addGameDays } from "./gameDates.js";
import { normalizeWorldState } from "./gameState.js";
import { setHostingSharedGame } from "./humanPolities.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { imposedSanctions, previewSanctions, RESERVE_DAY, sanctionsOf, tradeMarkets } from "./modernDayTrade.js";
import { baselineMarkets, democraticGovernment, responsesFor } from "./sanctionPolicy.js";
import { settleSupply } from "./supplyDecisions.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { internationalAgenda, publicPairs, storyStillFits } from "./internationalCalendar.js";
import { intervalWorld } from "./supplyCalendar.js";
import { industryInputs } from "./industryForecast.js";
import { openShift } from "./factoryLine.js";
import { declarationFor } from "./warDeclaration.js";
import { currentResponses } from "./warMeasures.js";
import { liftedByPeace, REVIEW_DAYS, settleWarResponses } from "./warReactions.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const attacker = "Russia", defender = "Ukraine", partner = "Denmark";
const game = { ...read("game"), country: attacker };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const date = game.gameDate;
const at = n => addGameDays(date, n);
const identity = x => x;
const declare = (world = origin) => declarationPatch({ game, world, events: [], chats: [] },
  { actor: attacker, target: defender, review: declarationFor(world, attacker, defender).review },
  "War declared", [], { scenarioId: "default" });
const started = declare();
const live = started.world;
const [war] = live.wars;
const [opening] = currentResponses(live);
const withTrade = (world, patch) => ({ ...world, modernDayTrade: { ...world.modernDayTrade, ...patch } });
const choose = (entry, name) => entry?.decisions.find(r => r.from === name);
const exportsOf = m => Object.values(m.rows);
const decide = (before, world, from, until, events = []) =>
  settleWarResponses(before, world, game, at(from), at(until), events, identity, identity);
const profile = (name, politicalSystem) => ({ ...origin, politicalActors: {
  byPolity: { [name]: { polityKey: name, politicalSystem } },
} });

test("the 2016 classification yields to the current regime, never to the existence of a ballot", () => {
  assert.equal(democraticGovernment(origin, partner), true);
  assert.equal(democraticGovernment(origin, "North Korea"), false);
  assert.equal(democraticGovernment(profile("Fiction", { representation: "electoral" }), "Fiction"), false);
  assert.equal(democraticGovernment(profile("Fiction", { regimeCharacter: "democratic" }), "Fiction"), true);
  assert.equal(democraticGovernment(profile(partner, { regimeCharacter: "authoritarian" }), partner), false);
  assert.equal(democraticGovernment(profile(partner, { type: "military_regime" }), partner), false);
});

test("one public declaration, one bulletin, at most one partner appeal and no new peace proposal", () => {
  assert.equal(opening.target, attacker);
  assert.equal(opening.opponent, defender);
  assert.ok(opening.decisions.length > 50);
  assert.ok(opening.decisions.every(r => r.since === date && r.from !== attacker && r.from !== defender));
  assert.equal(choose(opening, "North Korea"), undefined);
  const choice = choose(opening, partner);
  assert.equal(choice.sector, "none");
  assert.equal(choice.reason, "supply");
  assert.equal(choice.key, "energy");
  const energy = baselineMarkets(live).get(partner).rows.energy;
  const volume = energy.suppliers.find(s => s.name === attacker).quantity;
  assert.equal(choice.percent, Math.round(1000 * volume / energy.demand) / 10);
  assert.ok(volume / energy.bought >= .60);
  assert.equal(started.events.length, 2);
  assert.match(started.events[1].description, /Calls for restraint/);
  const appeals = started.chats.flatMap(c => c.messages).filter(m => m.eventId === started.events[1].id);
  assert.equal(appeals.length, 1);
  assert.equal(choose(opening, appeals[0].speaker).sector, "none");
  assert.match(appeals[0].text, /keeping trade open/);
  assert.deepEqual(live.peaceOffers, origin.peaceOffers);
  assert.deepEqual(currentResponses(normalizeWorldState(JSON.parse(JSON.stringify(live)))), [opening]);
  assert.equal(imposedSanctions(live).length, 0);
  assert.equal(sanctionsOf(live).length, opening.decisions.filter(r => r.sector !== "none").length);
  assert.ok(!sanctionsOf(live).some(r => r.from === partner));
  assert.ok(tradeMarkets(live).get(partner).rows.energy.suppliers.some(row => row.name === attacker));
});

test("only a government without a human seat or binding control can act on its own", () => {
  const holding = { ...live, puppets: [{ puppet: "Australia", overlord: partner, kind: "satellite", status: "active" }] };
  const governments = { country: "France", humanCountries: ["France", partner] };
  const votes = () => responsesFor(holding, governments, attacker, defender).map(r => r.from);
  assert.ok(votes().includes(partner)); // old shared save, opened alone
  setHostingSharedGame(true, { host: "France" });
  try {
    const result = votes();
    for (const n of ["Australia", partner, "France", defender, attacker]) assert.ok(!result.includes(n), n);
    assert.ok(result.includes("Germany"));
  } finally {
    setHostingSharedGame(false);
  }
});

test("losing a customer costs money even where imports are covered, without double billing", () => {
  const markets = tradeMarkets(live);
  const market = markets.get(attacker);
  assert.equal(market.pressure, 0);
  assert.ok(market.exportPressure > 0 && market.exportPressure <= 100);
  assert.equal(rankingValue({ key: "pressure", market: true }, live, attacker, { markets }), market.exportPressure);
  assert.match(supplyDescription(market, identity), /Export orders affected/);
  assert.ok(market.effects.gdpGrowth < baselineMarkets(live).get(attacker).effects.gdpGrowth);
  const rows = exportsOf(market);
  assert.ok(rows.some(r => r.redirected > 0));
  for (const [k, row] of Object.entries(market.rows)) {
    assert.ok(row.redirected >= 0 && row.redirected <= row.receipts + 1);
    assert.ok(row.rerouteCost <= Math.round(row.redirected * .1));
    for (const order of row.customers) {
      assert.equal(markets.get(order.name).rows[k].suppliers.find(r => r.name === attacker)?.value, order.value);
      assert.ok(!row.cancelled.some(c => c.name === order.name));
    }
  }
});

const views = (world, country = partner, markets) => responsesFor(world, game, attacker, defender, { markets })
  .find(x => x.from === country);

test("reserves buy time only if they can be released and another supplier has a surplus", () => {
  const buffered = hold => withTrade(live, { reserves: { [partner]: {
    units: { energy: 5 * RESERVE_DAY }, hold,
  } } });
  assert.equal(views(buffered(true)).sector, "none");
  assert.notEqual(views(buffered(false)).sector, "none");
  const markets = baselineMarkets(live);
  markets.get(attacker).rows.energy.spareExports = markets.get(partner).rows.energy.spot;
  assert.equal(views(buffered(false), partner, markets).sector, "none");
  markets.get(partner).rows.energy.spot = 0;
  assert.equal(views(buffered(false), partner, markets).sector, "none");
});

test("a major buyer or paid-in capital can change the decision even without critical imports", () => {
  const from = "Australia";
  const gdp = live.countryStats[from].economy.gdp;
  const markets = baselineMarkets(live);
  const energy = markets.get(from).rows.energy;
  const value = Math.round(gdp * .04);
  energy.customers = [{ name: attacker, value }];
  energy.receipts = value;
  assert.deepEqual(views(live, from, markets), { from, sector: "none", reason: "buyer", percent: 4 });
  const principal = Math.round(gdp);
  const row = { id: 1, investor: from, host: attacker, status: "building", kind: "energy", sector: "energy",
    created: date, signed: date, due: at(90), next: at(120), stake: 70, tax: 10, lots: 1, years: 5, region: "",
    principal, equity: principal, paidPeriods: 0, earned: 0, taxPaid: 0, partnerPaid: 0 };
  const exposed = contract => withTrade(live, { investments: { version: 1, rows: [contract] } });
  assert.deepEqual(views(exposed(row), from), { from, sector: "none", reason: "investment", percent: 1 });
  assert.notEqual(views(exposed({ ...row, status: "offer", expires: at(30) }), from).sector, "none");
  assert.notEqual(views(exposed({ ...row, status: "sold", closed: at(1) }), from).sector, "none");
});

test("only public defence commitments can trigger broader restrictions", () => {
  const from = "Australia";
  const treaty = { id: "pact", parties: [from, defender], status: "active", type: "mutual_defense" };
  const response = extra => views({ ...live, agreements: [{ ...treaty, ...extra }] }, from);
  assert.deepEqual(response({}), { from, sector: "all", reason: "defence" });
  for (const hidden of [{ secret: true }, { audience: [attacker] }, { visibility: "private" }]) {
    assert.equal(response(hidden).reason, "attack");
    const institution = (charter, member) => views({ ...live, institutions: { byId: { x: {
      id: "x", kind: "security_alliance", status: "active", charter,
      members: [{ polity: defender }, { polity: from, ...member }],
    } } } }, from);
    assert.equal(institution({}, {}).reason, "defence");
    assert.equal(institution(hidden, {}).reason, "attack");
    assert.equal(institution({}, hidden).reason, "attack");
  }
});

test("an existing manual order or an emergency measure keeps its own terms", () => {
  const order = { from: partner, target: attacker, sector: "metals", date };
  const crisis = { from: "Australia", target: attacker, sector: "all", date,
    origin: "nuclear-crisis", until: at(30), warId: war.id, opponent: defender };
  const restricted = withTrade(origin, { sanctions: [order, crisis] });
  const result = decide(restricted, { ...restricted, wars: [war] }, 0, 1, started.events);
  const [entry] = currentResponses(result.world);
  assert.equal(choose(entry, partner), undefined);
  assert.equal(choose(entry, "Australia"), undefined);
  assert.deepEqual(imposedSanctions(result.world), [order, crisis]);
  const ended = applyWarUpdates({ world: result.world, updates: [
    { op: "end", id: war.id, actors: [attacker], opponents: [defender] },
  ], stopDate: at(2), round: 1 }).world;
  assert.deepEqual(sanctionsOf(ended), [order]);
  assert.equal(currentResponses(ended).length, 0);
});

test("a player can replace or lift an inherited order, and a review respects that seat", () => {
  const from = "Australia";
  const lift = previewSanctions(live, from, attacker, "none", at(1));
  assert.equal(choose(currentResponses(lift.world)[0], from), undefined);
  const next = settleWarResponses(lift.world, lift.world, { ...game, country: from },
    at(1), at(REVIEW_DAYS), [], identity, identity);
  assert.equal(choose(currentResponses(next.world)[0], from), undefined);
  const change = previewSanctions(live, from, attacker, "food", at(1));
  assert.equal(sanctionsOf(change.world).filter(s => s.from === from).length, 1);
  assert.equal(imposedSanctions(change.world)[0].sector, "food");
  assert.equal(choose(opening, from).sector, "industry");
});

test("a private event, an old save and an ally joining are never a fresh public attack", () => {
  const fresh = { ...origin, wars: [war] };
  const later = { ...fresh, wars: [{ ...war, sideA: [...war.sideA, "Australia"] }] };
  for (const hidden of [{ private: true }, { confidential: true }, { audience: [defender] }, { visibility: "hidden" }]) {
    const result = decide(origin, fresh, 0, 1, [{ ...started.events[0], ...hidden }]);
    assert.deepEqual(result.reports, []);
    assert.deepEqual(sanctionsOf(result.world), []);
  }
  assert.equal(decide(origin, fresh, 0, 1).timeline.length, 0);
  assert.equal(decide(fresh, later, 0, 180, started.events).timeline.length, 0);
  assert.equal(decide(origin, { ...fresh, wars: [{ ...war, sourceEventIds: [] }] }, 0, 1).reports.length, 1);
  const ally = { ...live, wars: later.wars };
  assert.equal(choose(currentResponses(ally)[0], "Australia"), undefined);
  assert.ok(sanctionsOf(ally).every(s => s.target === attacker && s.from !== "Australia"));
  assert.deepEqual(sanctionsOf({ ...live, wars: [{ ...war, sideA: ["Australia"] }] }), []);
});

test("quarterly reviews switch course when domestic output grows and skip unchanged bulletins", () => {
  const prior = decide(live, live, 0, REVIEW_DAYS - 1);
  assert.equal(prior.world, live);
  assert.equal(prior.reports.length, 0);
  const expanded = withTrade(live, { capacity: { [partner]: { energy: 100 } } });
  const switchOn = decide(live, expanded, REVIEW_DAYS - 1, REVIEW_DAYS);
  assert.equal(switchOn.reports.length, 1);
  assert.equal(switchOn.reports[0].date, at(REVIEW_DAYS));
  const first = currentResponses(switchOn.world)[0];
  assert.notEqual(choose(first, partner).sector, "none");
  assert.equal(choose(first, partner).since, first.reviewed);
  assert.equal(choose(first, "Australia").since, date);
  const unchanged = decide(switchOn.world, switchOn.world, REVIEW_DAYS, 2 * REVIEW_DAYS);
  assert.deepEqual(unchanged.reports, []);
  const switchOff = decide(unchanged.world, withTrade(unchanged.world, { capacity: {} }),
    2 * REVIEW_DAYS, 3 * REVIEW_DAYS);
  assert.match(switchOff.reports[0].description, /Sanctions lifted/);
  assert.equal(choose(currentResponses(switchOff.world)[0], partner).sector, "none");
  assert.equal(decide(switchOff.world, switchOff.world, 270, 270).timeline.length, 0);
});

test("truce keeps the current terms, a separate peace cannot remove another war's restrictions", () => {
  const ceasefire = { ...live, wars: [{ ...war, status: "ceasefire" }] };
  assert.deepEqual(sanctionsOf(ceasefire), sanctionsOf(live));
  assert.deepEqual(decide(live, ceasefire, 0, 100).reports, []);
  const second = { ...war, id: "another", sideB: ["Estonia"] };
  const entry = { ...opening, warId: second.id, opponent: "Estonia", decisions: [
    { from: "Australia", sector: "energy", since: date }, choose(opening, "Albania"),
  ] };
  const both = withTrade({ ...live, wars: [war, second] }, { responses: [opening, entry] });
  const remaining = { ...both, wars: [second] };
  assert.equal(sanctionsOf(both).filter(s => s.from === "Albania").length, 1);
  assert.deepEqual(sanctionsOf(both).filter(s => s.from === "Australia").map(s => s.sector), ["industry", "energy"]);
  assert.equal(liftedByPeace(both, remaining, war.id), sanctionsOf(live).length - 2);
  assert.equal(sanctionsOf(remaining).length, 2);
  assert.ok(sanctionsOf(remaining).every(r => r.sector === "energy"));
  assert.equal(liftedByPeace(remaining, origin, second.id), 2);
});

test("a whole short war in a skip interrupts only the dates between declaration and peace", () => {
  const conflict = { ...war, startedDate: at(4), endedDate: at(13), status: "ended", sourceEventIds: [] };
  const after = { ...origin, wars: [conflict] };
  const { world, timeline, reports } = decide(origin, after, 0, 20);
  assert.equal(timeline.length, 1);
  assert.equal(reports[0].date, at(4));
  assert.equal(sanctionsOf(world).length, 0);
  const during = day => sanctionsOf(intervalWorld(origin, after, at(day), timeline));
  assert.equal(during(3).length, 0);
  assert.equal(during(4).length, sanctionsOf(live).length);
  assert.deepEqual(during(12), during(4));
  assert.equal(during(13).length, 0);
  assert.equal(decide(after, after, 20, 200).reports.length, 0);
});

test("one long turn and successive reviews give the same decisions and dates", () => {
  const end = { ...origin, wars: [{ ...war, startedDate: at(3), sourceEventIds: [] }] };
  const one = decide(origin, end, 0, 200);
  let frame = origin;
  const reports = [];
  for (const [from, to] of [[0, 3], [3, 92], [92, 93], [93, 183], [183, 200]]) {
    const next = decide(frame, from ? frame : end, from, to);
    frame = next.world;
    reports.push(...next.reports);
  }
  assert.deepEqual(one.timeline.map(r => r.date), [at(3), at(93), at(183)]);
  assert.deepEqual(currentResponses(one.world), currentResponses(frame));
  assert.deepEqual(reports, one.reports);
  assert.equal(reports.length, 1);
});

test("preview matches the confirmation, creates nothing and rejects stale country decisions", () => {
  const request = { actor: attacker, target: defender, review: declarationFor(origin, attacker, defender).review };
  const unchanged = JSON.stringify(origin);
  const preview = declarationForecast(game, origin, request, [], "default");
  assert.deepEqual(preview.entry, opening);
  assert.equal(JSON.stringify(origin), unchanged);
  const confirm = world => declarationPatch({ game, world, events: [], chats: [] },
    { ...request, responses: preview.review }, "War declared", [], { scenarioId: "default" });
  assert.deepEqual(confirm(origin).world, live);
  const changed = withTrade(origin, { capacity: { [partner]: { energy: 100 } } });
  assert.equal(confirm(changed), null);
  assert.equal(declarationForecast(game, origin, request, [], "mod").entry, undefined);
});

test("an overdue review waits for a truce to end and follows the actual resumption inside a skip", () => {
  const capacity = { [partner]: { energy: 100 } };
  const ceasefire = withTrade({ ...live, wars: [{ ...war, status: "ceasefire", ceasefireUntil: at(150) }] }, { capacity });
  assert.equal(decide(ceasefire, ceasefire, 70, 149).reports.length, 0);
  const resumed = { ...ceasefire, wars: [{ ...war, lastUpdatedDate: at(150) }] };
  const skipped = decide(ceasefire, resumed, 70, 248);
  assert.deepEqual(skipped.timeline.map(r => r.date), [at(150), at(240)]);
  const tick = decide(ceasefire, ceasefire, 149, 150);
  assert.equal(tick.reports[0].date, at(150));
  assert.deepEqual(tick.reports, skipped.reports);
  assert.equal(choose(currentResponses(tick.world)[0], partner).sector, "industry");
});

test("foreign declarations use equipment already producing by that day, even inside a single paid period", () => {
  const investment = { id: 1, investor: partner, host: partner, status: "building", kind: "energy", sector: "energy",
    created: date, signed: date, due: at(10), next: at(10), stake: 100, tax: 0, lots: 10, years: 5, region: "",
    principal: 1e9, equity: 1e9, paidPeriods: 0, earned: 0, taxPaid: 0, partnerPaid: 0 };
  const initial = withTrade(origin, { investments: { version: 1, rows: [investment] } });
  const foreign = { ...game, country: "Canada" };
  const run = (before, start, end, begin = 15) => {
    const next = { ...foreign, gameDate: at(end) };
    const event = { id: "opening", date: at(begin), title: "Declaration", combatants: [attacker, defender] };
    const entry = begin <= end && begin > start ? applyWarUpdates({ world: before,
      updates: [{ op: "start", id: "foreign", actors: [attacker], opponents: [defender], eventIds: [event.id] }],
      events: [event], stopDate: at(end), round: 1 }).world : before;
    const period = settleSupply(entry, at(end), next, identity, identity, at(start), null, before, [event]);
    const story = period.reports.find(r => r.warId);
    if (entry !== before) {
      assert.equal(story.date, at(begin));
      assert.equal(story.playerRelated, false);
    }
    const result = settleSupplyPeriod({ world: period.world, before, game: next, fromDate: at(start), toDate: at(end),
      responseDays: period.responseDays }, identity, identity).world;
    assert.equal(choose(currentResponses(result)[0], foreign.country), undefined);
    return result;
  };
  const once = run(initial, 0, 20);
  const split = run(run(initial, 0, 10), 10, 20);
  assert.deepEqual(currentResponses(once), currentResponses(split));
  assert.equal(choose(currentResponses(once)[0], partner).sector, "industry");
  assert.equal(choose(currentResponses(run(initial, 0, 20, 7))[0], partner).sector, "none");
  assert.equal(initial.modernDayTrade.ventures?.[partner], undefined);
  assert.equal(once.modernDayTrade.ventures[partner].energy, 20);
  assert.equal(once.modernDayTrade.investments.openings.length, 1);
  assert.equal(once.modernDayTrade.investments.rows[0].opened, at(10));
  assert.deepEqual(once.modernDayTrade.investments.rows, split.modernDayTrade.investments.rows);
  assert.deepEqual(once.modernDayTrade.reserves?.[partner], split.modernDayTrade.reserves?.[partner]);
});

test("public summaries omit commercial terms and one-to-one replies use today's decision", () => {
  const request = world => tradeBrief(world, [partner, attacker], { bilateral: true });
  assert.match(request(live), /Denmark.*keep trade open.*% of its domestic demand for energy/);
  const group = tradeBrief(live, [attacker, partner, "Australia"], { bilateral: true });
  assert.match(group, /Australia.*restricts.*industrial inputs/);
  assert.match(group, /Denmark.*keep trade open/);
  assert.doesNotMatch(group, /%|joint investments|9\.7/i);
  assert.doesNotMatch(tradeBrief(live, [partner, attacker]), /%/);
  assert.match(responseSummary(live, war), /governments imposed war sanctions/);
  assert.doesNotMatch(responseSummary(live, war), /%|Denmark|Australia/);
  assert.equal(tradeBrief(live, [partner, "New Zealand"]), "");
  const switched = decide(live, withTrade(live, { capacity: { [partner]: { energy: 100 } } }), 89, 90);
  assert.match(request(switched.world), /Denmark.*restricts trade/);
  assert.doesNotMatch(request(switched.world), /keep trade open/);
  const ended = { ...live, wars: [{ ...war, status: "ended" }] };
  assert.equal(request(ended), "");
  assert.equal(responseSummary(ended, war), "");
});

test("changes of government name preserve the public position and the original war", () => {
  const next = renamedGovernment(live, partner, "New Denmark");
  assert.equal(choose(currentResponses(next)[0], partner), undefined);
  assert.deepEqual(choose(currentResponses(next)[0], "New Denmark"), { ...choose(opening, partner), from: "New Denmark" });
  const changing = renamedGovernment(next, attacker, "New Russia");
  const renamed = { ...changing, wars: [{ ...war, sideA: ["New Russia"] }] };
  assert.equal(currentResponses(renamed)[0].target, "New Russia");
  assert.equal(currentResponses(renamed)[0].warId, war.id);
  assert.equal(opening.target, attacker);
});

test("public news reflects real decisions, excludes private figures and retires a story after a reversal", () => {
  const abroad = { ...game, country: "Canada" };
  const pairs = publicPairs(live, abroad);
  const statement = pairs.find(p => p.a === partner && p.b === attacker);
  assert.equal(statement.status, "restraint");
  assert.ok(pairs.some(p => p.b === attacker && p.status === "sanctions"));
  assert.deepEqual(Object.keys(statement).sort(), ["a", "b", "score", "status"]);
  assert.ok(storyStillFits(statement, pairs));
  assert.equal(storyStillFits({ ...statement, a: attacker, b: partner }, pairs), false);
  assert.equal(publicPairs(live, game).some(p => p.a === attacker || p.b === attacker), false);
  const agenda = internationalAgenda({ campaignId: "test", world: live, game: abroad, months: 3 });
  assert.equal(agenda.filter(p => p.b === attacker && ["sanctions", "restraint"].includes(p.status)).length, 1);
  assert.ok(agenda.some(p => p.a !== attacker && p.b !== attacker));
  const expanded = withTrade(live, { capacity: { [partner]: { energy: 100 } } });
  const reviewed = decide(live, expanded, REVIEW_DAYS - 1, REVIEW_DAYS);
  const updated = publicPairs(reviewed.world, abroad);
  assert.equal(updated.find(p => p.a === partner && p.b === attacker).status, "sanctions");
  assert.equal(storyStillFits(statement, updated), false);
  assert.equal(storyStillFits(statement, publicPairs({ ...live, wars: [] }, abroad)), false);
});

test("factories lose and recover embargoed inputs on the same shift as a public war, including across a quarter", () => {
  const openingDay = at(88), finish = at(105);
  const conflict = { ...war, startedDate: openingDay, endedDate: finish, lastUpdatedDate: finish,
    status: "ended", sourceEventIds: ["opening"] };
  const schedules = audience => industryInputs(origin, game, [attacker], true, true, {
    fromDate: date, toDate: at(110), warsAfter: [conflict], events: [{ id: "opening", date: openingDay, audience }],
  });
  const open = schedules([]), restricted = schedules([attacker]);
  // There is no reason to expect the exporting country to suffer the
  // same physical shortage as its customers. Observe actual importers.
  const metal = plants => plants.find(p => p.owner === "Japan");
  const energy = plants => plants.find(p => p.owner === "Estonia");
  for (const [day, blocked] of [[at(87), false], [openingDay, true], [at(99), true], [finish, false]]) {
    for (const lines of [open, restricted]) {
      openShift(metal(lines), day);
      openShift(energy(lines), day);
      assert.equal(metal(lines).supplies.metals.gap > 0, lines === open && blocked);
      assert.equal(energy(lines).supplies.energy.gap > 0, lines === open && blocked);
    }
  }
  // An embargo ending in April doesn't rewind the March accounts.
  assert.notEqual(metal(open).supplies.industry.mill.exported, metal(restricted).supplies.industry.mill.exported);
  assert.equal(currentResponses(origin).length, 0);
});
