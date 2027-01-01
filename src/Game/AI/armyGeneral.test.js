/*! Open Historia — an army's general: what the game makes of his answer: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/armyGeneral.test.js
//
// A general's answer is fields, and every name in it is looked up exactly in
// the lists his briefing gave him. These hold that a name on a list becomes
// the op the war room itself would send, marked as his; that a name on no list
// gives no order and is said; that `gives` decides whether any order is given;
// and that the contract sent to a model is the closed, flat one.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { layOutGeneralOps, readingOf } from "../../runtime/forces/generalFormations.js";
import { FORMATION_KINDS } from "../../runtime/forces/formationNames.js";
import { GENERAL_GIVES, GENERAL_MODES, GENERAL_ORDERS_MOST, GENERAL_STANCES, GENERAL_WHATS, TALK_LINES_TOLD, councilBriefing, generalVariables, noteWords, readGeneralAnswer, shownWords, talkText } from "./armyGeneral.js";
import { ARMY_GENERAL_TOOL, GAMEPLAY_SCHEMAS, GAMEPLAY_TOOLS, normalizeGameplayPayload, validateGameplayPayload } from "./gameplaySchemas.js";
import { AI_TASK_ROUTING } from "./providerConfig.js";
import { buildBriefing } from "../../runtime/forces/briefing.js";
import { applyForcesOp, cleanForcesOp } from "../../runtime/forces/ops.js";
import { MODES, modeOf } from "../../runtime/forces/state.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { TASKS_WITHOUT_DIFFICULTY } from "../../runtime/difficulty.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");

// Aland's First Army (two infantry and its tanks) facing Borduria, with a town on each side and one whose name a region shares.
const stage = () => {
  const cities = [];
  const world = worldOf({ layout: ["AAABBB", "AAABBB"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")], cities, era: 2 });
  const at = (name, row, col) => {
    const [lng, lat] = world.place(row, col);
    cities.push({ name, lng, lat, population: 100000, capital: false });
    return [lng, lat];
  };
  const westford = at("Westford", 0, 1);
  const mid = at("Mid", 0, 3);
  const shared = world.atlas.regions[world.region(1, 4)].name;
  at(shared, 1, 4);
  const one = world.stand("Aland", 0, 1);
  const two = world.stand("Aland", 1, 1);
  const tanks = world.stand("Aland", 0, 2, { kind: "armor", name: "Iron Guard" });
  const army = world.army({ owner: "Aland", name: "First Army", general: "Gen. Varga", units: [one.id, two.id, tanks.id] });
  const input = world.input();
  const briefing = buildBriefing({ atlas: world.atlas, cities, era: 2, forces: world.forces, wars: world.wars, army, date: "12 June 1941", controllerOf: input.controllerOf, sovereignOf: input.sovereignOf, groupOf: input.groupOf, isGroup: input.isGroup, kinOf: input.kinOf });
  const order = (given) => ({ what: "move", who: ["ALL"], place: "", placeTo: "", regions: [], target: "", mode: "unchanged", withoutLeave: false, ...given });
  const answer = (...orders) => readGeneralAnswer({ say: "At once.", gives: "orders", orders }, briefing);
  return { world, briefing, army, one, two, tanks, westford, mid, shared, order, answer };
};

test("an order that names what his briefing lists becomes the op the war room itself would send", () => {
  const { world, briefing, one, two, tanks, mid, westford, order, answer } = stage();
  const farRegion = briefing.lookup.regions.find((region) => region.id === world.id(0, 4));
  const read = answer(
    order({ what: "move", who: ["ALL"], place: "Mid" }),
    order({ what: "move", who: ["Infantry 1", "iron guard"], place: "Westford", placeTo: "Mid" }),
    order({ what: "take", who: ["Infantry 2"], regions: [farRegion.handle] }),
    order({ what: "attack", who: ["Iron Guard"], target: "borduria" }),
    order({ what: "hold", who: ["Infantry 1"] }),
    order({ what: "fall back", who: ["ALL"], place: "Westford", withoutLeave: true }),
    order({ what: "release", who: ["Infantry 2"] }),
  );
  assert.equal(read.say, "At once.");
  assert.deepEqual(read.notes, []);
  assert.deepEqual(read.ops.map((entry) => entry.op), [
    { op: "order", kind: "move", units: [one.id, two.id, tanks.id], to: mid },
    { op: "order", kind: "move", units: [one.id, tanks.id], path: [westford, mid] },
    { op: "order", kind: "take", units: [two.id], regions: [world.id(0, 4)] },
    { op: "order", kind: "attack", units: [tanks.id], target: "Borduria" },
    { op: "order", kind: "hold", units: [one.id] },
    { op: "order", kind: "withdraw", units: [one.id, two.id, tanks.id], to: westford, trespass: true },
    { op: "release", units: [two.id] },
  ]);
  assert.deepEqual(read.ops[1].shown, { what: "move", count: 2, place: "Westford", placeTo: "Mid", regions: [], target: "", mode: "" });
  assert.deepEqual(read.ops[2].shown.regions, [farRegion.handle], "what is shown of an order is names, never an id");
  // Every one of them is an op the engine takes, and an order given by it is told as the general's.
  let forces = world.forces;
  for (const entry of read.ops) {
    assert.ok(cleanForcesOp(entry.op), JSON.stringify(entry.op));
    const made = applyForcesOp(forces, entry.op, { player: "Aland", date: "d1", by: "general" });
    assert.equal(made.error, undefined, `${JSON.stringify(entry.op)}: ${made.error}`);
    if (made.order) assert.equal(made.order.by, "general");
    forces = made.forces;
  }
  // (And one the player gives himself is still the player's.)
  assert.equal(applyForcesOp(world.forces, read.ops[0].op, { player: "Aland", date: "d1" }).order.by, "player");
  assert.equal(applyForcesOp(world.forces, read.ops[0].op, { player: "Aland", date: "d1", by: "the story" }).order.by, "player");
});

test("a name that is on none of his lists gives no order, and the game says which and why", () => {
  const { answer, order, shared, one } = stage();
  const read = answer(
    order({ what: "move", who: ["ALL"], place: "Atlantis" }),
    order({ what: "move", who: ["Infantry 9"], place: "Mid" }),
    order({ what: "take", who: ["ALL"], regions: ["Mid"] }),
    order({ what: "attack", who: ["ALL"], target: "Syldavia" }),
    order({ what: "move", who: ["ALL"], place: shared }),
    order({ what: "advance", who: ["ALL"], place: "Mid" }),
    order({ what: "move", who: ["ALL"] }),
    order({ what: "mode only", who: ["ALL"] }),
    order({ what: "hold", who: ["Infantry 1", "The Ghost Division"], place: "Mid" }),
  );
  assert.deepEqual(read.notes, [
    { kind: "unknown-place", written: "Atlantis" },
    { kind: "unknown-formation", written: "Infantry 9" },
    { kind: "nobody", written: "move" },
    { kind: "unknown-region", written: "Mid" },
    { kind: "needs-regions", written: "take" },
    { kind: "unknown-target", written: "Syldavia" },
    { kind: "needs-target", written: "attack" },
    { kind: "ambiguous-place", written: shared },
    { kind: "unknown-what", written: "advance" },
    { kind: "needs-place", written: "move" },
    { kind: "needs-mode", written: "mode only" },
    { kind: "unknown-formation", written: "The Ghost Division" },
  ]);
  // Only the last was given, to the one formation of his that it did name.
  assert.deepEqual(read.ops.map((entry) => entry.op.kind), ["hold"]);
  assert.deepEqual(read.ops[0].op.units, [one.id]);
  for (const note of read.notes) assert.ok(noteWords(note).length > 10, note.kind);
  assert.equal(noteWords({ kind: "unknown-place", written: "Atlantis" }), "\"Atlantis\" is no town or region on your map");
  assert.equal(noteWords({ kind: "refused", written: "", reason: "That order needs a place to go to." }), "That order needs a place to go to.");
});

test("a town and a region of one name are told apart by the kind written in front, and a list of regions holds regions", () => {
  const { world, answer, order, shared } = stage();
  const town = answer(order({ what: "move", who: ["ALL"], place: `city: ${shared}` }));
  assert.deepEqual(town.notes, []);
  assert.deepEqual(town.ops[0].op.to, world.place(1, 4));
  assert.equal(town.ops[0].shown.place, `city: ${shared}`);
  const region = answer(order({ what: "move", who: ["ALL"], place: `REGION:  ${shared.toUpperCase()}` }));
  assert.deepEqual(region.notes, [], "a name is exact, its case and spacing aside");
  assert.deepEqual(region.ops[0].op.to, world.atlas.regions[world.region(1, 4)].at);
  // In a list of regions the name alone is the region's: the field says what it is.
  const taken = answer(order({ what: "take", who: ["ALL"], regions: [shared] }));
  assert.deepEqual(taken.notes, []);
  assert.deepEqual(taken.ops[0].op.regions, [world.id(1, 4)]);
});

test("the mode he puts them in goes with the order, and what `gives` says decides whether any order is given", () => {
  const { world, briefing, answer, order, one, two, tanks } = stage();
  const all = [one.id, two.id, tanks.id];
  const read = answer(
    order({ what: "move", who: ["ALL"], place: "Mid", mode: "conquer" }),
    order({ what: "take", who: ["ALL"], regions: [briefing.names.regions[0]], mode: "defend" }),
    order({ what: "attack", who: ["ALL"], target: "Borduria", mode: "station" }),
    order({ what: "attack", who: ["ALL"], target: "Borduria", mode: "conquer" }),
    order({ what: "mode only", who: ["Iron Guard"], mode: "Station" }),
    order({ what: "hold", who: ["ALL"], mode: "sideways" }),
  );
  assert.deepEqual(read.ops.map((entry) => [entry.op.op, entry.op.kind ?? entry.op.mode, entry.quiet]), [
    ["order", "move", false], ["mode", "conquer", true],
    // To take is to conquer, and to attack is to attack or to conquer: another mode written beside them is not made.
    ["order", "take", false],
    ["order", "attack", false],
    ["order", "attack", false], ["mode", "conquer", true],
    ["mode", "station", false],
    ["order", "hold", false],
  ]);
  assert.equal(read.ops[0].shown.mode, "conquer", "the order is told with the mode that goes with it");
  assert.equal(read.ops[2].shown.mode, "");
  assert.deepEqual(read.notes, [{ kind: "unknown-mode", written: "sideways" }]);
  // Sent as the room sends them, in their order: they march to Mid conquering.
  let forces = world.forces;
  for (const entry of read.ops.slice(0, 2)) forces = applyForcesOp(forces, entry.op, { player: "Aland", date: "d1", by: "general" }).forces;
  assert.deepEqual(forces.formations.filter((formation) => all.includes(formation.id)).map(modeOf), ["conquer", "conquer", "conquer"]);
  assert.equal(forces.orders.at(-1).kind, "move");
  assert.ok(forces.formations.every((formation) => !all.includes(formation.id) || formation.order === forces.orders.at(-1).id), "and are still under the order to move");

  // He lists an order and says he gives none: none is given. Nothing in what he says is read for it.
  const orders = [order({ what: "move", who: ["ALL"], place: "Mid" })];
  assert.deepEqual(readGeneralAnswer({ say: "I would advise against it, sir.", gives: "no orders", orders }, briefing).ops, []);
  assert.deepEqual(readGeneralAnswer({ say: "I will move at once.", gives: "", orders }, briefing).ops, []);
  assert.deepEqual(readGeneralAnswer({ say: "Moving.", gives: "Orders", orders }, briefing).ops.length, 1);
  assert.deepEqual(readGeneralAnswer({ say: "Moving.", gives: "orders", orders: Array.from({ length: 40 }, () => orders[0]) }, briefing).ops.length, GENERAL_ORDERS_MOST);
  assert.deepEqual(readGeneralAnswer(null, briefing), { say: "", ops: [], notes: [] });
});

test("a general can request a formation, the game checks its fit and saves only the actual deployment", () => {
  const { world, briefing, order, answer } = stage();
  const reading = readingOf(world.input());
  const deploy = (given) => {
    const payload = normalizeGameplayPayload("armyGeneral", { say: "Yes.", orders: [order(given)] });
    assert.equal(validateGameplayPayload("armyGeneral", payload).valid, true);
    return layOutGeneralOps(readGeneralAnswer(payload, briefing), reading, "Aland").ops.filter((entry) => entry.op.op === "order");
  };
  const ops = deploy({ what: "hold", place: "Westford", formation: "reserve" });
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op.shape, "reserve");
  assert.equal(ops[0].shown.formation, "reserve");
  assert.equal(applyForcesOp(world.forces, ops[0].op, { player: "Aland", by: "general" }).order.shape, "reserve");
  const region = briefing.lookup.regions.find((entry) => entry.id === world.id(0, 3));
  const take = { what: "take", regions: [region.handle] };
  const wedge = deploy({ ...take, formation: "wedge" });
  assert.equal(wedge[0].op.shape, "wedge");
  assert.ok(wedge.every((part) => part.op.regions.every((id) => id === region.id)));
  const automatic = deploy({ ...take, formation: "auto" });
  for (const formation of ["reserve", "pincer", "invented"]) assert.deepEqual(deploy({ ...take, formation }), automatic);
  assert.equal(deploy({ what: "move", place: "Westford", formation: "reserve" })[0].op.shape, undefined);
  const leaving = answer(order({ what: "fall back", place: "Westford", mode: "attack" }));
  assert.deepEqual(leaving.ops.map((entry) => entry.op.kind), ["withdraw"]);
});

test("the contract sent is closed and flat, and the one an answer is read by forgives its shape", () => {
  const sent = ARMY_GENERAL_TOOL.schema;
  assert.equal(GAMEPLAY_TOOLS.armyGeneral, ARMY_GENERAL_TOOL);
  assert.equal(ARMY_GENERAL_TOOL.name, "submit_general_reply");
  assert.deepEqual(sent.required, ["say", "stance", "objection", "gives", "orders"]);
  assert.deepEqual(sent.properties.stance.enum, [...GENERAL_STANCES]);
  assert.deepEqual(sent.properties.gives.enum, [...GENERAL_GIVES]);
  const item = sent.properties.orders.items;
  assert.deepEqual(item.required, ["what", "who", "place", "placeTo", "regions", "target", "mode", "formation", "withoutLeave"], "every field is asked for: one left out is one a small model forgets");
  assert.deepEqual(item.properties.what.enum, [...GENERAL_WHATS]);
  assert.deepEqual(item.properties.mode.enum, [...GENERAL_MODES]);
  assert.deepEqual(item.properties.formation.enum, ["auto", ...FORMATION_KINDS]);
  assert.deepEqual(GENERAL_MODES, ["unchanged", ...MODES], "the modes are the engine's own");
  // No count on the list of orders (a provider refuses a bound on a list of objects), and nothing in an order is an object.
  assert.equal(sent.properties.orders.minItems, undefined);
  assert.equal(sent.properties.orders.maxItems, undefined);
  for (const [key, field] of Object.entries(item.properties)) assert.ok(field.type !== "object" && field.items?.type !== "object", key);
  // No description gives a value a model could copy: a name in quotes, or a label of the briefing's.
  const descriptions = JSON.stringify(sent).match(/"description":"[^"]*"/g);
  for (const description of descriptions) assert.ok(!/Infantry \d|\\"/.test(description), description);

  // What is read: the same fields, any text in the closed ones.
  assert.equal(GAMEPLAY_SCHEMAS.armyGeneral.properties.orders.items.properties.what.enum, undefined);
  const loose = normalizeGameplayPayload("armyGeneral", { reply: { say: "Yes.", orders: [{ what: "move", who: "ALL", place: "Mid", extra: 1 }, "noise"] } });
  assert.deepEqual(loose, { say: "Yes.", stance: "obeys", objection: "", gives: "orders", orders: [{ what: "move", who: ["ALL"], place: "Mid", placeTo: "", regions: [], target: "", mode: "", withoutLeave: false }] });
  assert.equal(validateGameplayPayload("armyGeneral", loose).valid, true);
  assert.equal(normalizeGameplayPayload("armyGeneral", { say: "Nothing to report." }).gives, "no orders");
  assert.equal(validateGameplayPayload("armyGeneral", normalizeGameplayPayload("armyGeneral", { say: "Nothing to report." })).valid, true);
  const { briefing } = stage();
  assert.equal(readGeneralAnswer(loose, briefing).ops.length, 1, "and it is read as it was meant");
});

test("the task is one of the game's own: a prompt, a model of its own to pick, no word of the difficulty", () => {
  const prompts = JSON.parse(read("defaultPrompts.json"));
  const prompt = prompts.tasks.armyGeneral;
  assert.ok(prompt, "it has a prompt");
  for (const name of ["generalName", "generalArmy", "generalLinkKm", "generalLanguage", "generalBriefing", "generalTalk", "PLAYER_POLITY", "ORIGIN_ROUND_DATE"]) assert.ok(prompt.includes(`\${${name}}`), name);
  // Every order and every mode he may write is named to him, as the contract writes it.
  for (const what of GENERAL_WHATS) assert.ok(prompt.includes(what), what);
  for (const word of ["at ease", "stationed", "defending", "attacking", "conquering", "\"unchanged\"", "\"orders\"", "\"no orders\""]) assert.ok(prompt.includes(word), word);
  assert.ok(prompt.includes("[Your Briefing]") && prompt.includes("[Said So Far]"));
  assert.ok(!prompt.includes("—"), "no dash a sentence is hung on");
  const { briefing } = stage();
  const variables = generalVariables({ briefing, talk: [], language: "Polish" });
  assert.deepEqual(Object.keys(variables).sort(), ["generalArmy", "generalBriefing", "generalCouncil", "generalLanguage", "generalLinkKm", "generalName", "generalTalk"]);
  assert.equal(variables.generalCouncil, "", "one general is told nothing of a council");
  assert.equal(variables.generalName, "Gen. Varga");
  assert.equal(variables.generalArmy, "First Army");
  assert.equal(variables.generalLinkKm, "60");
  assert.equal(variables.generalLanguage, "Polish");
  assert.equal(variables.generalTalk, "Nothing has been said yet.");
  assert.equal(variables.generalBriefing, briefing.text);
  assert.ok(AI_TASK_ROUTING.some((entry) => entry.key === "armyGeneral" && entry.group === "Player"));
  assert.ok(TASKS_WITHOUT_DIFFICULTY.has("armyGeneral"));
  assert.match(read("gameplayPrompts.js"), /key: "armyGeneral",\n\s+label: "Generals",/);
  assert.match(read("contextDiagnostics.js"), /armyGeneral: CONTEXT_PROFILE_KEYS\.ADVISOR,/);

  // One request for one thing said: its answer is repaired in place, never sent back, and it asks no lookups.
  const gameplay = read("gameplay.js");
  const from = gameplay.indexOf("export const askArmyGeneral = ");
  const body = gameplay.slice(from, gameplay.indexOf("\n};", from));
  assert.ok(from > 0);
  assert.match(body, /runJsonTask\("armyGeneral", \{/);
  assert.match(body, /salvage: true,/);
  assert.ok(!body.includes("lookups"), "no lookup functions: he is handed what he needs");
  assert.ok(!body.includes("mutateWorldState") && !body.includes("sendForcesOp"), "nothing is written by asking him");
  assert.match(body, /buildBriefing\(\{/);
  // (His answer as it is read, each of his orders to several formations laid out in a formation: runtime/forces/generalFormations.js.)
  assert.match(body, /return layOutGeneralOps\(readGeneralAnswer\(payload, briefing\), reading, army\.owner\);/);
  assert.match(read("gameplayLazy.js"), /export const askArmyGeneral = async \(\.\.\.args\) => \(await gameplay\(\)\)\.askArmyGeneral\(\.\.\.args\);/);
});

test("what was said is told again with the orders he gave and what could not be given", () => {
  const lines = [
    { who: "commander", text: "Take the town.", date: "d1" },
    { who: "general", text: "At once.", date: "d1", orders: [{ what: "move", count: 3, place: "Mid", placeTo: "", regions: [], target: "", mode: "conquer" }], notes: [{ kind: "unknown-place", written: "Atlantis", reason: "" }] },
  ];
  assert.equal(talkText(lines), [
    "The commander: Take the town.",
    "You: At once.",
    "  Orders you gave with that: move to Mid, conquering (3 formations).",
    "  Not given: \"Atlantis\" is no town or region on your map.",
  ].join("\n"));
  assert.equal(talkText([]), "");
  assert.equal(talkText(Array.from({ length: 30 }, (_, at) => ({ who: "commander", text: `line ${at}`, date: "d1" }))).split("\n").length, TALK_LINES_TOLD);
  const shown = (given) => shownWords({ what: "move", count: 1, place: "", placeTo: "", regions: [], target: "", mode: "", ...given });
  assert.equal(shown({ place: "A", placeTo: "B", count: 2 }), "form up along the line from A to B (2 formations)");
  assert.equal(shown({ what: "hold" }), "hold where they stand (1 formation)");
  assert.equal(shown({ what: "hold", place: "A", placeTo: "B" }), "hold along the line from A to B (1 formation)");
  assert.equal(shown({ what: "take", regions: ["A", "B", "C"] }), "take A, B and C (1 formation)");
  assert.equal(shown({ what: "attack", target: "Borduria" }), "attack the troops of Borduria (1 formation)");
  assert.equal(shown({ what: "attack", place: "Mid" }), "attack toward Mid (1 formation)");
  assert.equal(shown({ what: "fall back", place: "A" }), "fall back to A (1 formation)");
  assert.equal(shown({ what: "release" }), "stand under no order (1 formation)");
  assert.equal(shown({ what: "mode only", mode: "station", count: 4 }), "change mode: stationed (4 formations)");
});

test("a general who objects says why and gives no order, whatever his answer lists; told again, he remembers objecting", () => {
  const { briefing, order } = stage();
  const objected = readGeneralAnswer({ say: "That is folly.", stance: "objects", objection: "Our left is open at Mid, and the enemy is twice our strength there.", gives: "orders", orders: [order({ place: "Mid" })] }, briefing);
  assert.deepEqual(objected.ops, [], "no order of his is given");
  assert.equal(objected.objection, "Our left is open at Mid, and the enemy is twice our strength there.");
  assert.equal(readGeneralAnswer({ say: "No.", stance: "OBJECTS" }, briefing).objection, "No.", "his words, where he wrote no reason");
  const obeyed = readGeneralAnswer({ say: "At once.", stance: "obeys", objection: "", gives: "orders", orders: [order({ place: "Mid" })] }, briefing);
  assert.equal(obeyed.ops.length, 1);
  assert.equal(obeyed.objection, undefined);
  assert.equal(readGeneralAnswer({ say: "At once.", stance: "whatever", gives: "orders", orders: [order({ place: "Mid" })] }, briefing).ops.length, 1, "only the closed word objects");
  assert.match(talkText([{ who: "general", text: "That is folly.", objection: "Our left is open." }]), /You objected, and gave no order: Our left is open\./);
  // The prompt tells him when to object, and that he objects once.
  const prompt = JSON.parse(read("defaultPrompts.json")).tasks.armyGeneral;
  for (const stance of GENERAL_STANCES) assert.ok(prompt.includes(`\\"${stance}\\"`) || prompt.includes(`"${stance}"`), stance);
  assert.ok(prompt.includes("You object once"));
  assert.ok(prompt.includes("${generalCouncil}"));
});

test("all the generals at once are one briefing and one request: each army's under its name, their lists joined", () => {
  const { world, briefing, one, tanks, order } = stage();
  const second = { ...briefing, army: "Second Army", general: "Gen. Horvath", text: "SECOND", lookup: { ...briefing.lookup, formations: new Map([["Infantry 1", "other-id"], ["Hussars", "h-id"]]) } };
  const council = councilBriefing([briefing, second]);
  assert.match(council.text, /^ARMY: First Army, under Gen\. Varga\n/);
  assert.match(council.text, /\n\nARMY: Second Army, under Gen\. Horvath\nSECOND$/);
  assert.equal(council.lookup.formations.get("Iron Guard"), tanks.id);
  assert.equal(council.lookup.formations.get("Hussars"), "h-id");
  assert.equal(council.lookup.formations.has("Infantry 1"), false, "a label two armies share names neither");
  assert.deepEqual(council.council, [{ army: "First Army", general: "Gen. Varga" }, { army: "Second Army", general: "Gen. Horvath" }]);
  const variables = generalVariables({ briefing: council });
  assert.equal(variables.generalName, "Gen. Varga and Gen. Horvath");
  assert.match(variables.generalCouncil, /all his generals at once: Gen\. Varga of First Army; Gen\. Horvath of Second Army/);
  // An order naming what both lists hold is given; one naming the shared label is said not to be.
  const together = readGeneralAnswer({ say: "Varga: yes.\nHorvath: yes.", stance: "obeys", gives: "orders", orders: [order({ who: ["Iron Guard", "Hussars"], place: "Mid" }), order({ who: ["Infantry 1"], place: "Mid" })] }, council);
  assert.deepEqual(together.ops[0].op.units, [tanks.id, "h-id"]);
  assert.deepEqual(together.notes.map((note) => note.kind), ["unknown-formation", "nobody"]);
  assert.equal(councilBriefing([]), null);
  assert.ok(world && one);
  // Asked in gameplay.js as one request through the general's own task.
  const gameplay = read("gameplay.js");
  const from = gameplay.indexOf("export const askGeneralsTogether = ");
  const body = gameplay.slice(from, gameplay.indexOf("\n};", from));
  assert.equal(body.match(/runJsonTask\(/g).length, 1, "one request for all of them");
  assert.match(body, /const briefing = councilBriefing\(armies\.map\(\(army\) => buildBriefing\(\{/);
  assert.match(read("gameplayLazy.js"), /export const askGeneralsTogether = async \(\.\.\.args\) => \(await gameplay\(\)\)\.askGeneralsTogether\(\.\.\.args\);/);
});
