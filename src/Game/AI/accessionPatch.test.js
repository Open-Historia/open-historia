/*! Open Historia — agreed political union. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { automaticAccession } from "./accessionPatch.js";
import { normalizeChatEntry, normalizeWorldState } from "../../runtime/gameState.js";

const game = { country: "Portugal", gameDate: "2016-02-02", round: 3 };
const catalog = [{ id: "p", country: "Portugal" }, { id: "s1", country: "Spain" }, { id: "s2", country: "Spain" }];
const question = { role: "user", speaker: "Portugal", id: "offer", text: "Spain, join us.", time: game.gameDate };
const reply = { role: "leader", speaker: "Spain", code: "ESP", id: "reply", text: "Yes.", time: game.gameDate };
const request = { chatId: "direct", askId: question.id, answerId: reply.id, target: "Spain" };
const fixture = (messages = [question, reply], patch = {}) => ({
  game, events: [], chats: [normalizeChatEntry({ id: "direct", countries: [{ name: "Spain" }], messages })],
  world: normalizeWorldState({ regionOwnershipOverrides: { s1: "Spain" }, ...patch }), colors: { Spain: [150, 100, 50] },
});
const apply = (state, req = request) => automaticAccession(state, req, catalog, "Union", "Spain joins Portugal");

test("a new, unequivocal reply moves all legal title and closes just the bilateral chat", () => {
  const state = fixture();
  state.chats.push({ id: "other", messages: [] });
  const next = apply(state);
  assert.equal(next.world.regionOwnershipOverrides.s1, "Portugal");
  assert.equal(next.world.regionOwnershipOverrides.s2, "Portugal");
  assert.equal(next.world.polityOverrides.Spain.status, "dissolved");
  assert.equal(next.chats[0].status, "closed");
  assert.equal(next.chats[1], state.chats[1]);
  assert.equal(next.events.length, 1);
  assert.ok(next.events[0].impacts.regionTransfers.every(row => row.basis === "treaty"));
  assert.equal(next.colors.Spain, undefined);
  assert.equal(apply({ ...state, ...next }), null);
  assert.equal(apply({ ...state, events: next.events }), null);
  assert.equal(state.world.regionOwnershipOverrides.s1, "Spain");
});

test("Russian direct requests and short replies also work in advisor letters", () => {
  const target = "Belarus";
  for (const text of ["Беларусь, присоединяйся к нам", "Войдите в состав России.", "Предлагаем вам присоединиться к России."]) {
    const current = {
      game: { ...game, country: "Russia" }, world: normalizeWorldState({}), events: [], colors: {},
      chats: [normalizeChatEntry({ id: "direct", countries: [{ name: target }], source: "advisor", messages: [
        { ...question, speaker: "Russia", byAdvisor: true, text },
        { ...reply, speaker: target, code: "BLR", text: "Да." },
      ] })],
    };
    const next = automaticAccession(current, { ...request, target }, [{ id: "b", country: target }], "Union", "Agreed.");
    assert.equal(next?.world.regionOwnershipOverrides.b, "Russia", text);
  }
});

test("a verified multilingual answer cannot waive conditions or the direction of a transfer", () => {
  const foreign = fixture([{ ...question, text: "西班牙，请并入葡萄牙。" },
    { ...reply, text: "我们同意。", accession: "ready" }]);
  assert.equal(apply(foreign)?.world.regionOwnershipOverrides.s2, "Portugal");
  for (const accession of ["prepare", "decline"]) assert.equal(apply(fixture([question, { ...reply, accession }])), null);
  for (const text of ["No.", "We refuse.", "We agree subject to a referendum.", "Yes, but first we need parliamentary approval.",
    "Да, если одобрит парламент.", "Мы против.", "Мы готовы рассмотреть предложение.", "Принято к подготовке переходного периода.",
    "We agree to become part of Italy.", "我们不同意。", "«Да»", "Yes?"]) {
    for (const accession of ["ready", undefined]) assert.equal(apply(fixture([question, { ...reply, text, accession }])), null, text);
  }
});

test("no annexation on an unrelated invitation, a question about feasibility or a reversed exchange", () => {
  for (const text of ["Join us in the war.", "Join us for dinner.", "Join our alliance.", "Is it possible to join us?",
    "France, join us.", "Spain, join France.", "We should join Spain.", "Возможно ли войти в состав Португалии?",
    "Испания, присоединяйся к нам в ОДКБ.", "Франция, присоединяйся к нам.", "Войдите в состав Италии.",
    "Испания, не присоединяйся к нам.", "Напишите: «Испания, присоединяйся к нам».", "Let's open a new embassy."]) {
    for (const accession of ["ready", undefined]) assert.equal(apply(fixture([{ ...question, text }, { ...reply, accession }])), null, text);
  }
});

test("read only the exact newest pair with an unchanged roster and valid diplomatic authority", () => {
  for (const change of [
    s => { s.chats[0].messages.at(-1).speaker = "France"; },
    s => { s.chats[0].messages.at(-1).time = "2017-01-01"; },
    s => { s.chats[0].messages.at(-1).code = "France"; },
    s => { s.chats[0].messages.at(-2).speaker = "France"; },
    s => { s.world.wars = [{ status: "active", sideA: ["Spain"], sideB: ["Portugal"] }]; },
    s => { s.chats[0].countries.push({ name: "France" }); },
    s => { s.chats[0].institutionId = "council"; },
    s => { s.game.country = "Germany"; },
    s => { s.game.humanCountries = ["Portugal", "France"]; },
    s => { s.chats[0].messages.push({ ...question, id: "new" }); },
    s => { s.chats[0].messages.unshift({ ...question }); },
    s => { s.world.polityOverrides.Spain = { status: "dissolved" }; },
  ]) {
    const modified = structuredClone(fixture());
    change(modified);
    assert.equal(apply(modified), null);
  }
  for (const field of ["askId", "answerId", "target", "chatId"]) assert.equal(apply(fixture(), { ...request, [field]: "changed" }), null);
});

test("a native handover respects occupations, retains old display names and settles the former puppet", () => {
  const puppet = { id: "subject", puppet: "Spain", overlord: "Portugal", status: "active", kind: "client", startedDate: "2010-01-01" };
  const existing = fixture(undefined, {
    polityOverrides: { Portugal: { code: "Portugal", name: "Portuguese Republic" } },
    regionOwnershipOverrides: { s1: "Portugal", s2: "Portugal" }, puppets: [puppet],
  });
  const result = apply(existing);
  assert.equal(result.world.puppets[0].status, "annexed");
  assert.equal(result.world.polityOverrides.Portugal.name, "Portuguese Republic");
  assert.equal(result.world.regionOwnershipOverrides.s1, "Portugal");
  const contested = fixture(undefined, { regionOwnershipOverrides: { s1: "Spain", s2: "France" },
    regionSovereigntyOverrides: { s1: "France", s2: "Spain" } });
  const settled = apply(contested);
  assert.equal(settled.world.regionOwnershipOverrides.s1, "France");
  assert.equal(settled.world.regionOwnershipOverrides.s2, "France");
  assert.equal(settled.world.regionSovereigntyOverrides.s2, "Portugal");
});

test("a decision card between the offer and the reply is preserved, and is never itself consent", () => {
  const card = { ...reply, id: "msg-call-2016" };
  const answered = fixture([question, card, reply]);
  const change = apply(answered);
  assert.equal(change.world.regionOwnershipOverrides.s1, "Portugal");
  assert.ok(change.chats[0].messages.some(row => row.id === card.id));
  assert.equal(apply(fixture([question, card]), { ...request, answerId: card.id }), null);
});
