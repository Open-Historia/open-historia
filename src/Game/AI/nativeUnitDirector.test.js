/*! Open Historia — native unit director tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { buildUnitDirectorInput, eventNeedsNativeUnitDirector, landHolders, pruneWarUnits, sanitizeDirectorOrders } from "./nativeUnitDirector.js";
import { normalizeUnitEntry } from "../../runtime/gameState.js";

// Seen in a live game (2026-09-21): the jump moved the Falklands garrison to
// Mount Pleasant, the turn review's director moved it there again, placement
// set the second a few hundred metres clear of the first, and the event listed
// "Falklands Joint Ground & Air Defence Force moves to 116 (holding)" twice.
const garrison = {
  id: "unit-g", name: "Falklands Joint Ground & Air Defence Force", type: "infantry",
  ownerCode: "British Empire", strength: 100, lng: -59.5, lat: -51.7,
};
const event = {
  title: "British Empire Finalizes Garrison Deployment at Mount Pleasant",
  description: "Imperial troops completed deployment of the garrison at Mount Pleasant.",
  kind: "military",
  impacts: { unitOps: [{ op: "move", unitId: "unit-g", toLng: -58.86089, toLat: -51.57846, regionId: "116", posture: "holding" }] },
};

test("a second move for a unit the event already moves is dropped, wherever placement set it", () => {
  const { acceptedByEvent, diagnostics } = sanitizeDirectorOrders({
    events: [event],
    orders: [{ eventIndex: 0, unitOps: [{ op: "move", unitId: "unit-g", toLng: -58.8631, toLat: -51.5801, regionId: "116", posture: "holding" }] }],
    units: [garrison],
    game: {},
  });
  assert.equal(acceptedByEvent.get(0), undefined);
  assert.match(diagnostics.find((entry) => entry.action === "DROP")?.reason ?? "", /duplicate/);
});

test("a move for a unit the event does not move yet is kept", () => {
  const other = { ...garrison, id: "unit-f", name: "South Atlantic Task Group", type: "naval" };
  const { acceptedByEvent } = sanitizeDirectorOrders({
    events: [event],
    orders: [{ eventIndex: 0, unitOps: [{ op: "move", unitId: "unit-f", toLng: -58.29, toLat: -51.48, posture: "patrol" }] }],
    units: [garrison, other],
    game: {},
  });
  assert.equal(acceptedByEvent.get(0)?.length, 1);
});

// Which events the director reads, and which of its operations it keeps, is
// decided by what an event CARRIES: unit operations, the Military tag or the
// engine's kind "military", a warId, combatants, or a player's order it carries
// out. Never by its words: the English word lists that stood here passed
// English events and no others (the owner, 2026-11-13: no keywording anywhere).
// Seen in a harness run (2026-09-27) on a player's Burkina Faso Game: the unit
// director asked to raise "1st Dori VDP Rapid-Reaction Battalion" and a word
// rule threw it away. The director's spawn is now taken as the new formation it
// says it is, on any event it was asked about.
const burkinaUnit = {
  id: "unit-bf", name: "Burkinabe Army Northern Group", type: "infantry",
  ownerCode: "Burkina Faso", strength: 100, lng: -1.5, lat: 12.4,
};
const raising = (event) => sanitizeDirectorOrders({
  events: [{ impacts: {}, ...event }],
  orders: [{ eventIndex: 0, unitOps: [{ op: "spawn", unit: { name: "1st Dori VDP Rapid-Reaction Battalion", type: "infantry", ownerCode: "Burkina Faso", strength: 100, lng: -0.05, lat: 14.03 } }] }],
  units: [burkinaUnit],
  game: {},
});

test("a spawn on an event the director reads is kept, whatever the event's words, in any language", () => {
  for (const event of [
    { title: "Burkina Faso Activates New VDP Rapid-Reaction Battalion at Dori", tags: ["Military"] },
    { title: "Le Burkina Faso active un nouveau bataillon d'intervention rapide à Dori", tags: ["Military"] },
    { title: "Burkinabe Battalion Holds Its Positions Near Dori", kind: "military" },
    { title: "Буркина-Фасо формирует новый батальон в Дори", warId: "war-sahel" },
    { title: "Ouagadougou bouge", combatants: ["Burkina Faso", "JNIM"] },
    { title: "The order is carried out", impacts: { actionIds: ["order-7"] } },
  ]) {
    const { acceptedByEvent, diagnostics } = raising(event);
    assert.equal(acceptedByEvent.get(0)?.length, 1, `${event.title}: ${JSON.stringify(diagnostics)}`);
  }
});

test("an event that carries nothing military takes no operation, in English as in French", () => {
  for (const title of ["Burkina Faso Activates New VDP Rapid-Reaction Battalion at Dori", "Le Burkina Faso active un nouveau bataillon à Dori"]) {
    const { acceptedByEvent, diagnostics } = raising({ title, kind: "world", tags: ["Politics"] });
    assert.equal(acceptedByEvent.get(0), undefined, title);
    assert.match(diagnostics[0]?.reason ?? "", /carries no unit operations, Military tag, war, combatants or player's order/, title);
  }
});

test("a strength change and a removal are taken as the director wrote them, with no casualty words asked of the event", () => {
  const unit = { id: "unit-1", name: "1st Army", type: "infantry", ownerCode: "Aland", strength: 90, lng: 10, lat: 50 };
  for (const description of ["The army held the line.", "L'armée a tenu la ligne.", ""]) {
    const { acceptedByEvent, diagnostics } = sanitizeDirectorOrders({
      events: [{ title: "Front", description, tags: ["Military"], impacts: {} }],
      orders: [{ eventIndex: 0, unitOps: [{ op: "strength", unitId: "unit-1", strength: 60 }, { op: "remove", unitId: "unit-1" }] }],
      units: [unit],
      game: {},
    });
    assert.deepEqual(acceptedByEvent.get(0)?.map((op) => op.op), ["strength", "remove"], `${description}: ${JSON.stringify(diagnostics)}`);
  }
  // What the op itself does not support is still refused: a unit that does not exist, an attack.
  const { diagnostics } = sanitizeDirectorOrders({
    events: [{ title: "Front", tags: ["Military"], impacts: {} }],
    orders: [{ eventIndex: 0, unitOps: [{ op: "strength", unitId: "nobody", strength: 10 }, { op: "attack", unitId: "unit-1", targetUnitId: "x" }] }],
    units: [unit],
    game: {},
  });
  assert.deepEqual(diagnostics.map((entry) => entry.action), ["DROP", "DROP"]);
});

test("the events the director is asked about are those carrying unit ops, the Military tag, a war, combatants or a player's order", () => {
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", tags: ["Military"] }), true);
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", tags: ["military", "Politics"] }), true, "the tag's case aside");
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", kind: "Military" }), true);
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", warId: "war-1" }), true);
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", combatants: ["Aland"] }), true);
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", impacts: { actionIds: ["a-1"] } }), true);
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", impacts: { unitOps: [{ op: "move", unitId: "u" }] } }), true);
  assert.equal(eventNeedsNativeUnitDirector({ title: "x", kind: "world", tags: ["Economy"], warId: " ", combatants: [""], impacts: { actionIds: [] } }), false);
  assert.equal(eventNeedsNativeUnitDirector(null), false);
});

// Seen in a player's Game (2026-09-29): an order to place a garrison became
// "British Army Deploys New Strategic Garrison to <town>". The event that
// carries out a player's order is the director's to read whatever the order or
// the event says: by the order it cites, and never by the order's words.
test("an event carrying out a player's order reaches the director by its citation, never by the order's words", () => {
  for (const title of ["British Army Deploys New Strategic Garrison to Stranraer", "L'armée britannique installe une garnison à Stranraer"]) {
    assert.equal(eventNeedsNativeUnitDirector({ title, kind: "player", impacts: { actionIds: ["order-1"] } }), true, title);
    assert.equal(eventNeedsNativeUnitDirector({ title, kind: "player", impacts: {} }), false, title);
  }
});

test("words alone, in any language, never wake the director", () => {
  for (const title of [
    "Parliament Raises Funds for the Army",
    "Government Raises a Volunteer Militia in Soum Province",
    "Le gouvernement lève une milice de volontaires",
    "Khal Drogo's Khalasar Rides On West Along the Velvet Road",
    "Brazil hosts a trade summit and reaches a deal on tariffs",
  ]) {
    assert.equal(eventNeedsNativeUnitDirector({ title, kind: "world" }), false, title);
    assert.equal(buildUnitDirectorInput({ events: [{ title, kind: "world", impacts: {} }], world: {} }), null, title);
  }
});


// Seen in a live check (2026-10-02): with no place it held named, Russia's
// raised army was put in Kyiv, which reads as Russia having taken it.
// Seen in a live check (2026-10-02): a month of fighting in Ukraine written as
// "world" events bound to no war. The war an event is about is the one it is
// bound to, and who fought is its combatants: a war is never guessed from the
// powers its words mention (an English stem, "Russian" for Russia, did that).
test("the units shown first are those of the powers the events say are fighting, never those their words mention", () => {
  const units = [
    { id: "u-sy", name: "Syrian 4th Division", type: "infantry", ownerCode: "Syria", strength: 90, lng: 36.3, lat: 33.5 },
    { id: "u-ru", name: "1st Guards Tank Army", type: "armor", ownerCode: "Russia", strength: 90, lng: 37.6, lat: 55.7 },
  ];
  const event = { title: "The 1st Guards Tank Army and the Syrian 4th Division are named here", tags: ["Military"], combatants: ["Russia"], impacts: {} };
  const input = buildUnitDirectorInput({ events: [event], world: { units } });
  assert.deepEqual(input.units.map((unit) => unit.id), ["u-ru", "u-sy"]);
});

// Mark asked (2026-10-02): if you win the war, do the units disappear? They did
// not: a unit left the map only when an event destroyed or disbanded it.
test("a country that loses all its land loses its units; one that never held land keeps them", () => {
  const before = { regionOwnershipOverrides: { r1: "Ukraine", r2: "Russia" } };
  const after = { regionOwnershipOverrides: { r1: "Russia", r2: "Russia" } };
  const units = [
    { id: "ua", name: "Ukraine Field Army", ownerCode: "Ukraine" },
    { id: "ua-2", name: "93rd Brigade", ownerCode: "Ukraine" },
    { id: "ru", name: "1st Guards", ownerCode: "Russia" },
    { id: "host", name: "Mance Rayder's Host", ownerCode: "Mance Rayder's Host" },
  ];
  const pruned = pruneWarUnits({ units, heldBefore: landHolders(before), heldAfter: landHolders(after) });
  assert.deepEqual(pruned.units.map((unit) => unit.id), ["ru", "host"]);
  assert.deepEqual(pruned.removed.map(({ reason }) => reason), ["lost-all-land", "lost-all-land"]);
  // An occupied homeland is still a homeland: lawful sovereignty counts as holding land.
  const occupied = { ...after, regionSovereigntyOverrides: { r1: "Ukraine" } };
  assert.equal(pruneWarUnits({ units, heldBefore: landHolders(before), heldAfter: landHolders(occupied) }).removed.length, 0);
});

test("every turn clears the map after its wars and borders are applied, before anything is written", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const apply = source.slice(source.indexOf("const applySimulationResult = async"));
  const prune = apply.indexOf("const pruned = pruneWarUnits({");
  assert.ok(prune > 0);
  assert.ok(prune > apply.indexOf("worldWithImpacts = storylineMerge.world;"), "after the wars and storylines");
  assert.ok(prune < apply.indexOf("await writeCanonicalTurnState("), "before the write");
  assert.match(apply, /heldBefore: landHolders\(baseWorld\),\s+heldAfter: landHolders\(worldWithImpacts\),/);
});

// A Game of Thrones campaign (298 AC): 98 events moved a host, a khalasar or a
// ship, and only 25 moved a counter. The director only looked at events in a
// modern army's words, so "the khalasar rides west" never reached it. It now
// reads the event's Military tag, in whatever words the event is told.
const gotEvent = (title, description = "", extra = {}) => ({ title, description, kind: "world", impacts: {}, ...extra });

test("fantasy and historical movement reaches the unit director by its tag, in any language", () => {
  const moving = [
    "Khal Drogo's Khalasar Rides On West Along the Velvet Road With Daenerys at His Side",
    "Mance Rayder's Host Breaks Camp at the Fist of the First Men and Turns West Along the Milkwater",
    "Le khalasar de Khal Drogo chevauche vers l'ouest sur la route de Velours",
    "Ост Манса Налетчика снимается с лагеря у Кулака Первых Людей",
  ];
  for (const title of moving) {
    assert.ok(buildUnitDirectorInput({ events: [gotEvent(title, "", { tags: ["Military"] })], world: {} }), title);
    assert.equal(buildUnitDirectorInput({ events: [gotEvent(title)], world: {} }), null, `${title}: untagged, it is no military event`);
  }
});

test("a story ship leaves the map once its ten rounds are up", () => {
  const ship = { id: "ship-1", name: "Lantern Grace", ownerCode: "House Stark", storyVessel: true, expiresRound: 43 };
  const kept = pruneWarUnits({ units: [ship], round: 43 });
  assert.equal(kept.units.length, 1);
  const gone = pruneWarUnits({ units: [ship], orders: [{ unitId: "ship-1" }], round: 44 });
  assert.deepEqual(gone.units, []);
  assert.deepEqual(gone.orders, []);
  assert.equal(gone.removed[0].reason, "voyage-ended");
});

// The player's story ship (the Lantern Grace, a cog with a stolen dragon egg) is
// the director's to judge, from an event of the player's own it reads: the
// candidate says it is the player's (playerRelated), and the director decides
// whether a ship of the player's sets sail in it. No list of words for ships
// and sailing is read, in English or any other language.
test("a player's own event is shown to the director as the player's, where a story ship may sail", () => {
  const sailing = {
    title: "Lantern Grace Sails From Pentos With the Stolen Dragon Egg Before Noon",
    description: "The cog Lantern Grace cleared the outer quay at Pentos with the sealed chest aboard and set her course for White Harbor.",
    kind: "player",
    playerRelated: true,
    tags: ["Military"],
    impacts: {},
  };
  const twin = { ...sailing, title: "Le Lantern Grace quitte Pentos avec l'œuf de dragon volé", description: "La cogue a quitté le quai extérieur de Pentos." };
  for (const event of [sailing, twin]) {
    const input = buildUnitDirectorInput({ events: [event], world: {} });
    assert.equal(input.candidates[0].playerRelated, true, event.title);
    assert.equal(buildUnitDirectorInput({ events: [{ ...event, playerRelated: false }], world: {} }).candidates[0].playerRelated, undefined);
    assert.equal(buildUnitDirectorInput({ events: [{ ...event, tags: ["Culture"] }], world: {} }), null, "untagged and carrying nothing military, it is not read");
  }
});

// The army of the dead grows with every kill (the scenario's rule), but the
// wight counters stayed at 40 and 96 while events said the host passed two
// hundred: a host growing was not something the director was shown. An event
// of fighting carries the Military tag and its combatants, and is shown.
test("a host that grows in a fight reaches the unit director by what the event carries", () => {
  for (const title of [
    "The Dead Overrun Frozen Shore Riders on the Hardhome Headland and the Fallen Rise to Join Them",
    "Les morts submergent les cavaliers de la Côte gelée et les tombés se relèvent pour les rejoindre",
  ]) {
    assert.ok(buildUnitDirectorInput({ events: [gotEvent(title, "", { combatants: ["The Dead", "Free Folk"] })], world: {} }), title);
    assert.ok(buildUnitDirectorInput({ events: [gotEvent(title, "", { tags: ["Military"] })], world: {} }), title);
  }
});

// ---------------------------------------------------------------------------
// Wiring: gameplay.js does not load under bare node, so its part is checked in
// its source.
// ---------------------------------------------------------------------------

test("a Scene's record carries its tags, which its map check reads; the skip's function does not grow", async () => {
  const { readFileSync } = await import("node:fs");
  const gameplay = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const record = gameplay.slice(gameplay.indexOf("const sceneRecordFrom = (payload) =>"), gameplay.indexOf("const resolveInteractiveScene = async"));
  assert.match(record, /tags: normalizeArray\(payload\?\.recordTags\)/);
  const scene = gameplay.slice(gameplay.indexOf("const resolveInteractiveScene = async"), gameplay.indexOf("const sceneMapConsequences = async"));
  assert.match(scene, /tags: normalizeArray\(summaryPayload\?\.tags\),/);
  const { INTERACTIVE_EXECUTOR_SCHEMA, INTERACTIVE_SUMMARY_SCHEMA } = await import("./gameplaySchemas.js");
  // Optional, and after every field the record already had (only the Scene's
  // map flag, recordMapChanged, comes after it).
  const executorKeys = Object.keys(INTERACTIVE_EXECUTOR_SCHEMA.properties);
  assert.ok(executorKeys.indexOf("recordTags") > executorKeys.indexOf("recordImportance"));
  assert.equal(INTERACTIVE_EXECUTOR_SCHEMA.required.includes("recordTags"), false);
  assert.deepEqual(INTERACTIVE_EXECUTOR_SCHEMA.properties.recordTags.items.enum, ["Military", "Diplomacy", "Economy", "Politics", "Culture", "Disaster"]);
  const summaryKeys = Object.keys(INTERACTIVE_SUMMARY_SCHEMA.properties);
  assert.ok(summaryKeys.indexOf("tags") > summaryKeys.indexOf("regionTransfers"));
  assert.equal(INTERACTIVE_SUMMARY_SCHEMA.required.includes("tags"), false);
});

// What an air unit flies decides its share of fighters in an air battle (runtime/fronts/airStrike.js), and is
// its airRole, never words of its name or make-up. The director and the Game Master may give it; a time skip's
// function has no room for it (foldedSkip.js FOLDED_SKIP_SCHEMA_BUDGET), so a skip's wings fly the mixed share.
test("an air unit's role is kept as the model gives it, offered to the director and not sent in a skip", async () => {
  const wing = (airRole) => normalizeUnitEntry({ name: "1st Wing", type: "air", ownerCode: "Aland", lng: 1, lat: 1, airRole });
  assert.equal(wing("Fighter").airRole, "fighter");
  assert.equal(wing("bomber").airRole, "bomber");
  assert.equal(wing("chasseur").airRole, undefined, "only the game's own roles");
  assert.equal(wing(undefined).airRole, undefined);
  const { UNIT_DIRECTOR_SCHEMA, GAMEPLAY_TOOLS } = await import("./gameplaySchemas.js");
  const spawnOf = (anyOf) => anyOf.find((branch) => branch.properties?.op?.enum?.[0] === "spawn").properties.unit.properties;
  assert.deepEqual(spawnOf(UNIT_DIRECTOR_SCHEMA.properties.eventOrders.items.properties.unitOps.items.anyOf).airRole.enum, ["fighter", "bomber", "mixed"]);
  const jumpUnit = spawnOf(GAMEPLAY_TOOLS.jumpForward.schema.properties.events.items.properties.impacts.properties.unitOps.items.anyOf);
  assert.equal("airRole" in jumpUnit, false, "the skip's function has no room for it");
  assert.equal(Object.keys(jumpUnit).at(-1), "note", "and is sent the unit it always was");
});
