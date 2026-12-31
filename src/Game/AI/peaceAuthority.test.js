/*! Open Historia — who can sign a settlement. AGPL-3.0-or-later (see LICENSE). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { peaceSession, normalizePeaceOffers, treatyFromSkip } from "../../runtime/peaceTerms.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { recordDraftedTreaty, answerTreaty, withTurnTreatyOffers } from "../../runtime/treatyOffers.js";
import { settleAgreementStarts, breakAgreement, turnAgreements } from "./agreementEngine.js";
import { holdPlayersAgreements } from "./playersWarsHold.js";
import { readTreaty, treatyForReview } from "./treatyTalk.js";
import { answerPeaceProposal, playerDiplomacy } from "./warAndPeace.js";

const players = ["Aland"];
const wars = [{ id: "border", sideA: players, sideB: ["Borduria"], status: "active", startedDate: "2016-01-02" }];
const ask = (world, country, op, ref) => playerDiplomacy(world, {
  country, op, ref, players, date: "2016-01-05", round: 2, terms: { territory: "restored" },
});

test("only the sender can withdraw open terms and a late answer cannot resurrect them", () => {
  const put = ask({ wars }, "Aland", "propose", "border");
  const { world, offerId } = put;
  assert.equal(ask(world, "Borduria", "withdraw", offerId).error, "not-yours");
  assert.equal(ask(world, "Aland", "accept", offerId).error, "not-yours");
  const withdrawn = ask(world, "Aland", "withdraw", offerId);
  assert.equal(withdrawn.error, "");
  const saved = JSON.parse(JSON.stringify(withdrawn.world));
  const offers = normalizePeaceOffers(saved.peaceOffers);
  assert.equal(offers[0].status, "withdrawn");
  assert.equal(offers[0].answeredRound, 2);
  assert.deepEqual(saved.wars, wars);
  assert.equal(ask(saved, "Aland", "withdraw", offerId).error, "not-open");
  assert.equal(ask(saved, "Borduria", "accept", offerId).error, "not-open");
  assert.equal(treatyFromSkip({ from: "Borduria", to: "Aland", wars, players, offers }).treaty, undefined);
  const old = peaceSession(world, "Borduria", "Aland");
  const another = ask(saved, "Aland", "propose", "border");
  assert.notEqual(another.offerId, offerId);
  for (const later of [saved, another.world, { ...world, wars: [{ ...wars[0], status: "ceasefire" }] }]) {
    assert.notEqual(peaceSession(later, "Borduria", "Aland"), old);
  }
  const receive = state => answerPeaceProposal(state, {
    from: "Borduria", to: "Aland", verdict: { verdict: "accept" }, players, date: "2016-01-06", round: 2,
  });
  assert.equal(receive(saved).outcome, "");
  const signed = receive(world);
  assert.equal(signed.outcome, "peace");
  assert.equal(ask(signed.world, "Aland", "withdraw", offerId).error, "not-open");
});

test("an ordinary letter cannot supply two signatures, and even a formal deal needs review for war effects", () => {
  const pact = { parties: ["Aland", "Borduria"], answer: "accept", title: "Commerce", type: "trade_economic" };
  const draft = record => readTreaty(JSON.stringify({ ...pact, ...record }));
  assert.equal(treatyForReview(draft({}), "Offer trade"), false);
  assert.equal(treatyForReview(draft({}), "  "), true);
  assert.equal(treatyForReview(draft({ answer: "counter" }), "Offer trade"), true);
  const variants = [{ type: "peace_settlement" }, { type: "truce" }];
  for (const op of ["end", "ceasefire"]) for (const phase of ["onSign", "onEnd", "onBreak"]) {
    variants.push({ effects: { [phase]: [{ type: "war", op }] } });
  }
  for (const variant of variants) {
    const treaty = draft(variant);
    assert.ok(treatyForReview(treaty, "Offer trade"));
    const start = { ...treaty, op: "start", eventIds: ["bad"], parties: ["AL", "Borduria"] };
    const abroad = { ...start, eventIds: ["abroad"], parties: ["Borduria", "Cisland"] };
    const trade = { ...pact, op: "start", eventIds: ["commerce"] };
    const result = holdPlayersAgreements({ players, resolve: name => name === "AL" ? "Aland" : name,
      updates: [start, abroad, trade], events: [{ id: "bad" }, { id: "commerce" }, { id: "abroad" }],
    });
    assert.deepEqual(result.updates, [abroad, trade]);
    assert.deepEqual(result.events.map(row => row.id), ["commerce", "abroad"]);
  }
});

const stamp = { date: "2016-01-05", round: 2 };
const drafted = effects => recordDraftedTreaty({ wars }, {
  ...stamp, from: "Borduria", to: "Aland", status: "open",
  treaty: { title: "Winter talks", type: "peace_settlement", parties: ["Borduria", "Aland"], effects },
});
const sign = ({ world, offer }) => answerTreaty(normalizeWorldState(world), {
  ...stamp, ref: offer.id, op: "sign", country: "Aland", players,
});
const start = { type: "war", op: "ceasefire" };
const end = { type: "war", op: "end" };
const fresh = { ...wars[0], id: "another", startedDate: "2016-01-12" };

test("a drafted armistice uses the same expiry and cannot be signed after a war changes", () => {
  const bid = drafted({ months: 1, onSign: [start] });
  const result = sign(bid);
  assert.equal(result.error, "");
  const begun = settleAgreementStarts(result.world, stamp).world;
  assert.equal(begun.wars[0].status, "ceasefire");
  assert.equal(begun.wars[0].ceasefireUntil, "2016-02-04");
  for (const changed of [fresh, { ...fresh, id: "border" }, { ...wars[0], status: "ceasefire" },
    { ...wars[0], sideB: ["Borduria", "Cisland"] }]) {
    const attempt = sign({ ...bid, world: { ...bid.world, wars: [changed] } });
    assert.equal(attempt.error, "not-open");
    assert.equal(attempt.agreement, null);
    assert.equal(attempt.world.treatyOffers[0].status, "lapsed");
    const aged = withTurnTreatyOffers(bid.world.treatyOffers, { wars: [changed], round: 3 });
    assert.equal(aged[0].status, "lapsed");
  }
});

test("a delayed clause cannot end a later conflict, even after reloading or breaking the treaty", () => {
  const bid = drafted({ months: 1, onEnd: [end], onBreak: [end] });
  const signed = sign(bid);
  const started = settleAgreementStarts(signed.world, stamp).world;
  const close = source => turnAgreements({ world: source, days: 30, date: "2016-02-04", round: 3 }).world;
  const broken = source => breakAgreement(source, { id: signed.agreement.id, date: "2016-01-22", by: "Aland", round: 3 }).world;
  for (const finish of [close, broken]) {
    assert.equal(finish(started).wars[0].status, "ended");
    for (const other of [fresh, { ...fresh, id: "border" }]) {
      const loaded = normalizeWorldState(JSON.parse(JSON.stringify({ ...started, wars: [other] })));
      assert.equal(finish(loaded).wars[0].status, "active");
    }
    const legacy = { ...started, wars: [fresh], agreements: started.agreements.map(row => ({ ...row, warReferences: undefined })) };
    assert.equal(finish(legacy).wars[0].status, "active");
  }
});

test("a letter in a minor ally's thread never dispatches a proposal to a different leader", () => {
  const coalition = { wars: [{ ...wars[0], sideB: ["Cisland", "Borduria"] }] };
  const draft = { ...stamp, op: "propose", country: "Aland", to: "Borduria", ref: "border", players,
    terms: { territory: "restored" }, chatId: "private-borduria", messageId: "m" };
  assert.equal(playerDiplomacy(coalition, draft).error, "not-open");
  assert.equal(playerDiplomacy(coalition, { ...draft, to: "Cisland" }).error, "");
});
