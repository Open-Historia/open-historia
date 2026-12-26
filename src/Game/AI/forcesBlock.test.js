// Run: node --test src/Game/AI/forcesBlock.test.js
//
// The [Forces] block (forcesApply.js forcesLiveBlock) is held to FORCES_BLOCK_MAX and filled by what matters most,
// a player's wars first; and it tells the model which troops are cut off, what each staff nobody plays is doing, what
// it told staffs that stands, and that it directs a player's allies nobody plays by what they agreed.
import test from "node:test";
import assert from "node:assert/strict";
import { FORCES_BLOCK_MAX, forcesLiveBlock } from "./forcesApply.js";

const period = (result) => ({ fromDate: "1941-06-22", toDate: "1941-07-22", days: 30, result });
const empty = { flips: [], captures: [], battles: [], losses: [], incidents: [], incursions: [], drawn: [], storyOrders: [] };
const forcesOf = (more = {}) => ({ formations: [], orders: [], postures: [], holdOff: [], ...more });
// (A map of two regions, enough to name where troops stand.)
const atlas = {
  regions: [{ id: "r1", name: "Pomorskie" }, { id: "r2", name: "Silesia" }],
  indexOf: new Map([["r1", 0], ["r2", 1]]),
  regionAt: (lng) => (lng < 10 ? 0 : 1),
};

test("troops cut off are told by who, where and for how long", () => {
  const result = { ...empty, forces: forcesOf({ formations: [
    { id: "f1", owner: "Germany", lng: 5, lat: 50, state: "cut-off", dry: 12, strength: 60 },
    { id: "f2", owner: "Germany", lng: 5, lat: 50.1, state: "cut-off", dry: 9, strength: 60 },
    { id: "f3", owner: "Poland", lng: 15, lat: 50, state: "ready", dry: 0, strength: 90 },
  ] }) };
  const block = forcesLiveBlock(period(result), { world: {}, atlas, player: "Poland" });
  assert.match(block, /Germany's troops cut off at Pomorskie for 12 days \(2 formations\)/);
  assert.doesNotMatch(block, /Poland's troops cut off/);
});

test("each staff nobody plays is told doing what, where, with how many and in which formation, with the posture it was told", () => {
  const result = { ...empty, forces: forcesOf({
    orders: [
      { id: "o1", owner: "Germany", by: "staff", kind: "take", state: "under-way", units: ["a", "b", "c"], regions: ["r1"], shape: "pincer" },
      { id: "o2", owner: "Germany", by: "staff", kind: "hold", state: "standing", units: ["d"], regions: ["r2"] },
      { id: "o3", owner: "Poland", by: "player", kind: "hold", state: "standing", units: ["e"], regions: ["r1"] },
      { id: "o4", owner: "Germany", by: "staff", kind: "take", state: "done", units: ["f"], regions: ["r2"] },
    ],
    postures: [{ owner: "Germany", posture: "all-out", since: "1941-06-01" }],
    holdOff: [{ owner: "Germany", regionId: "r2", since: "1941-06-10" }],
  }) };
  const block = forcesLiveBlock(period(result), { world: {}, atlas, player: "Poland" });
  assert.match(block, /Germany \(told to all-out\) taking Pomorskie \(3 formations, pincer\), holding Silesia \(1 formation\)/);
  assert.doesNotMatch(block, /Poland \(told|Poland holding/, "a player's own orders are the player's");
  assert.match(block, /What you told staffs, which stands until you say otherwise: Germany to all-out \(since 1941-06-01\); Germany kept out of Silesia \(since 1941-06-10\)\./);
});

test("a player's allies nobody plays are the model's to direct, by what they agreed with the player", () => {
  const world = { wars: [{ id: "w", status: "active", sideA: ["Poland", "France"], sideB: ["Germany"] }] };
  const block = forcesLiveBlock(period({ ...empty, forces: forcesOf() }), { world, player: "Poland" });
  assert.match(block, /Fighting beside a player's country, and played by nobody: France\. You direct their troops as any country's: where a player and one of them agreed a plan/);
  // (And what a lead member's line does for its coalition: runtime/forces/coalition.js followersOf.)
  assert.match(block, /overseas too\. A send, posture or withdraw line for a war side's lead member \(the first named\) directs that side's members nobody plays/);
  assert.doesNotMatch(forcesLiveBlock(period({ ...empty, forces: forcesOf() }), { world, player: "Germany" }), /Fighting beside/);
});

test("the block is held to its room, a player's wars first, then the larger, and says when something was left out", () => {
  const captures = [];
  for (let at = 0; at < 400; at += 1) captures.push({ date: "1941-07-01", town: `Faraway Town ${at}`, capital: false, from: "Ruritania", to: "Graustark", regionId: "r2" });
  captures.push({ date: "1941-07-02", town: "Gdansk", capital: false, from: "Poland", to: "Germany", regionId: "r1" });
  const battles = [];
  for (let at = 0; at < 300; at += 1) battles.push({ name: `Battle of nowhere ${at} with a very long name to fill the room`, towns: [], fromDate: "1941-06-22", toDate: "1941-07-22", sides: [{ owner: "Ruritania", attacked: true, formations: 40, lost: 1000 + at }, { owner: "Graustark", attacked: false, formations: 40, lost: 1000 }] });
  battles.push({ name: "Battle of the Vistula", towns: ["Warsaw"], fromDate: "1941-06-22", toDate: "1941-07-22", sides: [{ owner: "Germany", attacked: true, formations: 2, lost: 3 }, { owner: "Poland", attacked: false, formations: 2, lost: 3 }] });
  const world = { wars: [{ id: "w", status: "active", sideA: ["Germany"], sideB: ["Poland"] }, { id: "v", status: "active", sideA: ["Ruritania"], sideB: ["Graustark"] }] };
  const block = forcesLiveBlock(period({ ...empty, captures, battles, forces: forcesOf() }), { world, player: "Poland", most: 1500 });
  assert.ok(block.length <= 1500, `${block.length} characters`);
  // The player's war first in each list, however small.
  assert.match(block, /Towns taken: 1941-07-02 Gdansk, taken from Poland by Germany;/);
  assert.match(block, /The heaviest fighting: Battle of the Vistula/);
  assert.match(block, /not told here: what is told comes first\.\)$/);
  // And at the full room, a world war still fits.
  const full = forcesLiveBlock(period({ ...empty, captures, battles, forces: forcesOf() }), { world, player: "Poland" });
  assert.ok(full.length <= FORCES_BLOCK_MAX, `${full.length} characters`);
  // Where everything fits, nothing is said to be left out.
  assert.doesNotMatch(forcesLiveBlock(period({ ...empty, forces: forcesOf() }), { world, player: "Poland" }), /not told here/);
});

// These two lines broke the whole block (and so the turn's forecast) on the first turn they were told.
test("fleets moved to a harbour, and fleets struck off for want of one, are told", () => {
  const seas = { log: [{ k: "berthed", owner: "Germany" }, { k: "berthed", owner: "Germany" }, { k: "struck", owner: "Hungary" }] };
  const block = forcesLiveBlock(period({ ...empty, seas, forces: forcesOf() }), { world: {}, atlas, player: "Poland" });
  assert.match(block, /moved to their countries' nearest harbours: Germany \(2\)/);
  assert.match(block, /having no harbour: the fleets of Hungary/);
});
