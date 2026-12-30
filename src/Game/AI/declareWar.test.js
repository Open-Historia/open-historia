/*! Open Historia — declarations during continuous time. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { setHostingSharedGame } from "../../runtime/humanPolities.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { declarationFor } from "../../runtime/warDeclaration.js";
import { relationsOf } from "../../runtime/forces/parties.js";
import { warBetween } from "../../runtime/peaceTerms.js";
import { declarationPatch } from "./declareWar.js";
import { turnWarAndPeace } from "./warAndPeace.js";

const actor = "Aland", target = "Borduria", ally = "Cisland";
const game = { country: actor, gameDate: "2016-01-03", round: 2 };
const pact = { id: "pact", title: "Union", type: "mutual_defense", status: "active", parties: [target, ally],
  startedDate: "2015-01-01", lastUpdatedDate: "2015-01-01", terms: "Mutual defence." };
const opening = extra => normalizeWorldState({
  customRegions: true, regionOwnershipOverrides: { a: actor, b: target, c: ally },
  polityOverrides: Object.fromEntries([actor, target, ally].map(name => [name, { code: name, name }])),
  ...extra,
});
const review = world => ({ actor, target, review: declarationFor(world, actor, target)?.review });
const declare = (world, intent = review(world), playing = game) => declarationPatch({
  world, game: playing, events: [{ id: "older" }], actions: [{ status: "planned" }],
}, intent, "War declared", []);

test("one declaration is immediately the same war for the map, diplomacy, news and the next day", () => {
  const before = opening();
  const result = declare(before);
  assert.deepEqual(Object.keys(result).sort(), ["chats", "events", "world"]);
  const reply = result.chats[0].messages[0];
  assert.equal(reply.speaker, target);
  assert.equal(reply.role, "leader");
  assert.equal(reply.time, game.gameDate);
  assert.equal(reply.eventId, result.events[1].id);
  assert.equal(result.chats[0].linkedEventId, result.events[1].id);
  assert.equal(result.chats[0].status, "open");
  assert.ok(!result.events[1].impacts?.createdChats?.length);
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(result.world)));
  const war = warBetween(saved.wars, actor, target);
  assert.equal(war.status, "active");
  assert.ok(relationsOf({ wars: saved.wars }).hostile(actor, target));
  assert.equal(war.startedDate, game.gameDate);
  assert.equal(result.events[1].warId, war.id);
  assert.deepEqual(war.sourceEventIds, [result.events[1].id]);
  assert.deepEqual(result.events[0], { id: "older" });
  assert.equal(declare(saved, review(before)), null);
  const next = turnWarAndPeace({ world: saved, baseWorld: saved, players: [actor], days: 1, date: "2016-01-04", round: 3 });
  assert.equal(warBetween(next.wars, actor, target)?.id, war.id);
  assert.equal(before.wars.length, 0);
});

test("defence pacts are shown before confirmation, checked again and called once", () => {
  const world = opening({ agreements: [pact] });
  assert.equal(declare(world, review(opening())), null);
  assert.deepEqual(declarationFor(world, actor, target).allies, [ally]);
  const result = declare(world);
  assert.equal(result.world.callsToArms.length, 1);
  assert.equal(result.world.callsToArms[0].ally, ally);
  const next = turnWarAndPeace({ world: result.world, baseWorld: result.world, days: 1, date: "2016-01-04", round: 3 });
  assert.deepEqual(next.callsToArms, result.world.callsToArms);
});

test("an invalid target, a changed actor, shared seats, a coalition or a ceasefire cannot confirm a stale declaration", () => {
  const world = opening();
  const pending = review(world);
  for (const to of ["", "Removed", actor]) assert.equal(declarationFor(world, actor, to), null);
  assert.equal(declare(world, pending, { ...game, country: ally }), null);
  setHostingSharedGame(true, { host: actor });
  try {
    assert.equal(declare(world, pending, { ...game, humanCountries: [actor, target] }), null);
  } finally { setHostingSharedGame(false); }
  for (const change of [{ status: "ceasefire" }, { sideA: [actor, target], sideB: [ally] }]) {
    const war = { ...declare(world).world.wars[0], ...change };
    assert.equal(declare(opening({ wars: [war] }), pending), null);
  }
});
