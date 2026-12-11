/*! Open Historia — achievement triggers from the world tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/worldFacts.test.js
//
// The invariants: every trigger an achievement can hear (except game_start,
// date_reached and achievement_unlocked, which the engine and the runtime make)
// comes out of comparing two readings of the world, ledger by ledger, once per
// change; a first reading is no change; names are matched as names (case,
// accents and spacing aside, in any script); only the regions the map draws
// are counted; and one comparison never yields more than its cap of each kind.

import test from "node:test";
import assert from "node:assert/strict";

import { PUBLICATION_SOURCE, STATEMENT_AUDIENCES, TRIGGER_CAPS, buildFacts, diffFacts } from "./worldFacts.js";
import { TRIGGER_IDS } from "./triggers.js";

const CATALOG = [
  { id: "r1", name: "Alsace", country: "France" },
  { id: "r2", name: "Brittany", country: "France" },
  { id: "r3", name: "Normandy", country: "France" },
  { id: "r4", name: "Provence", country: "France" },
  { id: "r5", name: "Savoy", country: "France" },
  { id: "r6", name: "Castile", country: "Spain" },
  { id: "r7", name: "Aragon", country: "Spain" },
  { id: "r8", name: "Leon", country: "Spain" },
  { id: "r9", name: "Lazio", country: "Italy" },
  { id: "r10", name: "Moskva", country: "Россия" },
];

const reading = (world = {}, { country = "France", date = "1900-01-01", round = 1, events = [], chats = [], catalog = CATALOG } = {}) =>
  buildFacts({ world, game: { country, gameDate: date, startDate: "1900-01-01", round }, events, chats, catalog });
const changes = (beforeWorld, afterWorld, beforeOptions = {}, afterOptions = beforeOptions) =>
  diffFacts(reading(beforeWorld, beforeOptions), reading(afterWorld, afterOptions));
const of = (list, type) => list.filter((entry) => entry.type === type).map((entry) => entry.payload);
const one = (list, type) => {
  const found = of(list, type);
  assert.equal(found.length, 1, `expected one ${type}, got ${JSON.stringify(list)}`);
  return found[0];
};

const war = (fields) => ({ id: "w1", title: "The War", status: "active", sideA: ["France"], sideB: ["Spain"], startedDate: "1900-01-01", ...fields });

test("a first reading is no change, and neither is the same reading twice", () => {
  assert.deepEqual(diffFacts(null, reading()), []);
  assert.deepEqual(diffFacts(reading(), null), []);
  const world = { wars: [war()], agreements: [{ id: "a1", type: "alliance", status: "active", parties: ["France", "Italy"] }] };
  assert.deepEqual(changes(world, world), []);
});

test("turn: the clock moved, with the days and the dates", () => {
  const turn = one(changes({}, {}, { date: "1900-01-01", round: 1 }, { date: "1900-01-31", round: 2 }), "turn");
  assert.deepEqual(turn, { days: 30, fromDate: "1900-01-01", toDate: "1900-01-31", round: 2 });
  // A round that moves without the date is a turn of no days.
  assert.equal(one(changes({}, {}, { round: 1 }, { round: 2 }), "turn").days, 0);
});

test("player_country_changed", () => {
  assert.deepEqual(one(changes({}, {}, { country: "France" }, { country: "Spain" }), "player_country_changed"), { from: "France", to: "Spain", renamed: false });
  // The same country written another way is no change.
  assert.deepEqual(changes({}, {}, { country: "France" }, { country: "FRANCE" }), []);
});

test("regions changing hands: any region, one gained, one lost", () => {
  const gained = changes({}, { regionOwnershipOverrides: { r6: "France" } });
  assert.deepEqual(one(gained, "region_changed"), { region: "Castile", from: "Spain", to: "France" });
  assert.deepEqual(one(gained, "region_gained"), { region: "Castile", from: "Spain" });
  assert.deepEqual(of(gained, "region_lost"), []);
  const lost = changes({}, { regionOwnershipOverrides: { r1: "Spain" } });
  assert.deepEqual(one(lost, "region_lost"), { region: "Alsace", to: "Spain" });
  // Between two others: only the change.
  const others = changes({}, { regionOwnershipOverrides: { r9: "Spain" } });
  assert.deepEqual(others.map((entry) => entry.type).sort(), ["polity_dissolved", "region_changed"]);
  // An owner's name written in other case or accents is the same owner.
  assert.deepEqual(changes({}, { regionOwnershipOverrides: { r1: "FRANCE" } }), []);
});

test("names in any script, case aside", () => {
  const gained = changes({}, { regionOwnershipOverrides: { r9: "Россия" } }, { country: "РОССИЯ" });
  assert.deepEqual(one(gained, "region_gained"), { region: "Lazio", from: "Italy" });
  const accented = [{ id: "c1", name: "Abidjan", country: "Côte d'Ivoire" }, { id: "c2", name: "Accra", country: "Ghana" }];
  const accent = changes({}, { regionOwnershipOverrides: { c2: "Cote d'Ivoire" } }, { country: "Côte d’Ivoire", catalog: accented });
  assert.deepEqual(one(accent, "region_gained"), { region: "Accra", from: "Ghana" });
  const started = one(changes({}, { wars: [war({ sideA: ["Россия"], sideB: ["France"] })] }), "war_started");
  assert.equal(started.playerRole, "defender");
  assert.deepEqual(started.enemies, ["Россия"]);
});

test("countries founded and fallen: dissolved, or left without land, and who took most", () => {
  const novaria = changes({}, { regionOwnershipOverrides: { r9: "Novaria" } });
  assert.deepEqual(one(novaria, "polity_founded"), { country: "Novaria" });
  assert.deepEqual(one(novaria, "polity_dissolved"), { country: "Italy", reason: "landless", by: "Novaria", isPlayer: false });
  // A declared country with no land yet is on the map too.
  assert.deepEqual(one(changes({}, { polityOverrides: { "Free City": { name: "Free City" } } }), "polity_founded"), { country: "Free City" });
  const spainDissolved = changes({}, {
    polityOverrides: { Spain: { name: "Spain", status: "dissolved" } },
    regionOwnershipOverrides: { r6: "France", r7: "France", r8: "Italy" },
  });
  assert.deepEqual(one(spainDissolved, "polity_dissolved"), { country: "Spain", reason: "dissolved", by: "France", isPlayer: false });
  // A dissolved country does not come back as founded.
  const after = { polityOverrides: { Spain: { name: "Spain", status: "dissolved" } }, regionOwnershipOverrides: { r6: "France", r7: "France", r8: "France" } };
  assert.deepEqual(of(changes(after, after), "polity_founded"), []);
  // The player's own fall says so.
  const fallen = changes({}, { regionOwnershipOverrides: { r1: "Spain", r2: "Spain", r3: "Spain", r4: "Spain", r5: "Spain" } });
  assert.deepEqual(one(fallen, "polity_dissolved"), { country: "France", reason: "landless", by: "Spain", isPlayer: true });
});

test("war_started: the player's role is the side it is on", () => {
  const attacker = one(changes({}, { wars: [war({ sideA: ["France", "Italy"], sideB: ["Spain"] })] }), "war_started");
  assert.deepEqual(attacker, {
    war: "The War", enemies: ["Spain"], allies: ["Italy"], involvesPlayer: true,
    sideA: ["France", "Italy"], sideB: ["Spain"], playerRole: "attacker",
  });
  assert.equal(one(changes({}, { wars: [war({ sideA: ["Spain"], sideB: ["France"] })] }), "war_started").playerRole, "defender");
  const others = one(changes({}, { wars: [war({ sideA: ["Spain"], sideB: ["Italy"] })] }), "war_started");
  assert.equal(others.playerRole, "none");
  assert.equal(others.involvesPlayer, false);
  assert.deepEqual(others.enemies, []);
});

test("war_joined and war_ceasefire", () => {
  const joined = one(changes({ wars: [war()] }, { wars: [war({ sideA: ["France", "Italy"] })] }), "war_joined");
  assert.deepEqual(joined, { war: "The War", country: "Italy", enemies: ["Spain"], allies: ["France"], isPlayer: false, involvesPlayer: true });
  const playerJoins = one(changes({ wars: [war({ sideA: ["Italy"] })] }, { wars: [war({ sideA: ["Italy", "France"] })] }), "war_joined");
  assert.equal(playerJoins.isPlayer, true);
  const ceasefire = one(changes({ wars: [war()] }, { wars: [war({ status: "ceasefire" })] }), "war_ceasefire");
  assert.deepEqual(ceasefire, { war: "The War", enemies: ["Spain"], involvesPlayer: true });
});

test("war_ended: once its outcome is known, never again, with the player's result", () => {
  const ended = war({ status: "ended", endedDate: "1900-03-02" });
  // Ended, how not yet known: nothing yet.
  assert.deepEqual(of(changes({ wars: [war()] }, { wars: [ended] }), "war_ended"), []);
  const won = { ...ended, outcome: { lost: ["Spain"], dissolved: [] } };
  const result = one(changes({ wars: [ended] }, { wars: [won] }), "war_ended");
  assert.deepEqual(result, {
    war: "The War", enemies: ["Spain"], allies: [], involvesPlayer: true, result: "won",
    winners: ["France"], losers: ["Spain"], dissolved: [], days: 60, playerRole: "attacker",
  });
  // Ended and known at once is one end too; seen again, nothing.
  assert.equal(one(changes({ wars: [war()] }, { wars: [won] }), "war_ended").result, "won");
  assert.deepEqual(of(changes({ wars: [won] }, { wars: [won] }), "war_ended"), []);
  const lost = { ...ended, outcome: { lost: ["France"], dissolved: ["France"] } };
  const lostResult = one(changes({ wars: [ended] }, { wars: [lost] }), "war_ended");
  assert.equal(lostResult.result, "lost");
  assert.deepEqual(lostResult.dissolved, ["France"]);
  const draw = { ...ended, outcome: { lost: [], dissolved: [] } };
  assert.equal(one(changes({ wars: [ended] }, { wars: [draw] }), "war_ended").result, "draw");
  // A war the player is no party to.
  const elsewhere = { ...ended, sideA: ["Spain"], sideB: ["Italy"], outcome: { lost: ["Italy"] } };
  const none = one(changes({ wars: [{ ...elsewhere, outcome: undefined }] }, { wars: [elsewhere] }), "war_ended");
  assert.equal(none.result, "none");
  assert.deepEqual(none.winners, ["Spain"]);
  // A player on the winning side, though another of its side was named.
  const allied = { ...ended, sideA: ["France", "Italy"], outcome: { lost: ["Spain"] } };
  assert.equal(one(changes({ wars: [{ ...allied, outcome: undefined }] }, { wars: [allied] }), "war_ended").result, "won");
});

test("treaties signed and ended, broken when their parties are now at war", () => {
  const groups = { Cartel: { name: "Cartel" } };
  const signed = one(changes({ groups }, { groups, agreements: [{ id: "a1", type: "trade_economic", status: "active", parties: ["France", "Cartel"], guarantor: "" }] }), "treaty_signed");
  assert.deepEqual(signed, { type: "trade_economic", parties: ["France", "Cartel"], others: ["Cartel"], guarantor: "", involvesPlayer: true, withGroup: true });
  // A treaty resumed is signed again; one still in force is nothing new.
  const pact = (status) => ({ agreements: [{ id: "a2", type: "non_aggression", status, parties: ["France", "Spain"] }] });
  assert.equal(of(changes(pact("suspended"), pact("active")), "treaty_signed").length, 1);
  assert.deepEqual(changes(pact("active"), pact("active")), []);
  assert.deepEqual(one(changes(pact("active"), pact("expired")), "treaty_ended"), {
    type: "non_aggression", parties: ["France", "Spain"], others: ["Spain"], how: "expired", broken: false, involvesPlayer: true,
  });
  assert.equal(one(changes(pact("active"), pact("suspended")), "treaty_ended").how, "suspended");
  const broken = one(changes(pact("active"), { ...pact("ended"), wars: [war()] }), "treaty_ended");
  assert.equal(broken.broken, true);
  assert.equal(broken.how, "ended");
  // A row taken out of the ledger while in force ended too.
  assert.equal(one(changes(pact("active"), { agreements: [] }), "treaty_ended").how, "ended");
  assert.deepEqual(of(changes(pact("ended"), pact("expired")), "treaty_ended"), []);
});

test("offers answered: a treaty put to a country, a peace", () => {
  const offer = (status) => ({ treatyOffers: [{ id: "o1", from: "France", to: "Spain", type: "alliance", status }] });
  assert.deepEqual(one(changes(offer("open"), offer("signed")), "treaty_offer_answered"), { from: "France", to: "Spain", type: "alliance", answer: "signed", involvesPlayer: true });
  // An offer first seen answered was never seen waiting: nothing.
  assert.deepEqual(changes({}, offer("declined")), []);
  const peace = (status) => ({ peaceOffers: [{ id: "p1", from: "Spain", to: "France", status, warId: "w1" }] });
  assert.deepEqual(one(changes(peace("open"), peace("accepted")), "peace_offer_answered"), { from: "Spain", to: "France", answer: "accepted", involvesPlayer: true });
  assert.deepEqual(changes(peace("accepted"), peace("accepted")), []);
});

test("relation_changed", () => {
  const relation = (score, status) => ({ relations: [{ id: "x", a: "Spain", b: "France", score, status }] });
  assert.deepEqual(one(changes(relation(30, "cordial"), relation(60, "friendly")), "relation_changed"), {
    other: "Spain", a: "Spain", b: "France", fromScore: 30, toScore: 60, fromStatus: "cordial", toStatus: "friendly", involvesPlayer: true,
  });
  const first = one(changes({}, relation(-70, "hostile")), "relation_changed");
  assert.equal(first.fromStatus, "");
  assert.equal(first.fromScore, 0);
  assert.deepEqual(changes(relation(30, "cordial"), relation(30, "cordial")), []);
  assert.equal(one(changes({}, { relations: [{ a: "Spain", b: "Italy", score: 5, status: "neutral" }] }), "relation_changed").other, "");
});

test("puppet_changed: installed, released, annexed, revolted", () => {
  const puppet = (status) => ({ puppets: [{ id: "p1", overlord: "France", puppet: "Italy", kind: "satellite", status }] });
  assert.deepEqual(one(changes({}, puppet("active")), "puppet_changed"), { overlord: "France", puppet: "Italy", kind: "satellite", change: "installed", involvesPlayer: true });
  for (const status of ["released", "annexed", "revolted"]) assert.equal(one(changes(puppet("active"), puppet(status)), "puppet_changed").change, status);
  assert.equal(one(changes(puppet("released"), puppet("active")), "puppet_changed").change, "installed");
  assert.deepEqual(changes(puppet("active"), puppet("active")), []);
});

test("projects started, completed, failed", () => {
  const project = (status, owner = "France") => ({ projects: [{ id: "pr1", ownerCode: owner, status }] });
  assert.deepEqual(one(changes({}, project("planning")), "project_started"), { owner: "France", isPlayer: true });
  assert.deepEqual(one(changes(project("active"), project("complete")), "project_completed"), { owner: "France", isPlayer: true });
  assert.deepEqual(changes(project("complete"), project("complete")), []);
  assert.deepEqual(one(changes(project("stalled"), project("failed")), "project_failed"), { owner: "France", isPlayer: true, cancelled: false });
  assert.equal(one(changes(project("paused", "Spain"), project("cancelled", "Spain")), "project_failed").isPlayer, false);
  assert.equal(one(changes(project("paused", "Spain"), project("cancelled", "Spain")), "project_failed").cancelled, true);
  // An owner given by its old three-letter code is the country it stands for.
  assert.equal(one(changes({}, project("active", "ESP")), "project_started").owner, "Spain");
});

test("structures built and lost, by the game's marker statuses", () => {
  const marker = (status) => ({ markers: [{ id: "m1", ownerCode: "France", family: "military", status }] });
  const built = (from, to) => of(changes(from === null ? {} : marker(from), to === null ? {} : marker(to)), "structure_built").length;
  const lost = (from, to) => of(changes(from === null ? {} : marker(from), to === null ? {} : marker(to)), "structure_lost").length;
  assert.equal(built(null, "planned"), 0);
  assert.equal(built("planned", "under_construction"), 0);
  assert.equal(built("under_construction", "active"), 1);
  assert.equal(built(null, "active"), 1);
  assert.equal(built("active", "damaged"), 0);
  assert.equal(built("damaged", "inactive"), 0);
  assert.equal(built("destroyed", "active"), 0);
  assert.equal(lost("damaged", "destroyed"), 1);
  assert.equal(lost("active", "abandoned"), 1);
  assert.equal(lost("inactive", null), 1);
  assert.equal(lost("planned", null), 0);
  assert.equal(lost("destroyed", null), 0);
  assert.deepEqual(one(changes({}, marker("active")), "structure_built"), { owner: "France", family: "military", isPlayer: true });
});

test("units raised and destroyed; a deployment still pending is not raised", () => {
  const unit = (status, owner = "Spain") => ({ units: [{ id: "u1", ownerCode: owner, type: "army", status }] });
  assert.deepEqual(changes({}, unit("pending", "France")), []);
  assert.deepEqual(one(changes(unit("pending", "France"), unit("idle", "France")), "unit_created"), { owner: "France", unitType: "army", isPlayer: true });
  // A unit of a country at war with the player, lost.
  const atWar = { wars: [war()] };
  assert.deepEqual(one(changes({ ...atWar, ...unit("engaged") }, { ...atWar, ...unit("defeated") }), "unit_destroyed"), {
    owner: "Spain", unitType: "army", isPlayer: false, enemyOfPlayer: true,
  });
  assert.equal(one(changes(unit("idle", "Italy"), {}), "unit_destroyed").enemyOfPlayer, false);
  assert.deepEqual(changes(unit("defeated"), {}), []);
  // A scenario's own unit type is the unit's type.
  assert.equal(one(changes({}, { units: [{ id: "u2", ownerCode: "France", type: "air", unitType: "dragon", status: "idle" }] }), "unit_created").unitType, "dragon");
});

test("spy_changed", () => {
  const spy = (status, owner = "France", target = "Spain") => ({ spies: [{ id: "s1", owner, target, status }] });
  assert.deepEqual(one(changes({}, spy("active")), "spy_changed"), { owner: "France", target: "Spain", change: "deployed", ownedByPlayer: true, targetsPlayer: false });
  for (const status of ["discovered", "turned", "exposed", "recalled", "dead"]) {
    assert.equal(one(changes(spy("active", "Spain", "France"), spy(status, "Spain", "France")), "spy_changed").change, status);
  }
  assert.equal(one(changes(spy("active", "Spain", "France"), spy("turned", "Spain", "France")), "spy_changed").targetsPlayer, true);
  // Back to active is no change worth telling.
  assert.deepEqual(changes(spy("turned"), spy("active")), []);
});

test("stat_changed: the sheet's figures, and the game's own with their defaults", () => {
  const sheet = (stability, gdp, extra = {}) => ({ countryStats: { France: { stability, economy: { gdp }, ...extra } } });
  const moved = changes(sheet(50, 100), sheet(55, 110, { customStats: { morale: 3 } }));
  assert.deepEqual(of(moved, "stat_changed"), [
    { country: "France", stat: "stability", before: 50, after: 55, delta: 5, isPlayer: true },
    { country: "France", stat: "economy.gdp", before: 100, after: 110, delta: 10, isPlayer: true },
  ]);
  // A sheet first read is not a change of it.
  assert.deepEqual(changes({}, sheet(50, 100)), []);
  const figures = changes(
    { internationalReputation: { France: 50 } },
    { internationalReputation: { France: 60 }, intelligence: { France: 40 }, warWeariness: [{ country: "France", value: 20 }], warResources: [{ country: "Spain", value: 80 }] },
  );
  assert.deepEqual(of(figures, "stat_changed").map((entry) => [entry.country, entry.stat, entry.before, entry.after]), [
    ["France", "reputation", 50, 60],
    ["France", "warWeariness", 0, 20],
    ["Spain", "warResources", 100, 80],
  ]);
  // A country with a figure and no land is told by its name.
  const named = changes({ internationalReputation: { "United Kingdom": 50 } }, { internationalReputation: { "United Kingdom": 61 } });
  assert.equal(one(named, "stat_changed").country, "United Kingdom");
});

test("groups formed and ended; whether the player fought one", () => {
  const groups = { groups: { Cartel: { name: "Cartel", description: "", color: "#aa3300" } } };
  assert.deepEqual(one(changes({}, groups), "group_formed"), { group: "Cartel" });
  const fight = { wars: [war({ sideB: ["Cartel"] })] };
  assert.deepEqual(one(changes({ ...groups, ...fight }, fight), "group_ended"), { group: "Cartel", foughtPlayer: true });
  assert.deepEqual(one(changes(groups, {}), "group_ended"), { group: "Cartel", foughtPlayer: false });
});

test("event_applied: new events of the history, read by their structure", () => {
  const old = { id: "e1", title: "Old", importance: "minor" };
  const fresh = { id: "e2", title: "Battle", importance: "major", tags: ["Military", "Military", "Politics"], notable: true, warId: "w1", combatants: ["Spain", "France"] };
  const added = changes({}, {}, { events: [old] }, { events: [old, fresh] });
  assert.deepEqual(one(added, "event_applied"), { importance: "major", tags: ["Military", "Politics"], notable: true, involvesPlayer: true, warRelated: true });
  const concerns = one(changes({}, {}, { events: [] }, { events: [{ id: "e3", title: "Talk", concerns: [{ name: "France" }] }] }), "event_applied");
  assert.equal(concerns.involvesPlayer, true);
  assert.equal(concerns.importance, "minor");
  const elsewhere = one(changes({}, {}, { events: [] }, { events: [{ id: "e4", title: "Far away", combatants: ["Spain"] }] }), "event_applied");
  assert.deepEqual(elsewhere, { importance: "minor", tags: [], notable: false, involvesPlayer: false, warRelated: false });
});

test("message_sent: the player wrote to another government, or to several", () => {
  const thread = (sent, countries = ["France", "Spain"]) => [{
    id: "t1",
    countries: countries.map((name) => ({ name })),
    messages: [...Array.from({ length: sent }, () => ({ role: "user", text: "hi" })), { role: "assistant", text: "hello" }],
  }];
  assert.deepEqual(one(changes({}, {}, { chats: thread(1) }, { chats: thread(2) }), "message_sent"), { to: ["Spain"], group: false });
  assert.deepEqual(changes({}, {}, { chats: thread(2) }, { chats: thread(2) }), []);
  assert.deepEqual(one(changes({}, {}, { chats: [] }, { chats: thread(1, ["France", "Spain", "Italy"]) }), "message_sent"), { to: ["Spain", "Italy"], group: true });
});

// A public statement's event as the game writes it (runtime/publicCommunications.js planPublicPublication).
const statementEvent = (id, polity, audience, extra = {}) => ({
  id, date: "1900-01-01", title: "Our resolve", description: "Long words of the player's own", source: "player-publication",
  kind: "world", importance: "minor", tags: ["politics"], playerRelated: true, concerns: [polity], impacts: {},
  publicStatement: { title: "Our resolve", body: "Long words of the player's own", issuerId: "head", issuer: "President", polity, audience, audienceLabel: "", round: 1, draftId: `r:public:${id}`, ...extra },
});

// Read after the time skip that took them in (the next month, round 2): final, no longer to be withdrawn.
const skipped = (events) => ({ events, date: "1900-02-01", round: 2 });
test("statement_made: a public statement told by its record (who, to whom), never its words", () => {
  const before = { events: [] };
  const made = one(changes({}, {}, before, skipped([statementEvent("s1", "France", { kind: "foreign-public", target: "Spain" })])), "statement_made");
  assert.deepEqual(made, { country: "France", audience: "foreign-public", to: "Spain", isPlayer: true });
  assert.equal(JSON.stringify(made).includes("Long words"), false);
  const institution = one(changes({}, { institutions: { byId: { un: { name: "League of Nations" } } } }, before,
    skipped([statementEvent("s2", "France", { kind: "institution", target: "un" })])), "statement_made");
  assert.equal(institution.to, "League of Nations");
  assert.deepEqual(one(changes({}, {}, before, skipped([statementEvent("s3", "Spain", { kind: "domestic", target: "" })])), "statement_made"),
    { country: "Spain", audience: "domestic", to: "", isPlayer: false });
  // Once: the same statement read again is nothing new; an ordinary event is no statement.
  const after = skipped([statementEvent("s1", "France", { kind: "worldwide", target: "" })]);
  assert.deepEqual(of(changes({}, {}, after, after), "statement_made"), []);
  assert.deepEqual(of(changes({}, {}, before, { events: [{ id: "e1", date: "1900-01-01", title: "A storm", tags: ["politics"] }] }), "statement_made"), []);
  assert.equal(reading({}, skipped([statementEvent("s4", "France", { kind: "worldwide", target: "" })])).statements.size, 1);
});

// Review of 2026-12-08: a statement withdrawn before the time skip had been heard as made, and the
// count of statements then dropped without a word.
test("a statement is heard as made once it is final: one withdrawn before the time skip is never heard, never counted", async () => {
  const { canCancelPublicStatement } = await import("../publicCommunications.js");
  // As the game writes it: its id is the publication's of its draft.
  const made = { ...statementEvent("s5", "France", { kind: "worldwide", target: "" }, { draftId: "draft-5", issuerId: undefined }), id: "event-publication-draft-5" };
  const today = { events: [made], date: "1900-01-01", round: 1 };
  // Made today, the skip not yet run: the player may still withdraw it, so it is nothing yet.
  assert.equal(canCancelPublicStatement(made, {}, { gameDate: "1900-01-01", round: 1 }), true, "the game holds it withdrawable");
  assert.deepEqual(of(changes({}, {}, { events: [] }, today), "statement_made"), []);
  assert.equal(reading({}, today).statements.size, 0);
  // Withdrawn (its event taken out of the history): nothing was heard, and the count never moved.
  assert.deepEqual(changes({}, {}, today, { events: [], date: "1900-01-01", round: 1 }).filter((entry) => entry.type === "statement_made"), []);
  // Kept, and taken in by the skip: heard once, then counted for good.
  const after = { events: [made], date: "1900-02-01", round: 2 };
  assert.equal(canCancelPublicStatement(made, {}, { gameDate: "1900-02-01", round: 2 }), false, "the game holds it final");
  assert.equal(one(changes({}, {}, today, after), "statement_made").country, "France");
  assert.equal(reading({}, after).statements.size, 1);
  // A skip of the same day (the world's history says a skip ran after its round) makes it final too.
  const sameDay = reading({ simulationHistory: [{ mode: "jump", round: 2, eventIds: [] }] }, { events: [made], date: "1900-01-01", round: 2 });
  assert.equal(canCancelPublicStatement(made, { simulationHistory: [{ mode: "jump", round: 2, eventIds: [] }] }, { gameDate: "1900-01-01", round: 2 }), false);
  assert.equal(sameDay.statements.size, 1);
});

test("a statement is known by the game's own mark and audiences (publicCommunications.js)", async () => {
  const { PUBLICATION_SOURCE: source, PUBLIC_AUDIENCES } = await import("../publicCommunications.js");
  assert.equal(PUBLICATION_SOURCE, source);
  assert.deepEqual([...STATEMENT_AUDIENCES], [...PUBLIC_AUDIENCES]);
});

test("loan_taken: a financing agreement signed, by its terms, once", () => {
  const authorize = (facilityId, extra = {}) => ({
    id: `${facilityId}:authorize`, type: "authorize", facilityId, date: "1900-01-01", borrower: "France", lenderKind: "market",
    lenderId: "domestic", currency: "USD", minorDigits: 2, originalLimitMinor: 50_000_000_000, limitMinor: 50_000_000_000,
    annualRateBps: 425, maturity: "1910-01-01", repaymentSource: "treasury", ...extra,
  });
  const market = one(changes({ projectFinance: { receipts: [] } }, { projectFinance: { receipts: [authorize("m1"), { id: "m1:draw", type: "draw", facilityId: "m1", date: "1900-01-01" }] } }), "loan_taken");
  assert.deepEqual(market, { country: "France", amount: 500, interest: 4.25, years: 10, fromMarket: true, kind: "market", lender: "", isPlayer: true });
  const lent = one(changes({}, { projectFinance: { receipts: [authorize("p1", { lenderKind: "polity", lenderId: "Spain", borrower: "Portugal" })] } }), "loan_taken");
  assert.equal(lent.lender, "Spain");
  assert.equal(lent.fromMarket, false);
  assert.equal(lent.isPlayer, false);
  const after = { projectFinance: { receipts: [authorize("m1")] } };
  assert.deepEqual(of(changes(after, after), "loan_taken"), []);
  // Review of 2026-12-08: a loan from the historical record runs from its contract's date, not the day
  // it was booked (1900 to 1930, booked in 1912, is thirty years); every loan says which of the three kinds it is.
  const recorded = one(changes({}, { projectFinance: { receipts: [authorize("r1", { date: "1912-01-01", contractDate: "1900-01-01", maturity: "1930-01-01" })] } }), "loan_taken");
  assert.deepEqual([recorded.years, recorded.kind, recorded.fromMarket], [30, "recorded", true]);
  const project = one(changes({}, { projectFinance: { receipts: [authorize("f1", { lenderKind: "institution", lenderId: "bank", repaymentSource: "projectAllowance" })] } }), "loan_taken");
  assert.deepEqual([project.kind, project.fromMarket], ["project", false]);
  assert.equal(lent.kind, "project", "a government's loan, not from the record, finances projects");
});

test("every trigger the world gives is covered here", () => {
  const made = new Set(["game_start", "date_reached", "achievement_unlocked"]);
  const source = [
    "turn", "event_applied", "war_started", "war_joined", "war_ceasefire", "war_ended", "region_changed",
    "region_gained", "region_lost", "polity_founded", "polity_dissolved", "puppet_changed", "treaty_signed",
    "treaty_ended", "treaty_offer_answered", "peace_offer_answered", "relation_changed", "project_started",
    "project_completed", "project_failed", "structure_built", "structure_lost", "unit_created", "unit_destroyed",
    "spy_changed", "stat_changed", "player_country_changed", "group_formed", "group_ended", "message_sent",
    "statement_made", "loan_taken",
  ];
  assert.deepEqual([...source, ...made].sort(), [...TRIGGER_IDS].sort());
});

test("a hand-drawn map counts only the regions it draws", () => {
  const catalog = [
    { id: "ESP.1_1", name: "Andalucía", country: "Spain" },
    { id: "ESP.2_1", name: "Aragón", country: "Spain" },
    { id: "reg_1", name: "Northmarch", country: "Novaria" },
    { id: "reg_2", name: "Southmarch", country: "Novaria" },
  ];
  const drawn = reading({ customRegions: true }, { country: "Novaria", catalog });
  assert.equal(drawn.regionTotal, 2);
  assert.equal(drawn.counts.get("spain"), undefined);
  // A stock region the world does list (moved by an override) is on the map.
  const listed = reading({ customRegions: true, regionOwnershipOverrides: { "ESP.1_1": "Novaria" } }, { country: "Novaria", catalog });
  assert.equal(listed.regionTotal, 3);
  assert.equal(listed.counts.get("novaria").count, 3);
  // A stock map counts them all.
  assert.equal(reading({}, { catalog }).regionTotal, 4);
});

test("one comparison yields at most its cap of each kind of trigger", () => {
  const catalog = Array.from({ length: 3000 }, (_, index) => ({ id: `x${index}`, name: `Place ${index}`, country: "Spain" }));
  catalog.push({ id: "home", name: "Home", country: "France" });
  const overrides = Object.fromEntries(catalog.filter((row) => row.country === "Spain").map((row) => [row.id, "France"]));
  const list = diffFacts(reading({}, { catalog }), reading({ regionOwnershipOverrides: overrides }, { catalog }));
  assert.equal(list[0].type, "region_changed");
  assert.equal(of(list, "region_changed").length, TRIGGER_CAPS.region_changed);
  assert.equal(of(list, "region_gained").length, TRIGGER_CAPS.region_gained);
  // Spain's fall is still told.
  assert.equal(of(list, "polity_dissolved").length, 1);
});

// Review 2026-12-03, I7: a flood of one kind (every figure of 250 countries
// recalibrated) never pushes another kind out (the turn's notable event).
test("I7: a flood of figures leaves room for the turn's events, messages and groups", () => {
  const sheets = (value) => Object.fromEntries(Array.from({ length: 250 }, (_, country) => [`Country ${country}`, {
    customStats: Object.fromEntries(Array.from({ length: 17 }, (_, figure) => [`figure${figure}`, value])),
  }]));
  const before = reading({ countryStats: sheets(1) });
  const after = reading({ countryStats: sheets(2), groups: { League: { name: "League" } } }, {
    events: [{ id: "e1", title: "A notable event", notable: true, playerRelated: true }],
    chats: [{ id: "c1", countries: [{ name: "Spain" }], messages: [{ role: "user", text: "Hello" }] }],
  });
  before.events = new Map();
  before.messages = new Map();
  const list = diffFacts(before, after);
  assert.equal(of(list, "stat_changed").length, TRIGGER_CAPS.stat_changed);
  assert.equal(of(list, "event_applied").length, 1);
  assert.equal(of(list, "message_sent").length, 1);
  assert.equal(of(list, "group_formed").length, 1);
});

// Review 2026-12-03, I2. A rename re-keys a country: its regions, figures and
// relations move from the old name to the new. That is one country taking a
// new name, never a conquest, a founding or a fall.
const FRANCE_REGIONS = ["r1", "r2", "r3", "r4", "r5"];
const renamedWorld = (from, to, ids, { former = true, extra = {} } = {}) => ({
  regionOwnershipOverrides: Object.fromEntries(ids.map((id) => [id, to])),
  polityOverrides: { [to]: { name: to, ...(former ? { formerNames: [from] } : {}) } },
  ...extra,
});

test("I2: the player's country renamed takes no region and founds nothing", () => {
  const list = changes({}, renamedWorld("France", "French Republic", FRANCE_REGIONS), { country: "France" }, { country: "French Republic", round: 2, date: "1900-02-01" });
  assert.deepEqual(one(list, "player_country_changed"), { from: "France", to: "French Republic", renamed: true });
  for (const type of ["region_changed", "region_gained", "region_lost", "polity_founded", "polity_dissolved"]) {
    assert.deepEqual(of(list, type), [], `${type} on a rename`);
  }
});

test("I2: another country renamed (its record names the old name) is a rename too", () => {
  const list = changes({}, renamedWorld("Spain", "Kingdom of Spain", ["r6", "r7", "r8"]));
  for (const type of ["region_changed", "polity_founded", "polity_dissolved"]) assert.deepEqual(of(list, type), [], `${type} on a rename`);
});

test("I2: a renamed country's figures and relations are its own: nothing changed", () => {
  const before = { internationalReputation: { France: 60 }, warWeariness: [{ country: "France", value: 12 }], relations: [{ a: "France", b: "Spain", score: 80, status: "friendly" }], countryStats: { France: { stability: 70 } } };
  const after = renamedWorld("France", "French Republic", FRANCE_REGIONS, {
    extra: { internationalReputation: { "French Republic": 60 }, warWeariness: [{ country: "French Republic", value: 12 }], relations: [{ a: "French Republic", b: "Spain", score: 80, status: "friendly" }], countryStats: { "French Republic": { stability: 70 } } },
  });
  const list = changes(before, after, { country: "France" }, { country: "French Republic" });
  assert.deepEqual(of(list, "stat_changed"), []);
  assert.deepEqual(of(list, "relation_changed"), []);
  // A figure that did move is told under the new name, from the old one's value.
  const moved = changes(before, { ...after, internationalReputation: { "French Republic": 50 } }, { country: "France" }, { country: "French Republic" });
  assert.deepEqual(one(moved, "stat_changed"), { country: "French Republic", stat: "reputation", before: 60, after: 50, delta: -10, isPlayer: true });
});

test("I2: a country renamed in a war is not a country joining it", () => {
  const list = changes({ wars: [war()] }, renamedWorld("Spain", "Kingdom of Spain", ["r6", "r7", "r8"], { extra: { wars: [war({ sideB: ["Kingdom of Spain"] })] } }));
  assert.deepEqual(of(list, "war_joined"), []);
});

test("I2: a conquest is still a conquest: a country taking all of another's land", () => {
  const list = changes({}, { regionOwnershipOverrides: { r6: "France", r7: "France", r8: "France" } });
  assert.equal(of(list, "region_gained").length, 3);
  assert.deepEqual(one(list, "polity_dissolved"), { country: "Spain", reason: "landless", by: "France", isPlayer: false });
  // And switching to play another country that was already there is no rename.
  assert.equal(one(changes({}, {}, { country: "France" }, { country: "Spain" }), "player_country_changed").renamed, false);
});

// Armies and fleets are the forces engine's (world.forces): they are units to an achievement as the old list's were.
test("a formation raised or destroyed is a unit raised or destroyed; the turn the engine takes the armies over tells of neither", () => {
  const formation = (id, owner, extra = {}) => ({ id, owner, kind: "infantry", lng: 2, lat: 48, strength: 100, ...extra });
  const standing = { forces: { formations: [formation("f1", "France")], fleets: [{ id: "f2", owner: "France", kind: "battleline", lng: -3, lat: 48, strength: 100 }] } };
  // A formation called up beside those there, of one of the scenario's own troop types.
  assert.deepEqual(one(changes(standing, { forces: { ...standing.forces, formations: [...standing.forces.formations, formation("f3", "France", { unitType: "hussars" })] } }), "unit_created"), { owner: "France", unitType: "hussars", isPlayer: true });
  // One lost, and a fleet sunk.
  assert.deepEqual(one(changes(standing, { forces: { ...standing.forces, formations: [] } }), "unit_destroyed"), { owner: "France", unitType: "infantry", isPlayer: true, enemyOfPlayer: false });
  assert.equal(one(changes(standing, { forces: { ...standing.forces, fleets: [] } }), "unit_destroyed").unitType, "naval");
  // An older save's armies carried over, and every country given its army: nobody raised, nobody destroyed.
  const old = { formerUnits: [{ id: "u1", ownerCode: "France", type: "infantry", lng: 2, lat: 48, strength: 100 }, { id: "u2", ownerCode: "Spain", type: "infantry", lng: -3, lat: 40, strength: 100 }] };
  const carried = changes(old, { forces: { formations: [formation("f1", "France"), formation("f2", "Spain"), formation("f3", "Spain")] } });
  assert.deepEqual(carried.filter((fact) => fact.type === "unit_created" || fact.type === "unit_destroyed"), []);
});
