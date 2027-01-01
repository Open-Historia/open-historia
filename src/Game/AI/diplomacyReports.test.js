/*! Open Historia — between-turn diplomatic reports. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { seedOpeningEconomy } from "../../runtime/modernDayEconomy.js";
import { priceTrade, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { clockInterruption } from "../../runtime/continuousDay.js";
import { clockReasons } from "../../runtime/continuousClock.js";
import { dayReports, personalNews, mayReadEvent } from "../../runtime/clockNews.js";
import { declarationFor } from "../../runtime/warDeclaration.js";
import { declarationPatch } from "./declareWar.js";
import { offerPeace, playerDiplomacy } from "./warAndPeace.js";
import { negotiatedPatch } from "./negotiatedPatch.js";
import { diplomacyPatch, expiryReports, includeExpiries } from "./diplomacyReports.js";

const read = k => JSON.parse(readFileSync(new URL("../../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const actor = "United States", target = "Japan", ally = "Spain";
const game = { ...read("game"), country: actor, round: 7 };
const scenarioId = "default";
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, scenarioId));
const declare = scenarioId => declarationPatch({ game, world: origin, events: [] },
  { actor, target, review: declarationFor(origin, actor, target).review }, "War declared", [], { scenarioId, nameOf: key => "*" + key });
const press = (before, after, events = []) => diplomacyPatch({ game, world: before, events }, after, scenarioId, key => key, key => "*" + key);
const economy = world => world.countryStats[target].economy;

test("declaring war and signing peace restore the same trade rates immediately, without advancing payments", () => {
  const opening = declare(scenarioId);
  assert.equal(opening.events.length, 2);
  assert.equal(opening.events[1].title, "International response · *United States / *Japan");
  assert.equal(opening.events[1].warId, opening.events[0].warId);
  assert.equal(opening.events[1].date, game.gameDate);
  assert.equal(opening.events[0].description, "*United States / *Japan");
  assert.ok(tradeMarkets(opening.world).get(target).enemies.includes(actor));
  assert.ok(economy(opening.world).gdpGrowth < economy(origin).gdpGrowth);
  assert.deepEqual(economy(opening.world), economy(priceTrade(opening.world)));
  assert.deepEqual(economy(declare("mod").world), economy(origin));
  const terms = { territory: "restored", reparations: { payer: target, share: .02, years: 2 } };
  const proposal = offerPeace(opening.world, { from: target, to: actor, date: game.gameDate, round: game.round, players: [actor], terms });
  assert.equal(press(opening.world, proposal.world).events, undefined);
  const answer = (world, op) => playerDiplomacy(world, { op, ref: proposal.offer.id, country: actor,
    players: [actor], date: game.gameDate, round: game.round });
  assert.equal(press(proposal.world, answer(proposal.world, "decline").world).events, undefined);
  const signed = press(proposal.world, answer(proposal.world, "accept").world, opening.events);
  assert.equal(signed.events.length, 3);
  assert.equal(signed.events[2].title, "War ended");
  assert.equal(signed.events[2].warId, opening.events[0].warId);
  const closed = tradeMarkets(opening.world).get(actor).issuers.length;
  assert.ok(closed > 0);
  assert.equal(signed.events[2].description, "*United States / *Japan\nSanctions lifted · " + closed);
  assert.equal(signed.events[2].date, game.gameDate);
  assert.equal(signed.world.reparations[0].paidDays, 0);
  assert.deepEqual(economy(signed.world), economy(origin));
  assert.deepEqual(economy(priceTrade(signed.world)), economy(signed.world));
  assert.equal(answer(signed.world, "accept").error, "not-open");
  const restored = normalizeWorldState(JSON.parse(JSON.stringify(signed.world)));
  assert.deepEqual(dayReports({ before: signed.world, after: restored, country: actor }), []);
  assert.equal(restored.reparations.length, 1);
  assert.equal(restored.reparations[0].paidDays, 0);
});

test("a new belligerent receives the same war record, clock pause and trade closure as a new declaration", () => {
  const war = { id: "pact", status: "active", sideA: [target], sideB: [ally], startedDate: game.gameDate };
  const before = { ...origin, wars: [war] };
  const joined = { ...before, wars: [{ ...war, sideB: [ally, actor] }] };
  const settled = press(before, joined);
  assert.equal(settled.events.length, 1);
  assert.equal(settled.events[0].title, "Joined the war");
  assert.equal(settled.events[0].warId, "pact");
  assert.match(settled.events[0].description, /Allies · \*Spain\s+Opponents · \*Japan/);
  assert.equal(settled.events[0].description.split(actor).length, 2);
  assert.equal(clockInterruption(before, joined, actor), clockReasons.war);
  assert.equal(clockInterruption(before, joined, ally), "");
  assert.equal(clockInterruption(joined, joined, actor), "");
  assert.ok(tradeMarkets(settled.world).get(actor).enemies.includes(target));
  assert.ok(economy(settled.world).gdpGrowth < economy(priceTrade(before)).gdpGrowth);
  assert.equal(press(before, { ...joined, wars: [{ ...joined.wars[0], secret: true }] }).events, undefined);
});

test("private pacts stay with their parties, across signature and expiry, with no text repeated in public news", () => {
  const pact = { id: "pact", type: "trade_economic", status: "active", title: "Test", terms: "Never print this",
    parties: [actor, target], secret: true };
  const before = { agreements: [] };
  const active = { agreements: [pact] };
  const ended = { agreements: [{ ...pact, status: "ended" }] };
  for (const [from, to] of [[before, active], [active, ended]]) {
    const report = country => dayReports({ before: from, after: to, country });
    assert.deepEqual(report(ally), []);
    const [item] = report(actor);
    assert.deepEqual(item.audience, [actor]);
    assert.ok(!JSON.stringify(item).includes(pact.terms));
    assert.ok(!mayReadEvent(item, ally));
  }
  const news = { kind: "world", source: "espionage", concerns: [ally, target] };
  assert.equal(personalNews(news, actor), false);
  assert.equal(personalNews(news, target), true);
});

test("an agreement signed in an ordinary chat changes supply on the spot and keeps the conversation private", () => {
  const exposed = priceTrade({ ...origin, modernDayTrade: { version: 1,
    sanctions: [{ from: actor, target, sector: "all", date: game.gameDate }] } });
  const country = "Canada";
  const terms = "Let's sign a trade agreement.";
  const state = { world: exposed, game: { ...game, country: target }, chats: [
    { id: "thread", countries: [{ name: country }], messages: [
      { id: "q", speaker: target, role: "user", text: terms },
      { id: "a", speaker: country, role: "leader", text: "Agreed." },
    ] },
  ] };
  const signed = input => negotiatedPatch(input,
    { chatId: "thread", askId: "q", answerId: "a", target: country, scenarioId }, null, k => k, k => k);
  const accord = signed(state);
  assert.ok(tradeMarkets(accord.world).get(target).partners.includes(country));
  assert.ok(economy(accord.world).gdpGrowth > economy(exposed).gdpGrowth);
  assert.deepEqual(economy(accord.world), economy(priceTrade(accord.world)));
  assert.equal(accord.events.length, 1);
  assert.deepEqual(accord.events[0].audience, [target]);
  assert.equal(accord.events[0].date, game.gameDate);
  assert.ok(!JSON.stringify(accord.events).includes(terms));
  assert.equal(signed({ ...state, ...accord }), null);
  // A partner without a surplus signs the same deal but cannot supply the
  // missing imports. No bonus is attached to the signature alone.
  const partnership = name => {
    const other = { ...state.chats[0], countries: [{ name }],
      messages: [state.chats[0].messages[0], { ...state.chats[0].messages[1], speaker: name }] };
    return negotiatedPatch({ ...state, chats: [other] },
      { chatId: "thread", askId: "q", answerId: "a", target: name, scenarioId }, null, k => k, k => k).world;
  };
  const neutral = partnership("Finland");
  assert.ok(tradeMarkets(neutral).get(target).partners.includes("Finland"));
  assert.deepEqual(economy(neutral), economy(exposed));
  // Spain buys some of the goods previously sold to the United States.
  // Shipping is cheaper only on the volume actually sold to the new partner.
  const redirected = partnership(ally);
  const flow = tradeMarkets(redirected).get(target).rows.industry;
  assert.ok(flow.customers.some(c => c.name === ally));
  assert.ok(flow.rerouteCost < flow.redirected * .10 && flow.rerouteCost > flow.redirected * .05);
  assert.equal(economy(redirected).inflation, economy(exposed).inflation);
  assert.ok(economy(redirected).gdpGrowth > economy(exposed).gdpGrowth);
});

test("a jump dates the resumption once, before the next fight and only if the war survives", () => {
  const opening = { id: "bay", status: "ceasefire", sideA: [actor], sideB: [target], startedDate: "2016-01-02", ceasefireUntil: "2016-02-05" };
  const again = { ...opening, id: "copy", sideA: [target], sideB: [actor] };
  const active = { ...opening, status: "active", ceasefireUntil: undefined };
  const finished = { ...game, gameDate: "2016-02-10" };
  const reports = (war, existing = [], at = finished) =>
    expiryReports({ wars: [opening] }, { wars: [war] }, "2016-02-01", at, existing, text => text, name => name);
  const resumed = reports(active);
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].date, opening.ceasefireUntil);
  assert.equal(resumed[0].warId, opening.id);
  assert.equal(resumed[0].title, "Fighting resumed");
  assert.ok(resumed[0].description.includes(target));
  assert.deepEqual(reports(active, resumed), []);
  assert.deepEqual(reports({ ...active, private: true }), []);
  assert.deepEqual(reports({ ...active, status: "ended", endedDate: "2016-02-04" }), []);
  assert.deepEqual(reports(active, [], { ...game, gameDate: "2016-02-04" }), []);
  assert.equal(reports(active, [], { ...game, gameDate: opening.ceasefireUntil }).length, 1);
  assert.equal(expiryReports({ wars: [opening, again] }, { wars: [active, { ...again, status: "active" }] },
    "2016-02-01", finished, [], s => s, s => s).length, 1);
  const timeline = [{ id: "old", date: "2016-02-01" }, { id: "a", date: "2016-02-03" }, { id: "b", date: opening.ceasefireUntil }];
  includeExpiries(timeline, resumed, new Set(["a", "b"]));
  assert.deepEqual(timeline.map(row => row.id), ["old", "a", resumed[0].id, "b"]);
});
