/*! Open Historia — outcomes of bilateral correspondence. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readAgreementLine, agreedOutcome } from "../../runtime/negotiatedAction.js";
import { normalizeChatEntry, normalizeWorldState } from "../../runtime/gameState.js";
import { negotiatedPatch } from "./negotiatedPatch.js";

const game = { country: "Portugal", gameDate: "2016-01-03", round: 1 };
const catalog = [{ id: "p", country: "Portugal" }, { id: "s", country: "Spain" }];
const fixture = (offer, consent, byAdvisor = false) => ({
  game, actions: [], events: [], colors: {},
  world: normalizeWorldState({ regionOwnershipOverrides: { s: "Spain", p: "Portugal" } }),
  chats: [normalizeChatEntry({ id: "direct", countries: [{ name: "Spain" }], messages: [
    { id: "offer", text: offer, role: "user", speaker: "Portugal", time: "2016-01-02", byAdvisor },
    { id: "answer", text: consent, role: "leader", speaker: "Spain", time: "2016-01-02" },
  ] })],
});
const request = { chatId: "direct", askId: "offer", answerId: "answer", target: "Spain" };
const apply = (input, decision, req = {}) => negotiatedPatch(input, { ...request, decision, ...req }, catalog, n => n, n => n);

test("plain and advisor letters make the same agreement with no extra ceremony or duplicate on repeat", () => {
  for (const byAdvisor of [false, true]) {
    const input = fixture("Let's sign a trade agreement.", "Agreed.", byAdvisor);
    const change = apply(input);
    assert.deepEqual(change.world.agreements[0].parties, ["Portugal", "Spain"]);
    assert.equal(change.world.agreements[0].type, "trade_economic");
    assert.equal(change.world.agreements[0].status, "active");
    assert.equal(change.world.agreements[0].startedDate, game.gameDate);
    assert.equal(apply({ ...input, ...change }), null);
    assert.equal(input.world.agreements.length, 0);
  }
  assert.equal(apply(fixture("Предлагаем заключить пакт о ненападении.", "Да.")).world.agreements[0].type, "non_aggression");
});

test("a concrete undertaking is editable in the ordinary queue and uses the player's words", () => {
  const input = fixture("Let's open a new embassy.", "Agreed.");
  const { actions } = apply(input);
  assert.equal(actions[0].status, "planned");
  assert.equal(actions[0].rawInput, "Let's open a new embassy.");
  assert.equal(actions[0].ownerCode, game.country);
  assert.equal(apply({ ...input, actions }), null);
  const old = [{ ...actions[0], id: "another" }];
  assert.equal(apply({ ...input, actions: old }), null);
});

test("a direct invitation and a short acceptance transfer the country, not just an order", () => {
  const input = fixture("Spain, join us.", "Yes.");
  const next = apply(input);
  assert.equal(next.world.regionOwnershipOverrides.s, game.country);
  assert.equal(next.chats[0].status, "closed");
  assert.equal(next.actions, undefined);
  assert.equal(apply({ ...input, ...next }), null);
  assert.equal(apply(fixture("Spain, join France.", "Yes.")), null);
});

test("a translated acceptance has to quote both sides of the actual exchange", () => {
  const offer = "请签订贸易协定。", consent = "我们同意。";
  const line = "AGREED:" + JSON.stringify({ kind: "trade_economic", offer, consent });
  const reply = readAgreementLine(consent + "\n" + line + "\nDIPLOMATIC_MEMORY:Trade");
  assert.equal(reply.text, consent + "\n\nDIPLOMATIC_MEMORY:Trade");
  const input = fixture(offer, consent);
  assert.equal(apply(input, reply.decision).world.agreements[0].type, "trade_economic");
  assert.equal(apply(input, { ...reply.decision, offer: "Other proposal" }), null);
  assert.equal(apply(input, { ...reply.decision, consent: "No." }), null);
  for (const raw of ["AGREED:bad", line + "\n" + line, 'AGREED:{"kind":"war"}']) {
    assert.equal(readAgreementLine(raw).decision, null);
  }
});

test("a discussion, counteroffer, conditional acceptance, stale reply or changed player cannot issue orders", () => {
  for (const [q, a] of [
    ["Let's sign a trade agreement.", "Yes, if you lift sanctions."],
    ["Предлагаю открыть посольство.", "Да, но только после одобрения."],
    ["Предлагаю обмен визитами.", "Нет."],
    ["What if we sign a trade agreement?", "Yes."],
    ["Let's discuss a trade agreement.", "Agreed."],
    ["Привет!", "Да."],
    ["Let's sign a peace treaty.", "Yes."],
  ]) assert.equal(agreedOutcome(q, a), null);
  const input = fixture("Let's open a new embassy.", "Agreed.");
  assert.equal(apply(input, undefined, { askId: "wrong" }), null);
  assert.equal(apply(input, undefined, { target: "France" }), null);
  assert.equal(apply({ ...input, game: { ...game, country: "France" } }), null);
  assert.equal(apply({ ...input, game: { ...game, humanCountries: ["Portugal", "Spain"] } }), null);
  input.chats[0].countries.push({ name: "France" });
  assert.equal(apply(input), null);
});

test("diplomatic decision cards preserve a live exchange and cannot agree on behalf of a country", () => {
  for (const id of ["msg-call-9", "msg-peace-1-spain"]) {
    const input = fixture("Let's sign a trade agreement.", "Agreed.");
    const messages = input.chats[0].messages;
    messages.splice(1, 0, { ...messages[1], id });
    assert.equal(apply(input).world.agreements[0].type, "trade_economic");
    messages.pop();
    assert.equal(apply(input, undefined, { answerId: id }), null);
    messages.push({ ...messages[1], id: "ordinary" }, { ...messages[1], id: "answer" });
    assert.equal(apply(input), null);
  }
});
