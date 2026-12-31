/*! Open Historia — war weariness, alliances coming due, and peace on terms: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/warAndPeace.test.js
//
// "A peace offer the player accepts or declines, with war weariness." "Also
// have war weariness, wars that end with terms and reparations." "Alliances
// that pull members into wars, with broken treaties costing reputation."
//
// Needs node_modules: gameState.js reaches assets.js.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeWorldState } from "../../runtime/gameState.js";
import { TERRITORY_AS_HELD, TERRITORY_RESTORED, readTermsLine, readTreatyLines } from "../../runtime/peaceTerms.js";
import { WEARINESS_A_YEAR, wearinessOf } from "../../runtime/warWeariness.js";
import { FILTERED_WORLD_KEY_NAMES, PUBLIC_WORLD_KEYS } from "../../multiplayer/host/projection.js";
import { buildPeaceBlock } from "./peacePrompt.js";
import { turnAgreements } from "./agreementEngine.js";
import { playerFronts } from "../GameUI/warRoomData.js";
import {
  acceptPeaceOffer,
  answerCallToArms,
  answerPeaceProposal,
  declinePeaceOffer,
  endConqueredWars,
  endWarsOnPuppets,
  groundReader,
  makePeace,
  offerPeace,
  peaceImpacts,
  playerDiplomacy,
  proposePeace,
  regionHoldingsFromWorld,
  turnDays,
  turnWarAndPeace,
  withReputation,
} from "./warAndPeace.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").split("\r\n").join("\n");

// Aland (ten regions) and Borduria (ten) at war since the spring; Aland has taken three of Borduria's.
const WAR = { id: "war-1", title: "The Border War", status: "active", sideA: ["Aland"], sideB: ["Borduria"], startedDate: "1914-03-01", lastUpdatedDate: "1914-03-01" };
const regions = (prefix, owner, count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`${prefix}${index + 1}`, owner]));
const world = (extra = {}) => normalizeWorldState({
  customRegions: true,
  regionOwnershipOverrides: { ...regions("a", "Aland", 10), ...regions("b", "Borduria", 7), b8: "Aland", b9: "Aland", b10: "Aland", ...regions("c", "Cisland", 4) },
  regionSovereigntyOverrides: { b8: "Borduria", b9: "Borduria", b10: "Borduria" },
  polityOverrides: Object.fromEntries(["Aland", "Borduria", "Cisland"].map((name) => [name, { code: name, name, aliases: [], color: "", note: "" }])),
  countryStats: {
    Aland: { population: { total: 20e6 }, economy: { gdp: 4e11, publicDebt: 50 }, indices: { internationalReputation: 60 } },
    Borduria: { population: { total: 20e6 }, economy: { gdp: 2e11, publicDebt: 40 } },
  },
  wars: [WAR],
  ...extra,
});
const holder = (state, id) => state.regionOwnershipOverrides[id];
const sovereign = (state, id) => state.regionSovereigntyOverrides[id] ?? state.regionOwnershipOverrides[id];
const war = (state) => state.wars.find((entry) => entry.id === "war-1");

test("how a war stands on the ground is read from who holds what of whose", () => {
  const state = world();
  const held = regionHoldingsFromWorld(state);
  assert.deepEqual([held.get("aland"), held.get("borduria"), held.get("cisland")], [13, 7, 4]);
  const ground = groundReader(state, held);
  // Borduria has lost three of its ten regions; Aland holds three of Borduria's ten.
  assert.deepEqual(ground("war-1", "Borduria"), { lost: 0.3, taken: 0 });
  assert.deepEqual(ground("war-1", "Aland"), { lost: 0, taken: 0.3 });
  assert.deepEqual(ground("war-1", "Cisland"), { lost: 0, taken: 0 }, "no part of that war");
  assert.deepEqual(ground("no-such-war", "Aland"), { lost: 0, taken: 0 });
});

test("a peace that leaves each side what it holds cedes the ground taken; one that restores the borders gives it back", () => {
  const state = world();
  assert.deepEqual(peaceImpacts(state, WAR, TERRITORY_AS_HELD).regionTransfers.map((entry) => [entry.regionId, entry.fromCode, entry.toCode, entry.basis]), [["b8", "Borduria", "Aland", "treaty"], ["b9", "Borduria", "Aland", "treaty"], ["b10", "Borduria", "Aland", "treaty"]]);
  const ceded = makePeace(state, { warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_AS_HELD, reparations: { payer: "Borduria", receiver: "Aland", share: 0.02, years: 5 } }, date: "1915-01-10", round: 9, by: "offer" });
  // The war is over, on that date, and says on what terms.
  assert.deepEqual([war(ceded).status, war(ceded).endedDate], ["ended", "1915-01-10"]);
  assert.ok(war(ceded).note.startsWith("Peace: each side keeps the ground it holds; Borduria pays Aland reparations of 2% of its economy a year for 5 years"));
  // The three regions are Aland's now, in law as in fact, and nobody disputes them.
  for (const id of ["b8", "b9", "b10"]) assert.deepEqual([holder(ceded, id), sovereign(ceded, id)], ["Aland", "Aland"], id);
  assert.deepEqual(ceded.regionSovereigntyOverrides, {});
  assert.equal(holder(ceded, "b1"), "Borduria");
  // Reparations begin, and the peace is kept for the story to tell.
  assert.deepEqual(ceded.reparations.map((entry) => [entry.payer, entry.receiver, entry.share, entry.days, entry.paidDays]), [["Borduria", "Aland", 0.02, 1825, 0]]);
  assert.deepEqual(ceded.peaceTreaties.map((entry) => [entry.warId, entry.title, entry.date, entry.round, entry.from, entry.to, entry.terms.territory, entry.by]), [["war-1", "The Border War", "1915-01-10", 9, "Borduria", "Aland", TERRITORY_AS_HELD, "offer"]]);

  // A white peace: the regions go back, and nothing is owed.
  const restored = makePeace(state, { warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_RESTORED }, date: "1915-01-10", round: 9, by: "settled" });
  for (const id of ["b8", "b9", "b10"]) assert.deepEqual([holder(restored, id), sovereign(restored, id)], ["Borduria", "Borduria"], id);
  assert.deepEqual([restored.regionSovereigntyOverrides, restored.reparations, war(restored).status, restored.peaceTreaties[0].by], [{}, [], "ended", "settled"]);
  assert.deepEqual(restored.regionClaimants ?? {}, {}, "and nobody is left claiming them");
  // A third country's land is no part of it; a war that is not being fought is not ended twice.
  assert.equal(holder(restored, "c1"), "Cisland");
  assert.equal(makePeace(restored, { warId: "war-1", terms: {}, date: "1915-02-01", round: 10 }), restored);
  assert.equal(makePeace(state, { warId: "no-such-war", terms: {} }), state);
});

test("an offer of peace is taken or turned down by the country it was made to", () => {
  const offer = { id: "peace:war-1:borduria:8", warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_AS_HELD }, date: "1915-01-01", round: 8, status: "open" };
  const state = world({ peaceOffers: [offer] });
  const taken = acceptPeaceOffer(state, offer.id, { date: "1915-01-10", round: 8 });
  assert.deepEqual([war(taken).status, taken.peaceOffers[0].status, holder(taken, "b9"), sovereign(taken, "b9")], ["ended", "accepted", "Aland", "Aland"]);
  const refused = declinePeaceOffer(state, offer.id, { round: 8 });
  assert.deepEqual([war(refused).status, refused.peaceOffers[0].status, refused.peaceOffers[0].answeredRound], ["active", "declined", 8]);
  // Answered once: a second answer changes nothing.
  assert.equal(acceptPeaceOffer(taken, offer.id, { date: "1915-01-11", round: 8 }), taken);
  assert.equal(declinePeaceOffer(refused, offer.id, { round: 9 }), refused);
  // Through the one door a person's answer comes in by, whoever's screen it is.
  const act = (op, country, ref = offer.id) => playerDiplomacy(state, { op, ref, country, players: ["Aland"], date: "1915-01-10", round: 8 });
  assert.deepEqual([act("accept", "Aland").error, act("accept", "Aland").accepted, act("accept", "Aland").to], ["", true, "Borduria"]);
  assert.equal(war(act("accept", "Aland").world).status, "ended");
  assert.deepEqual([act("decline", "Aland").error, act("decline", "Aland").accepted], ["", false]);
  assert.equal(act("accept", "Cisland").error, "not-yours", "nobody answers for another country");
  assert.equal(act("accept", "Aland", "no-such-offer").error, "not-open");
  assert.equal(act("dance", "Aland").error, "unknown");
  assert.equal(act("accept", "").error, "nobody");
  assert.equal(act("accept", "Cisland").world, state);
});

// "each country making its own peace while the war goes on for the rest" (the owner, 2026-11-15, on peace in
// shared games). Germany and Italy, both played, fought France; France offered Germany peace and Germany took it:
// Italy's war was over too, and the French land Italy had taken went back. Italy was never asked.
test("a person's peace is their own: beside another person, they leave the war, which goes on for the rest", () => {
  const offers = [
    { id: "peace:war-1:borduria:8", warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_RESTORED }, date: "1915-01-01", round: 8, status: "open" },
    { id: "peace:war-1:borduria:8b", warId: "war-1", from: "Borduria", to: "Cisland", terms: { territory: TERRITORY_AS_HELD }, date: "1915-01-01", round: 8, status: "open" },
  ];
  const state = world({
    wars: [{ ...WAR, sideA: ["Aland", "Cisland"] }],
    // Aland holds b8 and b9 of Borduria's, Cisland b10, and Borduria a10 of Aland's.
    regionOwnershipOverrides: { ...regions("a", "Aland", 9), a10: "Borduria", ...regions("b", "Borduria", 7), b8: "Aland", b9: "Aland", b10: "Cisland", ...regions("c", "Cisland", 4) },
    regionSovereigntyOverrides: { a10: "Aland", b8: "Borduria", b9: "Borduria", b10: "Borduria" },
    peaceOffers: offers,
  });
  const players = ["Aland", "Cisland"];
  const taken = acceptPeaceOffer(state, offers[0].id, { date: "1915-01-10", round: 8, players });
  // Aland is out; the war goes on between Cisland and Borduria.
  assert.deepEqual([war(taken).status, war(taken).sideA, war(taken).sideB], ["active", ["Cisland"], ["Borduria"]]);
  // The ground between Aland and Borduria is settled by the terms, and none of Cisland's.
  assert.deepEqual(["b8", "b9", "a10", "b10"].map((id) => holder(taken, id)), ["Borduria", "Borduria", "Aland", "Cisland"]);
  assert.equal(sovereign(taken, "b10"), "Borduria", "what Cisland holds of Borduria's is still theirs to fight over");
  // It is kept as a separate peace; Cisland's own offer still waits for Cisland.
  assert.deepEqual(taken.peaceTreaties.map((treaty) => [treaty.from, treaty.to, treaty.left]), [["Borduria", "Aland", ["Aland"]]]);
  assert.deepEqual(taken.peaceOffers.map((offer) => offer.status), ["accepted", "open"]);
  // The same answer through the one door, whoever's screen it came from.
  const door = playerDiplomacy(state, { op: "accept", ref: offers[0].id, country: "Aland", players, date: "1915-01-10", round: 8 });
  assert.deepEqual([door.error, war(door.world).sideA], ["", ["Cisland"]]);
  // Then Cisland takes its own: nobody else plays in it now, and the war is over.
  const both = acceptPeaceOffer(taken, offers[1].id, { date: "1915-01-20", round: 8, players });
  assert.deepEqual([war(both).status, holder(both, "b10"), sovereign(both, "b10")], ["ended", "Cisland", "Cisland"]);
  // With one person in the war, as in a game played alone, a peace ends the war for the AI's countries beside them.
  const alone = acceptPeaceOffer(state, offers[0].id, { date: "1915-01-10", round: 8, players: ["Aland"] });
  assert.deepEqual([war(alone).status, holder(alone, "b10"), alone.peaceTreaties[0].left], ["ended", "Borduria", undefined]);
  // No peace takes a country out of a war a person who did not make it still fights it in.
  const crossed = world({ wars: [{ ...WAR, sideA: ["Aland", "Cisland"], sideB: ["Borduria", "Dorland"] }] });
  assert.equal(makePeace(crossed, { warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_RESTORED }, date: "1915-01-10", round: 8, players: ["Aland", "Cisland", "Dorland"] }), crossed);
  // The next period's story is told it as what it is: the war goes on.
  const told = buildPeaceBlock({ world: taken, game: { round: 8 }, players });
  assert.match(told, /Separate peace made since the last period \(whoever left the war is already out of it in the ledger, and the war goes on for the rest/);
  assert.match(told, /The Border War: Borduria and Aland made peace on 1915-01-10, and Aland left the war; /);
  assert.doesNotMatch(told, /Peace made by the game or a player since the last period/);
});

test("a person puts terms of their own, and they wait, open, for the enemy's leader to answer in the chat", () => {
  const put = (terms, players = ["Aland"]) => proposePeace(world(), { warId: "war-1", from: "Aland", terms, players, date: "1915-01-10", round: 8, chatId: "chat-b", messageId: "msg-terms" });
  const cede = { territory: TERRITORY_AS_HELD };
  const waiting = put(cede);
  assert.deepEqual([waiting.reason, waiting.to, war(waiting.world).status], ["", "Borduria", "active"], "nothing is decided by the numbers");
  assert.deepEqual(waiting.offer, { id: "peace:war-1:aland:8", warId: "war-1", from: "Aland", to: "Borduria", terms: { territory: TERRITORY_AS_HELD, reparations: null }, date: "1915-01-10", round: 8, status: "open", source: "player", chatId: "chat-b", messageId: "msg-terms" });
  // An enemy a person plays is theirs to answer, and is not answered here.
  assert.equal(put(cede, ["Aland", "Borduria"]).reason, "played");
  assert.equal(proposePeace(world(), { warId: "war-1", from: "Cisland", terms: cede }).reason, "not-in-war");
  assert.equal(proposePeace(world({ wars: [{ ...WAR, status: "ended" }] }), { warId: "war-1", from: "Aland", terms: cede }).reason, "no-war");
  const door = playerDiplomacy(world({ warWeariness: [{ country: "Borduria", value: 99 }] }), { op: "propose", ref: "war-1", terms: cede, country: "Aland", players: ["Aland"], date: "1915-01-10", round: 8 });
  assert.deepEqual([door.error, door.accepted, door.offerId, war(door.world).status], ["", false, "peace:war-1:aland:8", "active"], "however spent the enemy, it is its leader who answers");

  // Its leader's reply: accept, and the war ends on the player's terms.
  const answer = (verdict, state = waiting.world) => answerPeaceProposal(state, { from: "Borduria", to: "Aland", verdict, players: ["Aland"], date: "1915-01-12", round: 8, chatId: "chat-b", messageId: "msg-reply" });
  const yes = answer({ verdict: "accept" });
  assert.deepEqual([yes.outcome, war(yes.world).status, yes.world.peaceOffers[0].status, yes.world.peaceTreaties[0].by, holder(yes.world, "b9"), sovereign(yes.world, "b9")], ["peace", "ended", "accepted", "proposal", "Aland", "Aland"]);
  // Decline: the war goes on, and the terms are answered.
  const no = answer({ verdict: "decline" });
  assert.deepEqual([no.outcome, war(no.world).status, no.world.peaceOffers[0].status], ["declined", "active", "declined"]);
  // Counter: the player's terms are turned down, and its own put before the player, on its reply.
  const counter = answer({ verdict: "counter", terms: { territory: TERRITORY_RESTORED } });
  assert.deepEqual([counter.outcome, war(counter.world).status], ["offered", "active"]);
  assert.deepEqual(counter.world.peaceOffers.map((offer) => [offer.from, offer.to, offer.status, offer.source ?? "", offer.messageId ?? ""]), [["Aland", "Borduria", "declined", "player", "msg-terms"], ["Borduria", "Aland", "open", "counter", "msg-reply"]]);
  // A reply that says nothing of the terms leaves them open; an accept with nothing put does nothing.
  assert.equal(answer(null).outcome, "");
  assert.equal(answer({ verdict: "accept" }, world()).outcome, "");
  assert.equal(war(answer({ verdict: "accept" }, world()).world).status, "active");
  // Unasked, a leader may offer peace itself in its reply.
  const offered = answer({ verdict: "offer", terms: { territory: TERRITORY_AS_HELD } }, world());
  assert.deepEqual(offered.world.peaceOffers.map((offer) => [offer.from, offer.to, offer.source]), [["Borduria", "Aland", "chat"]]);
});

// "Peace between people: offers between players, each country making its own peace" (the owner, 2026-11-15). Every
// door was shut for a side with a person on it: "That side is led by another player", and a war between two people
// ended only by conquest.
test("terms of peace are put to another player by name, who takes or declines them, and each country makes its own peace", () => {
  const cede = { territory: TERRITORY_RESTORED };
  const people = ["Aland", "Borduria"];
  const put = (state, players, extra = {}) => proposePeace(state, { warId: "war-1", from: "Aland", to: "Borduria", terms: cede, players, date: "1915-01-10", round: 8, ...extra });
  const offered = put(world(), people);
  assert.deepEqual([offered.reason, offered.to, offered.offer.from, offered.offer.status], ["", "Borduria", "Aland", "open"]);
  // Theirs to answer, through the same door as any offer; nobody else's.
  const act = (state, op, country, players = people) => playerDiplomacy(state, { op, ref: offered.offer.id, country, players, date: "1915-01-12", round: 8 });
  assert.equal(act(offered.world, "accept", "Aland").error, "not-yours");
  const taken = act(offered.world, "accept", "Borduria");
  assert.deepEqual([taken.error, war(taken.world).status, holder(taken.world, "b9")], ["", "ended", "Borduria"], "the two of them, and nobody else, in it: the war is over");
  assert.deepEqual([war(act(offered.world, "decline", "Borduria").world).status], ["active"]);
  // The story tells it as theirs: the AI answers none of it.
  const told = buildPeaceBlock({ world: offered.world, game: { round: 8 }, players: people });
  assert.match(told, /Offers of peace that wait for an answer \(the answer is theirs: write none, and the war goes on meanwhile\):\n- Aland has offered Borduria peace/);
  assert.doesNotMatch(told, /Offers of peace a player has made/);
  // With another player beside Aland, Aland's peace takes only Aland out.
  const beside = world({ wars: [{ ...WAR, sideA: ["Aland", "Cisland"] }] });
  const three = ["Aland", "Borduria", "Cisland"];
  const separate = act(put(beside, three).world, "accept", "Borduria", three);
  assert.deepEqual([war(separate.world).status, war(separate.world).sideA, war(separate.world).sideB], ["active", ["Cisland"], ["Borduria"]]);
  // Another player fighting on against each of the two: no peace can take either out yet.
  const crossed = world({ wars: [{ ...WAR, sideA: ["Aland", "Cisland"], sideB: ["Borduria", "Dorland"] }] });
  assert.equal(put(crossed, ["Aland", "Borduria", "Cisland", "Dorland"]).reason, "crossed");
  // A side the AI plays answers through its first country, as before, whichever of it is named; one a person leads
  // is that person's to answer, and the AI beside them answers nothing.
  const coalition = world({ wars: [{ ...WAR, sideB: ["Borduria", "Dorland"] }] });
  assert.deepEqual([put(coalition, ["Aland"], { to: "Dorland" }).to, put(coalition, ["Aland"], { to: "Dorland" }).reason], ["Borduria", ""]);
  assert.equal(put(coalition, ["Aland", "Borduria"], { to: "Dorland" }).reason, "played");
  assert.equal(put(world(), ["Aland"], { to: "Cisland" }).to, "Borduria", "a country not in the war is put nothing");
});

const turn = (state, extra = {}) => turnWarAndPeace({ world: state, baseWorld: state, days: 30, date: "1915-02-01", round: 9, players: ["Aland"], fronts: null, ...extra });

test("a turn moves weariness, and nobody offers peace or settles a war unless the skip says so", () => {
  const quiet = turn(world());
  assert.ok(wearinessOf(quiet.warWeariness, "Aland") > 0 && wearinessOf(quiet.warWeariness, "Borduria") > 0, "a month at war");
  // Weariness 90, a third of its country lost: still no offer. That is the AI's to make.
  const spent = turn(world({ warWeariness: [{ country: "Borduria", value: 90 }] }));
  assert.deepEqual(spent.peaceOffers, []);
  assert.equal(war(spent).status, "active");
  // What the turn did to it is counted: men called up, ground lost, a blockade.
  const level = { regionOwnershipOverrides: { ...regions("a", "Aland", 10), ...regions("b", "Borduria", 10) }, regionSovereigntyOverrides: {} };
  const hard = turn(world(level), { fronts: { manpower: [{ name: "Borduria", drawn: 400000, returned: 0 }], flips: [{ kind: "control", regionId: "b1", from: "Borduria", to: "Aland" }], sea: { blockades: [{ country: "Borduria", pressure: 0.8 }] } } });
  assert.ok(wearinessOf(hard.warWeariness, "Borduria") > wearinessOf(quiet.warWeariness, "Borduria") + 10, String(wearinessOf(hard.warWeariness, "Borduria")));
  // The same turn applied twice is the same world.
  assert.deepEqual(turn(world()), quiet);
  // A war nobody plays in, both sides spent: it goes on until the skip reports a treaty.
  const worn = world({ warWeariness: [{ country: "Aland", value: 95 }, { country: "Borduria", value: 95 }] });
  assert.equal(war(turn(worn, { players: ["Cisland"] })).status, "active", "no formula settles it");
  const refused = [];
  const settled = turn(worn, { players: ["Cisland"], treaties: [{ from: "Borduria", to: "Aland", terms: { territory: TERRITORY_AS_HELD, reparations: { payer: "Borduria", share: 0.02, years: 5 } } }], onRefused: (entry) => refused.push(entry) });
  assert.deepEqual([war(settled).status, settled.peaceTreaties.map((entry) => [entry.from, entry.to, entry.by]), settled.reparations.map((entry) => [entry.payer, entry.receiver])], ["ended", [["Borduria", "Aland", "settled"]], [["Borduria", "Aland"]]]);
  assert.deepEqual([holder(settled, "b9"), sovereign(settled, "b9")], ["Aland", "Aland"]);
  // A treaty in a war a person is in, or between countries not at war, is refused and said why.
  const mine = turn(worn, { treaties: [{ from: "Borduria", to: "Aland", terms: {} }, { from: "Cisland", to: "Aland", terms: {} }], onRefused: (entry) => refused.push(entry) });
  assert.equal(war(mine).status, "active");
  assert.deepEqual(refused.map((entry) => entry.reason), ["a person is in that war: their peace is theirs to make", "Cisland and Aland are not at war"]);
  assert.equal(turnDays({ gameDate: "1915-01-02" }, { gameDate: "1915-02-01" }), 30);
  assert.equal(turnDays({}, { gameDate: "1915-02-01" }), 0);
});

test("a skip's letter offering a player peace is kept with the war, on the letter's own message", () => {
  const sent = offerPeace(world(), { from: "Borduria", to: "Aland", terms: { territory: TERRITORY_AS_HELD, reparations: { payer: "Borduria", share: 0.02, years: 5 } }, players: ["Aland"], date: "1915-02-01", round: 9, source: "skip", chatId: "chat-b", messageId: "msg-peace-9-borduria" });
  assert.deepEqual(sent.offer, { id: "peace:war-1:borduria:9", warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_AS_HELD, reparations: { payer: "Borduria", receiver: "Aland", share: 0.02, years: 5 } }, date: "1915-02-01", round: 9, status: "open", source: "skip", chatId: "chat-b", messageId: "msg-peace-9-borduria" });
  // Accepted from the chat, the war ends; declined, it goes on.
  const accepted = playerDiplomacy(sent.world, { op: "accept", ref: sent.offer.id, country: "Aland", players: ["Aland"], date: "1915-02-03", round: 9 });
  assert.deepEqual([accepted.error, war(accepted.world).status, accepted.world.reparations.length], ["", "ended", 1]);
  const declined = playerDiplomacy(sent.world, { op: "decline", ref: sent.offer.id, country: "Aland", players: ["Aland"], date: "1915-02-03", round: 9 });
  assert.deepEqual([declined.error, war(declined.world).status, declined.world.peaceOffers[0].status], ["", "active", "declined"]);
  // To a country nobody plays, or by one not at war with it: not kept.
  assert.equal(offerPeace(world(), { from: "Borduria", to: "Aland", players: [] }).offer, null);
  assert.equal(offerPeace(world(), { from: "Cisland", to: "Aland", players: ["Aland"] }).offer, null);
});

test("a country goes to war as weary as its own military figures say, where the game holds none for it yet", () => {
  const own = (extra = {}) => world({
    polityOverrides: Object.fromEntries(["Aland", "Borduria", "Cisland"].map((name) => [name, { code: name, name, aliases: [], color: "", note: "", ...(name === "Borduria" ? { military: { weariness: 70 } } : {}) }])),
    ...extra,
  });
  const month = (from) => Math.round((from + (WEARINESS_A_YEAR * 30) / 365) * 10) / 10;
  assert.equal(wearinessOf(turn(own()).warWeariness, "Borduria"), month(70));
  // The game's own figure, once it has one, is what counts.
  assert.equal(wearinessOf(turn(own({ warWeariness: [{ country: "Borduria", value: 20 }] })).warWeariness, "Borduria"), month(20));
  // A scenario that does not weigh its countries' military figures sends them to war fresh.
  assert.equal(wearinessOf(turn(own({ warSettings: { mechanics: { military: false } } })).warWeariness, "Borduria"), month(0));
  // And the land war weighs it from the period it goes to war in (frontTurn.js).
  assert.ok(read("frontTurn.js").includes("for (const entry of wearinessGoingIn(world?.warWeariness, { wars: stages.flat(), startOf: mechanics?.military === true ? (name) => readers.militaryOf(name)?.weariness ?? null : null })) {"));
});

test("reparations are paid every turn: the payer owes more and the receiver less, until they have run", () => {
  const owed = { id: "reparations:war-1:borduria:1915-01-10", warId: "war-1", payer: "Borduria", receiver: "Aland", share: 0.0365, since: "1915-01-10", days: 60, paidDays: 0 };
  const state = world({ wars: [{ ...WAR, status: "ended", endedDate: "1915-01-10" }], reparations: [owed] });
  const paid = turn(state);
  // A month of 3.65% a year is 0.3% of Borduria's economy: 0.3 points more owed by it, and half that off Aland's, whose economy is twice the size.
  assert.equal(paid.countryStats.Borduria.economy.publicDebt, 40.3);
  assert.equal(paid.countryStats.Aland.economy.publicDebt, 49.85);
  assert.equal(paid.reparations[0].paidDays, 30);
  const done = turn(paid);
  assert.deepEqual([done.reparations, done.countryStats.Borduria.economy.publicDebt], [[], 40.6]);
  assert.equal(turn(done).countryStats.Borduria.economy.publicDebt, 40.6, "and then no more");
  // The world handed in is not written to.
  assert.equal(state.countryStats.Borduria.economy.publicDebt, 40);
});

// What breaking it costs is what the request that made it wrote (AI/agreementEngine.js): here a standing lost.
const BREACH = 9;
const ALLIANCE = { id: "pact-1", title: "The Northern Pact", type: "mutual_defense", status: "active", parties: ["Borduria", "Cisland"], startedDate: "1910-01-01", lastUpdatedDate: "1910-01-01", terms: "Each defends the other.", effects: { onBreak: [{ type: "reputation", party: "breaker", change: -BREACH }] } };
// A war that begins this turn: it is in the world as the turn ends, and was not as it began.
const attacked = (extra = {}, base = {}) => {
  const before = world({ wars: [], agreements: [ALLIANCE], regionSovereigntyOverrides: {}, regionOwnershipOverrides: { ...regions("a", "Aland", 10), ...regions("b", "Borduria", 10), ...regions("c", "Cisland", 4) }, ...base });
  return { before, after: normalizeWorldState({ ...before, wars: [WAR], ...extra }) };
};

test("a war begun against a country brings in those bound to defend it, and one that will not come pays for it", () => {
  const { before, after } = attacked();
  const joined = turnWarAndPeace({ world: after, baseWorld: before, days: 30, date: "1914-04-01", round: 3, players: ["Aland"] });
  assert.deepEqual([war(joined).sideA, war(joined).sideB], [["Aland"], ["Borduria", "Cisland"]], "the ally is in the war, on the defender's side");
  assert.deepEqual(joined.callsToArms.map((call) => [call.ally, call.defender, call.status, call.via.title]), [["Cisland", "Borduria", "honoured", "The Northern Pact"]]);
  assert.equal(war(joined).note, WAR.note ?? "", "the war's own note is the story's");
  // On bad terms with the country it is bound to, it breaks the treaty: its standing falls and it is out of the pact.
  const sour = attacked({ relations: [{ id: "r1", a: "Borduria", b: "Cisland", score: -60, status: "strained", summary: "", lastUpdatedDate: "1914-01-01" }] });
  const broke = turnWarAndPeace({ world: sour.after, baseWorld: sour.before, days: 30, date: "1914-04-01", round: 3, players: ["Aland"] });
  assert.deepEqual(war(broke).sideB, ["Borduria"]);
  assert.deepEqual(broke.callsToArms.map((call) => call.status), ["refused"]);
  assert.equal(broke.internationalReputation.Cisland, 50 - BREACH);
  assert.deepEqual(broke.agreements.map((entry) => [entry.id, entry.status, entry.endedDate]), [["pact-1", "ended", "1914-04-01"]]);
  // An alliance with no breach written (an old save's) costs its breaker nothing but the bond.
  const unwritten = attacked({ agreements: [{ ...ALLIANCE, effects: undefined }], relations: sour.after.relations });
  const free = turnWarAndPeace({ world: unwritten.after, baseWorld: unwritten.before, days: 30, date: "1914-04-01", round: 3, players: ["Aland"] });
  assert.equal(free.internationalReputation?.Cisland ?? 50, 50);
  // A war that was already being fought calls on nobody new, and one applied twice calls once.
  const old = attacked({}, { wars: [WAR] });
  assert.deepEqual(turnWarAndPeace({ world: old.after, baseWorld: old.before, days: 30, date: "1914-04-01", round: 3, players: [] }).callsToArms, []);
  assert.deepEqual(turnWarAndPeace({ world: after, baseWorld: before, days: 30, date: "1914-04-01", round: 3, players: ["Aland"] }), joined);
  // The story ended the pact in the same turn the war began: that is a treaty broken, and the breaker pays.
  const ended = attacked({ agreements: [{ ...ALLIANCE, status: "ended", endedDate: "1914-03-20" }] });
  const dropped = turnWarAndPeace({ world: ended.after, baseWorld: ended.before, days: 30, date: "1914-04-01", round: 3, players: ["Aland"] });
  assert.deepEqual([war(dropped).sideB, dropped.internationalReputation.Cisland], [["Borduria"], 50 - BREACH]);
});

test("a person bound to defend a country is asked, and nobody joins a war for them", () => {
  const { before, after } = attacked();
  const asked = turnWarAndPeace({ world: after, baseWorld: before, days: 30, date: "1914-04-01", round: 3, players: ["Cisland"] });
  assert.deepEqual(war(asked).sideB, ["Borduria"], "not in the war until they say so");
  const [call] = asked.callsToArms;
  assert.deepEqual([call.ally, call.defender, call.attackers, call.status, call.round], ["Cisland", "Borduria", ["Aland"], "open", 3]);
  // Honoured: in the war beside the country it is bound to.
  const honoured = answerCallToArms(asked, call.id, true, { date: "1914-04-05", round: 3 });
  assert.deepEqual([war(honoured).sideB, honoured.callsToArms[0].status], [["Borduria", "Cisland"], "honoured"]);
  // Refused: the treaty is broken. Its standing falls, on its sheet too where its sheet has the figure, and it is out of the pact.
  const sheet = { ...asked, countryStats: { ...asked.countryStats, Cisland: { population: { total: 5e6 }, indices: { internationalReputation: 70 } } } };
  const refused = answerCallToArms(sheet, call.id, false, { date: "1914-04-05", round: 3 });
  assert.deepEqual([war(refused).sideB, refused.callsToArms[0].status], [["Borduria"], "refused"]);
  assert.equal(refused.internationalReputation.Cisland, 70 - BREACH);
  assert.equal(refused.countryStats.Cisland.indices.internationalReputation, 70 - BREACH);
  assert.equal(refused.agreements[0].status, "ended");
  // Through the one door: only the country called may answer, and once.
  const act = (op, country) => playerDiplomacy(asked, { op, ref: call.id, country, players: ["Cisland"], date: "1914-04-05", round: 3 });
  assert.deepEqual([act("honour", "Cisland").error, act("honour", "Cisland").accepted, act("honour", "Cisland").to], ["", true, "Borduria"]);
  assert.equal(act("refuse", "Aland").error, "not-yours");
  assert.equal(answerCallToArms(honoured, call.id, false, { round: 4 }), honoured);
  // Left unanswered once its message has asked it (the turn sends it: gameplay.js), it is a treaty broken two turns on.
  const sent = { ...asked, callsToArms: asked.callsToArms.map((entry) => ({ ...entry, messageId: `msg-${entry.id}` })) };
  const later = turnWarAndPeace({ world: sent, baseWorld: sent, days: 30, date: "1914-05-01", round: 4, players: ["Cisland"] });
  assert.equal(later.callsToArms[0].status, "open");
  const lapsed = turnWarAndPeace({ world: later, baseWorld: later, days: 30, date: "1914-06-01", round: 5, players: ["Cisland"] });
  assert.deepEqual([lapsed.callsToArms[0].status, lapsed.internationalReputation.Cisland], ["refused", 50 - BREACH]);
});

test("a standing is set on the world and on a sheet that carries the figure", () => {
  const state = world();
  const next = withReputation(state, "aland", 41.6);
  assert.deepEqual([next.internationalReputation.Aland, next.countryStats.Aland.indices.internationalReputation], [42, 42]);
  assert.equal(state.countryStats.Aland.indices.internationalReputation, 60, "the world handed in is not written to");
  const bare = withReputation(state, "Borduria", 130);
  assert.deepEqual([bare.internationalReputation.Borduria, bare.countryStats.Borduria.indices?.internationalReputation], [100, undefined]);
  assert.equal(withReputation(state, "", 10), state);
});

test("the world keeps all of it, every player is shown it, and the turn and a person's answer reach it", () => {
  const kept = normalizeWorldState({});
  assert.deepEqual([kept.warWeariness, kept.peaceOffers, kept.reparations, kept.peaceTreaties, kept.callsToArms], [[], [], [], [], []]);
  for (const key of ["warWeariness", "reparations", "peaceTreaties"]) assert.ok(PUBLIC_WORLD_KEYS.includes(key), key);
  // An offer of peace and a call to arms are their parties' own until answered, as a treaty's offer is: each player
  // is shown its own (multiplayer/host/projection.js; the gap audit of 2026-11-18).
  for (const key of ["peaceOffers", "callsToArms"]) assert.ok(FILTERED_WORLD_KEY_NAMES.includes(key) && !PUBLIC_WORLD_KEYS.includes(key), key);
  const gameplay = read("gameplay.js");
  assert.ok(gameplay.includes("worldWithImpacts = turnWarAndPeace({\n    world: worldWithImpacts,\n    baseWorld,\n    days: turnDays(baseGame, nextGame),"));
  assert.ok(gameplay.indexOf("worldWithImpacts = turnWarAndPeace({") < gameplay.indexOf("const pruned = pruneWarUnits({"), "before the units of a war that has ended leave the map");
  assert.ok(gameplay.indexOf("worldWithImpacts = turnWarAndPeace({") > gameplay.indexOf("const diplomaticMerge = applyDiplomaticUpdates({"), "after the agreements the story wrote");
  const answer = gameplay.slice(gameplay.indexOf("export const answerDiplomacy = "), gameplay.indexOf("// What a leader nobody plays decided of peace with the player"));
  assert.ok(answer.includes("if (isSimulationBusy()) throw new Error(\"A turn is being generated; wait for it to finish.\");"), "never while a turn is being written: the turn would overwrite it");
  assert.ok(answer.includes("await writeDiplomacy({ campaign, game, append: letter?.append }"));
  const writes = gameplay.slice(gameplay.indexOf("const writeDiplomacy = "), gameplay.indexOf("export const answerDiplomacy = "));
  assert.ok(writes.includes("await mutateCanonicalTurnState(current => {") && writes.includes("const patch = diplomacyPatch(current,") &&
    writes.includes("return withPeaceLetter(current, patch, append)"));
  assert.ok(writes.includes("assertActorIdentity(expected, current.game)") && writes.includes("expectedGameId: campaign"));
  assert.ok(writes.includes("await mutateWorldState(") && writes.includes("{ fence }"), "preserve shared host writes");
  assert.equal(answer.includes("callAI"), false, "no model is asked");
  // A country weary of its war keeps its armies up no better than one cut off.
  assert.ok(read("frontTurn.js").includes("if (weary > 0) short.set(fold(entry.country), shortagesTogether(short.get(fold(entry.country)) ?? 0, weary));"));
});

test("a war under an armistice can still be settled, and the ground it leaves each side passes in law", () => {
  const truce = world({ wars: [{ ...WAR, status: "ceasefire" }] });
  const ceded = makePeace(truce, { warId: "war-1", from: "Borduria", to: "Aland", terms: { territory: TERRITORY_AS_HELD }, date: "1915-01-10", round: 9, by: "offer" });
  assert.equal(war(ceded).status, "ended");
  for (const id of ["b8", "b9", "b10"]) assert.deepEqual([holder(ceded, id), sovereign(ceded, id)], ["Aland", "Aland"], id);
  const put = proposePeace(truce, { warId: "war-1", from: "Aland", terms: { territory: TERRITORY_AS_HELD }, players: ["Aland"], date: "1915-01-10", round: 8 });
  assert.notEqual(put.reason, "no-war");
  assert.equal(proposePeace(world({ wars: [{ ...WAR, status: "ended" }] }), { warId: "war-1", from: "Aland", terms: { territory: TERRITORY_AS_HELD } }).reason, "no-war");
});

test("a peace made lapses its war's open calls to arms and leaves its battlefields to the engine, and the war room no longer counts them", () => {
  const battlefield = { name: "The Border", warId: "war-1", status: "active", sides: [["Aland"], ["Borduria"]] };
  const call = { id: "call:war-1:Cobaltia", warId: "war-1", ally: "Cobaltia", defender: "Aland", status: "open", round: 1 };
  const base = world({ battlefields: [battlefield], callsToArms: [call] });
  const peace = makePeace(base, { warId: "war-1", from: "Borduria", to: "Aland", date: "1914-09-01", round: 3 });
  assert.equal(peace.callsToArms.find((entry) => entry.id === call.id)?.status, "lapsed");
  assert.deepEqual(peace.battlefields, base.battlefields);
  assert.equal(peace.wars.find((war) => war.id === "war-1")?.status, "ended");
  assert.equal(playerFronts([battlefield], "Aland", base.wars).length, 1);
  assert.equal(playerFronts([battlefield], "Aland", peace.wars).length, 0);
  assert.equal(playerFronts([battlefield], "Aland").length, 1);
});

// "i conquered czechia fully as germany and i want to end the war but somehow my game still thinks im in war" (a
// player's report, 2026-11-03): Germany made Czechia its protectorate, and its war on the protectorate went on.
test("a war on a country that has become a side's puppet ends at the end of the turn, with no terms", () => {
  const call = { id: "call:war-1:Cobaltia", warId: "war-1", ally: "Cobaltia", defender: "Borduria", status: "open", round: 1 };
  const puppet = { id: "puppet-aland-borduria-0", overlord: "Aland", puppet: "Borduria", kind: "protectorate", loyalty: 95, secrecy: "open", status: "active" };
  const base = world({ puppets: [puppet], callsToArms: [call] });
  const after = turnWarAndPeace({ world: base, baseWorld: base, days: 30, date: "1914-10-01", round: 4, players: ["Aland"] });
  assert.equal(war(after).status, "ended");
  assert.equal(endWarsOnPuppets(base, { date: "1914-10-01", round: 4 }).callsToArms.find((entry) => entry.id === call.id)?.status, "lapsed");
  assert.equal(after.regionOwnershipOverrides.b8, "Aland", "what the overlord holds it keeps");
  assert.deepEqual(after.peaceTreaties ?? [], [], "no treaty: nobody made terms");
  // The other way round too, and both of two wars on the same pair (a ledger that started the war twice).
  const twice = world({ wars: [WAR, { ...WAR, id: "war-2" }], puppets: [{ ...puppet, overlord: "Borduria", puppet: "Aland" }] });
  assert.deepEqual(endWarsOnPuppets(twice, { date: "1914-10-01", round: 4 }).wars.map((entry) => entry.status), ["ended", "ended"]);
  // A puppet set free, or one of someone outside the war, ends nothing; nor does a side with a member that is no one's.
  for (const puppets of [[{ ...puppet, status: "released" }], [{ ...puppet, overlord: "Cisland" }]]) {
    assert.equal(war(endWarsOnPuppets(world({ puppets }), { date: "1914-10-01", round: 4 })).status, "active");
  }
  const allied = world({ wars: [{ ...WAR, sideB: ["Borduria", "Cisland"] }], puppets: [puppet] });
  assert.equal(war(endWarsOnPuppets(allied, { date: "1914-10-01", round: 4 })).status, "active");
});

// "an action shouldnt inherently be able to end a war, but it offers peace to the opponent" (the owner, 2026-11-03).
test("a player's order to end their war is put to the enemy as their offer, which the next skip's peace line accepts", () => {
  const base = world();
  const proposed = [];
  const offered = turnWarAndPeace({ world: base, baseWorld: base, days: 30, date: "1914-10-01", round: 4, players: ["Aland"], proposals: [{ warId: "war-1", from: "Aland" }], onProposed: (entry) => proposed.push(entry) });
  assert.equal(war(offered).status, "active", "the war goes on");
  const offer = offered.peaceOffers.find((entry) => entry.status === "open");
  assert.equal(offer?.from, "Aland");
  assert.equal(offer?.to, "Borduria");
  assert.equal(offer?.terms?.territory, TERRITORY_AS_HELD);
  assert.equal(proposed[0]?.to, "Borduria");
  // Next period: Borduria's government takes it, the skip writing the player's country first.
  const next = turnWarAndPeace({ world: offered, baseWorld: offered, days: 30, date: "1914-11-01", round: 5, players: ["Aland"], treaties: [{ from: "Aland", to: "Borduria", terms: { territory: TERRITORY_RESTORED } }] });
  assert.equal(war(next).status, "ended");
  assert.equal(next.peaceOffers.find((entry) => entry.id === offer.id)?.status, "accepted");
  assert.equal(holder(next, "b8"), "Aland", "on the terms offered, not those the line wrote");
  // Without the player's offer, a peace line in their war is refused as before.
  const refused = [];
  const none = turnWarAndPeace({ world: base, baseWorld: base, days: 30, date: "1914-10-01", round: 4, players: ["Aland"], treaties: [{ from: "Aland", to: "Borduria", terms: null }], onRefused: (entry) => refused.push(entry) });
  assert.equal(war(none).status, "active");
  assert.equal(refused.length, 1);
});

// "After i managed to still win the war a peace treaty was signed with the netherlands and i thought that should end
// the war so i simmed 6 months but they still fought" (a player's report, 2026-11-09).
test("the enemy may take a player's order of peace in the same skip, and a peace ends every twin of its war", () => {
  const base = world();
  const refused = [];
  const proposed = [];
  // The skip carries out the player's order and tells Borduria accepting: its line is taken, on the offer's terms.
  const same = turnWarAndPeace({
    world: base,
    baseWorld: base,
    days: 180,
    date: "1915-03-01",
    round: 4,
    players: ["Aland"],
    proposals: [{ warId: "war-1", from: "Aland" }],
    onProposed: (entry) => proposed.push(entry),
    treaties: [{ from: "Borduria", to: "Aland", terms: { territory: TERRITORY_RESTORED } }],
    onRefused: (entry) => refused.push(entry),
  });
  assert.deepEqual(refused, []);
  assert.equal(proposed[0]?.to, "Borduria");
  assert.equal(war(same).status, "ended");
  assert.equal(same.peaceOffers.find((entry) => entry.from === "Aland")?.status, "accepted");
  assert.equal(holder(same, "b8"), "Aland", "as held, the terms the order offered");
  assert.equal(same.peaceTreaties.at(-1)?.warId, "war-1");

  // A ledger that started the war twice: the peace made in one ends the other, and nothing else.
  const twice = world({ wars: [WAR, { ...WAR, id: "war-2", sideA: ["Borduria"], sideB: ["Aland"] }, { ...WAR, id: "war-3", sideA: ["Aland"], sideB: ["Cisland"] }] });
  const peace = makePeace(twice, { warId: "war-1", from: "Borduria", to: "Aland", date: "1915-03-01", round: 4 });
  assert.deepEqual(peace.wars.map((entry) => [entry.id, entry.status]).sort(), [["war-1", "ended"], ["war-2", "ended"], ["war-3", "active"]]);
  // Its battlefields are the engine's to close as its war is over (runtime/fronts/engine.js syncWithWar), the twin's with it.
  const fields = [{ name: "The Border", warId: "war-1", status: "active", sides: [["Aland"], ["Borduria"]] }, { name: "The North", warId: "war-2", status: "active", sides: [["Borduria"], ["Aland"]] }];
  assert.equal(playerFronts(fields, "Aland", twice.wars).length, 2);
  assert.equal(playerFronts(fields, "Aland", peace.wars).length, 0);
});

// "fully conquouring an enemy should end the war" (the owner, 2026-11-03).
test("a war in which one side's countries hold no land at all ends at the end of the turn, the conqueror keeping it", () => {
  const conquered = world({ regionOwnershipOverrides: { ...regions("a", "Aland", 10), ...regions("b", "Aland", 10), ...regions("c", "Cisland", 4) } });
  const after = turnWarAndPeace({ world: conquered, baseWorld: conquered, days: 30, date: "1914-10-01", round: 4, players: ["Aland"] });
  assert.equal(war(after).status, "ended");
  assert.match(war(after).note ?? "", /Borduria fully conquered by Aland/);
  assert.equal(holder(after, "b1"), "Aland");
  // Not while it holds a region; and a side of groups, who fight without land, never ends this way.
  assert.equal(war(endConqueredWars(world(), { date: "1914-10-01", round: 4 })).status, "active");
  const insurgents = world({ wars: [{ ...WAR, sideB: ["Black Hand"] }], groups: { "Black Hand": { name: "Black Hand" } } });
  assert.equal(war(endConqueredWars(insurgents, { date: "1914-10-01", round: 4 })).status, "active");
  // Nor on a count of only the regions that changed hands (a map the turn could not read).
  assert.equal(war(endConqueredWars(conquered, { held: new Map([["aland", 20]]), date: "1914-10-01", round: 4 })).status, "active");
  const frontApply = read("frontApply.js");
  assert.match(frontApply, /if \(held\.size > 0\) return Object\.assign\(held, \{ complete: true \}\);/);
});

test("countries are matched in diplomacy by their one name only", () => {
  const base = world({ peaceOffers: [{ id: "off-1", warId: "war-1", from: "Borduria", to: "Aland", status: "open", terms: { territory: TERRITORY_RESTORED, reparations: null } }] });
  assert.equal(playerDiplomacy(base, { op: "accept", ref: "off-1", country: "ALD", date: "1914-09-01", round: 3 }).error, "not-yours");
  assert.equal(proposePeace(base, { warId: "war-1", from: "ALD", terms: { territory: TERRITORY_RESTORED } }).reason, "not-in-war");
  assert.equal(playerDiplomacy(base, { op: "accept", ref: "off-1", country: "Aland", date: "1914-09-01", round: 3 }).error, "");
});

// "make peace treaties be able to take all territory as well, transfer certain regions in exchange for peace, turn
// into a puppet state, and do anything else" (the owner, 2026-11-03).
test("a peace can annex a country whole, cede regions by name, make a puppet, and carry conditions to the story", () => {
  const state = world();
  // The map's catalog: Borduria's regions by name (b1 "Klow", b2 "Szohod", b3 "Dospad and Wesk").
  const catalog = [
    ...Array.from({ length: 10 }, (_, at) => ({ id: `a${at + 1}`, name: `Aland ${at + 1}`, country: "Aland" })),
    { id: "b1", name: "Klow", country: "Borduria" },
    { id: "b2", name: "Szohod", country: "Borduria" },
    { id: "b3", name: "Dospad", country: "Borduria" },
    { id: "b4", name: "Wesk", country: "Borduria" },
    ...Array.from({ length: 6 }, (_, at) => ({ id: `b${at + 5}`, name: `Borduria ${at + 5}`, country: "Borduria" })),
    ...Array.from({ length: 4 }, (_, at) => ({ id: `c${at + 1}`, name: `Cisland ${at + 1}`, country: "Cisland" })),
  ];
  const make = (line, extra = {}) => makePeace(state, { warId: "war-1", from: "Aland", to: "Borduria", terms: readTermsLine(line, { from: "Aland", to: "Borduria" }), date: "1915-01-10", round: 9, regions: catalog, ...extra });

  // All of Borduria passes to Aland: every region it held, and those Aland had taken, in law as in fact.
  const annexed = make("annex~Borduria");
  for (let at = 1; at <= 10; at += 1) assert.deepEqual([holder(annexed, `b${at}`), sovereign(annexed, `b${at}`)], ["Aland", "Aland"], `b${at}`);
  assert.equal(holder(annexed, "c1"), "Cisland");
  assert.equal(war(annexed).status, "ended");
  assert.ok(war(annexed).note.includes("Borduria is annexed: all its land passes to Aland"));

  // Regions ceded by name, a part a region, the rest of the ground as held; a name nowhere on Borduria's land is
  // told to the story as a condition; and Borduria becomes Aland's protectorate.
  const ceded = make("as held; cede~Klow~Aland; cede~Dospad~Aland; cede~Wesk~Aland; cede~Atlantis~Aland; puppet~Borduria~protectorate; condition~the border forts are razed");
  for (const id of ["b1", "b3", "b4", "b8"]) assert.equal(holder(ceded, id), "Aland", id);
  for (const id of ["b2", "b5"]) assert.equal(holder(ceded, id), "Borduria", id);
  const terms = ceded.peaceTreaties[0].terms;
  assert.deepEqual(terms.cessions, [{ region: "Klow", to: "Aland" }, { region: "Dospad", to: "Aland" }, { region: "Wesk", to: "Aland" }]);
  assert.deepEqual(terms.conditions, ["the border forts are razed", "Atlantis passes to Aland"]);
  const row = ceded.puppets.find((entry) => entry.status === "active");
  assert.deepEqual([row.overlord, row.puppet, row.kind], ["Aland", "Borduria", "protectorate"]);

  // A cession is one region, by its name: "Dospad and Wesk" names no region of the map, and is not cut at its "and".
  const joined = make("as held; cede~Dospad and Wesk~Aland");
  for (const id of ["b3", "b4"]) assert.equal(holder(joined, id), "Borduria", id);
  assert.deepEqual(joined.peaceTreaties[0].terms.conditions, ["Dospad and Wesk passes to Aland"]);

  // A third country is no part of it: Cisland can be neither annexed nor made a puppet by Aland and Borduria's peace.
  const third = make("annex~Cisland; puppet~Cisland~satellite");
  assert.equal(holder(third, "c1"), "Cisland");
  assert.deepEqual(third.puppets.filter((entry) => entry.status === "active"), []);
  assert.deepEqual(third.peaceTreaties[0].terms.annexed, undefined);
});

// The same peace told by a model playing in French: "Borduria cède Klow à Aland" was read as a mere condition
// and the ground went back to the old borders. The terms are the game's own records now, in every language.
test("a French cession moves the ground exactly as its English twin does", () => {
  const state = world();
  const catalog = [
    { id: "b1", name: "Klow", country: "Borduria" },
    { id: "b2", name: "Szohod", country: "Borduria" },
    ...Array.from({ length: 8 }, (_, at) => ({ id: `b${at + 3}`, name: `Borduria ${at + 3}`, country: "Borduria" })),
  ];
  const settle = (line) => {
    const [told] = readTreatyLines(line);
    return turnWarAndPeace({ world: state, baseWorld: state, days: 30, date: "1915-01-10", round: 9, players: [], treaties: [told], regions: catalog });
  };
  const english = settle("Borduria | Aland | as held; cede~Klow~Aland; pay~Borduria~2~5; condition~the border forts are razed");
  const french = settle("Borduria | Aland | as held; cede~Klow~Aland; pay~Borduria~2~5; condition~les forts frontaliers sont rasés");
  for (const made of [english, french]) {
    assert.equal(war(made).status, "ended");
    for (const id of ["b1", "b8", "b9", "b10"]) assert.deepEqual([holder(made, id), sovereign(made, id)], ["Aland", "Aland"], id);
    assert.equal(holder(made, "b2"), "Borduria");
    assert.deepEqual(made.reparations.map((entry) => [entry.payer, entry.receiver, entry.share]), [["Borduria", "Aland", 0.02]]);
  }
  assert.deepEqual(french.regionOwnershipOverrides, english.regionOwnershipOverrides);
  assert.deepEqual(french.regionSovereigntyOverrides, english.regionSovereigntyOverrides);
  assert.deepEqual(french.peaceTreaties[0].terms.conditions, ["les forts frontaliers sont rasés"]);
  // Words alone, in French or in English, are a condition: the war ends and nothing is ceded by them.
  for (const words of ["Borduria cède Klow à Aland", "Borduria cedes Klow to Aland"]) {
    const told = settle(`Borduria | Aland | restored; ${words}`);
    assert.equal(holder(told, "b1"), "Borduria", words);
    assert.deepEqual(told.peaceTreaties[0].terms.conditions, [words]);
  }
});

// Two wars between the same pair, the player's offer waiting in the second: the skip's line accepting it was
// refused ("a person is in that war") because warBetween found the first, and the peace ff199dc1 meant to end both
// was never made.
test("a skip's line accepting a player's offer is taken in whichever twin war the offer waits in", () => {
  const twins = world({
    wars: [WAR, { ...WAR, id: "war-2", sideA: ["Borduria"], sideB: ["Aland"] }],
    peaceOffers: [{ id: "peace:war-2:aland:3", warId: "war-2", from: "Aland", to: "Borduria", terms: { territory: TERRITORY_RESTORED, reparations: null }, status: "open", round: 3 }],
  });
  const refused = [];
  const made = turnWarAndPeace({
    world: twins,
    baseWorld: twins,
    days: 180,
    date: "1915-03-01",
    round: 4,
    players: ["Aland"],
    treaties: [{ from: "Borduria", to: "Aland", terms: null }],
    onRefused: (entry) => refused.push(entry),
  });
  assert.deepEqual(refused, []);
  assert.deepEqual(made.wars.map((entry) => [entry.id, entry.status]).sort(), [["war-1", "ended"], ["war-2", "ended"]]);
  assert.equal(made.peaceOffers.find((entry) => entry.id === "peace:war-2:aland:3")?.status, "accepted");
});

test("a country holding only parts of regions holds land: its war is not over, and its standing counts its parts", async () => {
  // "a war can end or territory can be taken without having full ownership of all the land in a region" (the
  // owner, 2026-11-16): the forces engine keeps how much of a divided region each holds (world.forces.shares).
  const { regionHoldingsFromWorld, endConqueredWars, groundReader } = await import("./warAndPeace.js");
  const world = {
    customRegions: true,
    regionOwnershipOverrides: { r1: "Aland", r2: "Aland", r3: "Aland" },
    regionSovereigntyOverrides: { r1: "Borduria" },
    forces: { shares: { r2: { Aland: 0.7, Borduria: 0.3 } } },
    wars: [{ id: "w1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }],
  };
  const held = regionHoldingsFromWorld(world);
  assert.equal(held.get("aland"), 2.7);
  assert.equal(held.get("borduria"), 0.3);
  const after = endConqueredWars(world, { date: "1941-07-01", round: 3 });
  assert.equal(after.wars.find((war) => war.id === "w1").status, "active", "Borduria still holds land");
  // Its standing: r1 whole and seven tenths of r2, of its own regions, held by Aland.
  const standing = groundReader(world)("w1", "Aland");
  assert.ok(standing.taken > 0);
});

test("a treaty cession uses the map's baked donor when the old World override is sparse", () => {
  const state = world();
  delete state.regionOwnershipOverrides.b1;
  const catalog = [
    { id: "b1", name: "Klow", country: "Borduria", bakedOwner: "Borduria" },
  ];
  const terms = readTermsLine("as held; cede~Klow~Aland", { from: "Aland", to: "Borduria" });
  const next = makePeace(state, {
    warId: "war-1", from: "Aland", to: "Borduria",
    terms, regions: catalog, date: "1915-01-10", round: 9,
  });
  assert.equal(next.regionOwnershipOverrides.b1, "Aland");
  assert.equal(next.countryStats.Borduria.continuity.progressionBlocked, true,
    "the map's seed legal donor must not retain a pre-cession statistics baseline");
  assert.equal(next.countryStats.Aland.continuity.progressionBlocked, true);
});

test("a peace and a treaty's terms settle regions held in parts part by part", async () => {
  // "fix the region-level readers" (the owner, 2026-11-24): the enemy's part of a region goes back at a peace that
  // restores the ground, and a cession or an annexation hands over the giver's part, not the region.
  const { peaceImpacts, termsImpacts } = await import("./warAndPeace.js");
  const war = { id: "w1", title: "The war", status: "active", sideA: ["Aland"], sideB: ["Borduria"] };
  const world = {
    regionOwnershipOverrides: { r1: "Borduria", r2: "Borduria", r3: "Aland" },
    regionSovereigntyOverrides: {},
    forces: { shares: { r1: { Borduria: 0.6, Aland: 0.4 }, r3: { Aland: 0.8, Borduria: 0.2 } }, bases: { r1: "Borduria", r3: "Aland" } },
  };
  const restored = peaceImpacts(world, war, TERRITORY_RESTORED);
  assert.deepEqual(restored.regionControlOps.map((op) => [op.regionId, op.heldBy, op.toCode]).sort(), [["r1", "Aland", "Borduria"], ["r3", "Borduria", "Aland"]]);
  assert.deepEqual(restored.regionTransfers, []);
  // As held: the parts are their holders' already, and stay so.
  const held = peaceImpacts(world, war, TERRITORY_AS_HELD);
  assert.deepEqual([held.regionTransfers, held.regionControlOps], [[], []]);
  const regions = [{ id: "r1", name: "Klow", country: "Borduria" }, { id: "r2", name: "Wesk", country: "Borduria" }, { id: "r3", name: "Dospad", country: "Aland" }];
  // Aland cedes its part of Klow to Borduria: that part moves, by name.
  const ceded = termsImpacts(world, readTermsLine("as held; cede~Klow~Borduria", { from: "Aland", to: "Borduria" }), { from: "Aland", to: "Borduria", regions });
  assert.deepEqual(ceded.impacts.regionTransfers.map((entry) => [entry.regionId, entry.heldBy, entry.toCode]), [["r1", "Aland", "Borduria"]]);
  assert.deepEqual(ceded.ceded, [{ region: "Klow", to: "Borduria" }]);
  // Borduria annexed: Wesk whole, and its parts of Klow and Dospad, are Aland's.
  const annexed = termsImpacts(world, readTermsLine("annex~Borduria~Aland", { from: "Aland", to: "Borduria" }), { from: "Aland", to: "Borduria", regions });
  const parts = annexed.impacts.regionTransfers.filter((entry) => entry.heldBy).map((entry) => [entry.regionId, entry.heldBy, entry.toCode]).sort();
  assert.deepEqual(parts, [["r1", "Borduria", "Aland"], ["r3", "Borduria", "Aland"]]);
  assert.ok(annexed.impacts.regionTransfers.some((entry) => entry.regionId === "r2" && !entry.heldBy && entry.toCode === "Aland"));
});

// One maker's terms to two people in one war and round had one id, and the second took the first's place without a
// word: Latvia's offer was gone from its view, and its answer was "not yours" (the review of 2026-11-18, wars 7).
test("terms one country puts to two players in the same war and round are two offers, each its own to answer", () => {
  const players = ["Russia", "Latvia", "Estonia"];
  let world = { wars: [{ id: "war-1", title: "The Baltic War", status: "active", sideA: ["Russia"], sideB: ["Latvia", "Estonia"], startDate: "2014-01-01" }], peaceOffers: [] };
  const terms = { territory: TERRITORY_AS_HELD };
  const first = playerDiplomacy(world, { op: "propose", ref: "war-1", to: "Latvia", terms, country: "Russia", players, date: "2014-04-01", round: 3 });
  world = first.world;
  const second = playerDiplomacy(world, { op: "propose", ref: "war-1", to: "Estonia", terms, country: "Russia", players, date: "2014-04-01", round: 3 });
  assert.equal(first.offerId, "peace:war-1:russia:3", "the first keeps the id it always had");
  assert.notEqual(second.offerId, first.offerId);
  assert.deepEqual(second.world.peaceOffers.map((offer) => [offer.to, offer.status]), [["Latvia", "open"], ["Estonia", "open"]]);
  const answer = playerDiplomacy(second.world, { op: "accept", ref: first.offerId, country: "Latvia", players, date: "2014-04-01", round: 3 });
  assert.equal(answer.error, "", "Latvia answers its own");
  // An AI's offers to two players in one round, the same.
  const ai = { wars: [{ id: "war-2", status: "active", sideA: ["Borduria"], sideB: ["Aland", "Cisland"] }], peaceOffers: [] };
  const toAland = offerPeace(ai, { from: "Borduria", to: "Aland", terms, players: ["Aland", "Cisland"], round: 8 });
  const toCisland = offerPeace(toAland.world, { from: "Borduria", to: "Cisland", terms, players: ["Aland", "Cisland"], round: 8 });
  assert.deepEqual(toCisland.world.peaceOffers.map((offer) => [offer.id, offer.to, offer.status]), [["peace:war-2:borduria:8", "Aland", "open"], ["peace:war-2:borduria:8:2", "Cisland", "open"]]);
});

test("refusing a call to arms marks the broken alliance endApplied so onEnd does not fire again, and applies onBreak area clauses", () => {
  const regions = [{ id: "r1", name: "Border Valley", country: "Aland" }];
  const state = world({
    groups: { "Border Guard": { description: "A local force.", color: "#22c55e" } },
    groupAreas: { r1: "Border Guard" },
    relations: [{ a: "Aland", b: "Border Guard", score: 50 }],
    agreements: [{
      id: "all-1",
      title: "Mutual Defense Pact",
      type: "alliance",
      parties: ["Aland", "Border Guard"],
      status: "active",
      effectsApplied: true,
      effects: {
        onBreak: [
          { type: "relation", party: "Aland", with: "Border Guard", change: -20 },
          { type: "area", group: "Border Guard", op: "release", region: "Border Valley" },
        ],
        onEnd: [{ type: "relation", party: "Aland", with: "Border Guard", change: -15 }],
      },
    }],
    callsToArms: [{
      id: "call-1",
      warId: "war-1",
      defender: "Aland",
      ally: "Border Guard",
      aggressor: "Borduria",
      via: { kind: "agreement", id: "all-1", title: "Mutual Defense Pact" },
      status: "open",
      round: 2,
    }],
  });
  const refused = answerCallToArms(state, "call-1", false, { date: "1914-04-05", round: 3, regions });
  const ended = refused.agreements.find((a) => a.id === "all-1");
  assert.equal(ended.status, "ended");
  assert.equal(ended.brokenBy, "Border Guard");
  assert.equal(ended.endApplied, true, "broken agreement must not also fire onEnd on the next turn");
  assert.equal(refused.groupAreas.r1, undefined, "onBreak area effect ran with the passed region catalog");
  const scoreAfterBreak = refused.relations.find((r) => [r.a, r.b].sort().join("|") === "Aland|Border Guard")?.score;
  assert.equal(scoreAfterBreak, 30);
  const afterTurn = turnAgreements({ world: refused, days: 30, date: "1914-05-05", round: 4, regions }).world;
  const scoreAfterTurn = afterTurn.relations.find((r) => [r.a, r.b].sort().join("|") === "Aland|Border Guard")?.score;
  assert.equal(scoreAfterTurn, 30, "onEnd did not double-fire after onBreak");
});

test("same-day separate peaces with one payer preserve both reparation obligations through World reload",()=>{
  const id="war-"+ "x".repeat(130)+"-r2";
  const state=world({wars:[{...WAR,id,sideA:["Aland","Cisland"],sideB:["Borduria"]}]});
  const before=structuredClone(state),date="1915-01-10",players=["Aland","Cisland"];
  const settle=(input,receiver)=>makePeace(input,{warId:id,from:"Borduria",to:receiver,date,round:9,players,
    terms:{territory:TERRITORY_RESTORED,reparations:{payer:"Borduria",receiver,share:0.02,years:2}}});
  const first=settle(state,"Aland");
  assert.equal(first.reparations.length,1);
  assert.equal(first.reparations[0].warId,id);
  assert.equal(first.wars.find(row=>row.id===id).status,"active");
  const second=settle(first,"Cisland");
  assert.equal(second.wars.find(row=>row.id===id).status,"ended");
  assert.equal(second.reparations.length,2);
  assert.equal(second.peaceTreaties.length,2);
  assert.equal(new Set(second.peaceTreaties.map(row=>row.id)).size,2);
  assert.ok(second.peaceTreaties.every(row=>row.warId===id));
  assert.deepEqual(second.peaceTreaties[0],first.peaceTreaties[0]);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(second))).peaceTreaties,second.peaceTreaties);
  assert.equal(new Set(second.reparations.map(row=>row.id)).size,2);
  assert.deepEqual(second.reparations.map(row=>row.receiver).sort(),["Aland","Cisland"]);
  assert.deepEqual(second.reparations[0],first.reparations[0]);
  assert.ok(second.reparations.every(row=>row.warId===id&&row.paidDays===0));
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(second))).reparations,second.reparations);
  assert.deepEqual(state,before);
});

test("the turn takes the skip's propaganda off a country's weariness, after what the period added", async () => {
  const { turnWarAndPeace } = await import("./warAndPeace.js");
  const war = { id: "w1", title: "The War", sideA: ["Aland"], sideB: ["Borduria"], status: "active" };
  const baseWorld = { wars: [war], warWeariness: [{ country: "Aland", value: 40 }, { country: "Borduria", value: 40 }] };
  const told = [];
  const plain = turnWarAndPeace({ world: baseWorld, baseWorld, days: 30, date: "2026-02-01", round: 2 });
  const rallied = turnWarAndPeace({ world: baseWorld, baseWorld, days: 30, date: "2026-02-01", round: 2, propaganda: [{ country: "Aland", points: 4, how: "posters" }], onPropaganda: (entry) => told.push(entry) });
  const of = (world, name) => world.warWeariness.find((entry) => entry.country === name)?.value;
  assert.ok(Math.abs(of(rallied, "Aland") - (of(plain, "Aland") - 4)) < 0.11);
  assert.equal(of(rallied, "Borduria"), of(plain, "Borduria"));
  assert.equal(told.length, 1);
  assert.equal(told[0].country, "Aland");
});
