// Run: node --test src/Game/AI/playersWarsHold.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { holdPlayersWars } from "./playersWarsHold.js";

const wars = [
  { id: "war-russia-ukraine", sideA: ["Russian Federation"], sideB: ["Ukraine"], status: "active" },
  { id: "war-france-belgium", sideA: ["France"], sideB: ["Belgium"], status: "active" },
];
const events = [
  { id: "evt-1", title: "Russo-Ukrainian peace treaty concluded in Geneva", warId: "war-russia-ukraine", impacts: { regionTransfers: [{ regionId: "UKR.25_1", toCode: "Ukraine" }] } },
  { id: "evt-2", title: "Fighting around Bakhmut", warId: "war-russia-ukraine" },
  { id: "evt-3", title: "France and Belgium sign an armistice", warId: "war-france-belgium" },
];

test("a skip that ends a player's war is refused, with the event that told it", () => {
  const updates = [{ id: "war-russia-ukraine", op: "end", actors: ["Russian Federation"], opponents: ["Ukraine"], eventIds: ["evt-1"] }];
  const held = holdPlayersWars({ updates, events, wars, players: ["Ukraine"] });
  assert.deepEqual(held.refused.map((update) => update.op), ["end"]);
  assert.deepEqual(held.updates, []);
  assert.deepEqual(held.events.map((event) => event.id), ["evt-2", "evt-3"], "the peace and its map changes go; the war's other events stay");
});

test("so is a ceasefire in it, and the player's country leaving it", () => {
  const updates = [
    { id: "war-russia-ukraine", op: "ceasefire", actors: [], opponents: [], eventIds: [] },
    { id: "war-russia-ukraine", op: "leave", actors: ["ukraine"], opponents: [], eventIds: [] },
  ];
  const held = holdPlayersWars({ updates, events, wars, players: ["Ukraine"] });
  assert.equal(held.refused.length, 2);
  assert.equal(held.events.length, 3);
});

test("a war between countries nobody plays may still end, and an ally may still leave the player's war", () => {
  const updates = [
    { id: "war-france-belgium", op: "end", actors: ["France"], opponents: ["Belgium"], eventIds: ["evt-3"] },
    { id: "war-russia-ukraine", op: "leave", actors: ["Belarus"], opponents: [], eventIds: [] },
    { id: "war-russia-ukraine", op: "join-b", actors: ["Poland"], opponents: [], eventIds: [] },
  ];
  const held = holdPlayersWars({ updates, events, wars, players: ["Ukraine"] });
  assert.deepEqual(held.refused, []);
  assert.equal(held.updates.length, 3);
  assert.equal(held.events.length, 3);
});

test("a war that is not in the ledger yet is left to the ledger", () => {
  const updates = [{ id: "war-new", op: "end", actors: ["Ukraine"], opponents: ["Moldova"], eventIds: [] }];
  assert.deepEqual(holdPlayersWars({ updates, events, wars, players: ["Ukraine"] }).refused, []);
});

test("the turn holds a player's wars before it keeps the ledger records, and the skip is told the rule", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(gameplay, /const playersWars = holdPlayersWars\(\{ updates: result\.warUpdates, events: curatedEvents, wars: baseWorld\?\.wars,\s*players: humanCountriesOf\(baseGame\), orders: activeBaseActions, offers: baseWorld\?\.peaceOffers, game: baseGame,\s*world: baseWorld, resolve: name => canonicalDiplomaticPolity\(name, baseWorld\) \}\);/);
  assert.match(gameplay, /keepWarRecordsBeyondEvents\(playersWars\.updates, dedupedEvents, curatedEvents\)/);
  const prompt = fs.readFileSync(new URL("./peacePrompt.js", import.meta.url), "utf8");
  assert.match(prompt, /A player's order to end their war is their offer of peace/);
});

// "an action shouldnt inherently be able to end a war, but it offers peace to the opponent" (the owner, 2026-11-03).
test("an ending the player's own order brought about is refused too, and handed back as their offer of peace", () => {
  const ordered = [
    ...events,
    { id: "evt-4", title: "Ukraine offers to end the war", impacts: { actionIds: ["action-end"] } },
    { id: "evt-5", title: "Ukraine signs the Geneva peace", impacts: { actionIds: ["action-other"] } },
  ];
  const orders = [{ id: "action-end", text: "the war is over, bring the troops home" }, { id: "action-other", ownerCode: "Moldova", text: "a trade deal" }];
  const game = { country: "Ukraine" };
  const update = { id: "war-russia-ukraine", op: "end", actors: [], opponents: [], eventIds: ["evt-4"] };
  const held = holdPlayersWars({ updates: [update], events: ordered, wars, players: ["Ukraine"], orders, game });
  assert.deepEqual(held.updates, []);
  assert.equal(held.refused.length, 1);
  assert.deepEqual(held.proposals, [{ warId: "war-russia-ukraine", from: "Ukraine", update }]);
  const theirs = holdPlayersWars({ updates: [{ ...update, eventIds: ["evt-5"] }], events: ordered, wars, players: ["Ukraine"], orders, game });
  assert.deepEqual(theirs.proposals, [], "an order given for a country that is not in the war offers nothing");
  assert.deepEqual(holdPlayersWars({ updates: [{ ...update, eventIds: ["evt-1"] }], events: ordered, wars, players: ["Ukraine"], orders, game }).proposals, []);
});

// A shared game: "an order to end a war is put in the wrong player's name" (the shared-games investigation,
// 2026-11-15). Its orders carry their seat's country in ownerCode, the field every other reader of an order
// reads (runtime/humanPolities.js orderOwner); this one read another, and put any player's order to end a war in
// the name of whichever person the war listed first.
test("in a shared game an order to end a war is its own seat's offer, and a neutral player's makes nobody's peace", () => {
  const shared = [{ id: "war-west", title: "The Western War", status: "active", sideA: ["Germany"], sideB: ["France", "Belgium"] }];
  const game = { country: "Denmark", humanCountries: ["Denmark", "Germany", "Belgium"] };
  const players = ["Denmark", "Germany", "Belgium"];
  const told = [
    { id: "evt-m", title: "Denmark brokers a ceasefire", impacts: { actionIds: ["order-dk"] } },
    { id: "evt-b", title: "Belgium sues for peace", impacts: { actionIds: ["order-be"] } },
  ];
  const orders = [
    { id: "order-dk", ownerCode: "Denmark", text: "mediate an end to the western war" },
    { id: "order-be", ownerCode: "Belgium", text: "we want peace" },
  ];
  const end = (eventId) => ({ id: "war-west", op: "end", actors: [], opponents: [], eventIds: [eventId] });
  const mediated = holdPlayersWars({ updates: [end("evt-m")], events: told, wars: shared, players, orders, game });
  assert.deepEqual(mediated.proposals, [], "Denmark fights in no side of it: its order is nobody's offer, least of all Germany's");
  assert.equal(mediated.refused.length, 1, "and the war a person fights does not end by it");
  const sued = holdPlayersWars({ updates: [end("evt-b")], events: told, wars: shared, players, orders, game });
  assert.deepEqual(sued.proposals.map((entry) => entry.from), ["Belgium"], "Belgium's order is Belgium's offer, not Germany's");
});

// A player's offer of peace waiting in the war is the peace it may end by: a
// skip that ends the war over it is the other side saying yes (a player's 1973
// game, 2026-11-08: North Vietnam's end refused twice over the US's own offer).
test("a skip's end of a player's war over that player's open offer of peace accepts the offer, and its events stay", () => {
  const offers = [{ id: "peace:war-russia-ukraine:ukraine:3", warId: "war-russia-ukraine", from: "Ukraine", to: "Russian Federation", terms: { territory: "restored", reparations: null }, status: "open" }];
  const update = { id: "war-russia-ukraine", op: "end", actors: ["Russian Federation"], opponents: ["Ukraine"], eventIds: ["evt-1"] };
  const held = holdPlayersWars({ updates: [update], events, wars, players: ["Ukraine"], offers });
  assert.deepEqual(held.updates, [], "the game ends the war by the peace, not by the record");
  assert.deepEqual(held.accepted, [{ warId: "war-russia-ukraine", offerId: offers[0].id, from: "Ukraine", to: "Russian Federation", update }]);
  assert.deepEqual(held.proposals, []);
  assert.deepEqual(held.events.map((event) => event.id), ["evt-1", "evt-2", "evt-3"], "the event that tells the peace stays");

  // A ceasefire is not the peace offered, and an offer already answered, made by the other side or in another war accepts nothing.
  assert.deepEqual(holdPlayersWars({ updates: [{ ...update, op: "ceasefire" }], events, wars, players: ["Ukraine"], offers }).accepted, []);
  for (const other of [{ ...offers[0], status: "declined" }, { ...offers[0], from: "Russian Federation", to: "Ukraine" }, { ...offers[0], warId: "war-france-belgium" }]) {
    const none = holdPlayersWars({ updates: [update], events, wars, players: ["Ukraine"], offers: [other] });
    assert.deepEqual(none.accepted, []);
    assert.deepEqual(none.events.map((event) => event.id), ["evt-2", "evt-3"]);
  }
});

test("the turn makes the accepted peace beside the skip's own treaties", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(gameplay, /\.\.\.playersWars\.accepted\.filter\(\(entry\) => !toldTreaties\.some\(\(line\) => samePair\(line, entry\)\)\)\.map\(\(\{ from, to \}\) => \(\{ from, to, terms: null \}\)\)/);
  assert.match(gameplay, /treaties: turnTreaties,/);
});

// "an action shouldnt inherently be able to end a war, but it offers peace to the opponent" (the owner): peace
// needs the other side. The player's own order to end the war while their offer waits stays their proposal, and
// the battle the player loses that carries the war's end (the ledger's rule) is no yes to the player's terms.
test("with the player's offer open, their own order's end stays a proposal, and only the other side's end accepts", () => {
  const offers = [{ id: "peace:war-russia-ukraine:ukraine:3", warId: "war-russia-ukraine", from: "Ukraine", to: "Russian Federation", terms: { territory: "restored", reparations: null }, status: "open" }];
  const told = [
    ...events,
    { id: "evt-4", title: "Ukraine declares the war over", impacts: { actionIds: ["action-end"] } },
    { id: "evt-6", title: "Kyiv falls", warId: "war-russia-ukraine", combatants: ["Russian Federation", "Ukraine"] },
  ];
  const orders = [{ id: "action-end", text: "END THE WAR RIGHT NOW" }];
  const ordered = { id: "war-russia-ukraine", op: "end", actors: ["Russian Federation"], opponents: ["Ukraine"], eventIds: ["evt-4"] };
  const held = holdPlayersWars({ updates: [ordered], events: told, wars, players: ["Ukraine"], orders, offers, game: { country: "Ukraine" } });
  assert.deepEqual(held.accepted, [], "the player's own order is not the enemy accepting");
  assert.deepEqual(held.proposals, [{ warId: "war-russia-ukraine", from: "Ukraine", update: ordered }]);

  const battle = { id: "war-russia-ukraine", op: "end", actors: ["Russian Federation"], opponents: ["Ukraine"], eventIds: ["evt-6"] };
  const lost = holdPlayersWars({ updates: [battle], events: told, wars, players: ["Ukraine"], orders, offers, game: { country: "Ukraine" } });
  assert.deepEqual(lost.accepted, [], "a battle the player loses accepts nothing");
  assert.ok(!lost.events.some((event) => event.id === "evt-6"), "and is refused with the event that told it");

  const theirs = { id: "war-russia-ukraine", op: "end", actors: ["Ukraine"], opponents: ["Russian Federation"], eventIds: ["evt-1"] };
  assert.deepEqual(holdPlayersWars({ updates: [theirs], events: told, wars, players: ["Ukraine"], orders, offers, game: { country: "Ukraine" } }).accepted, [], "an end the other side is not the doer of accepts nothing");
});

// The peace an accepted end makes is made only after the turn's story is told (warAndPeace.js turnWarAndPeace):
// an end that accepts a peace that cannot be made is refused with its events, and the receipt that it was accepted
// is written only once the war is over.
test("an end that accepts a peace the turn cannot make is refused, and the accepted receipt waits for the peace", () => {
  const offers = [{ id: "peace:war-russia-ukraine:ukraine:3", warId: "war-russia-ukraine", from: "Ukraine", to: "Russian Federation", terms: { territory: "restored", reparations: null }, status: "open" }];
  const update = { id: "war-russia-ukraine", op: "end", actors: ["Russian Federation"], opponents: ["Ukraine"], eventIds: ["evt-1"] };
  const over = wars.map((war) => (war.id === "war-russia-ukraine" ? { ...war, status: "ended" } : war));
  const held = holdPlayersWars({ updates: [update], events, wars: over, players: ["Ukraine"], offers });
  assert.deepEqual(held.accepted, []);
  assert.deepEqual(held.events.map((event) => event.id), ["evt-2", "evt-3"]);

  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  const peace = gameplay.indexOf("worldWithImpacts = turnWarAndPeace({");
  const told = gameplay.indexOf("'s offer of peace, on the terms offered.`);");
  assert.ok(peace > 0 && told > peace, "the receipt follows the peace");
  assert.match(gameplay, /if \(peaceReview\.signed\.has\(entry\)\) \{/);
});

// "On the terms offered" holds: the events that tell the accepted end keep their story, but the land they would move
// between the two sides goes, or the event's own transfers and makePeace's terms would both apply.
test("the events that tell an accepted end keep their story and lose the land they move between the two sides", () => {
  const offers = [{ id: "peace:war-russia-ukraine:ukraine:3", warId: "war-russia-ukraine", from: "Ukraine", to: "Russian Federation", terms: { territory: "restored", reparations: null }, status: "open" }];
  const told = [{
    id: "evt-1",
    title: "Russia accepts the Ukrainian terms in Geneva",
    warId: "war-russia-ukraine",
    impacts: {
      regionTransfers: [{ regionId: "region: Donetsk", fromCode: "Ukraine", toCode: "Russian Federation" }, { regionId: "region: Transnistria", fromCode: "Moldova", toCode: "Romania" }],
      regionControlOps: [{ op: "control", regionId: "region: Kharkiv", fromCode: "Ukraine", toCode: "Russian Federation" }, { op: "clear_contest", regionId: "region: Kharkiv", clearAll: true }],
      regionClaims: [{ regionId: "region: Crimea", claimantCode: "Russian Federation" }],
      statChanges: [{ code: "Ukraine", stability: 60 }],
    },
  }, ...events.slice(1)];
  const update = { id: "war-russia-ukraine", op: "end", actors: ["Russian Federation"], opponents: ["Ukraine"], eventIds: ["evt-1"] };
  const held = holdPlayersWars({ updates: [update], events: told, wars, players: ["Ukraine"], offers });
  assert.equal(held.accepted.length, 1);
  const peace = held.events.find((event) => event.id === "evt-1");
  assert.equal(peace.title, "Russia accepts the Ukrainian terms in Geneva");
  assert.deepEqual(peace.impacts.regionTransfers, [{ regionId: "region: Transnistria", fromCode: "Moldova", toCode: "Romania" }], "a transfer between others stays");
  assert.deepEqual(peace.impacts.regionControlOps, [{ op: "clear_contest", regionId: "region: Kharkiv", clearAll: true }]);
  assert.deepEqual(peace.impacts.regionClaims, []);
  assert.deepEqual(peace.impacts.statChanges, [{ code: "Ukraine", stability: 60 }]);
  assert.equal(told[0].impacts.regionTransfers.length, 2, "the skip's own event is not changed in place");
});

// Names, never ids: the receipts of a player's war told "The end of war-russia-ukraine".
test("the receipts of a player's war name the war, never its id", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  const receipts = gameplay.match(/noteReceipt\(receipt, "(?:dropped|adjusted)", `[^`]*(?:offer of peace|order offers|a war a player fights ends only)[^`]*`\)/g) ?? [];
  assert.ok(receipts.length >= 4, `the war's receipts: ${receipts.length}`);
  for (const line of receipts) {
    assert.doesNotMatch(line, /\$\{(?:entry\.warId|warId|update\.id)\}/, line);
    assert.match(line, /\$\{warNameOf\((?:entry\.warId|warId|update\.id)\)\}/, line);
  }
  assert.match(gameplay, /return normalizeString\(war\?\.title\) \|\| \(sides\[0\] && sides\[1\] \? `the war between \$\{sides\[0\]\} and \$\{sides\[1\]\}` : "the war"\);/);
});

test("an automatic order cannot propose or accept a player's peace even with the enemy named as actor", () => {
  const warId = wars[0].id;
  const from = "Ukraine", to = "Russian Federation";
  const offers = [{ id: "our-offer", warId, from, to, terms: { territory: "restored" }, status: "open" }];
  const update = { id: warId, op: "end", actors: [to], eventIds: ["linked"] };
  const unrelated = { id: "independent" };
  const attempt = (order, op = "end", actionIds = ["x"]) => holdPlayersWars({
    wars, players: [from], game: { country: from }, offers,
    updates: [{ ...update, op, actors: op === "leave" ? [from] : [to] }],
    events: [{ id: "linked", impacts: { actionIds } }, unrelated],
    orders: [{ id: "x", ...order }, { id: "own", source: "manual" }],
  });
  const blocked = [
    { byAdvisor: true }, { source: "advisor" }, { source: "manual", byAdvisor: true },
    { source: "manual", unitRevert: {} }, { kind: "chat" }, { source: "negotiation" },
  ];
  for (const result of [...blocked.flatMap(order => [attempt(order), attempt(order, "end", ["own", "x"])]),
    attempt({}, "end", ["missing"]), attempt({}, "ceasefire"), attempt({}, "leave")]) {
    assert.deepEqual(result.proposals, []);
    assert.deepEqual(result.accepted, []);
    assert.deepEqual(result.updates, []);
    assert.deepEqual(result.events, [unrelated]);
  }
});

test("an accepted end preserves only its own event, never a conflicting one in the same war", () => {
  const warId = wars[0].id;
  const from = "Ukraine", to = "Russian Federation";
  const offers = [{ id: "official", warId, from, to, terms: { territory: "restored" }, status: "open" }];
  const update = { id: warId, op: "end", actors: [to], eventIds: ["yes"] };
  const result = holdPlayersWars({
    wars, players: [from], game: { country: from }, offers,
    updates: [update, { ...update, eventIds: ["other"] }],
    events: [{ id: "yes" }, { id: "other", impacts: { actionIds: ["x"] } }],
    orders: [{ id: "x", byAdvisor: true }],
  });
  assert.equal(result.accepted.length, 1);
  assert.deepEqual(result.events.map(event => event.id), ["yes"]);
});

test("a coalition reply identifies the recipient of the proposal even when another offer came first", () => {
  const coalition = { id: "shared", status: "active", sideA: ["East"], sideB: ["North", "South"] };
  const offers = ["North", "South"].map(to => ({
    id: "terms-" + to, warId: coalition.id, from: "East", to, status: "open",
    terms: { territory: "restored" }, round: 1, source: "player",
  }));
  const update = { id: coalition.id, op: "end", actors: ["South"], opponents: ["East"], eventId: "reply" };
  const result = holdPlayersWars({ updates: [update], events: [{ id: "reply", title: "Terms accepted" }],
    wars: [coalition], players: ["East"], offers });
  assert.equal(result.accepted.length, 1);
  assert.equal(result.accepted[0].to, "South");
  assert.equal(result.accepted[0].offerId, "terms-South");
});
