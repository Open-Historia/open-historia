/*! Open Historia — joined national accounts. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyEventImpactsToWorld, normalizeChatEntry, normalizeWorldState } from "./gameState.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { advanceModernDayFinance, modernDayFinanceView, movePublicFunds, writeModernDayCash } from "./modernDayFinance.js";
import { openingVolume } from "./resourceDemand.js";
import { tradeMarkets, stockUnits, RESERVE_DAY, domesticBase } from "./modernDayTrade.js";
import { accessionEconomy, resumePeaceEconomy, settleDefeat } from "./peaceEconomy.js";
import { holdPlayersWars, reviewPeaceEvents } from "../Game/AI/playersWarsHold.js";
import { makePeace, proposePeace, offerPeace, answerPeaceProposal, peaceProjection, turnWarAndPeace } from "../Game/AI/warAndPeace.js";
import { diplomacyPatch } from "../Game/AI/diplomacyReports.js";
import { automaticAccession } from "../Game/AI/accessionPatch.js";
import { peaceCandidate, peaceDirective, withPeaceBid } from "../Game/AI/peaceInitiative.js";
import { termsOfLetter, describeReparation, reparationBase, reparationShare, reparationsOf } from "./peaceTerms.js";
import { peaceObligations } from "./peacePayments.js";
import { reparationQuote } from "../Game/GameUI/peaceDraft.js";
import { administrativeUnion, transferRegion } from "../Game/GameUI/administrativeUnion.js";
import { applyGmPuppetChange } from "../Game/GameUI/puppetStatesTool.js";
import { clockOutreach } from "../Game/AI/clockDiplomacy.js";
import { endConqueredWars } from "../Game/AI/warAndPeace.js";
import { victoryPatch } from "../Game/AI/victoryPatch.js";
import { pendingVictory } from "./victorySettlement.js";
import { closingTreaty } from "../Game/GameUI/afterActionData.js";
import { warsAwaitingOutcome } from "./warEndings.js";
import { occupationGroups } from "../Game/AI/standingContext.js";
import { countryAnnexation } from "./gmAnnex.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { industryProduct, basisOf } from "./industryProduct.js";
import { factoryRegions } from "./factoryRegions.js";
import { labourPool } from "./workforce.js";
import { policyFor, previewPolicy } from "./budgetPolicy.js";
import { fiscalOpening } from "./operatingBudget.js";
import { addGameDays } from "./gameDates.js";
import { renamedGovernment } from "./modernDayNames.js";
import { renamePolityInWorld } from "../../server/polityRename.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Portugal", round: 4 };
const seed = read("world"), scenarioId = "default";
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, scenarioId));
const catalog = Object.entries(seed.regionOwnershipOverrides).map(([id, bakedOwner]) => ({ id, name: id, bakedOwner }));
const [area] = catalog.filter(row => row.bakedOwner === "Spain");
const host = "Portugal", source = "Spain";
const war = { id: "union", sideA: [host], sideB: [source], status: "active", startedDate: game.gameDate };
const armed = { ...origin, wars: [war] };
const morning = (world, gameDate) => advanceDailyEconomy({ world, baseWorld: world, scenarioId, game: { ...game, gameDate },
  fromDate: gameDate, toDate: addGameDays(gameDate, 1), round: game.round });
const before = morning(armed, game.gameDate);
const now = { ...game, gameDate: addGameDays(game.gameDate, 1) };
const sign = (world, g = now, territory = "restored") => makePeace(world, {
  warId: war.id, date: g.gameDate, round: g.round, from: source, to: host, players: [host],
  terms: { territory, annexed: { country: source, by: host } }, regions: catalog,
});
const review = (world, patch = {}) => resumePeaceEconomy(world, { game: now, catalog, scenarioId, ...patch });
const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const amount = (w, c, key) => BigInt(modernDayFinanceView(w, c)[key]);
const annex = (world, country, heir, current) => {
  const { impacts, count } = countryAnnexation(world, catalog, country, heir);
  assert.ok(count > 0);
  const event = { id: "by-hand", date: current.gameDate, title: "Union", source: "manual-admin",
    impacts: { ...impacts, polityChanges: [{ code: country, operation: "dissolve" }] } };
  const settled = applyEventImpactsToWorld({ world, round: current.round, preservePolityKeys: true, events: [event] }).world;
  return accessionEconomy(settled, { game: current, before: world, scenarioId, catalog, source: country, host: heir });
};

function check(world, was, country = source, heir = host) {
  assert.equal(world.polityOverrides[country].status, "dissolved");
  assert.ok(!world.countryStats[country]);
  assert.equal(world.nationalTreasury.accounts.filter(row => [country, heir].includes(row.owner)).length, 1);
  assert.ok(!world.modernDayFinance.byPolity[country]);
  assert.ok(!world.countryStats[heir].continuity.progressionBlocked);
  assert.equal(world.countryStats[heir].economy.gdp, was.countryStats[country].economy.gdp + was.countryStats[heir].economy.gdp);
  const population = was.countryStats[country].population.total + was.countryStats[heir].population.total;
  assert.ok(Math.abs(world.countryStats[heir].population.total - population) <= 1);
  assert.equal(world.countryStats[heir].economy.gdpPerCapita, Math.round(100 * world.countryStats[heir].economy.gdp /
    world.countryStats[heir].population.total) / 100);
  for (const k of ["cashMinor", "debtMinor"]) {
    assert.equal(amount(world, heir, k), amount(was, heir, k) + amount(was, country, k));
  }
  assert.equal(tradeMarkets(world).size, tradeMarkets(was).size - 1);
  assert.equal(review(world), world);
}

test("a signed annexation or a frozen historic pair settles once and the next day posts to one ledger", () => {
  const signed = sign(before);
  const snapshot = structuredClone(signed);
  const patch = diplomacyPatch({ game: now, world: before, events: [] }, signed, scenarioId, s => s, s => s, catalog);
  for (const w of [patch.world, review(reload(signed)), reload(patch.world)]) {
    check(w, before);
    assert.equal(w.wars[0].status, "ended");
    assert.equal(w.peaceTreaties[0].terms.annexed.country, source);
    const next = morning(w, now.gameDate);
    assert.equal(next.modernDayFinance.byPolity[host].date, "2016-01-03");
    assert.ok(!next.countryStats[source]);
    assert.ok(Math.abs(next.countryStats[host].economy.gdp / w.countryStats[host].economy.gdp - 1) < .02);
  }
  assert.deepEqual(signed, snapshot);
  assert.equal(before.polityOverrides[source].status, "active");
});

test("annexation at the opening carries plants and workers without a second manufacturing windfall", () => {
  const w = review(sign(armed, game), { game, before: armed });
  check(w, armed);
  const base = name => basisOf(origin, name);
  assert.equal(basisOf(w, host).other, base(host).other + base(source).other);
  const works = industryProduct(w, host);
  assert.ok(Math.abs(works.value - works.booked) < 2);
  const jobs = (frame, name) => labourPool(frame, name, frame.countryStats[name], { personnel: 0 }).people;
  assert.equal(jobs(w, host), jobs(origin, host) + jobs(origin, source));
  const next = morning(w, game.gameDate);
  assert.ok(Math.abs(next.countryStats[host].economy.gdp / w.countryStats[host].economy.gdp - 1) < .01);
});

test("consenting in chat and annexing by hand unite the same cash, principal, stores and formations", () => {
  const values = { [host]: "9007199254740993", [source]: 739 };
  const accounts = before.nationalTreasury.accounts.map(row => Object.hasOwn(values, row.owner)
    ? { ...row, liquidCashMinor: values[row.owner] } : row);
  const reserves = {
    [host]: { hold: true, units: { food: 10 * RESERVE_DAY, energy: 7 * RESERVE_DAY } },
    [source]: { units: { food: 2 * RESERVE_DAY, energy: 17 * RESERVE_DAY } },
  };
  const industry = { [host]: { gear: 999, vehicles: 500 }, [source]: { gear: 132, civil: 2, vehicles: 250 } };
  const capacity = { [source]: { metals: 20 } };
  const w = normalizeWorldState({ ...before, wars: [], nationalTreasury: { ...before.nationalTreasury, accounts },
    forces: { formations: [{ id: "unit", owner: source, lng: -5, lat: 41, kind: "infantry", strength: 70 }] },
    modernDayTrade: { ...before.modernDayTrade, reserves, industry, capacity } });
  const ask = { role: "user", speaker: host, id: "offer", text: "Spain, join us.", time: now.gameDate };
  const reply = { role: "leader", speaker: source, code: "ESP", id: "reply", text: "Yes.", time: now.gameDate };
  const request = { chatId: "direct", askId: ask.id, answerId: reply.id, target: source, scenarioId };
  const chats = [normalizeChatEntry({ id: "direct", countries: [{ name: source }], messages: [ask, reply] })];
  const result = automaticAccession({ world: w, game: now, chats, colors: {} }, request, catalog, "Union", "Spain joins Portugal");
  assert.equal(result.chats[0].status, "closed");
  for (const next of [reload(result.world), reload(annex(w, source, host, now))]) {
    check(next, w);
    const trade = next.modernDayTrade;
    assert.equal(next.forces.formations[0].owner, host);
    assert.equal(trade.industry[host].gear, 1131);
    assert.equal(trade.industry[host].vehicles, 750);
    assert.equal(trade.industry[source].gear, 0);
    const plants = frame => factoryRegions(frame).nations;
    assert.equal(plants(next).get("portugal").civil, plants(w).get("portugal").civil + plants(w).get("spain").civil);
    const share = key => openingVolume(source, key) / (openingVolume(source, key) + openingVolume(host, key));
    const weight = share("food");
    const store = trade.reserves[host];
    assert.equal(store.units.food, Math.round((10 - 8 * weight) * RESERVE_DAY));
    const fuel = tradeMarkets(next).get(host).rows.energy;
    const initialMarkets = tradeMarkets(w);
    const total = (7 * initialMarkets.get(host).rows.energy.demand + 17 * initialMarkets.get(source).rows.energy.demand) * RESERVE_DAY;
    assert.ok(Math.abs(total - stockUnits(store, "energy", fuel) * fuel.demand) < 1.1 * fuel.demand);
    assert.equal(store.hold, true);
    assert.equal(trade.reserves[source], undefined);
    assert.ok(Math.abs(trade.capacity[host].metals - 20 * share("metals")) < 1e-6);
    assert.ok(Math.abs(domesticBase(next, host, "food") -
      ((1 - weight) * domesticBase(w, host, "food") + weight * domesticBase(w, source, "food"))) < 1e-6);
    const paid = movePublicFunds(next, host, now.gameDate, -1n, -1n);
    assert.equal(amount(paid, host, "cashMinor"), BigInt(values[host]) + 738n);
    assert.equal(amount(paid, host, "debtMinor"), amount(next, host, "debtMinor") - 1n);
  }
  assert.equal(w.modernDayTrade.industry[source].gear, 132);
  assert.equal(w.forces.formations[0].owner, source);
});

test("a successor can itself join another state, including after a rename", () => {
  const first = annex(origin, source, host, game);
  const renamed = renamePolityInWorld(first, host, "United Republic");
  const current = renamedGovernment(renamed.world, renamed.from, renamed.to);
  const g = { ...game, country: "France" };
  assert.deepEqual(current.modernDayFinance.unions[renamed.to].members, [source]);
  const second = reload(annex(current, renamed.to, g.country, g));
  check(second, current, renamed.to, g.country);
  assert.deepEqual(second.modernDayFinance.unions.France.members, [host, source]);
  assert.equal(basisOf(second, "France").base, [host, source, "France"].reduce((n, c) => n + basisOf(origin, c).base, 0));
  assert.equal(morning(second, game.gameDate).modernDayFinance.byPolity.France.date, now.gameDate);
});

test("occupation, incompatible accounts and incomplete evidence can never move a second national treasury", () => {
  const w = sign(before);
  const replace = (key, value) => ({ ...w, [key]: { ...w[key], ...value } });
  const change = patch => replace("countryStats", { [source]: { ...w.countryStats[source], ...patch } });
  for (const invalid of [
    { ...w, wars: [war] }, { ...w, peaceTreaties: [] },
    { ...w, startingStatBaselines: {} }, { ...w, nationalTreasury: { ...w.nationalTreasury, settlement: true } },
    { ...w, projectFinanceDebt: [{ owner: source, otherMinor: 4 }] },
    { ...w, nationalTreasury: { ...w.nationalTreasury, accounts: w.nationalTreasury.accounts.filter(r => r.owner !== source) } },
    replace("regionOwnershipOverrides", { [area.id]: "France" }),
    replace("regionSovereigntyOverrides", { [area.id]: source }),
    change({ customStats: { gdp: 9 } }), change({ territorialComponents: [] }),
    change({ continuity: { progressionBlocked: true, lastProgressedDate: game.gameDate } }),
    replace("polityOverrides", { [host]: { status: "dissolved" } }),
    replace("modernDayFinance", { byPolity: { ...w.modernDayFinance.byPolity, [host]: null } }),
  ]) assert.equal(review(invalid), invalid);
  for (const options of [{ catalog: catalog.slice(1) }, { before: w }, { game: { ...now, country: source } },
    { game: { ...now, humanCountries: [host, source] } }, { scenarioId: "copy", before }]) assert.equal(review(w, options), w);
  assert.equal(annex(origin, host, source, game).countryStats[source].economy.gdp, origin.countryStats[source].economy.gdp);
});

test("recording a defeated government hands the ledger to its sole heir but never guesses shares in a partition", () => {
  const ending = { date: now.gameDate, game: now, scenarioId, catalog, heir: host };
  const defeat = { ...before, wars: [{ ...war, status: "ended", endedDate: now.gameDate }] };
  const result = settleDefeat(structuredClone(defeat), source, ending);
  assert.ok(result.ended);
  check(result.world, before);
  const division = settleDefeat(structuredClone(defeat), source, {
    ...ending, heirOf: id => id === area.id ? "France" : host,
  });
  assert.equal(division.world.countryStats[host].economy.gdp, before.countryStats[host].economy.gdp);
  assert.equal(division.world.regionOwnershipOverrides[area.id], "France");
  assert.ok(!division.world.modernDayFinance.unions);
});

function occupied(count, coalition = false) {
  const regions = { ...before.regionOwnershipOverrides }, titles = {};
  const captured = catalog.filter(row => row.bakedOwner === source).slice(0, count);
  for (const { id } of captured) {
    regions[id] = coalition && id === area.id ? "France" : host;
    titles[id] = source;
  }
  return { ...before, wars: coalition ? [{ ...war, sideA: [host, "France"] }] : [war],
    regionOwnershipOverrides: regions, regionSovereigntyOverrides: titles };
}
const demand = { territory: "as held", puppet: { subject: source, overlord: host, kind: "satellite" } };
const options = { warId: war.id, from: host, to: source, terms: demand, players: [host],
  regions: catalog, date: now.gameDate, round: now.round };

test("a conquest is not a signature when the last region falls before a time skip settles a standing offer", () => {
  const opening = occupied(17);
  const proposed = proposePeace(opening, options);
  const offers = proposed.world.peaceOffers;
  const update = { id: war.id, op: "end", actors: [source], eventIds: ["message"] };
  const draft = { id: "message", title: "Treaty signed", description: "We accept." };
  const attempt = world => holdPlayersWars({ world, wars: world.wars, events: [draft], updates: [update], offers, players: [host] });
  const held = attempt(proposed.world);
  assert.equal(held.accepted.length, 1);
  const finish = world => turnWarAndPeace({
    world, baseWorld: proposed.world, players: [host], playerSettlement: true, days: 1,
    date: addGameDays(now.gameDate, 1), round: now.round + 1, regions: catalog,
    treaties: [{ from: source, to: host }],
  });
  const full = { ...occupied(18), peaceOffers: offers };
  const lost = finish(full);
  assert.equal(lost.wars[0].status, "ended");
  assert.equal(lost.wars[0].outcome.settlement, "pending");
  assert.equal(lost.peaceOffers[0].status, "lapsed");
  assert.equal(lost.peaceTreaties?.length || 0, 0);
  assert.equal(lost.puppets?.length || 0, 0);
  assert.equal(attempt(full).events.length, 0, "an impossible settlement at the start is refused with its event");
  const agreed = finish(proposed.world);
  assert.equal(agreed.peaceOffers[0].status, "accepted");
  assert.equal(agreed.peaceTreaties[0].by, "proposal");
  const report = world => reviewPeaceEvents(world, held.accepted, new Map([["message", "canonical"]]), key => key, x => x);
  const mixed = { ...draft, id: "canonical", quote: "Signed", digest: "Treaty", audience: [source], impacts: { actionIds: ["abc"] } };
  const no = report(lost);
  assert.equal(no.signed.has(held.accepted[0]), false);
  assert.equal(no.correct(draft), draft, "unrelated events stay intact");
  const corrected = no.correct(mixed);
  assert.equal(corrected.title, "Peace talks");
  assert.ok(!JSON.stringify(corrected).includes("Signed"));
  assert.equal(corrected.impacts, mixed.impacts);
  assert.equal(corrected.audience, mixed.audience);
  const yes = report(agreed);
  assert.equal(yes.signed.has(held.accepted[0]), true);
  assert.equal(yes.correct(mixed), mixed);
});

test("a puppet settlement needs at least one province and only an explicit annexation may end its government", () => {
  const w = occupied(17);
  const projection = peaceProjection(w, war, options);
  assert.deepEqual(projection.rows.map(({ before, after }) => [before, after]), [[20, 37], [18, 1]]);
  const offered = proposePeace(w, options);
  assert.ok(offered.offer);
  const ready = makePeace(w, options);
  assert.equal(ready.puppets[0].puppet, source);
  assert.equal(Object.values(ready.regionOwnershipOverrides).filter(name => name === host).length, 37);
  assert.ok(!review(ready, { before: w }).countryStats.Portugal.continuity.progressionBlocked);
  const all = occupied(18);
  assert.equal(peaceProjection(all, war, options).lost, source);
  assert.equal(proposePeace(all, options).reason, "no-territory");
  assert.equal(makePeace(all, options), all);
  assert.equal(makePeace(all, { ...options, terms: { territory: "as held" } }), all);
  const counter = { from: source, to: host, terms: { territory: "as held" }, players: options.players, date: now.gameDate };
  assert.equal(offerPeace(all, counter).reason, "no-territory");
  const stale = { ...all, peaceOffers: offered.world.peaceOffers };
  const yes = answerPeaceProposal(stale, { ...options, from: source, to: host, verdict: { verdict: "accept" }, reply: "We agree." });
  assert.equal(yes.world, stale);
  const instead = makePeace(all, { ...options, terms: { ...demand, territory: "restored" } });
  assert.equal(instead.wars[0].status, "ended");
  assert.equal(instead.puppets[0].puppet, source);
  assert.equal(Object.values(instead.regionOwnershipOverrides).filter(n => n === source).length, 18);
  assert.equal(peaceProjection({ ...all, customRegions: { custom: {} } }, war, options), null);
  const partial = { ...all, forces: { shares: { [area.id]: { Spain: .4, Portugal: .6 } } } };
  assert.equal(peaceProjection(partial, war, options), null);
});

test("a named cession and the preview use the same borders, a typo cannot turn into an empty promise", () => {
  const w = occupied(17);
  const request = region => ({ ...options, terms: { territory: "restored", cessions: [{ region, to: host }] } });
  const plan = peaceProjection(w, war, request(area.id));
  assert.deepEqual(plan.rows.map(r => r.after), [21, 17]);
  const accepted = makePeace(w, request(area.id));
  assert.equal(accepted.regionOwnershipOverrides[area.id], host);
  assert.equal(Object.values(accepted.regionOwnershipOverrides).filter(n => n === source).length, 17);
  assert.equal(proposePeace(w, request("Not a province")).reason, "unknown-region");
  assert.equal(makePeace(w, request("Not a province")), w);
  const surrender = { ...demand, cessions: [{ region: catalog.filter(r => r.bakedOwner === source).at(-1).id, to: host }] };
  assert.equal(proposePeace(w, { ...options, terms: surrender }).reason, "no-territory");
});

test("the named heir receives the full country even when an ally holds the last region", () => {
  const w = occupied(18, true);
  const terms = { territory: "as held", annexed: { country: source, by: host } };
  const plan = peaceProjection(w, w.wars[0], { ...options, terms });
  assert.equal(plan.rows.find(row => row.name === source).after, 0);
  assert.equal(plan.rows.find(row => row.name === host).after, 38);
  const signed = makePeace(w, { ...options, terms });
  const result = review(signed, { before: w });
  assert.equal(result.regionOwnershipOverrides[area.id], host);
  check(result, w);
  assert.equal(result.countryStats.France.economy.gdp, w.countryStats.France.economy.gdp);
});

test("a whole country transfers titles without taking neutral land or expelling an unrelated occupier", () => {
  const away = catalog.find(r => r.bakedOwner === "France").id;
  const w = { ...before, regionOwnershipOverrides: { ...before.regionOwnershipOverrides, [area.id]: "France", [away]: source },
    regionSovereigntyOverrides: { [area.id]: source, [away]: "France" } };
  const request = region => ({ ...options, terms: { territory: "restored", cessions: [{ region, to: host }] } });
  assert.equal(proposePeace(w, request(away)).reason, "unknown-region");
  assert.equal(makePeace(w, request(away)), w);
  const cession = makePeace(w, request(area.id));
  assert.equal(cession.regionOwnershipOverrides[area.id], "France");
  assert.equal(cession.regionSovereigntyOverrides[area.id], host);
  for (const result of [review(sign(w), { before: w }), annex(w, source, host, now)]) {
    check(result, w);
    assert.equal(result.regionOwnershipOverrides[area.id], "France");
    assert.equal(result.regionSovereigntyOverrides[area.id], host);
    assert.equal(result.regionOwnershipOverrides[away], "France");
    assert.equal(result.regionSovereigntyOverrides[away], undefined);
    assert.equal(result.countryStats.France.economy.gdp, w.countryStats.France.economy.gdp);
    assert.equal(result.countryStats.France.continuity.progressionBlocked, w.countryStats.France.continuity.progressionBlocked);
  }
  const all = occupied(18);
  check(annex(all, source, host, now), all);
});

test("the successor keeps both tax bases, standing provisions and market activity, with one active fiscal policy", () => {
  const ordinary = policyFor(before, host);
  const old = before.modernDayFinance.byPolity;
  const w = structuredClone(before);
  for (const [name, strength, level] of [[host, 230, 93], [source, 540, 117]]) {
    const row = w.modernDayFinance.byPolity[name];
    row.defenceReference = strength;
    row.market = { ...old[name].market, levels: { technology: level }, effects: { gdpGrowth: (level - 100) / 10 } };
  }
  const reform = { ...ordinary, income: 120, schools: 140 };
  const altered = previewPolicy(previewPolicy(w, host, reform), source, { ...ordinary, works: 200, sales: 65 });
  const result = reload(annex(altered, source, host, now));
  const steady = annex(w, source, host, now);
  const row = result.modernDayFinance.byPolity[host];
  const weight = w.countryStats[source].economy.gdp / result.countryStats[host].economy.gdp;
  const weighted = (x, y) => x + (y - x) * weight;
  const approx = (x, y) => assert.ok(Math.abs(x - y) < 1e-5, [x, y].join(" vs "));
  const a = fiscalOpening(w, host), b = fiscalOpening(w, source);
  approx(modernDayFinanceView(result, host).balanceBasis.baseRevenue, weighted(a.revenue, b.revenue));
  approx(fiscalOpening(result, host).native.publicDebt, weighted(a.native.publicDebt, b.native.publicDebt));
  approx(fiscalOpening(result, host).trade, weighted(a.trade, b.trade));
  assert.equal(row.defenceReference, 770);
  approx(row.market.levels.technology, weighted(93, 117));
  approx(row.market.effects.gdpGrowth, weighted(-.7, 1.7));
  assert.deepEqual(policyFor(result, host), reform);
  assert.ok(!result.modernDayFinance.policy[source]);
  const reset = previewPolicy(result, host, ordinary);
  for (const key of ["gdpGrowth", "unemployment", "inflation"]) {
    approx(reset.countryStats[host].economy[key], steady.countryStats[host].economy[key]);
  }
  const next = morning(result, now.gameDate);
  assert.equal(next.modernDayFinance.byPolity[host].defenceReference, 770);
  approx(modernDayFinanceView(next, host).balanceBasis.baseRevenue, weighted(a.revenue, b.revenue));
});

test("the last occupied province changes an impossible peace bid to negotiable compensation", () => {
  const inputs = { game: now, catalog, players: [host], date: now.gameDate, round: now.round, t: k => k };
  const last = catalog.filter(r => r.bakedOwner === source).at(-1).id;
  const partial = occupied(17), world = occupied(18);
  const old = clockOutreach({ ...inputs, world: partial })[0];
  assert.equal(old.peaceOffer.territory, "as held");
  const [offer] = clockOutreach({ ...inputs, world });
  assert.equal(offer.speaker, source);
  assert.equal(offer.peaceOffer.territory, "restored");
  assert.ok(offer.peaceOffer.reparationsPercent > 0);
  const filed = offerPeace(world, { ...inputs, from: source, to: host, terms: termsOfLetter(offer.peaceOffer) });
  assert.ok(filed.offer);
  assert.equal(filed.world.wars[0].status, "active");
  assert.equal(filed.world.peaceTreaties.length, 0);
  const forecast = { flips: [{ kind: "control", regionId: last, to: host }] };
  const candidate = peaceCandidate({ ...inputs, world: partial, forecast });
  assert.ok(candidate.restoreBorders);
  assert.equal(partial.regionOwnershipOverrides[last], source);
  assert.ok(!peaceDirective(candidate).includes('"as held"'));
  assert.deepEqual(withPeaceBid({ schema: {} }, candidate).schema.properties.peaceBid.enum,
    ["restored", "letter", "fight on"]);
});

const conquered = (world = occupied(18), winner = host) => reload(endConqueredWars(world, {
  winner, date: now.gameDate, round: now.round,
}));
const finish = (world, terms, g = now, patch = {}) => victoryPatch({ game: g, world, events: [] }, {
  winner: host, warId: war.id, terms, stamp: pendingVictory(world, world.wars[0], host)?.stamp, ...patch,
}, { catalog, scenarioId, t: v => v, nameOf: v => v, words: v => [v.territory] });
const surrender = { territory: "restored", annexed: { country: source, by: host } };

test("decisive victory remains open across midnight and a reload, without settling occupation twice", () => {
  const won = conquered();
  assert.equal(won.wars[0].status, "ended");
  assert.equal(won.wars[0].outcome?.settlement, "pending");
  assert.equal(won.wars[0].endedDate, now.gameDate);
  const review = pendingVictory(won, won.wars[0], host);
  assert.equal(review.count, 18);
  assert.deepEqual(warsAwaitingOutcome(won), []);
  const [group] = occupationGroups([{ controller: host, sovereign: source, regionId: area.id }], won);
  assert.deepEqual([group.key, group.ruling], ["", ""]);
  const snapshot = structuredClone(won);
  const later = reload(morning(won, now.gameDate));
  const game = { ...now, gameDate: addGameDays(now.gameDate, 1) };
  assert.deepEqual(won, snapshot);
  const copy = structuredClone(later);
  const result = finish(later, surrender, game);
  assert.ok(result?.world);
  const settled = reload(result.world);
  assert.equal(settled.wars[0].endedDate, now.gameDate);
  assert.equal(settled.wars[0].outcome.date, game.gameDate);
  assert.deepEqual(settled.wars[0].outcome.dissolved, [source]);
  assert.equal(closingTreaty(settled, { warId: war.id, closedDate: now.gameDate }, host).date, game.gameDate);
  check(settled, later);
  assert.equal(result.events.filter(e => e.id.startsWith("settlement-")).length, 1);
  assert.equal(finish(settled, surrender, game, { stamp: review.stamp }), null);
  assert.deepEqual(later, copy);
});

test("postwar independence, cessions, subordination and money use the same maps and terms as peace talks", () => {
  const world = conquered();
  const terms = { ...demand, territory: "restored",
    reparations: { payer: source, receiver: host, share: .02, years: 5 }, cessions: [{ region: area.id, to: host }] };
  const signed = finish(world, terms).world;
  assert.equal(signed.wars[0].outcome.settlement, "confirmed");
  assert.equal(signed.puppets[0].puppet, source);
  assert.equal(signed.reparations[0].paidDays, 0);
  assert.equal(signed.regionOwnershipOverrides[area.id], host);
  assert.equal(Object.values(signed.regionOwnershipOverrides).filter(name => name === source).length, 17);
  for (const name of [host, source]) assert.ok(!signed.countryStats[name].continuity.progressionBlocked);
  const restored = finish(world, { territory: "restored" }).world;
  assert.deepEqual(restored.regionOwnershipOverrides, before.regionOwnershipOverrides);
  assert.equal(restored.puppets.length, 0);
  assert.ok(!restored.reparations.length);
});

test("an expired review, split conquest, third party or rejected transfer cannot impose a settlement", () => {
  const world = conquered(), snapshot = structuredClone(world);
  const current = pendingVictory(world, world.wars[0], host);
  assert.equal(pendingVictory(world, world.wars[0], source), null);
  assert.equal(conquered(occupied(17)).wars[0].status, "active");
  const shared = conquered(occupied(18, true));
  assert.equal(shared.wars[0].outcome.settlement, "pending");
  assert.equal(finish(shared, surrender), null);
  assert.ok(!conquered(occupied(18), "").wars[0].outcome);
  const renewed = { ...war, id: "another", renews: war.id };
  for (const changed of [{ ...world, wars: [...world.wars, renewed] },
    { ...world, regionOwnershipOverrides: { ...world.regionOwnershipOverrides, [area.id]: "France" } },
    { ...world, forces: { shares: { [area.id]: { Spain: .33, Portugal: .67 } } } },
    { ...world, nationalTreasury: { ...world.nationalTreasury, accounts: [] } }]) {
    assert.equal(finish(changed, surrender, now, { stamp: current.stamp }), null);
  }
  for (const terms of [{ territory: "as held" }, { ceasefireDays: 10 },
    { ...surrender, annexed: { country: "France", by: host } },
    { ...surrender, reparations: { payer: source, receiver: host, share: .01, years: 1 } },
    { territory: "restored", cessions: [{ region: "not a place", to: host }] }]) assert.equal(finish(world, terms), null);
  assert.equal(finish(world, surrender, { ...now, country: "France" }), null);
  assert.equal(finish(world, surrender, { ...now, humanCountries: [host, source] }), null);
  assert.equal(finish(world, surrender, now, { stamp: "old" }), null);
  assert.deepEqual(world, snapshot);
});

test("four days to decide do not charge four days of backdated reparations", () => {
  let world = conquered();
  let date = now.gameDate;
  for (let day = 0; day < 4; day++) {
    world = reload(morning(world, date));
    date = addGameDays(date, 1);
    assert.ok(!world.reparations.length);
    assert.equal(world.wars[0].outcome.settlement, "pending");
  }
  const terms = { territory: "restored", reparations: { payer: source, receiver: host, share: .02, years: 5 } };
  const signed = reload(finish(world, terms, { ...now, gameDate: date }).world);
  assert.equal(signed.wars[0].endedDate, now.gameDate);
  assert.equal(signed.wars[0].outcome.date, date);
  assert.equal(signed.reparations[0].since, date);
  assert.equal(signed.reparations[0].paidDays, 0);
  const owing = morning(signed, date);
  const [claim] = owing.modernDayFinance.peacePayments.claims;
  assert.equal(claim.elapsedDays, 1);
  assert.ok(BigInt(claim.arrearsMinor) > 0n);
  const funded = structuredClone(signed);
  writeModernDayCash(funded, source, 1000000000000, date);
  const paid = morning(funded, date);
  const free = morning({ ...funded, reparations: [] }, date);
  assert.equal(paid.reparations[0].paidDays, 1);
  // A country running a deficit uses some of the first payment
  // to avoid borrowing before its closing cash balance rises.
  const net = (w, c) => amount(w, c, "cashMinor") - amount(w, c, "debtMinor");
  const received = net(paid, host) - net(free, host);
  assert.ok(received > 0n);
  assert.equal(received, BigInt(paid.modernDayFinance.byPolity[host].receivedMinor));
  assert.equal(received, BigInt(paid.modernDayFinance.byPolity[source].paidMinor));
  assert.equal(received, net(free, source) - net(paid, source));
});

test("a successor keeps third-party arrears, rights and elapsed days at each original economy's scale", () => {
  const debt = (payer, receiver, warId) => reparationsOf({ reparations: { payer, receiver, share: .02, years: 1 } },
    { date: game.gameDate, warId })[0];
  const reparations = [
    debt(source, "Germany", "southern"), debt("France", source, "western"), debt(source, host, "mutual"),
    debt(host, "Germany", "eastern"), debt("Germany", "Italy", "unrelated"),
  ];
  const opening = morning({ ...armed, reparations }, game.gameDate);
  const old = opening.modernDayFinance.peacePayments.claims;
  assert.equal(old.length, 5);
  const result = reload(review(sign(opening), { before: opening }));
  assert.equal(result.polityOverrides[source].status, "dissolved");
  const [south, west, east, other] = result.reparations;
  assert.deepEqual(result.reparations.map(r => [r.warId, r.payer, r.receiver, r.paidDays]), [
    ["southern", host, "Germany", 1], ["western", "France", host, 1],
    ["eastern", host, "Germany", 1], ["unrelated", "Germany", "Italy", 1],
  ]);
  assert.equal(west.assessment, undefined);
  assert.deepEqual(other, opening.reparations[4]);
  const gdp = result.countryStats[host].economy.gdp;
  assert.ok(Math.abs(reparationShare(east) + reparationShare(south) - .02) < 1e-12);
  for (const [entry, i, name] of [[south, 0, source], [east, 3, host]]) {
    const base = opening.countryStats[name].economy.gdp;
    assert.equal(reparationBase(entry, gdp), base);
    assert.equal(reparationBase(entry, 2 * gdp), 2 * base);
    assert.equal(reparationQuote(result, entry).year, reparationQuote(opening, opening.reparations[i]).year);
    assert.match(describeReparation(entry), /original share/);
  }
  const continued = result.modernDayFinance.peacePayments.claims;
  assert.equal(continued.length, 4);
  assert.ok(!continued.some(c => c.id === reparations[2].id));
  for (const row of continued) {
    const before = old.find(c => c.id === row.id);
    assert.equal(row.carry, before.carry);
    assert.equal(row.arrearsMinor, before.arrearsMinor);
  }
  assert.equal(peaceObligations(result, host).filter(r => r.direction === "payable").length, 2);
  assert.equal(peaceObligations(result, host).filter(r => r.direction === "receivable").length, 1);
  const paid = morning(result, now.gameDate);
  assert.ok(paid.reparations.every(r => r.paidDays === 2));
  for (const row of paid.modernDayFinance.peacePayments.claims) {
    const oldIssuer = opening.reparations.find(r => r.id === row.id).payer;
    assert.equal(row.gdpMinor, String(BigInt(opening.countryStats[oldIssuer].economy.gdp) * 100n));
  }
  const next = addGameDays(now.gameDate, 1);
  const added = debt("France", "Italy", "new");
  const shift = reload(advanceModernDayFinance({
    world: { ...result, reparations: [...result.reparations, added] },
    before: opening, fromDate: now.gameDate, toDate: next, game: now,
  }));
  assert.deepEqual(shift.reparations.map(r => r.paidDays), [2, 2, 2, 2, 0]);
  assert.deepEqual(shift.modernDayFinance.peacePayments.claims, paid.modernDayFinance.peacePayments.claims);
  assert.deepEqual(morning(shift, next).reparations.map(r => r.paidDays), [3, 3, 3, 3, 1]);
  const combined = reload(annex(result, "Germany", host, now));
  assert.deepEqual(combined.reparations.map(r => r.warId), ["western", "unrelated"]);
  assert.equal(reparationBase(combined.reparations[1], combined.countryStats[host].economy.gdp),
    result.countryStats.Germany.economy.gdp);
  assert.equal(morning(combined, now.gameDate).reparations[1].paidDays, 2);
  assert.equal(opening.reparations[0].payer, source);
});

test("a manual annexation has one success and one reputation cost, even for an occupied country", () => {
  const opening = { ...before, wars: [], internationalReputation: { [host]: 62 } };
  const puppet = applyGmPuppetChange(opening, {
    op: "install", overlord: host, puppet: source, kind: "satellite", loyalty: 71, secrecy: "covert",
  }, { date: now.gameDate, round: now.round, regionCatalog: catalog });
  assert.equal(puppet.error, "");
  const state = reload(puppet.world);
  const input = { game: now, catalog, source, host, puppet: true, scenarioId };
  const entry = administrativeUnion(state, input);
  assert.equal(entry.count, 18);
  const next = reload(entry.world);
  check(next, state);
  assert.equal(next.puppets[0].status, "annexed");
  assert.equal(next.internationalReputation[host], state.internationalReputation[host] - 8);
  assert.equal(next.gmChanges.filter(g => g.kind === "territory").length, 1);
  assert.equal(administrativeUnion(next, input), null);
  const missing = { ...state, nationalTreasury: { ...state.nationalTreasury,
    accounts: state.nationalTreasury.accounts.filter(a => a.owner !== source) } };
  const snapshot = structuredClone(missing);
  assert.equal(administrativeUnion(missing, input), null);
  assert.deepEqual(missing, snapshot);
  const badTreaty = { ...missing, wars: [war] };
  assert.equal(diplomacyPatch({ game: now, world: badTreaty }, sign(badTreaty), scenarioId, v => v, v => v, catalog), null);

  const held = occupied(18);
  const clicked = { ...input, puppet: false, clickedId: area.id, previousOwner: host };
  assert.equal(administrativeUnion(held, clicked)?.count, 18);
  assert.equal(administrativeUnion(held, { ...clicked, previousOwner: "France" }), null);
  assert.equal(administrativeUnion(held, { ...clicked, source: "France" }), null);
});

test("handing over a province takes a title under occupation and refuses a stale map click", () => {
  const held = occupied(18);
  const province = { ...area, sovereign: source };
  const input = { game: now, province, owner: host, ownerName: host, expected: host };
  const next = transferRegion(held, input);
  assert.equal(next.regionOwnershipOverrides[area.id], host);
  assert.ok(!next.regionSovereigntyOverrides[area.id] || next.regionSovereigntyOverrides[area.id] === host);
  assert.equal(next.gmChanges[0].group, "regions→" + host);
  assert.equal(transferRegion(next, input), null);
  assert.equal(transferRegion(before, input), null);
  const civil = transferRegion(before, { ...input, expected: source });
  assert.equal(civil.regionOwnershipOverrides[area.id], host);
  assert.equal(held.regionSovereigntyOverrides[area.id], source);
});

test("exchanging one province each still shows exactly which factories and docks will change hands", () => {
  const world = occupied(8);
  const a = factoryRegions(before);
  const rank = country => [...a.areas.values()].filter(row => row.title === country)
    .sort((a, b) => b.civil - a.civil || b.docks - a.docks);
  const main = rank(source)[0], smaller = rank(host).at(-1);
  assert.ok(main.civil > smaller.civil);
  const bid = { ...options, terms: { territory: "restored",
    cessions: [{ region: main.id, to: host }, { region: smaller.id, to: source }] } };
  const draft = peaceProjection(world, war, { ...bid, details: true });
  assert.equal(draft.error, "");
  const signed = makePeace(world, bid);
  const actual = factoryRegions(reload(review(signed, { before: world })));
  assert.equal(actual.areas.get(main.id).title, host);
  assert.equal(actual.areas.get(smaller.id).title, source);
  for (const row of draft.rows) {
    assert.equal(row.before, row.after);
    assert.deepEqual([row.acquired, row.ceded], [1, 1]);
    const sum = (book, key) => [...book.areas.values()].reduce((v, r) => v + (r.title === row.name ? r[key] : 0), 0);
    for (const key of ["civil", "military", "docks"]) {
      assert.equal(row.sites[key], sum(actual, key) - sum(a, key));
    }
  }
  assert.equal(peaceProjection(world, war, bid).rows[0].sites, undefined);
});

function dividedFront(inControl = host) {
  const full = occupied(18);
  const claims = { ...full.regionSovereigntyOverrides };
  if (inControl === source) delete claims[area.id];
  return { ...full, regionSovereigntyOverrides: claims,
    regionOwnershipOverrides: { ...full.regionOwnershipOverrides, [area.id]: inControl },
    forces: { ...full.forces, shares: { [area.id]: { [source]: .4, [host]: .6 } },
      bases: { [area.id]: inControl }, tree: { v: 1, names: [host, source],
        regions: { [area.id]: { c: [0, 20, 0, 20], h: [0, 1, 1, 1] } } } } };
}

test("a peace cannot silently cede the last part of the only region left to a government", () => {
  for (const owner of [host, source]) {
    const w = dividedFront(owner);
    const bid = { ...options, terms: { ...demand, cessions: [{ region: area.id, to: host }] } };
    assert.equal(proposePeace(w, bid).reason, "no-territory");
    assert.equal(makePeace(w, bid), w);
    const draft = peaceProjection(w, war, { ...options, details: true });
    assert.deepEqual(draft.rows.map(({ before, after }) => [before, after]), [[20, 37.6], [18, .4]]);
    const ready = reload(makePeace(w, options));
    assert.equal(ready.puppets[0].puppet, source);
    assert.deepEqual(ready.forces.shares[area.id], w.forces.shares[area.id]);
    assert.ok(!ready.regionSovereigntyOverrides[area.id]);
    const plants = factoryRegions(ready), original = factoryRegions(before);
    for (const row of draft.rows) {
      for (const kind of ["civil", "military", "docks"]) {
        const amount = book => book.nations.get(row.name.toLowerCase())[kind];
        assert.ok(Math.abs(amount(plants) - amount(original) - row.sites[kind]) < 1e-6);
      }
    }
  }
});

test("restoring the border joins the pieces before a named exchange, independently of the registered holder", () => {
  for (const owner of [host, source]) {
    const w = dividedFront(owner);
    const snapshot = JSON.stringify(w);
    const back = { ...options, terms: { territory: "restored" }, details: true };
    const transfer = { ...back, terms: { ...back.terms, cessions: [{ region: area.id, to: host }] } };
    assert.deepEqual(peaceProjection(w, war, back).rows.map(r => [r.before, r.after]), [[20, 20], [18, 18]]);
    const changes = peaceProjection(w, war, transfer).rows;
    assert.deepEqual(changes.map(r => [r.before, r.after]), [[20, 21], [18, 17]]);
    assert.equal(JSON.stringify(w), snapshot);
    const agreed = reload(makePeace(w, transfer));
    assert.equal(agreed.regionOwnershipOverrides[area.id], host);
    assert.ok(!agreed.forces?.shares?.[area.id]);
    assert.equal(agreed.peaceTreaties.at(-1).terms.cessions.length, 1);
    assert.equal(JSON.stringify(w), snapshot);
  }
});

test("a country retaining a recognised piece of a region can still run its budget after peace", () => {
  for (const owner of [host, source]) {
    const w = dividedFront(owner);
    const signed = makePeace(w, options);
    const ready = reload(review(signed, { before: w }));
    for (const country of [host, source]) {
      assert.equal(ready.countryStats[country].continuity.progressionBlocked, false, country + " held by " + owner);
    }
    const tomorrow = morning(ready, now.gameDate);
    for (const country of [host, source]) {
      assert.equal(tomorrow.modernDayFinance.byPolity[country].date, addGameDays(now.gameDate, 1));
      assert.ok(tomorrow.modernDayFinance.byPolity[country].manufacturing > 0);
    }
  }
});
