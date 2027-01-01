/*! Open Historia — successive rounds of peace talks. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { normalizeTerms, readPeaceVerdict, samePeaceTerms } from "../../runtime/peaceTerms.js";
import { draftProblem, peaceDraft, peaceWording, termsFromForm } from "../GameUI/peaceDraft.js";
import { answerPeaceProposal, offerPeace, playerDiplomacy } from "./warAndPeace.js";
import { describePeaceTalk } from "./warStatsPrompt.js";

const viewer = "Aland";
const enemy = "Borduria";
const parties = { from: enemy, to: viewer };
const players = [viewer];
const front = { territory: "as held" };
const protectorate = { ...front, puppet: { subject: enemy, overlord: viewer, kind: "protectorate" } };
const fee = { payer: enemy, receiver: viewer, share: 0.025, years: 7 };
const state = (opposition = [enemy]) => ({
  customRegions: true,
  wars: [{ id: "ab", sideA: [viewer], sideB: opposition, status: "active" }],
  regionOwnershipOverrides: { a: viewer, b: enemy, c: viewer, d: viewer },
  regionSovereigntyOverrides: { c: enemy, d: enemy },
  warWeariness: [{ country: enemy, value: 76 }],
  warResources: [{ country: enemy, value: 38 }],
});
const receive = (world = state(), terms = front) => offerPeace(world, { ...parties, terms, players, round: 7, chatId: "chat", messageId: "theirs" });
const counter = (incoming, args = {}) => playerDiplomacy(incoming.world, {
  country: viewer, players, op: "counter", ref: incoming.offer.id, terms: protectorate, to: enemy,
  round: 7, chatId: "chat", messageId: "ours", ...args,
});
const asDraft = (original, updates) => {
  const draft = { ...peaceDraft(viewer, enemy, original), ...updates };
  const terms = termsFromForm({ ...draft, viewer, enemy, original });
  return { draft, terms, error: draftProblem(draft, terms, original) };
};
const active = world => world.peaceOffers.filter(o => o.status === "open");

test("changing just the payment keeps the other side's border, country, cessions and conditions", () => {
  const original = { ...protectorate, reparations: fee, cessions: [{ region: "Newport, East", to: viewer }, { region: "Port", to: enemy }], conditions: ["Free transit"] };
  const { draft, error, terms } = asDraft(original, { percent: "1,75", years: "6" });
  assert.equal(error, "");
  assert.equal(draft.money, "they");
  assert.deepEqual(normalizeTerms(terms), { ...original, reparations: { ...fee, share: 0.0175, years: 6 } });
  assert.equal(asDraft(original).error, "unchanged");
  assert.equal(asDraft(original, { money: "we" }).terms.reparations.payer, viewer);
  assert.match(peaceWording(terms, (s, fields) => s.replace(/{{(.*?)}}/g, (_, key) => fields[key])).join(" "), /1.75%/);
});

test("annexation and subordination are never silently reversed and can be removed", () => {
  for (const demand of [{ annexed: { country: viewer, by: enemy } }, { puppet: { subject: viewer, overlord: enemy, kind: "client" } }]) {
    const original = { ...front, ...demand };
    assert.equal(asDraft(original).draft.country, "keep");
    assert.ok(samePeaceTerms(asDraft(original).terms, original));
    assert.ok(samePeaceTerms(asDraft(original, { country: "free" }).terms, front));
  }
  assert.deepEqual(asDraft(front, { country: "satellite" }).terms.puppet, { subject: enemy, overlord: viewer, kind: "satellite" });
});

test("reject amounts that would be rounded away or clipped, duplicate regions and excessive conditions", () => {
  for (const [percent, years] of [["0.1", "1"], ["1.001", "4"], ["10.1", "4"], ["1", "0"], ["1", "21"], ["", "4"], ["1", "2.5"]]) {
    assert.equal(asDraft(front, { money: "they", percent, years }).error, "payment");
  }
  assert.equal(asDraft(front, { money: "we", percent: "0.25", years: "1" }).error, "");
  assert.equal(asDraft(front, { money: "they", percent: "10", years: "20" }).error, "");
  assert.equal(asDraft(front, { theirs: "Bay", ours: "BAY" }).error, "conditions");
  assert.equal(asDraft(front, { more: "x".repeat(221) }).error, "conditions");
  assert.equal(asDraft(front, { theirs: "Bay", country: "annex" }).terms.cessions.length, 0);
});

test("only the recipient can replace this exact offer, and only with different terms", () => {
  const incoming = receive();
  for (const [args, why] of [[{ terms: front }, "unchanged"], [{ country: enemy }, "not-yours"], [{ to: "Cisland" }, "not-open"],
    [{ ref: "wrong" }, "not-open"], [{ terms: { ...front, reparations: { ...fee, share: 0.12 } } }, "invalid-terms"]]) {
    const result = counter(incoming, args);
    assert.equal(result.error, why);
    assert.equal(result.world, incoming.world);
  }
  const newer = receive(incoming.world, { territory: "restored" });
  assert.equal(counter({ ...incoming, world: newer.world }).error, "not-open");
  assert.equal(active(newer.world)[0].id, newer.offer.id);
});

test("a counter goes to the signatory even in a coalition, and only replaces that pair's offer", () => {
  const first = receive(state(["Cisland", enemy]));
  const other = offerPeace(first.world, { from: "Cisland", to: viewer, players, terms: front, round: 7 });
  const put = counter({ ...first, world: other.world });
  assert.equal(put.error, "");
  assert.equal(put.to, enemy);
  assert.equal(active(put.world).length, 2);
  assert.equal(active(put.world).find(entry => entry.to === enemy).messageId, "ours");
  assert.equal(put.world.peaceOffers.find(row => row.id === first.offer.id).counteredBy, put.offerId);
  assert.equal(put.world.wars[0].status, "active");
});

test("two counteroffers survive saving; only the last terms can end the war", () => {
  const first = receive();
  const second = counter(first);
  const reopened = normalizeWorldState(JSON.parse(JSON.stringify(second.world)));
  assert.equal(reopened.peaceOffers[0].counteredBy, second.offerId);
  const response = answerPeaceProposal(reopened, { ...parties, players, round: 7, messageId: "compromise",
    verdict: readPeaceVerdict("counter as held; pay~Borduria~2.5~7", parties) });
  assert.equal(response.outcome, "offered");
  const [last] = active(response.world);
  assert.equal(last.terms.reparations.share, 0.025);
  assert.equal(response.world.peaceOffers.find(entry => entry.id === second.offerId).counteredBy, last.id);
  const decide = (ref, op) => playerDiplomacy(response.world, { country: viewer, players, ref, op, round: 7, date: "1916-01-08" });
  assert.equal(decide(first.offer.id, "accept").error, "not-open");
  assert.equal(decide(last.id, "decline").world.wars[0].status, "active");
  const settled = decide(last.id, "accept");
  assert.equal(settled.world.wars[0].status, "ended");
  assert.equal(settled.world.peaceTreaties.at(-1).terms.puppet, undefined);
  assert.deepEqual(settled.world.peaceTreaties.at(-1).terms.reparations, fee);
});

test("a missing or invalid answer does not create terms or close a valid player proposal", () => {
  const put = counter(receive());
  for (const line of ["offer", "counter:", "", "counter pay~Borduria~1~5", "offer unknown", "counter as held; restored"]) assert.equal(readPeaceVerdict(line, parties), null);
  const result = answerPeaceProposal(put.world, { ...parties, players: [viewer, enemy], verdict: { verdict: "counter", terms: front } });
  assert.equal(result.world, put.world);
  assert.equal(active(result.world)[0].id, put.offerId);
});

test("the government sees only this pair's recent terms and can trade a specific concession for independence", () => {
  const put = counter(receive());
  const world = { ...put.world, peaceOffers: [...put.world.peaceOffers, {
    id: "private", from: "Cisland", to: viewer, status: "declined", warId: "ab", terms: { conditions: ["private demand"] },
  }] };
  for (const form of ["line", "field"]) {
    const talk = describePeaceTalk({ world, player: viewer, speaker: enemy, form });
    assert.match(talk, /Borduria, round 7 \(countered\)/);
    assert.match(talk, /pay~Borduria~0.5~5/);
    assert.match(talk, /67% of home regions/);
    assert.match(talk, /entire revised package/);
    assert.doesNotMatch(talk, /private demand/);
  }
});

test("an earlier bid is no longer a fresh concession and an incomplete reply leaves the current one open", () => {
  const put = counter(receive(state(), { ...front, reparations: { ...fee, share: 0.005, years: 5 } }));
  const talk = describePeaceTalk({ world: put.world, player: viewer, speaker: enemy });
  assert.doesNotMatch(talk, /pay~Borduria~0.5~5/);
  assert.match(talk, /pay~Borduria~1~5/);
  const verdict = readPeaceVerdict("counter pay~Borduria~1~5", parties);
  const reply = answerPeaceProposal(put.world, { ...parties, players, verdict });
  assert.equal(reply.world, put.world);
  assert.equal(active(reply.world)[0].id, put.offerId);
});
