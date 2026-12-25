/*! Open Historia — an invasion the world answers: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/invasionNews.test.js
//
// "despite invading mexico nobody reacts on rostra, via diplomacy, via events or anything" (the owner, 2026-11-27).
// He played the United States and sent conquering troops into Mexico from the war room, with no war declared, and
// ran skips. The skip was told the invasion last of all in [Forces], as one of the engine's figures, with "whether it
// goes to war over it is for the next period"; nothing said it was the player's doing (war-room orders are no action
// of the turn); the player's focus listed other things; the world director called the risk of war low and asked for
// no drama; no event recorded it unless the story wrote one, so nothing between the skips (the countries that write,
// Rostra) ever heard of it. These hold each channel, through the requests that already run: none is added.
//
// Needs node_modules: gameState.js reaches assets.js.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readForceOrder } from "../../runtime/forceOrders.js";
import { plainStaff } from "../../runtime/forces/staff.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { incursionsFromForces, withIncursions } from "../../runtime/incursions.js";
import { eventPartyNames } from "./eventParties.js";
import { forcesLiveBlock } from "./forcesApply.js";
import { playerForcesNews } from "./forcesNews.js";
import { FORCES_MARK, forcesOnEvents, runTurnForces } from "./forcesTurn.js";
import { rankRelevantPolities } from "./idlePoliticalDiplomacyContext.js";
import { buildIncursionsBlock, incursionsNewsBlock, incursionsOutreachBlock } from "./incursionsPrompt.js";
import { buildWorldInitiativeContext, deriveWorldConflictRiskPosture } from "./nativeWorldDirector.js";
import { buildPlayerFocusDirective, collectPlayerMaterial } from "./playerFocus.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").split("\r\n").join("\n");
const gameplay = read("gameplay.js");
// A function of gameplay.js, from its declaration to the next one.
const functionBody = (name) => {
  const start = gameplay.search(new RegExp(`(?:export )?const ${name} = `));
  assert.ok(start >= 0, `${name} is in gameplay.js`);
  const ends = [gameplay.indexOf("\nconst ", start + 10), gameplay.indexOf("\nexport const ", start + 10)].filter((at) => at > start);
  return gameplay.slice(start, Math.min(...ends));
};
const count = (text, pattern) => (text.match(pattern) ?? []).length;

const legend = { A: "Aland", B: "Borduria" };
const PLAYER = "Aland";
const VICTIM = "Borduria";

// Aland (the player) sends two conquering formations into Borduria, with which it is at peace, as the war room does.
// (The rest of Borduria, nobody's troops in it and walled only by the map's edge, is not a pocket: a country is not
// shut in by the edge of the map the day its capital's ground is taken, taking.js since de29925e5.)
const invaded = async ({ players = [PLAYER] } = {}) => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: [] });
  const troops = [kit.stand(PLAYER, 0, 0, { north: 0.1 }), kit.stand(PLAYER, 0, 0, { north: -0.1 })];
  kit.order({ owner: PLAYER, kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  const cities = [{ name: "Brod", lng: kit.place(0, 1)[0], lat: kit.place(0, 1)[1], population: 400000, capital: true }];
  const result = await runTurnForces({
    command: plainStaff,
    world: { forces: kit.forces, wars: [], fortifications: kit.fortifications, unitTypes: [] },
    atlas: kit.atlas,
    cities,
    readers: { controllerOf: (id) => kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null },
    fromDate: "1941-06-22",
    toDate: "1941-07-22",
    seed: "campaign|4|1941-06-22",
    era: 2,
    players,
  });
  return { kit, result, forecast: { fromDate: "1941-06-22", toDate: "1941-07-22", days: 30, result } };
};

test("the skip that covers an invasion is told it first, as the player's own doing, and asked for the world's answer in that same period", async () => {
  const { kit, result, forecast } = await invaded();
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on]), [[PLAYER, VICTIM]], "the engine made an incursion");
  const block = forcesLiveBlock(forecast, { world: { wars: [] }, player: PLAYER, players: [PLAYER], posts: true });
  const lines = block.split("\n");
  assert.equal(lines[0], "[Forces]");
  // First, before how the land war is fought: what the player's troops did, by its own orders, to whom.
  assert.equal(lines[1], "What Aland's troops do in this period, by its own orders:");
  assert.ok(lines.indexOf(lines.find((line) => line.startsWith("The land war is fought by the game itself"))) > 2);
  assert.match(block, /^- From 1941-06-22, Aland's troops went into Borduria, a country at peace with Aland, in Borduria 0-1, and took Borduria 0-1 whole\. No war has been declared\.$/m);
  assert.match(block, /^- Aland's troops took Brod \(the capital\) on 1941-06-2\d from Borduria\.$/m);
  // (The two go forward each in a lane of its own, eased apart where they have room (runtime/forces/front.js
  // keepTheFront): the ground between their bands is shut in and falls the day they pass it. A ring the player's troops
  // close is told as its own doing, as everything they do is.)
  assert.match(block, /^- On 1941-06-2\d, Aland's troops closed a ring round Borduria's ground at Borduria 0-1, and it fell to them\.$/m);
  // The world answers it now: the victim's government (war through the ledger's own door, the taker on the side that
  // began it), those with a stake, notes to the player and Rostra's posts; never the player's own side.
  assert.match(block, /These are Aland's own acts, by its own orders, and the world hears of them as they happen\. Answer them in this period/);
  assert.match(block, /a protest, demands, an appeal to its allies and to international bodies, a mobilisation, or war\. Where one goes to war over it, write that war's start record in warUpdates as for any war, Aland on the side that began it and that country on the other/);
  assert.match(block, /that country's allies and neighbours, Aland's own allies and rivals, and the international bodies/);
  assert.match(block, /directly write to it \(impacts\.createdChats, the writer speaking first\)/);
  assert.match(block, /post about it \(socialPosts\)/);
  assert.match(block, /Never write Aland's own answer to any of it: its government's words and decisions are its player's\./);
  // Nothing puts the answer off to the next period any more, and it is told once: not again among the figures.
  assert.doesNotMatch(block, /next period/);
  assert.doesNotMatch(block, /Troops sent against a country at peace/);
  // Names, never ids.
  for (const region of kit.atlas.regions) assert.equal(block.includes(` ${region.id}`), false, `${region.id} is not told`);
  // Without Rostra there are no posts to ask for.
  assert.doesNotMatch(forcesLiveBlock(forecast, { world: { wars: [] }, player: PLAYER, players: [PLAYER], posts: false }), /socialPosts/);
  // The skip's live records carry the block whole: no tier or focus cuts it (promptFocus.js trims the map's powers,
  // never a live block), and it is built with every player and with Rostra where the game has it.
  assert.match(functionBody("buildJumpLiveState"), /if \(variables\.forcesForecast\?\.block\) blocks\.push\(variables\.forcesForecast\.block\);/);
  assert.match(read("forcesTurnCore.js"), /player, players: setting\.players, posts, difficulty: setting\.difficulty \}\);/);
  assert.match(read("forcesApply.js"), /posts: isActiveFeatureEnabled\("socialMedia"\) \}/);
});

test("an invasion nobody plays made is answered in the same period too, by the country it was against", async () => {
  const { forecast } = await invaded({ players: [] });
  const block = forcesLiveBlock(forecast, { world: { wars: [] }, player: "Cisland", players: ["Cisland"] });
  assert.doesNotMatch(block, /What .* troops do in this period/);
  assert.match(block, /Troops sent against a country at peace with their own, which began no war by itself: Aland's against Borduria from 1941-06-22/);
  assert.match(block, /Each country they went against answers in this period as its government would: a protest, demands, a mobilisation, or war, written as that war's start record in warUpdates with the taker on the side that began it/);
  assert.doesNotMatch(block, /next period/);
});

test("the player's focus counts what its troops do among the player's business, named in a few words", async () => {
  const { result } = await invaded();
  const news = playerForcesNews(result, { players: [PLAYER], wars: [] });
  assert.deepEqual(news.map((item) => item.kind), ["incursion", "towns", "pocket"]);
  const material = collectPlayerMaterial({ playerNames: [PLAYER], forces: news, originDate: "1941-06-22", targetDate: "1941-07-22" });
  assert.deepEqual(material.map((item) => item.label), ["into Borduria, a country at peace with it", "Brod taken from Borduria", "a ring closed at Borduria 0-1"]);
  const directive = buildPlayerFocusDirective({ focus: "balanced", material, playerName: PLAYER });
  assert.match(directive, /What its own troops do this period, which the world answers \(told under \[Forces\]\): into Borduria, a country at peace with it; Brod taken from Borduria; a ring closed at Borduria 0-1/);
  assert.doesNotMatch(directive, /has nothing in particular going on/);
  // At war with it already, an advance is no incursion.
  const atWar = playerForcesNews(result, { players: [PLAYER], wars: [{ id: "w", status: "active", sideA: [PLAYER], sideB: [VICTIM] }] });
  assert.equal(atWar.some((item) => item.kind === "incursion"), false);
  // The segment builds the focus with it, and the director reads the period's own incursions.
  const segments = functionBody("runJumpSegments");
  assert.match(segments, /forces: segmentForces\?\.news/);
  assert.match(segments, /const foreseenIncursions = incursionsFromForces\(variables\.forcesForecast\?\.result\?\.incursions/);
  assert.match(segments, /buildWorldInitiativeContextBackground\(\n\s*directorBundle,/);
  assert.match(read("forcesTurnCore.js"), /value\.news = playerForcesNews\(fought, \{ players: setting\.players, wars: world\?\.wars \}\);/);
});

test("a ring the player's troops close is news of its own, once for each place however many days it closed", () => {
  const log = [
    { k: "pocket", to: PLAYER, from: VICTIM, name: "Borduria 0-1", date: "1941-06-25" },
    { k: "pocket", to: PLAYER, from: VICTIM, name: "Borduria 0-1", date: "1941-06-27" },
    { k: "pocket", to: VICTIM, from: PLAYER, name: "Aland 0-0", date: "1941-06-26" },
  ];
  const news = playerForcesNews({ log, flips: [], battles: [], incursions: [] }, { players: [PLAYER], wars: [] });
  const rings = news.filter((item) => item.kind === "pocket");
  assert.equal(rings.length, 1, "only the player's own ring, one line for its place");
  assert.equal(rings[0].line, "On 1941-06-25 and 1941-06-27, Aland's troops closed rings round Borduria's ground at Borduria 0-1, and it fell to them.");
  assert.equal(rings[0].brief, "a ring closed at Borduria 0-1");
});

test("an invasion the story did not tell is reported by the engine as news, and every reader of the events has it", async () => {
  const { result } = await invaded();
  const { events, reports } = forcesOnEvents([], result.flips, { players: [PLAYER], captures: result.captures, incursions: result.incursions, wars: [] });
  const report = reports.find((entry) => entry.id.startsWith("front-incursion-"));
  assert.ok(report, "the engine reports the incursion");
  assert.equal(report.title, "Aland's troops cross into Borduria");
  assert.equal(report.description, "Aland's troops went into Borduria, a country at peace with Aland, on 22 June 1941. They pushed into Borduria 0-1. They took Borduria 0-1 whole. No war has been declared.");
  assert.deepEqual([report.importance, report.notable, report.playerRelated, report.source, report.date], ["major", true, true, FORCES_MARK, "1941-06-22"]);
  assert.ok(events.includes(report));
  // Who it involves, by what it records (what idle diplomacy and the skip's focus rank countries by).
  assert.deepEqual(eventPartyNames(report).sort(), [PLAYER, VICTIM]);
  // A story event that already involves both countries tells it: the engine adds nothing.
  const told = [{ id: "e1", date: "1941-06-24", title: "Borduria protests", actors: [VICTIM], impacts: { createdChats: [{ speaker: VICTIM, countries: [PLAYER] }] } }];
  const again = forcesOnEvents(told, result.flips, { players: [PLAYER], captures: result.captures, incursions: result.incursions, wars: [] });
  assert.equal(again.reports.some((entry) => entry.id.startsWith("front-incursion-")), false);
  // And the turn hands the run's incursions over for it.
  assert.match(read("forcesApply.js"), /captures: result\.captures, incursions: result\.incursions, wars \}\);/);
});

test("the next skip is asked of it again, as the player's doing, with everyone who has a stake; not once a war has come of it", async () => {
  const { result } = await invaded();
  const world = withIncursions({ wars: [] }, incursionsFromForces(result.incursions, { round: 5 }));
  const block = buildIncursionsBlock({ world, game: { round: 5 }, players: [PLAYER] });
  assert.match(block, /^\[Ground Taken in Peace\]$/m);
  assert.match(block, /^- From 1941-06-22, Aland's troops, by its own orders, went against Borduria in Borduria 0-1 and took Borduria 0-1 whole\.$/m);
  assert.match(block, /decide as its government whether it goes to war over it/);
  assert.match(block, /Those with a stake answer too, each in an event of its own/);
  assert.match(block, /impacts\.createdChats, the writer speaking first/);
  assert.match(block, /Where last period's events already told a country's first answer, carry it on from there rather than telling it again\./);
  assert.match(block, /A country a player leads that took the ground answers for itself: write nothing in its name\./);
  // The same skip began the war over it: the war is the answer, and nothing is asked again.
  const fought = { ...world, wars: [{ id: "w", status: "active", sideA: [PLAYER], sideB: [VICTIM] }] };
  assert.equal(buildIncursionsBlock({ world: fought, game: { round: 5 }, players: [PLAYER] }), "");
});

test("the world director no longer calls the risk of war low, nor asks for no drama, with troops fighting inside a country at peace", async () => {
  const { result } = await invaded();
  const quiet = { wars: [], storylines: [], relations: [], agreements: [], units: [] };
  const game = { round: 5, gameDate: "2016-03-01" };
  assert.equal(deriveWorldConflictRiskPosture({ bundle: { world: quiet, game } }).id, "low");
  const invadedWorld = withIncursions(quiet, incursionsFromForces(result.incursions, { round: 5 }));
  const posture = deriveWorldConflictRiskPosture({ bundle: { world: invadedWorld, game } });
  assert.equal(posture.id, "elevated");
  assert.equal(posture.drivers.groundTakenInPeace, 1);
  // A region handed over by the story's own events is no troops fighting there.
  const annexed = withIncursions(quiet, [{ by: PLAYER, on: VICTIM, how: "annexed", regions: ["Borduria 0-1"], taken: ["Borduria 0-1"], date: "2016-02-20", round: 5 }]);
  assert.equal(deriveWorldConflictRiskPosture({ bundle: { world: annexed, game } }).drivers.groundTakenInPeace, 0);
  // And [What Is in Motion] stops asking for "no drama" over a record of paperwork while it goes on.
  const paperwork = Array.from({ length: 10 }, (_, index) => ({ id: `e-${index}`, date: `2016-02-${String(10 + index).padStart(2, "0")}`, title: `Paper ${index}`, description: "A consultation opens.", kind: "politics", impacts: {} }));
  const bundleOf = (world) => ({
    game: { country: PLAYER, gameDate: "2016-03-01", round: 5 },
    events: paperwork,
    chats: [],
    world: { ...world, polityOverrides: { [PLAYER]: { name: PLAYER, code: PLAYER, aliases: [], status: "active" }, [VICTIM]: { name: VICTIM, code: VICTIM, aliases: [], status: "active" } }, regionOwnershipOverrides: {}, regionClaimants: {}, consolidatedHistory: [] },
  });
  assert.match(buildWorldInitiativeContext(bundleOf(quiet), { targetDate: "2016-03-31" }).text, /do not invent drama/);
  const told = buildWorldInitiativeContext(bundleOf(invadedWorld), { targetDate: "2016-03-31" }).text;
  assert.match(told, /Conflict risk in this world right now: elevated conflict risk\./);
  assert.doesNotMatch(told, /do not invent drama/);
});

// The country invaded, and an ally bound to defend it by a pact.
const between = async () => {
  const { result } = await invaded();
  return withIncursions({
    wars: [],
    agreements: [{ id: "pact", title: "The Pact", type: "mutual_defense", status: "active", parties: [VICTIM, "Cisland"], startedDate: "1941-01-01", lastUpdatedDate: "1941-01-01" }],
  }, incursionsFromForces(result.incursions, { round: 5 }));
};

test("between the skips, the country invaded and those bound to defend it are the first to have a reason to write to the player", async () => {
  const world = await between();
  const game = { country: PLAYER, round: 5, gameDate: "1941-07-22" };
  // Idle diplomacy's choice of governments (and the skip's powers in view, from the same ranking): the victim, then
  // its allies, ahead of a country that had something happen to it later in the period.
  const events = [{ id: "e9", date: "1941-07-20", title: "Dukland elects a president", actors: ["Dukland"] }];
  const ranked = rankRelevantPolities({ world, game, events, chats: [] }, { candidates: [VICTIM, "Cisland", "Dukland", "Elbonia"] }).map((entry) => entry.name);
  assert.deepEqual(ranked.slice(0, 3), [VICTIM, "Cisland", "Dukland"]);
  // And the pulse is told why, with names.
  const block = incursionsOutreachBlock({ world, game, player: PLAYER });
  assert.match(block, /^\[Ground Taken in Peace\]\nLast period, with no war between them:\n- From 1941-06-22, Aland's troops, by its own orders, went against Borduria/);
  assert.match(block, /These have a live reason to write to Aland about it now, each as its own government would/);
  assert.match(block, /^- Borduria, whose ground it was, and Cisland, bound to defend Borduria\.$/m);
  // Taken from the player: the taker has the reason.
  const theirs = incursionsOutreachBlock({ world, game: { ...game, country: VICTIM }, player: VICTIM });
  assert.match(theirs, /^- Aland, whose troops they were\.$/m);
  // A turn later, or once there is a war, the pulse is told nothing of it.
  assert.equal(incursionsOutreachBlock({ world, game: { ...game, round: 6 }, player: PLAYER }), "");
  assert.equal(incursionsOutreachBlock({ world: { ...world, wars: [{ id: "w", status: "active", sideA: [PLAYER], sideB: [VICTIM] }] }, game, player: PLAYER }), "");
  // The pulse that runs anyway carries it: one request, as before.
  const pulse = functionBody("maybeSendIdleDiplomacy");
  assert.match(pulse, /const idleIncursions = incursionsOutreachBlock\(\{ world: bundle\.world, game: bundle\.game, player: bundle\.game\.country \}\);/);
  assert.match(pulse, /\+ \(idleIncursions \? `\\n\\n\$\{idleIncursions\}` : ""\)/);
  assert.equal(count(pulse, /runJsonTask\(/g), 1);
});

test("Rostra's people know of it between the skips: the first posts and a post's comments are written with it", async () => {
  const world = await between();
  const game = { country: PLAYER, round: 5, gameDate: "1941-07-22" };
  const news = incursionsNewsBlock({ world, game, players: [PLAYER] });
  assert.match(news, /^\[Ground Taken in Peace\]\nNews of the last period, which began no war and is talked about everywhere:\n- From 1941-06-22, Aland's troops, by its own orders, went against Borduria in Borduria 0-1/);
  assert.equal(incursionsNewsBlock({ world, game: { ...game, round: 6 }, players: [PLAYER] }), "");
  for (const name of ["generateRostraPosts", "generateRostraComments"]) {
    const body = functionBody(name);
    assert.match(body, /incursionsNewsBlock\(\{ world, game: bundle\.game, players: humanCountriesOf\(bundle\.game\) \}\),/, name);
    assert.equal(count(body, /runJsonTask\(/g), 1, `${name} still makes one request`);
  }
});

test("no request is added: the news is built from what the turn already has, in modules that ask nothing", () => {
  for (const file of ["forcesNews.js", "incursionsPrompt.js", "../../runtime/incursions.js"]) {
    assert.doesNotMatch(read(file), /runJsonTask|callAI|fetch\(|import\(.*gameplay/, file);
  }
  // The skip is still one request: the forecast and the block are written before it, with no request of their own.
  const forecast = read("forcesApply.js");
  const fore = forecast.slice(forecast.indexOf("export const forecastTurnForces"), forecast.indexOf("export const rehearseForces"));
  assert.doesNotMatch(fore, /runJsonTask|callAI/);
  // gameplay.js asks in exactly the places it did before this change (27 tasks, 4 direct calls, at 31c664ea6), and the
  // one the war room's generals asked together answer by since (askGeneralsTogether: one request a time the player
  // speaks to them, never in a skip).
  // (And one more that public alpha added of its own while this was built apart: 29.)
  assert.equal(count(gameplay, /runJsonTask\(/g), 29);
  assert.equal(count(gameplay, /callAI\(/g), 4);
});

// "make it so the ai can direct other countries troops so it can for example make mexicos troops to independently
// attack me by doing a column or something idk and make sure the ai knows it can attack first and that it knows how
// to do it" (the owner, 2026-11-28).

test("the story may send a country nobody plays against the player at peace: an incursion that country made, news like any", async () => {
  // Borduria strikes first at Aland, the player, with no war between them, in a column; the same event's lines for
  // Aland's own troops are none of the story's to give.
  const kit = worldOf({ layout: ["ABB"], legend, wars: [] });
  const mine = kit.stand(PLAYER, 0, 0, { north: 0.2 });
  for (const north of [-0.1, 0, 0.1]) kit.stand(VICTIM, 0, 1, { north });
  const events = [{
    id: "e1",
    date: "1941-06-22",
    title: "Borduria crosses the border",
    impacts: { forces: [`send~${VICTIM}~all~region: ${PLAYER} 0-0~take~column`, `send~${PLAYER}~all~region: ${VICTIM} 0-1~take~wedge`, `withdraw~${PLAYER}~region: ${PLAYER} 0-0`, `posture~${PLAYER}~defend`] },
  }];
  const result = await runTurnForces({
    command: plainStaff,
    world: { forces: kit.forces, wars: [], fortifications: kit.fortifications, unitTypes: [] },
    atlas: kit.atlas,
    cities: [],
    readers: { controllerOf: (id) => kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null },
    fromDate: "1941-06-22",
    toDate: "1941-07-22",
    seed: "campaign|4|1941-06-22",
    era: 2,
    players: [PLAYER],
    events,
  });
  const [sent, ...refused] = result.storyOrders;
  assert.deepEqual([sent.line, sent.done, sent.formation], [`send~${VICTIM}~all~region: ${PLAYER} 0-0~take~column`, true, "column"]);
  assert.deepEqual(refused.map((entry) => [entry.done, entry.reason]), Array(3).fill([false, "a player commands it"]), "the player's own troops are its player's");
  assert.ok(result.forces.orders.filter((order) => order.owner === PLAYER).every((order) => order.by !== "story"));
  assert.ok(result.forces.orders.some((order) => order.owner === VICTIM && order.by === "story" && order.shape === "column"));
  // The ground taken in peace is the striker's incursion, on the player: no war came of it by itself.
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on]), [[VICTIM, PLAYER]]);
  assert.ok(result.incursions[0].taken.includes(`${PLAYER} 0-0`) || result.incursions[0].regions.includes(`${PLAYER} 0-0`));
  // The engine reports it as news, the player's government's answer left to its player.
  const { reports } = forcesOnEvents([], result.flips, { players: [PLAYER], captures: result.captures, incursions: result.incursions, wars: [] });
  const report = reports.find((entry) => entry.id.startsWith("front-incursion-"));
  assert.equal(report.title, `${VICTIM}'s troops cross into ${PLAYER}`);
  const world = withIncursions({ wars: [] }, incursionsFromForces(result.incursions, { round: 5 }));
  const block = buildIncursionsBlock({ world, game: { round: 5 }, players: [PLAYER] });
  assert.match(block, /Ground taken from a country a player leads: that player answers for it\./);
  assert.match(block, /^- From 1941-06-22, Borduria's troops went against Aland/m);
  assert.doesNotMatch(block, /Borduria's troops, by its own orders/, "nobody plays Borduria: it is no player's doing");
  assert.match(incursionsNewsBlock({ world, game: { round: 5 }, players: [PLAYER] }), /Borduria's troops went against Aland/);
});

test("the skip is told the world's countries may strike first, the player included, and how, with an example", () => {
  const start = gameplay.indexOf("const TAKING_GROUND_FORCES_BLOCK = `");
  const block = gameplay.slice(start, gameplay.indexOf("`;", start));
  assert.match(block, /Every country nobody plays acts on its own, and may strike first, at any country, the player's included, when its interests, grievances, alliances, ambitions or an opening make that likely now\./);
  assert.match(block, /No war need exist first: its troops crossing into a country at peace are an incursion the world hears of, and where it means war, write that war's start record in warUpdates/);
  assert.match(block, /send~Germany~all~region: Pomorskie~take~column and posture~Germany~all-out/);
  assert.match(block, /raise~Germany~20~city: Stettin/);
  // Every formation the line offers is one the engine reads, by the name the block gives it.
  const offered = block.match(/To take or attack: ([^.]+)\. To hold: ([^.]+)\./);
  assert.ok(offered);
  for (const name of [...offered[1].split(", "), ...offered[2].split(", ")]) assert.ok(readForceOrder(`send~Germany~6~region: Pomorskie~take~${name}`).formation, name);
  assert.equal(offered[1].split(", ").length + offered[2].split(", ").length, 16);
  // The player's troops are its player's, and its answer too.
  assert.match(block, /you send, raise, lean on and pull back none of its troops \(only lose befalls them\), and its answer is its player's to give/);
  // The world director does not say the opposite at its lowest.
  const low = deriveWorldConflictRiskPosture({ bundle: { world: { wars: [], storylines: [], relations: [], agreements: [], units: [] }, game: { round: 5, gameDate: "2016-03-01" } } });
  assert.equal(low.id, "low");
  assert.doesNotMatch(low.guidance, /exceptional/);
  assert.match(low.guidance, /a power's own decision to strike, for a motive the record already gives it .*, is one, whoever its target/);
});
