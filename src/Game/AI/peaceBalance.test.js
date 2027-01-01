/*! Open Historia — assessing alternatives to a deal. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { peaceOutlook } from "../../runtime/peaceOutlook.js";
import { warProspects, isOvermatched } from "../../runtime/warProspects.js";
import { preparePeaceTalk } from "./warStatsPrompt.js";

const war = { id: "war", sideA: ["A"], sideB: ["B"], status: "active", startedDate: "2016-01-01" };
const stand = (owner, strength = 100) => ({ owner, strength, stock: 5, tired: 0 });
const strength = (n, extras = []) => ({ forces: { formations: [
  stand("A"), ...Array.from({ length: n }, () => stand("B")), ...extras,
] } });
const open = { lost: 0, taken: 0 };
const brief = world => preparePeaceTalk({ world, player: "B", speaker: "A", form: "decision", date: "2016-02-01" });

test("the prewar assessment uses a strict ten percent threshold, never absent intelligence", () => {
  assert.equal(warProspects({}, "A", "B"), null);
  assert.equal(warProspects({ forces: { formations: [stand("B")] } }, "A", "B"), null);
  assert.equal(brief({}).brief, "");
  const edge = warProspects(strength(9), "A", "B");
  assert.equal(edge.chance, .1);
  assert.ok(!isOvermatched(edge));
  assert.ok(!isOvermatched(warProspects(strength(8), "A", "B")));
  const likely = warProspects(strength(10), "A", "B");
  assert.ok(isOvermatched(likely));
  assert.match(brief(strength(10)).brief, /less than a tenth/i);
  assert.ok(!brief(strength(10)).formal);
  assert.doesNotMatch(brief(strength(10)).brief, /PEACE:|PEACE_ANSWERS/);
});

test("a credible defensive bond, actual readiness and additional services matter", () => {
  const org = { id: "ac", parties: ["A", "C"], status: "active", type: "alliance" };
  const without = strength(12, [stand("C"),stand("C"),stand("C")]);
  const allied = { ...without, agreements: [org] };
  assert.ok(isOvermatched(warProspects(without, "A", "B")));
  assert.ok(!isOvermatched(warProspects(allied, "A", "B")));
  assert.ok(isOvermatched(warProspects({ ...allied, warWeariness: [{ country: "C", value: 95 }] }, "A", "B")));
  assert.ok(isOvermatched(warProspects(allied, "A", "B", { war })), "a neutral bond is not an active belligerent");
  const extra = strength(10);
  extra.forces.wings = [stand("A"),stand("A")];
  extra.forces.fleets = [stand("A")];
  assert.ok(!isOvermatched(warProspects(extra, "A", "B")));
  const tired = strength(8);
  tired.forces.formations[0] = { ...stand("A"), tired: 1, stock: 0, pocket: 3 };
  assert.ok(isOvermatched(warProspects(tired, "A", "B")));
});

test("a poor military outlook favours a viable peace and cannot sign away a country", () => {
  const world = { ...strength(14), wars: [war] };
  const weak = peaceOutlook(world, war, "A", open, "2016-01-10");
  const held = { territory: "as held" };
  assert.ok(weak.suits(held));
  assert.ok(weak.suits({ ...held, reparations: { payer: "A", receiver: "B", share: .02, years: 5 } }));
  assert.ok(!weak.suits({ ...held, annexed: { country: "A", by: "B" } }));
  assert.ok(weak.prospects.chance > peaceOutlook(world, war, "A", { ...open, lost: .7 }).prospects.chance);
  const win = peaceOutlook(world, war, "B", open, "2016-01-10");
  assert.ok(!win.suits({ ceasefireDays: 180 }));
});

const catalog = ["A","A","A","A","B","B","B","B","C"].map((country, i) =>
  ({ id: "region-" + i, name: "District " + i, country, owner: country }));
const contested = () => ({
  customRegions: true, wars: [war],
  regionOwnershipOverrides: Object.fromEntries(catalog.map(r => [r.id, r.country])),
  regionClaimants: { "region-1": ["B"], "region-4": ["A"], "region-8": ["A"], "region-2": ["C"] },
  warWeariness: [{ country: "A", value: 68 }],
});
const candidate = async world => {
  const { peaceCandidate } = await import("./peaceInitiative.js");
  return peaceCandidate({ world, players: ["B"], round: 5, date: "2016-02-01", catalog });
};

test("a government sees its real claim, can send it through both clocks and still needs the player's signature", async () => {
  const { clockOutreach } = await import("./clockDiplomacy.js");
  const { withPeaceBid, initiativeOutreach } = await import("./peaceInitiative.js");
  const { termsOfLetter, withMoreTerms } = await import("../../runtime/peaceTerms.js");
  const { offerPeace, playerDiplomacy } = await import("./warAndPeace.js");
  const world = contested();
  world.regionOwnershipOverrides["region-5"] = "A";
  world.regionSovereigntyOverrides = { "region-5": "B" };
  const draft = structuredClone(world);
  const talk = preparePeaceTalk({ world, speaker: "A", player: "B", catalog, date: "2016-02-01" });
  assert.match(talk.brief, /cede~region-4~A/);
  assert.match(talk.brief, /cede~region-1~B/);
  assert.doesNotMatch(talk.brief, /region-8|region-2/);
  const goal = await candidate(world);
  assert.ok(goal?.claim);
  const choices = withPeaceBid({ schema: { required: [] } }, goal);
  assert.ok(choices.schema.properties.peaceBid.enum.includes("claim"));
  const [skip] = initiativeOutreach({ peaceBid: "claim" }, goal, k => k);
  const game = { country: "B", round: 5, gameDate: "2016-02-01" };
  const [clock] = clockOutreach({ world, game, catalog, t: k => k });
  assert.deepEqual(clock.peaceOffer, skip.peaceOffer);
  const terms = withMoreTerms(termsOfLetter(clock.peaceOffer), { from: "A", to: "B" });
  assert.deepEqual(terms.cessions, [{ region: "region-4", to: "A" }]);
  assert.deepEqual(world, draft);
  const put = offerPeace(world, { from: "A", to: "B", terms, players: ["B"], date: game.gameDate, regions: catalog });
  assert.equal(put.reason, "");
  assert.equal(put.world.wars[0].status, "active");
  const signed = playerDiplomacy(put.world, { op: "accept", country: "B", players: ["B"], ref: put.offer.id, date: game.gameDate, regions: catalog });
  assert.equal(signed.error, "");
  assert.equal(signed.world.regionOwnershipOverrides["region-4"], "A");
  assert.equal(signed.world.regionOwnershipOverrides["region-8"], "C");
});

test("no initiative based on a settled, third-party or invented claim", async () => {
  const world = contested();
  world.settledRegionClaims = ["region-4"];
  assert.equal(await candidate(world), null);
  const talk = preparePeaceTalk({ world, speaker: "A", player: "B", catalog });
  assert.doesNotMatch(talk.brief, /region-4|region-8|region-2/);
});

test("repeated demands survive a refusal, while a genuine revision and an expiry release the constraint", async () => {
  const { bargainingLimits } = await import("./peaceLimits.js");
  const { reviewSettlement } = await import("../../runtime/peaceReplyNames.js");
  const terms = { territory: "restored", puppet: { subject: "A", overlord: "B", kind: "satellite" } };
  const last = { status: "declined", from: "B", to: "A", terms };
  const other = { ...last, from: "A", to: "B", terms: { territory: "restored" } };
  const next = { ...last, status: "open", terms: { ...terms, territory: "as held" } };
  const limits = bargainingLimits([last, other], next, ["A","B"]);
  assert.ok(!limits.respects(other.terms));
  assert.ok(limits.respects({ ...terms, reparations: { payer: "A", receiver: "B", share: .02, years: 5 } }));
  assert.ok(bargainingLimits([other, { ...last, status: "lapsed" }], next, ["A","B"]).respects(other.terms));
  assert.ok(bargainingLimits([last, other], { ...next, terms: other.terms }, ["A","B"]).respects(other.terms));
  const termsOf = row => ({ ...row, from: row.to, to: row.from });
  assert.equal(bargainingLimits([termsOf(last)], termsOf(next), ["A","B"]).advice.length, 0);
  assert.equal(bargainingLimits([last], next, ["B","A"]).advice.length, 1, "same rule on either side");
  const world = { ...contested(), peaceOffers: [last, other, next].map((row, i) =>
    ({ ...row, warId: war.id, round: i + 1, id: "p" + i })) };
  const talk = preparePeaceTalk({ world, player: "B", speaker: "A", form: "decision", catalog });
  assert.match(talk.turn, /kept the following demand after a refusal: political status/);
  assert.doesNotMatch(talk.turn, /Possible counterTerms: restored\s*$/m);
  const review = reviewSettlement({ reply: "Consider this.", peace: "counter restored" }, { text: "PEACE:counter restored" },
    { speakingAs: "A", playerCountry: "B", peaceBid: next.terms, formalPeace: true, peaceSession: "ab", declinedTerms: talk.declinedTerms });
  assert.equal(review.peace, "");
});

test("a government with poor odds initiates negotiations even before a large occupation", async () => {
  const world = { ...contested(), ...strength(14), regionClaimants: {}, warWeariness: [] };
  const pick = await candidate(world);
  assert.equal(pick?.desperate, true);
  assert.equal(pick.from, "A");
  assert.equal(await candidate({ ...world, ...strength(9) }), null);
});
