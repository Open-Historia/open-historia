/*! Open Historia — the settlement that follows a coalition victory. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { assetSchedule } from "../Game/GameUI/conferenceTerms.js";
import { factoryRegions } from "./factoryRegions.js";
import { plantKinds } from "./factoryAtlas.js";
import { industryProduct } from "./industryProduct.js";
import { addGameDays } from "./gameDates.js";
import { pendingVictory, closingSettlement } from "./victorySettlement.js";
import { endConqueredWars, settleVictory } from "../Game/AI/warAndPeace.js";
import { victoryPatch } from "../Game/AI/victoryPatch.js";
import { occupationGroups } from "../Game/AI/standingContext.js";
import { allReportsFor, closingTreaties } from "../Game/GameUI/afterActionData.js";
import { normalizeWarOutcome, warsAwaitingOutcome } from "./warEndings.js";
import { renamePolityInWorld } from "../../server/polityRename.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const home = "Portugal", ally = "France", west = "Spain", east = "Italy";
const game = { ...read("game"), country: home, round: 4 };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const catalog = Object.entries(seed.regionOwnershipOverrides).map(([id, bakedOwner]) => ({ id, name: id, bakedOwner }));
const areas = country => catalog.filter(r => r.bakedOwner === country).map(r => r.id);
const titles = (world, country) => Object.keys(world.regionOwnershipOverrides)
  .filter(id => (world.regionSovereigntyOverrides[id] || world.regionOwnershipOverrides[id]) === country);
const now = { ...game, gameDate: addGameDays(game.gameDate, 1) };
const war = { id: "test-league", title: "League War", sideA: [home, ally], sideB: [west, east],
  status: "active", startedDate: game.gameDate };
const independent = { territory: "restored" };
const absorb = (country, by) => ({ ...independent, annexed: { country, by } });
const subdue = (subject, overlord) => ({ ...independent, puppet: { subject, overlord, kind: "satellite" },
  reparations: { payer: subject, receiver: overlord, share: .02, years: 5 } });
const reload = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const morning = (w, g) => advanceDailyEconomy({ world: w, baseWorld: w, game: g, scenarioId: "default",
  fromDate: g.gameDate, toDate: addGameDays(g.gameDate, 1), round: g.round });
const opening = morning({ ...origin, wars: [war] }, game);
const [first, second, third] = areas(west);

function occupied() {
  const regions = { ...opening.regionOwnershipOverrides }, titles = {};
  for (const id of areas(west)) { regions[id] = id === first ? ally : home; titles[id] = west; }
  for (const id of areas(east)) { regions[id] = ally; titles[id] = east; }
  return { ...opening, regionOwnershipOverrides: regions, regionSovereigntyOverrides: titles };
}
const win = (world = occupied(), winner = home) => reload(endConqueredWars(world, {
  winner, date: now.gameDate, round: now.round,
}));
const warIn = world => world.wars.find(w => w.id === war.id);
const review = (world, loser, winner = home) => pendingVictory(world, warIn(world), winner, loser);
const decision = (world, loser, terms, g = now, patch = {}) => victoryPatch({ game: g, world, events: [] }, {
  winner: g.country, warId: war.id, loser, stamp: review(world, loser, g.country)?.stamp, terms, ...patch,
}, { catalog, scenarioId: "default", t: v => v, nameOf: v => v, words: v => [v.territory] });

test("the war ends once, leaving a separate, durable decision for each defeated government", () => {
  const won = win(), ended = warIn(won);
  assert.equal(ended.status, "ended");
  assert.equal(ended.outcome?.settlement, "pending");
  assert.deepEqual(ended.outcome.lost, [west, east]);
  assert.deepEqual(warsAwaitingOutcome(won), []);
  const a = review(won, west), b = review(won, east);
  assert.equal(a.count, areas(west).length);
  assert.equal(b.count, areas(east).length);
  assert.equal(a.beneficiary, home);
  assert.equal(b.beneficiary, ally);
  assert.equal(a.occupiers.get(first), ally);
  assert.equal(a.occupiers.get(second), home);
  assert.equal(b.annexable, true);
  assert.equal(a.annexable, false);
  assert.notEqual(a.stamp, b.stamp);
  for (const name of [west, east, ally, "Germany"]) assert.equal(review(won, west, name), null);
  const claims = occupationGroups([{ controller: ally, sovereign: west, regionId: first },
    { controller: ally, sovereign: east, regionId: areas(east)[0] }], won);
  assert.ok(claims.every(row => !row.key && !row.ruling));
  const later = reload(morning(won, now));
  assert.equal(review(later, east).stamp, b.stamp);
  assert.equal(review(later, west).stamp, a.stamp);
});

const divide = { ...subdue(west, home), cessions: [{ region: first, to: ally }, { region: second, to: home }] };
const annex = absorb(east, ally);
const gdp = (w, name) => w.countryStats[name].economy.gdp;
const article = (w, name) => w.peaceTreaties.find(row => row.to === name);

test("two settlements keep their own borders, treasury, dates, treaty, and return of land", () => {
  const won = win(), original = structuredClone(won);
  const a = decision(won, west, divide);
  assert.ok(a?.world);
  assert.deepEqual(won, original);
  const signed = reload(a.world);
  assert.deepEqual(warIn(signed).outcome.pending, [east]);
  assert.deepEqual(warIn(signed).sideB, [west, east]);
  assert.equal(review(signed, west), null);
  assert.ok(review(signed, east));
  assert.equal(decision(signed, west, divide), null);
  assert.equal(signed.regionOwnershipOverrides[first], ally);
  assert.equal(signed.regionOwnershipOverrides[second], home);
  assert.equal(signed.regionOwnershipOverrides[third], west);
  assert.deepEqual(titles(signed, west), areas(west).slice(2));
  assert.deepEqual(titles(signed, east), areas(east));
  for (const id of areas(east)) assert.equal(signed.regionOwnershipOverrides[id], ally);
  assert.ok(signed.puppets.some(p => p.puppet === west && p.overlord === home && p.status === "active"));
  for (const name of [home, ally, west, east]) assert.ok(!signed.countryStats[name].continuity.progressionBlocked, name);
  assert.equal(signed.reparations[0].paidDays, 0);
  assert.equal(signed.peaceTreaties.length, 1);
  assert.deepEqual(article(signed, west).sides, [[home, ally], [west]]);
  assert.ok(closingSettlement(warIn(signed), article(signed, west)));
  const tomorrow = { ...now, gameDate: addGameDays(now.gameDate, 1) };
  const progressed = reload(morning(signed, now));
  assert.equal(progressed.reparations[0].paidDays, 1);
  const b = decision(progressed, east, annex, tomorrow);
  assert.ok(b?.world);
  const final = reload(b.world), ended = warIn(final);
  assert.equal(ended.outcome.settlement, "confirmed");
  assert.equal(ended.endedDate, now.gameDate);
  assert.equal(ended.outcome.date, tomorrow.gameDate);
  assert.deepEqual(ended.outcome.dissolved, [east]);
  assert.deepEqual(ended.sideB, [west, east]);
  assert.equal(final.peaceTreaties.length, 2);
  assert.equal(final.polityOverrides[east].status, "dissolved");
  assert.equal(gdp(final, ally), gdp(progressed, ally) + gdp(progressed, east));
  assert.equal(gdp(final, home), gdp(progressed, home));
  assert.equal(final.reparations[0].paidDays, 1);
  assert.equal(final.nationalTreasury.accounts.length, progressed.nationalTreasury.accounts.length - 1);
  assert.ok(!final.nationalTreasury.accounts.some(row => row.owner === east));
  assert.deepEqual(titles(final, east), []);
  assert.deepEqual(titles(final, west), areas(west).slice(2));
  assert.deepEqual(article(final, west), article(signed, west));
  assert.deepEqual(article(final, east).sides, [[home, ally], [east]]);
  for (const name of [west, east]) {
    const paper = article(final, name);
    assert.ok(closingSettlement(ended, paper));
    assert.ok(!closingSettlement(ended, { ...paper, id: "unused" }));
    assert.equal(review(final, name), null);
    assert.equal(decision(final, name, independent, tomorrow), null);
  }
  assert.equal(morning(final, tomorrow).reparations[0].paidDays, 2);
});

test("dissolving the first signatory preserves the second decision, including on the same day", () => {
  const won = win();
  const eastFirst = reload(decision(won, east, annex).world);
  assert.equal(warIn(eastFirst).outcome.settlement, "pending");
  assert.deepEqual(warIn(eastFirst).outcome.dissolved, [east]);
  assert.equal(review(eastFirst, west).stamp, review(won, west).stamp);
  const final = reload(decision(eastFirst, west, divide).world);
  assert.equal(warIn(final).outcome.settlement, "confirmed");
  assert.equal(final.peaceTreaties.length, 2);
  assert.equal(new Set(final.peaceTreaties.map(t => t.id)).size, 2);
  for (const treaty of final.peaceTreaties) assert.ok(closingSettlement(warIn(final), treaty));
  const other = reload(decision(reload(decision(won, west, divide).world), east, annex).world);
  assert.deepEqual(final.regionOwnershipOverrides, other.regionOwnershipOverrides);
  assert.deepEqual(final.regionSovereigntyOverrides, other.regionSovereigntyOverrides);
  for (const name of [home, ally, west]) assert.equal(gdp(final, name), gdp(other, name));
});

test("ally territory, an ally's money and the last title cannot be given away by tampering with a draft", () => {
  const won = win(), original = structuredClone(won);
  for (const [loser, terms] of [[west, absorb(west, home)], [west, absorb(west, ally)], [east, absorb(east, home)],
    [east, subdue(east, home)], [east, { ...independent, reparations: { payer: ally, receiver: east, share: .02, years: 5 } }],
    [west, { ...independent, reparations: { payer: west, receiver: ally, share: .02, years: 5 } }],
    [west, { ...divide, cessions: [{ region: first, to: home }] }],
    [west, { ...divide, cessions: [{ region: second, to: ally }] }],
    [west, { ...divide, cessions: [{ region: areas(east)[0], to: ally }] }],
    [west, { ...divide, cessions: areas(west).map(region => ({ region, to: region === first ? ally : home })) }],
    [west, { ...divide, cessions: [{ region: first, to: ally }, { region: first, to: ally }] }]]) {
    assert.equal(decision(won, loser, terms), null, JSON.stringify(terms));
  }
  assert.equal(decision(won, west, divide, now, { stamp: review(won, east).stamp }), null);
  assert.equal(decision(won, east, annex, game), null);
  assert.equal(decision({ ...won, nationalTreasury: { ...won.nationalTreasury, accounts: [] } }, east, annex), null);
  assert.equal(settleVictory(won, { winner: home, warId: war.id, date: now.gameDate, regions: catalog,
    terms: independent, stamp: review(won, west).stamp }), won);
  assert.deepEqual(won, original);
});

test("only protectorates and satellites can hold ground on the player's behalf", () => {
  for (const kind of ["client", "protectorate", "satellite"]) {
    const base = occupied();
    const won = win({ ...base, puppets: [{ id: "p", overlord: home, puppet: ally, status: "active", kind }] });
    const pass = kind !== "client";
    assert.equal(review(won, west).annexable, pass);
    assert.equal(review(won, east).beneficiary, pass ? home : ally);
    assert.equal(decision(won, east, subdue(east, home)) !== null, pass);
    if (!pass) {
      assert.equal(review(won, east).canSubordinate, false);
      assert.equal(decision(won, east, subdue(east, ally)), null);
    }
    const a = decision(won, west, absorb(west, home));
    assert.equal(!!a, pass);
    if (pass) assert.equal(a.world.regionOwnershipOverrides[first], home);
  }
});

test("a province split between partners goes back intact, a third party's foothold blocks the conference", () => {
  const share = name => {
    const w = occupied();
    return { ...w, forces: { ...w.forces, bases: { [first]: ally },
      tree: { v: 1, names: [ally, name], regions: { [first]: { c: [0, 20, 0, 20], h: [0, 1, 1, 1] } } },
      shares: { [first]: { [ally]: .6, [name]: .4 } } } };
  };
  const shared = win(share(home));
  assert.equal(review(shared, west).divided, 1);
  assert.equal(review(shared, west).annexable, false);
  assert.equal(decision(shared, west, divide), null);
  const a = decision(shared, west, independent);
  assert.ok(a?.world);
  assert.equal(a.world.regionOwnershipOverrides[first], west);
  assert.equal(a.world.forces?.shares?.[first], undefined);
  assert.equal(review(win(share("Germany")), west), null);
  assert.equal(warIn(win(share(west))).status, "active");
});

test("a neutral occupation, a fresh war or a different delegation invalidates only the affected decision", () => {
  const won = win(), stamp = review(won, west).stamp;
  const moved = { ...won, regionOwnershipOverrides: { ...won.regionOwnershipOverrides, [third]: ally } };
  assert.notEqual(review(moved, west).stamp, stamp);
  assert.equal(decision(moved, west, divide, now, { stamp }), null);
  const changed = { ...won, regionOwnershipOverrides: { ...won.regionOwnershipOverrides, [third]: "Germany" } };
  for (const world of [changed, { ...won, wars: [...won.wars, { ...war, startedDate: now.gameDate, sideB: [west], id: "return" }] }]) {
    assert.equal(review(world, west), null);
    assert.equal(decision(world, west, independent, now, { stamp }), null);
    assert.ok(review(world, east));
    const updated = win(world);
    assert.equal(review(updated, west), null);
    assert.ok(review(updated, east));
    if (world !== changed) {
      const newer = updated.wars.find(w => w.id === "return");
      assert.ok(pendingVictory(updated, newer, home, west));
    }
  }
});

test("duplicate ledgers reserve a defeat once, whichever entry is first", () => {
  const base = occupied(), twin = { ...war, id: "narrow", sideB: [west] };
  for (const wars of [[twin, war], [war, twin]]) {
    const won = win({ ...base, wars });
    assert.ok(review(won, west));
    assert.equal(won.wars.filter(w => w.outcome?.settlement === "pending").length, 1);
    const [group] = occupationGroups([{ controller: ally, sovereign: west, regionId: first }], won);
    assert.equal(group.ruling, "");
    assert.equal(group.key, "");
    assert.equal(group.war.id, war.id);
    assert.deepEqual(warsAwaitingOutcome(won), []);
    assert.deepEqual(warIn(decision(won, west, independent).world).outcome.pending, [east]);
  }
});

test("a change of name updates the seat, not the signature on a treaty already made", () => {
  const signed = decision(win(), west, divide).world;
  const rename = (world, country) => reload(renamePolityInWorld(world, country, country + " II").world);
  const renamed = rename(rename(rename(signed, west), east), home);
  const ended = warIn(renamed);
  assert.deepEqual(ended.outcome.pending, [east + " II"]);
  assert.deepEqual(ended.outcome.lost, [west + " II", east + " II"]);
  assert.equal(ended.outcome.chair, home + " II");
  assert.equal(ended.outcome.signatures[0].country, west + " II");
  assert.deepEqual(article(renamed, west), article(signed, west));
  assert.ok(closingSettlement(ended, article(renamed, west)));
  assert.ok(review(renamed, east + " II", home + " II"));
  assert.equal(review(renamed, west + " II", home + " II"), null);
});

test("the war report shows each signature to the participants and skips earlier agreements or the wrong war", () => {
  const a = decision(win(), west, divide).world;
  const final = reload(decision(a, east, annex).world);
  const papers = final.peaceTreaties;
  const old = { ...papers[0], id: "another" };
  const full = { ...final, peaceTreaties: [old, ...papers, { ...old, left: [west] }, { ...old, warId: "another" }] };
  for (const name of [home, ally, west, east]) {
    const reports = allReportsFor(full, name);
    assert.equal(reports.length, 1);
    assert.deepEqual(closingTreaties(full, reports[0], name), papers);
    assert.deepEqual(closingTreaties(full, reports[0], "Germany"), []);
  }
  assert.deepEqual(allReportsFor(full, "Germany"), []);
  const ended = warIn(full);
  const history = ended.outcome;
  assert.deepEqual(normalizeWarOutcome(history), history);
  for (const change of [{ chair: east }, { pending: [west], settlement: "pending" },
    { signatures: [...history.signatures, history.signatures[0]] },
    { signatures: [{ ...history.signatures[1], country: "Germany" }] },
    { signatures: [{ ...history.signatures[1], date: "bad" }] }]) {
    assert.equal(normalizeWarOutcome({ ...history, ...change }).settlement, undefined);
  }
});

test("a large transfer cannot be silently cut to the first forty regions", () => {
  const country = "United States", all = areas(country);
  const terrain = { ...opening.regionOwnershipOverrides }, titlesAtStart = {};
  const cessions = [];
  for (const [i, region] of all.entries()) {
    const to = i % 3 ? home : ally;
    titlesAtStart[region] = country;
    terrain[region] = to;
    if (i) cessions.push({ region, to });
  }
  assert.ok(cessions.length > 100);
  const won = win({ ...opening, regionOwnershipOverrides: terrain, regionSovereigntyOverrides: titlesAtStart,
    wars: [{ ...war, sideB: [country] }] });
  const result = decision(won, country, { ...independent, cessions });
  assert.ok(result?.world);
  const after = reload(result.world);
  assert.deepEqual(article(after, country).terms.cessions, cessions);
  assert.deepEqual(titles(after, country), [all[0]]);
  for (const { region, to } of cessions) assert.equal(after.regionOwnershipOverrides[region], to);
});

test("the manufacturing schedule is a preview of the same factories that open for business after signing", () => {
  const won = win(), before = structuredClone(won), westSeat = review(won, west);
  const claims = new Map(divide.cessions.map(row => [row.region, row.to]));
  const plan = assetSchedule(won, westSeat, claims);
  const current = industryProduct(won, west);
  assert.equal(plan.regions.size, areas(west).length);
  assert.deepEqual(plan.countries.map(row => row.name), [home, ally, west]);
  assert.deepEqual(won, before);
  const w = reload(decision(won, west, divide).world);
  const areasAfter = factoryRegions(w).areas;
  for (const level of plan.countries) {
    const rows = areas(west).map(id => areasAfter.get(id)).filter(area => area.title === level.name);
    assert.ok(rows.every(area => area.secure && area.title === area.owner));
    for (const kind of plantKinds) assert.equal(level[kind], rows.reduce((n, area) => n + area[kind], 0));
    assert.equal(level.output, rows.reduce((n, area) => n + current.area(area), 0));
  }
  for (const id of areas(east)) assert.ok(!areasAfter.get(id).secure);
  assert.equal(assetSchedule({ ...won, regionOwnershipOverrides: {} }, westSeat, claims), null);
});

test("a multiplayer host, guest or roster cannot submit a single-player settlement", async () => {
  const { setSharedGameRole } = await import("../multiplayer/client/sharedGameBridge.js");
  const won = win();
  for (const role of ["host", "guest"]) {
    setSharedGameRole(role);
    try {
      assert.equal(decision(won, west, independent), null);
    } finally {
      setSharedGameRole("");
    }
  }
  assert.equal(decision(won, west, independent, { ...now, humanCountries: [home, ally] }), null);
  assert.ok(decision(won, west, independent));
});
