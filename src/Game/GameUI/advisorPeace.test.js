/*! Open Historia — the player decides peace. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { directPeaceOrder, checkedPeaceTerms, peaceTable } from "../AI/advisorPeace.js";
import { advisorKindsOfReply, advisorDeedsOfAnswer, withAdvisorAutopilot } from "../AI/advisorAutopilot.js";
import { advisorDelivery, TURN_CHANGED } from "./advisorDelivery.js";
import { readPeaceVerdict } from "../../runtime/peaceTerms.js";
import { localConditions } from "./peaceLanguage.js";
import { answerPeaceProposal, proposePeace } from "../AI/warAndPeace.js";

const player = "Alba", target = "Istria";
const wars = [{ id: "original", sideA: [player], sideB: [target, "Borduria"], status: "active" }];
const world = { wars };
const game = withAdvisorAutopilot({ country: player, gameDate: "2016-03-02", round: 5 }, true);
const peace = { kind: "peace", terms: "as held", to: [target], table: peaceTable(world, player, target) };
const letter = name => ({ kind: "letter", to: [name], text: "Our terms." });
const tr = (key, values) => key === target ? "Истрия" : key.replace("{{name}}", values.name);

test("autopilot cannot dispatch peace, its cover letter, or a stale automatic batch even in full mode", async () => {
  for (const ask of [true,false]) {
    const { deeds } = advisorKindsOfReply({ deeds: [letter(target), peace, letter("Aland")] }, { ask });
    assert.deepEqual(deeds, [letter("Aland")]);
    const submit = advisorDelivery({ turn: { ...game, autopilot: true, automatic: true, revision: 0 },
      readGame: async () => game, stillHere: () => true });
    await assert.rejects(submit("peace", () => assert.fail()), { message: TURN_CHANGED });
  }
});

test("a reply holds related correspondence even when diplomacy is delegated", () => {
  const group = { kind: "letter", to: ["Aland", " ISTRIA "], text: "Our terms are enclosed." };
  const proposal = { kind: "deal", to: [target], text: "An agreement." };
  for (const direct of [null, peace]) {
    const { now, waiting } = advisorDeedsOfAnswer([group, letter("Aland"), peace, proposal], game, direct);
    assert.deepEqual(now, direct ? [letter("Aland"), peace] : [letter("Aland")]);
    assert.deepEqual(waiting, direct ? [group, proposal] : [group, peace, proposal]);
  }
});

test("only an unambiguous personal dispatch goes out without pressing Send", () => {
  const commands = ["Предложи мир Истрии", "Offer peace to Istria!", "Предложи Истрии мир"];
  for (const text of commands) {
    const direct = directPeaceOrder([peace], text, player, tr);
    assert.deepEqual(advisorDeedsOfAnswer([peace], game, direct).now, [peace]);
  }
  for (const request of ["Offer peace to Istria?", "Не предложи мир Истрии", "Предложи мир другой стране", "Should we offer peace to Istria", "План наступления"]) {
    const direct = directPeaceOrder([peace], request, player, tr);
    assert.deepEqual(advisorDeedsOfAnswer([peace], game, direct).waiting, [peace]);
  }
  assert.equal(directPeaceOrder([peace, peace], commands[0], player, tr), null);
  assert.equal(directPeaceOrder([{ ...peace, terms: "as held; pay~Alba~1~4" }], commands[0], player, tr), null);
});

test("a replacement war with the same countries or a fresh set of terms invalidates the draft", () => {
  assert.equal(peaceTable(world, player, "Borduria"), null);
  assert.equal(checkedPeaceTerms(peace, { wars: [{ ...wars[0], id: "next" }] }, player), null);
  assert.equal(checkedPeaceTerms({ ...peace, terms: "pay~Alba~1~4" }, world, player), null);
  const offered = proposePeace(world, { warId: wars[0].id, from: player,
    terms: checkedPeaceTerms(peace, world, player), players: [player], round: 5 });
  assert.equal(offered.to, target);
  assert.equal(checkedPeaceTerms(peace, offered.world, player), null);
  const answer = answerPeaceProposal(offered.world, { from: target, to: player, round: 5,
    verdict: { verdict: "counter", terms: { territory: "restored" } }, players: [player] });
  assert.equal(answer.outcome, "offered");
  assert.equal(checkedPeaceTerms(peace, answer.world, player), null);
  const revised = { ...peace, table: peaceTable(answer.world, player, target) };
  assert.equal(checkedPeaceTerms(revised, answer.world, player).territory, "as held");
  const amended = answer.world.peaceOffers.map(offer => offer.id === revised.table.offerId
    ? { ...offer, terms: { ...offer.terms, conditions: ["Open the crossings"] } } : offer);
  assert.equal(checkedPeaceTerms(revised, { ...answer.world, peaceOffers: amended }, player), null);
  assert.equal(checkedPeaceTerms(peace, { wars: [{ ...wars[0], sideB: [target] }] }, player), null);
});

test("free-text clauses keep the whole allowance and legacy record prefixes stay off the card", () => {
  const long = "включая ".repeat(24).trim();
  assert.deepEqual(readPeaceVerdict("offer restored; condition~" + long + "; condition обмен пленными").terms.conditions, [long, "обмен пленными"]);
  assert.equal(localConditions("condition обмен пленными; condition~свободный доступ", s => s), "обмен пленными; свободный доступ");
  assert.equal(localConditions("condition of the roads; condition 2", s => s), "condition of the roads; condition 2");
});
