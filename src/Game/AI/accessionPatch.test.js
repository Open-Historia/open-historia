/*! Open Historia — agreed political union. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { accessionPatch, accessionLand } from "./accessionPatch.js";
import { accessionReview, readAccessionAnswer } from "../../runtime/accession.js";
import { normalizeChatEntry, normalizeWorldState } from "../../runtime/gameState.js";
import { eventsFromLegacyChat } from "../../runtime/chatThreads.js";

const game = { country: "Portugal", gameDate: "2016-02-02", round: 3 };
const catalog = [{ id: "p", country: "Portugal" }, { id: "s1", country: "Spain" }, { id: "s2", country: "Spain" }];
const question = { role: "user", speaker: "Portugal", id: "accession-request-x", text: "Will Spain transfer sovereignty to Portugal?" };
const reply = { role: "leader", speaker: "Spain", id: "reply", text: "We consent.", accession: "ready" };
const fixture = (messages = [question, reply], patch = {}) => ({
  game, events: [], chats: [normalizeChatEntry({ id: "direct", countries: [{ name: "Spain" }], messages })],
  world: normalizeWorldState({ regionOwnershipOverrides: { s1: "Spain" }, ...patch }), colors: { Spain: [150, 100, 50] },
});
const review = state => accessionReview({ ...state, chat: state.chats[0], target: "Spain" });
const request = state => {
  const r = review(state);
  return { actor: game.country, target: "Spain", id: "direct", stamp: r.stamp, signature: accessionLand(state.world, catalog, r)?.signature };
};
const patch = (state, req = request(state)) => accessionPatch(state, req, catalog, "Union", "Spain joins Portugal");
const draft = state => ({ ...state, ...patch(state) });

test("formal replies survive event projection, preview and save without becoming orders", () => {
  const current = fixture();
  const chat = current.chats[0];
  const events = eventsFromLegacyChat(chat);
  const projected = normalizeChatEntry({ ...chat, events, messages: [] });
  assert.equal(projected.messages.at(-1).accession, "ready");
  assert.equal(review(current).next, "draft");
  const prepared = draft(current);
  assert.equal(prepared.world.regionOwnershipOverrides.s1, "Spain");
  assert.equal(prepared.events.length, 1);
  assert.equal(patch(prepared, request(current)), null);
  assert.equal(review(prepared).next, "ratify");
  const next = patch(prepared);
  assert.equal(next.world.regionOwnershipOverrides.s1, "Portugal");
  assert.equal(next.world.regionOwnershipOverrides.s2, "Portugal");
  assert.equal(next.world.polityOverrides.Spain.status, "dissolved");
  assert.equal(next.chats[0].status, "closed");
  assert.equal(next.events.length, 2);
  assert.ok(next.events[1].impacts.regionTransfers.every(row => row.basis === "treaty"));
  assert.equal(next.colors.Spain, undefined);
  assert.equal(patch({ ...prepared, ...next }, request(prepared)), null);
  assert.equal(current.world.regionOwnershipOverrides.s1, "Spain");
});

test("conditions, contrary text and malformed replies cannot authorize a transfer", () => {
  const parsed = readAccessionAnswer("Reply.\nACCESSION: READY\nMEMORY: Brief");
  assert.equal(parsed.text.includes("ACCESSION"), false);
  assert.equal(parsed.accession, "ready");
  assert.equal(readAccessionAnswer("ACCESSION: READY\nACCESSION: DECLINE").accession, "");
  for (const change of [{ accession: "" }, { accession: "prepare" }, { text: "We consent subject to a referendum." }]) {
    const current = fixture([question, { ...reply, ...change }]);
    assert.equal(review(draft(current)).next, "ask");
    assert.equal(patch(draft(current)), null);
  }
  assert.equal(review(fixture([question, { ...reply, text: "We decline." }])).next, "");
  assert.equal(review(fixture([question, { ...reply, accession: "decline" }])).next, "");
});

test("the agreement expires on a changed answer, changed border, war, group chat or new actor", () => {
  const current = draft(fixture());
  const req = request(current);
  for (const change of [
    s => { s.chats[0].messages.at(-1).text = "We refuse."; },
    s => { s.world.regionOwnershipOverrides.s1 = "France"; },
    s => { s.world.wars = [{ status: "active", sideA: ["Spain"], sideB: ["Portugal"] }]; },
    s => { s.chats[0].countries.push({ name: "France" }); },
    s => { s.chats[0].institutionId = "council"; },
    s => { s.game.country = "Germany"; },
    s => { s.game.humanCountries = ["Portugal", "France"]; },
    s => { s.chats[0].messages.push({ ...question, id: "new" }); },
  ]) {
    const modified = structuredClone(current);
    change(modified);
    assert.equal(patch(modified, req), null);
  }
});

test("a native handover respects occupations, retains old display names and settles the former puppet", () => {
  const puppet = { id: "subject", puppet: "Spain", overlord: "Portugal", status: "active", kind: "client", startedDate: "2010-01-01" };
  const existing = fixture(undefined, {
    polityOverrides: { Portugal: { code: "Portugal", name: "Portuguese Republic" } },
    regionOwnershipOverrides: { s1: "Portugal", s2: "Portugal" }, puppets: [puppet],
  });
  const result = patch(draft(existing));
  assert.equal(result.world.puppets[0].status, "annexed");
  assert.equal(result.world.polityOverrides.Portugal.name, "Portuguese Republic");
  assert.equal(result.world.regionOwnershipOverrides.s1, "Portugal");
  const contested = fixture(undefined, { regionOwnershipOverrides: { s1: "Spain", s2: "France" },
    regionSovereigntyOverrides: { s1: "France", s2: "Spain" } });
  const settled = patch(draft(contested));
  assert.equal(settled.world.regionOwnershipOverrides.s1, "France");
  assert.equal(settled.world.regionOwnershipOverrides.s2, "France");
  assert.equal(settled.world.regionSovereigntyOverrides.s2, "Portugal");
});

test("an older advisor letter and a direct reply can establish consent, never a passing remark", () => {
  const offer = { ...question, id: "letter", byAdvisor: true, text: "We propose full accession to our country." };
  const answer = { ...reply, accession: undefined, text: "We agree to become part of Portugal tomorrow.", time: game.gameDate };
  const consent = draft(fixture([offer, answer]));
  assert.equal(review(consent).next, "wait");
  assert.equal(review({ ...consent, game: { ...game, gameDate: "2016-02-03" } }).next, "ratify");
  for (const text of ["We agree to become part of Italy.", "Do we agree to become part of Portugal?",
    "We agree that France can become part of Portugal.", "We disagree with your claim that we agree to become part of Portugal.", "We agree to discuss full accession to Portugal.",
    "We agree to become part of your alliance.", "We agree to become part of Portugal if ratified.", "Yes."]) {
    assert.notEqual(review(fixture([offer, { ...answer, text }])).stage, "ready");
  }
  assert.equal(review(fixture([{ ...offer, text: "Trade?" }, { ...answer, text: "Yes." }])).stage, "none");
});
