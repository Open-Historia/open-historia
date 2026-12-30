/*! Open Historia — a border, a declaration and the same inbox. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeChats, normalizeWorldState } from "../../runtime/gameState.js";
import { worldOf, war } from "../../runtime/forces/testKit.js";
import { borderPresence } from "../../runtime/forces/borderPresence.js";
import { declarationFor } from "../../runtime/warDeclaration.js";
import { foldGeneratedChatsIntoStorage } from "./chatFold.js";
import { borderLetters, declarationLetters } from "./countryLetters.js";
import { prepareClockLetters, commitClockDiplomacy } from "./clockDiplomacy.js";
import { declarationPatch } from "./declareWar.js";

const actor = "West", target = "East", date = "2016-01-03", t = s => s;
const game = { country: actor, gameDate: date, round: 1 };
const start = extra => normalizeWorldState({ customRegions: true, regionOwnershipOverrides: { a: actor, b: target },
  polityOverrides: { West: { name: actor, code: actor }, East: { name: target, code: target } }, ...extra });
const copy = x => JSON.parse(JSON.stringify(x));
const presence = (before, after) => ({ actor, size: 20,
  contacts: [{ neighbor: target, before, after, arrivals: Math.max(0, after - before) }] });
const day = (world, counts, gameDate = date) => {
  const letters = [];
  const updated = borderLetters({ world, game: { ...game, gameDate }, presence: counts, letters, t });
  return { world: normalizeWorldState(copy(updated)), letters };
};

test("a real march to a shared border is observed, a plan and a standing garrison are not", () => {
  const kit = worldOf({ layout: ["AAAAB"], legend: { A: actor, B: target } });
  const units = [kit.stand(actor, 0, 0), kit.stand(actor, 0, 1)];
  kit.stand(actor, 0, 3);
  kit.stand(actor, 0, 3, { kind: "garrison" });
  kit.order({ owner: actor, kind: "hold", shape: "border", shapeAt: target,
    to: kit.place(0, 3), units: units.map(u => u.id) });
  const input = { atlas: kit.atlas, front: { baseOwners: kit.map.owners }, world: { forces: copy(kit.forces) }, game };
  const still = borderPresence(input, { forces: kit.forces });
  assert.deepEqual(still.contacts, [{ neighbor: target, before: 1, after: 1, arrivals: 0 }]);
  assert.equal(day(start(), still).letters.length, 0);
  const marched = kit.run(12, { players: [actor] });
  const sight = borderPresence(input, { forces: copy(marched.forces) });
  assert.deepEqual(sight.contacts, [{ neighbor: target, before: 1, after: 3, arrivals: 2 }]);
  assert.equal(day(start(), sight).letters[0]?.messages[0].speaker, target);
  assert.equal(borderPresence({ ...input, players: [actor, target] }, marched), null);
});

test("separate arrivals accumulate after reload, only a withdrawal and a fresh deployment can repeat the question", () => {
  const first = day(start(), presence(5, 6));
  const next = day(first.world, presence(6, 7), "2016-01-04");
  assert.equal(first.letters.length, 0);
  assert.equal(next.letters.length, 1);
  const staying = day(next.world, presence(7, 18), "2016-04-04");
  assert.equal(staying.letters.length, 0);
  const gone = day(staying.world, presence(18, 0), "2016-04-05");
  assert.equal(day(gone.world, presence(0, 3), "2016-04-06").letters.length, 1);
  const early = day(next.world, presence(7, 0), "2016-01-05");
  assert.equal(day(early.world, presence(0, 3), "2016-01-06").letters.length, 0);
  assert.equal(day(start(), presence(0, 3)).letters.length, 1);
});

test("a puppet, a current combatant and parties observing a ceasefire do not send a border warning", () => {
  for (const extra of [
    { puppets: [{ puppet: target, overlord: actor, status: "active", secret: true }] },
    { wars: [war(target, actor)] }, { wars: [war(actor, target, { status: "ceasefire" })] },
    { wars: [war([actor, target], "Other")] },
  ]) assert.equal(day(extra, presence(0, 8)).letters.length, 0);
});

test("the day closes on the latest chat, a declaration follows a warning once and retains an unanswered question", async () => {
  const before = start();
  const mail = await prepareClockLetters({ world: before, game, baseGame: game, before, catalog: [], t,
    presence: presence(1, 4), deliver: () => assert.fail("not an offer") });
  assert.equal(mail.letters.length, 1);
  const question = { id: "q", role: "user", speaker: actor, text: "Can we speak?", time: date, replyRequest: true };
  const thread = { id: "shared", countries: [{ name: target }], messages: [question], status: "open" };
  const latest = { chats: normalizeChats([{ ...thread, id: "board", institutionId: "union" }, thread]) };
  const patch = { world: mail.world, events: [], game };
  commitClockDiplomacy(latest, patch, mail.letters, false);
  assert.equal(patch.chats.find(c => c.id === "board").messages.length, 1);
  const state = { ...patch, world: normalizeWorldState(copy(patch.world)), chats: normalizeChats(copy(patch.chats)) };
  const request = { actor, target, review: declarationFor(state.world, actor, target).review };
  const result = declarationPatch(state, request, "War declared", []);
  const messages = result.chats.find(c => c.id === thread.id).messages;
  assert.equal(messages.length, 3);
  assert.equal(messages[0].id, question.id);
  assert.match(messages[1].id, /^msg-border-/);
  assert.match(messages[2].id, /^msg-declaration-/);
  assert.match(messages[2].text, /asked why/);
  assert.equal(messages[2].time, date);
  assert.equal(messages[2].eventId, result.events[0].id);
  assert.equal(declarationPatch({ game, ...result }, request, "War declared", []), null);
  const reloaded = normalizeChats(copy(foldGeneratedChatsIntoStorage(result.chats, mail.letters)));
  assert.equal(reloaded.find(c => c.id === thread.id).messages.length, 3);
});

test("a jump keeps the original letter and never treats resuming a war as a second declaration", () => {
  const before = start(), request = { actor, target, review: declarationFor(before, actor, target).review };
  const result = declarationPatch({ game, world: before, events: [], chats: [] }, request, "War declared", []);
  const args = { game, before, world: result.world, events: result.events, t };
  assert.equal(declarationLetters(args).length, 1);
  assert.deepEqual(declarationLetters({ ...args, letters: result.chats }), []);
  assert.deepEqual(declarationLetters({ ...args, before: result.world }), []);
  assert.deepEqual(declarationLetters({ ...args, events: [] }), []);
  assert.deepEqual(declarationLetters({ ...args, game: { ...game, country: target } }), []);
});
