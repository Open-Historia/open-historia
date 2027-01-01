/*! Open Historia — temporary proposals in a diplomatic chat. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { peaceDraft, draftProblem, termsFromForm } from "../GameUI/peaceDraft.js";
import { spokeAfterOffer } from "../GameUI/peacePlacement.js";
import { parseDiplomaticEnvelope } from "../../runtime/diplomaticEnvelope.js";
import { discussionOfPause, disputesDuration } from "../../runtime/ceasefireText.js";
import { reviewSettlement } from "../../runtime/peaceReplyNames.js";
import { preparePeaceTalk } from "./warStatsPrompt.js";
import { playerDiplomacy, answerPeaceProposal } from "./warAndPeace.js";
import { readPeaceVerdict } from "../../runtime/peaceTerms.js";

const viewer = "Aland", enemy = "Borduria";
const date = "2016-02-25";
const war = { id: "ab", sideA: [viewer], sideB: [enemy], startedDate: "2016-01-03", status: "active" };
const world = { customRegions: true, wars: [war],
  regionOwnershipOverrides: { Coast: viewer, North: viewer, South: viewer, Island: enemy },
  regionSovereigntyOverrides: { Coast: enemy, South: enemy },
  warWeariness: [{ country: enemy, value: 95 }] };
const terms = { ceasefireDays: 30 };
const options = { date, round: 2, players: [viewer] };
const submitted = playerDiplomacy(world, { ...options, country: viewer, op: "propose", ref: "ab", to: enemy, terms });
const question = "Мы готовы предложить перемирие на 30 дней. Вы согласны?";
const guide = (map, message = question) => preparePeaceTalk({ world: map, speaker: enemy, player: viewer, date, message });
const read = (focus, text) => {
  const who = { speakingAs: enemy, playerCountry: viewer, peaceSession: "ab", peaceBid: focus.incoming,
    formalPeace: focus.formal, discussingPause: focus.discussingPause };
  return reviewSettlement(parseDiplomaticEnvelope(text, who), { text, decision: { action: "agreement" } }, who);
};

test("a counter can change the duration, switch to a peace or remove every other clause", () => {
  const initial = peaceDraft(viewer, enemy, terms);
  assert.equal(initial.pause, true);
  assert.equal(initial.days, 30);
  function edit(update) {
    const draft = { ...initial, ...update };
    const next = termsFromForm({ ...draft, viewer, enemy, original: terms });
    return { terms: next, problem: draftProblem(draft, next, terms) };
  }
  assert.equal(edit({}).problem, "unchanged");
  assert.deepEqual(edit({ days: "7", country: "annex", money: "they", more: "Land" }),
    { terms: { ceasefireDays: 7 }, problem: "" });
  const settlement = edit({ pause: false });
  assert.equal(settlement.problem, "");
  assert.equal(settlement.terms.territory, "restored");
  assert.equal(Object.hasOwn(settlement.terms, "ceasefireDays"), false);
  for (const days of ["", 0, 366, 5.4]) assert.equal(edit({ days }).problem, "ceasefire");
});

test("in every interface language the latest question can focus the reply, never sign it", () => {
  const messages = ["ceasefire of 30 days", "перемирие на 30 дней", "停火30天", "وقف إطلاق النار ٣٠ يومًا",
    "৩০ দিন যুদ্ধবিরতি", "våbenhvile i 30 dage", "Waffenstillstand für 30 Tage", "alto el fuego de 30 días",
    "آتش‌بس ۳۰ روزه", "cessez le feu : cessez-le-feu de 30 jours", "३० दिन का युद्धविराम", "gencatan senjata 30 hari",
    "tregua di 30 giorni", "３０日間の停戦", "30일 휴전", "30 dagen staakt-het-vuren", "rozejm na 30 dni",
    "cessar-fogo de 30 dias", "vapenvila i 30 dagar", "หยุดยิง ๓๐ วัน", "30 günlük ateşkes", "перемир’я на 30 днів",
    "۳۰ دن کی جنگ بندی", "ngừng bắn 30 ngày"];
  for (const message of messages) assert.deepEqual(discussionOfPause(message), { days: 30 }, message);
  assert.equal(discussionOfPause("30 days of open trade"), null);
  assert.equal(discussionOfPause("Truce for 7 days or 90 days?").days, null);
  assert.equal(discussionOfPause("Предлагаем перемирие").days, null);
  assert.equal(discussionOfPause("ceasefire for 404 days").days, null);
  assert.equal(discussionOfPause("30-day armistice").days, 30);
  const spoken = guide(world);
  assert.equal(spoken.formal, false);
  assert.equal(spoken.discussingPause, true);
  assert.match(spoken.turn, /30 days/);
  assert.doesNotMatch(spoken.turn, /protectorate|puppet~/);
  const accepted = read(spoken, "PEACE:accept\nWe agree.");
  assert.equal(accepted.peace, "");
  assert.equal(accepted.decision, null);
  assert.equal(read(spoken, "PEACE:offer restored\nWe agree.").peace, "");
  const offer = read(spoken, "PEACE:offer ceasefire~30\nWe offer a 30-day pause.");
  const verdict = readPeaceVerdict(offer.peace, { from: enemy, to: viewer });
  const response = answerPeaceProposal(world, { ...options, from: enemy, to: viewer, verdict, reply: offer.reply });
  assert.equal(response.outcome, "offered");
  assert.equal(response.world.wars[0].status, "active");
});

test("an active card has priority and a conflicting duration or condition cannot ratify it", () => {
  const formal = guide(submitted.world, "What about trade?");
  assert.ok(formal.formal);
  assert.match(formal.turn, /30 days/);
  assert.equal(!!formal.discussingPause, false);
  assert.equal(read(formal, "PEACE:accept\nWe agree.").peace, "accept");
  for (const message of ["We accept a pause for 7 days.", "Мы принимаем трёхнедельное перемирие.",
    "Мы согласны на 30-дневный перерыв, если вы отведёте войска.", "同意停火七天，条件是撤军。",
    "Nous acceptons une trêve de 90 jours.", "A truce for 3 days.", "同意停火７天。"]) {
    assert.equal(read(formal, "PEACE:accept\n" + message).peace, "", message);
    const group = answerPeaceProposal(submitted.world, { ...options, from: enemy, to: viewer, reply: message, verdict: { verdict: "accept" } });
    assert.equal(group.outcome, "", message);
    assert.equal(group.world, submitted.world);
  }
  assert.equal(disputesDuration(21, "Нас устраивает трёхнедельное перемирие."), false);
  assert.equal(disputesDuration(30, "Нас устраивает 30-дневное перемирие."), false);
});

test("an unanswered proposal only shows its follow-up after the other leader actually writes back", () => {
  const card = { messageId: "a", status: "open", to: enemy };
  const entry = msg => ({ msg });
  const anchor = entry({ id: "a", speaker: viewer });
  const reply = entry({ id: "b", speaker: enemy, role: "leader" });
  const visible = entries => spokeAfterOffer(card, entries, message => message.role === "leader");
  assert.ok(visible([anchor, reply]));
  assert.equal(visible([reply, anchor]), false);
  assert.equal(visible([reply]), false);
  assert.equal(visible([anchor, entry({ speaker: "Elsewhere", role: "leader" })]), false);
  assert.equal(visible([anchor, entry({ speaker: enemy, role: "error" })]), false);
});
