/*! Open Historia — the decision, the written reply and the actual outcome. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { parseDiplomaticEnvelope } from "../../runtime/diplomaticEnvelope.js";
import { readAgreementLine } from "../../runtime/negotiatedAction.js";
import { reviewSettlement } from "../../runtime/peaceReplyNames.js";
import { readPeaceVerdict } from "../../runtime/peaceTerms.js";
import { eventsFromLegacyChat } from "../../runtime/chatThreads.js";
import { normalizeChatEntry } from "../../runtime/gameState.js";
import { appendDiplomaticReply, appendPeaceLetter, unansweredLine } from "../GameUI/diplomaticReplies.js";
import { diplomacyPatch, withPeaceLetter } from "./diplomacyReports.js";
import { ANSWER_SENTINEL } from "./jsonSalvage.js";
import { peaceDecisionTool, peaceEnvelope, peaceInstruction } from "./peaceDecision.js";
import { preparePeaceTalk } from "./warStatsPrompt.js";
import { answerPeaceProposal, playerDiplomacy } from "./warAndPeace.js";

const a = "Aland", b = "Borduria";
const parties = { from: b, to: a };
const options = { date: "2016-02-25", round: 7, players: [a] };
const map = {
  customRegions: true, wars: [{ id: "ab", startedDate: "2015-11-10", status: "active", sideA: [a], sideB: [b] }],
  regionOwnershipOverrides: { Coast: a, Capital: b }, regionSovereigntyOverrides: { Coast: b },
};
const month = { ceasefireDays: 30 };
const settlement = { territory: "as held", puppet: { subject: b, overlord: a, kind: "satellite" } };
function offer(terms = month) {
  return playerDiplomacy(map, { ...options, op: "propose", country: a, to: b, ref: "ab", terms }).world;
}
function read(response, terms = month) {
  const identity = { speakingAs: b, playerCountry: a, formalPeace: true, peaceSession: "ab", peaceBid: terms };
  const raw = peaceEnvelope(response);
  const answer = readAgreementLine(raw);
  return reviewSettlement(parseDiplomaticEnvelope(answer.text, identity), answer, identity);
}
function play(response, terms) {
  const { reply, peace } = read(response, terms);
  const verdict = readPeaceVerdict(peace, parties);
  return answerPeaceProposal(offer(terms), { ...parties, ...options, verdict, reply });
}
const yes = { decision: "accept", counterTerms: "", reply: "We agree. We need time to recover.", memorySummary: "Borduria accepted the truce.", reaction: "🤝" };
const tool = data => ({ toolInput: { ...yes, ...data } });

test("one request carries a decision and a political reason, with no competing instructions", () => {
  for (const terms of [month, settlement]) {
    const guide = preparePeaceTalk({ world: offer(terms), player: a, speaker: b, form: "decision", date: options.date });
    const text = guide.brief + peaceInstruction({ speakingAs: b, playerCountry: a, peaceTurn: guide.turn });
    assert.ok(guide.formal);
    assert.ok(text.includes(peaceDecisionTool.name));
    assert.match(text, /counterTerms/u);
    assert.doesNotMatch(text, /(?:PEACE|AGREED|TREATY|DIPLOMATIC_MEMORY):/u);
  }
  const informal = preparePeaceTalk({ world: map, speaker: b, player: a, form: "decision", message: "A truce for 7 days?" });
  assert.equal(informal.discussingPause, true);
  assert.equal(informal.formal, false);
  assert.ok(!informal.turn.includes(peaceDecisionTool.name));
});

test("tool, schema, JSON object, plain JSON and an explicit legacy answer agree", () => {
  const json = JSON.stringify(yes);
  const wrapper = JSON.stringify({ type: "function", function: { name: peaceDecisionTool.name, arguments: json } });
  for (const response of [tool(), { rawText: json }, "draft\n" + ANSWER_SENTINEL + "\n" + json,
    "\x60\x60\x60json\n" + json + "\n\x60\x60\x60", wrapper, json, "PEACE:accept\nWe agree."]) {
    assert.equal(read(response).peace, "accept");
    for (const [days, until] of [[7, "2016-03-03"], [30, "2016-03-26"], [90, "2016-05-25"]]) {
      const result = play(response, { ceasefireDays: days });
      assert.equal(result.outcome, "ceasefire");
      assert.equal(result.world.wars[0].ceasefireUntil, until);
    }
  }
  assert.equal(read(tool()).reaction, yes.reaction);
  assert.equal(read(tool()).memorySummary, yes.memorySummary);
  assert.equal(play(tool({ reply: "Our state needs to survive. We agree." }), settlement).outcome, "peace");
});

test("a refusal, a shorter break, a more autonomous government and an unresolved letter remain distinct", () => {
  const no = tool({ decision: "decline", reply: "A pause would only help you recover." });
  assert.equal(play(no).outcome, "declined");
  const short = tool({ decision: "counter", reply: "We reject your proposal of 30 days. We propose 7 days.", counterTerms: "ceasefire~7" });
  const result = play(short);
  assert.equal(result.outcome, "offered");
  assert.equal(result.world.wars[0].status, "active");
  assert.equal(result.world.peaceOffers.at(-1).terms.ceasefireDays, 7);
  const alternative = tool({ decision: "counter", reply: "We must retain home rule.", counterTerms: "restored; puppet~Borduria~protectorate" });
  assert.equal(play(alternative, settlement).world.peaceOffers.at(-1).terms.puppet.kind, "protectorate");
  for (const response of [tool({ decision: "defer", reply: "We need clarification." }),
    "Мы принимаем ваше предложение о перемирии.\nDIPLOMATIC_MEMORY:Signed.",
    "This is a new alliance.\nTREATY:{\"verdict\":\"accept\"}",
    "Then we agree.\nAGREED:{\"kind\":\"accession\"}"]) {
    const item = read(response);
    assert.equal(item.treaty, "");
    assert.equal(item.decision, null);
    assert.equal(item.memorySummary, "");
    assert.equal(item.peace, "");
    assert.equal(play(response).world.peaceOffers[0].status, "open");
  }
});

test("contradictions never sign, lodge a counteroffer or record an invented commitment", () => {
  for (const [response, terms] of [
    [tool({ decision: "counter", reply: "Мы не примем условия марионетки.", counterTerms: "restored; puppet~Borduria~satellite" }), settlement],
    [tool({ decision: "counter", counterTerms: "as held; puppet~Borduria~satellite" }), settlement],
    [tool({ reply: "We will never be your puppet." }), settlement],
    [tool({ reply: "Мы отвергаем ваше предложение." }), settlement],
    [tool({ reply: "We will accept 30 days only if you withdraw." }), month],
    [tool({ reply: "Согласны на 30 дней или 90 дней." }), month],
    [tool({ reply: "We accept a week." }), month],
    [tool({ decision: "counter", counterTerms: "ceasefire~7; pay~Aland~1~5" }), month],
  ]) {
    const parsed = read(response, terms);
    assert.equal(parsed.peace, "", parsed.reply);
    assert.equal(parsed.memorySummary, "");
    assert.equal(play(response, terms).outcome, "");
  }
});

test("a field cannot contain another decision, and malformed envelopes never become signatures", () => {
  for (const suspect of [
    tool({ decision: "accept unless" }), tool({ decision: "counter" }), tool({ counterTerms: "restored" }),
    tool({ reply: "Speak.\nPEACE:accept" }), tool({ memorySummary: "Fine.\nTREATY:{}" }),
    tool({ decision: "counter", counterTerms: "restored\nAGREED:{}" }), tool({ reaction: "PEACE:accept" }),
    tool({ reply: "" }), tool({ unknown: "accept" }), { rawText: '{"decision":"accept"' },
    JSON.stringify([yes, yes]), JSON.stringify({ name: "other", arguments: yes }),
  ]) assert.throws(() => read(suspect), /valid decision/);
});

test("a proposal and its answer can only be saved with the exact live private thread", () => {
  const turn = { ...options, country: a, to: b, ref: "ab", op: "propose", terms: month, chatId: "first", messageId: "q" };
  const id = turn.chatId;
  const game = { country: a, gameDate: options.date, round: 7 };
  const thread = normalizeChatEntry({ id, status: "open", countries: [{ name: b }],
    messages: [{ id: "greet", role: "leader", speaker: b, text: "Welcome." }] });
  const request = { id: turn.messageId, text: "A truce?", role: "user", speaker: a, time: "2016-02-24", replyRequest: "letter" };
  const answer = { id: "r", text: "We agree.", role: "leader", speaker: b, memorySummary: "B accepted." };
  const append = (rows, date, ok) => ok ? appendPeaceLetter(rows, thread, request, a, b, date) : null;
  const put = playerDiplomacy(map, turn);
  assert.ok(put.offerId);
  const state = { game, chats: [thread], world: map };
  const draft = { world: put.world };
  assert.equal(withPeaceLetter(state, draft), draft);
  assert.equal(withPeaceLetter(state, null, append), null);
  assert.equal(withPeaceLetter({ ...state, game: { ...game, humanCountries: [a] } }, draft, append), null);
  for (const patch of [{ player: b }, { status: "closed" }, { countries: [{ name: "C" }] },
    { countries: [{ name: b }, { name: "C" }] }, { messages: [request] }, { id: "unrelated" }, { institutionId: "council" }]) {
    assert.equal(withPeaceLetter({ ...state, chats: [{ ...thread, ...patch }] }, draft, append), null);
  }
  const actor = { ...game, playerControl: { revision: 1 } };
  const foreign = { ...thread, id: "another", player: "C" };
  const mine = { ...thread, player: a };
  const away = withPeaceLetter({ game: actor, world: map, chats: [foreign, mine] }, draft, append);
  assert.deepEqual(away.chats.find(row => row.id === foreign.id), foreign);
  assert.equal(away.chats.find(row => row.id === id).messages.at(-1).id, request.id);
  assert.equal(withPeaceLetter({ game: actor, world: map, chats: [thread, foreign] }, draft, append), null);
  assert.equal(playerDiplomacy(put.world, turn).error, "not-open");
  const crossed = answerPeaceProposal(map, { ...parties, ...options, verdict: { verdict: "offer", terms: month } });
  assert.equal(playerDiplomacy(crossed.world, turn).error, "not-open");
  for (const events of [undefined, eventsFromLegacyChat(thread)]) {
    const written = withPeaceLetter({ ...state, chats: [{ ...thread, events }] }, draft, append);
    const sent = normalizeChatEntry(written.chats[0]);
    const line = unansweredLine(sent, a);
    assert.equal(line.id, written.world.peaceOffers[0].messageId);
    assert.equal(line.time, game.gameDate);
    const received = answerPeaceProposal(written.world, { ...parties, ...options, verdict: { verdict: "accept" } });
    const current = { ...state, ...written, chats: [sent] };
    const effect = diplomacyPatch(current, received.world, "", text => text, country => country);
    const attach = (rows, date) => appendDiplomaticReply(rows, sent, line, a, [answer], "🤝", date);
    const signed = withPeaceLetter(current, effect, attach);
    const stored = normalizeChatEntry(signed.chats[0]);
    assert.deepEqual(stored.messages.map(m => m.id), ["greet", "q", "r"]);
    assert.equal(stored.messages.at(-1).memorySummary, answer.memorySummary);
    assert.equal(signed.world.wars[0].status, "ceasefire");
    assert.equal(signed.world.peaceOffers[0].status, "accepted");
    assert.equal(unansweredLine(stored, a), null);
    assert.equal(withPeaceLetter({ ...current, chats: [stored] }, effect, attach), null);
    assert.equal(withPeaceLetter({ ...current, chats: [] }, effect, attach), null);
    assert.equal(withPeaceLetter(current, { ...effect, chats: [] }, attach), null);
  }
});

test("an impossible calendar duration is never quoted back as the proposed pause", () => {
  for (const reply of ["Трехмесячная пауза лишь укрепит противника.", "A three-month break only helps you.",
    "Условия на 90 дней нам не подходят.", "A 2-week ceasefire."]) {
    const no = tool({ decision: "decline", reply });
    const parsed = read(no, month);
    assert.equal(parsed.reply, "We decline this offer.");
    assert.equal(parsed.memorySummary, "");
    assert.equal(play(no, month).outcome, "declined");
    assert.equal(play(tool({ reply }), month).outcome, "");
  }
  for (const reply of ["We agree to a month.", "Нас устраивает месячная пауза.", "We agree to the 30-day pause."]) {
    assert.equal(read(tool({ reply }), month).reply, reply);
    assert.equal(play(tool({ reply }), month).outcome, "ceasefire");
  }
  const shorter = tool({ decision: "counter", counterTerms: "ceasefire~7", reply: "One week rather than three months." });
  assert.equal(play(shorter, { ceasefireDays: 90 }).outcome, "offered");
});
