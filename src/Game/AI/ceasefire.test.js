/*! Open Historia — temporary agreements and the campaign calendar. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { canPauseWar, ceasefireDaysLeft, resumeCeasefires } from "../../runtime/ceasefire.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { normalizePeaceOffer, readPeaceVerdict, readTreatyLines, treatyFromSkip } from "../../runtime/peaceTerms.js";
import { wearinessOf } from "../../runtime/warWeariness.js";
import { relationsOf } from "../../runtime/forces/parties.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { addGameDays } from "../../runtime/gameDates.js";
import { applyWarUpdates } from "./nativeWarLedger.js";
import { answerPeaceProposal, makePeace, playerDiplomacy, turnWarAndPeace } from "./warAndPeace.js";
import { holdPlayersWars } from "./playersWarsHold.js";
import { forcesMoments } from "./forcesTurn.js";
import { planFrontMoments } from "./frontTurn.js";

const A = "Aland", B = "Borduria", C = "Cisland";
const date = "2016-02-24", expiry = "2016-03-02";
const opening = { ...war(A, B), id: "west", startedDate: "2016-01-03" };
const world = { wars: [opening], warWeariness: [{ country: A, value: 62 }], regionOwnershipOverrides: { Coast: A },
  regionSovereigntyOverrides: { Coast: B }, peaceTreaties: [], reparations: [], puppets: [] };
const ref = opening.id;
const common = { players: [A], date, round: 4 };
const terms = { ceasefireDays: 7 };
const offer = (w = world, draft = terms) =>
  playerDiplomacy(w, { ...common, op: "propose", country: A, to: B, ref, terms: draft });
const answer = (w, text, reply = "") => answerPeaceProposal(w, {
  ...common, from: B, to: A, reply, verdict: readPeaceVerdict(text, { from: B, to: A }),
});
const agreed = () => answer(offer().world, "accept").world;
const step = (w, days, from = date) => turnWarAndPeace({
  ...common, world: w, baseWorld: w, days, date: addGameDays(from, days),
});

test("a private proposal, an edited counter and a dated signature never settle borders or start payments", () => {
  const bid = offer(world, { ceasefireDays: 90 });
  assert.equal(bid.world.wars[0].status, "active");
  const counter = answer(bid.world, "counter ceasefire~7");
  assert.equal(counter.outcome, "offered");
  assert.equal(counter.world.peaceOffers[0].counteredBy, counter.world.peaceOffers[1].id);
  assert.deepEqual(counter.world.peaceOffers[1].terms, terms);
  const old = playerDiplomacy(counter.world, { ...common, country: A, op: "accept", ref: bid.offerId });
  assert.equal(old.error, "not-open");
  const signed = playerDiplomacy(counter.world, { ...common, country: A, op: "accept", ref: counter.world.peaceOffers[1].id });
  assert.equal(signed.accepted, true);
  assert.equal(signed.world.peaceOffers[1].status, "accepted");
  assert.equal(signed.world.wars[0].status, "ceasefire");
  assert.equal(signed.world.wars[0].ceasefireUntil, expiry);
  for (const prop of ["peaceTreaties", "reparations", "puppets", "regionOwnershipOverrides", "regionSovereigntyOverrides"]) {
    assert.equal(signed.world[prop], world[prop]);
  }
  assert.equal(answer(offer().world, "accept").outcome, "ceasefire");
  const offerFromThem = answer(world, "offer ceasefire~30");
  const changed = playerDiplomacy(offerFromThem.world, { ...common, country: A, op: "counter",
    ref: offerFromThem.world.peaceOffers[0].id, terms, to: B });
  assert.deepEqual(changed.world.peaceOffers.at(-1).terms, terms);
  assert.equal(changed.world.wars[0].status, "active");
});

test("broken or mixed terms cannot silently become a peace and a skip cannot turn a truce into an ending", () => {
  for (const draft of [{ ceasefireDays: 0 }, { ceasefireDays: "7" }, { ceasefireDays: -2 },
    { ceasefireDays: 7.5 }, { ceasefireDays: 366 }, { ...terms, territory: "restored" }, { ...terms, reparations: null }]) {
    assert.equal(offer(world, draft).error, "ceasefire");
    assert.equal(makePeace(world, { ...common, warId: ref, from: A, to: B, terms: draft }), world);
    assert.equal(normalizePeaceOffer({ id: "bid", warId: ref, from: A, to: B, terms: draft }), null);
  }
  for (const written of ["0", "7.0", "7; restored", "2~pay", "7; puppet~Borduria~satellite", "366", "7; ceasefire~30"]) {
    assert.equal(readPeaceVerdict("offer ceasefire~" + written, { from: A, to: B }), null, written);
  }
  assert.deepEqual(readTreatyLines("Aland|Borduria|ceasefire~7"), []);
  assert.equal(treatyFromSkip({ from: A, to: B, ...common, wars: world.wars, offers: offer().world.peaceOffers }).treaty, undefined);
  const waiting = offer().world;
  const skipped = turnWarAndPeace({ ...common, world: waiting, baseWorld: waiting,
    treaties: [{ from: B, to: A, terms: { territory: "restored" } }] });
  assert.equal(skipped.wars[0].status, "active");
  assert.equal(skipped.peaceOffers[0].status, "open");
});

test("the war clock survives a save and the original war resumes exactly once, unless a final treaty supersedes it", () => {
  const signed = agreed();
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(signed)));
  assert.equal(saved.wars[0].ceasefireUntil, expiry);
  assert.equal(ceasefireDaysLeft(saved.wars[0], date), 7);
  const early = step(saved, 6);
  assert.equal(early.wars[0].status, "ceasefire");
  const due = step(early, 1, "2016-03-01");
  const later = step(saved, 12);
  for (const w of [due, later]) {
    assert.equal(w.wars[0].id, ref);
    assert.equal(w.wars[0].status, "active");
    assert.equal(w.wars[0].lastUpdatedDate, expiry);
    assert.equal(w.wars[0].ceasefireUntil, undefined);
    assert.equal(resumeCeasefires(w.wars, "2016-09-10", 8), w.wars);
  }
  const split = step(step(saved, 7), 5, expiry);
  assert.ok(Math.abs(wearinessOf(split.warWeariness, A) - wearinessOf(later.warWeariness, A)) < .01);
  const peace = answer(offer(saved, { territory: "restored" }).world, "accept");
  assert.equal(peace.outcome, "peace");
  assert.equal(peace.world.wars[0].ceasefireUntil, undefined);
  assert.equal(step(peace.world, 60).wars[0].status, "ended");
  const indefinite = [{ ...opening, status: "ceasefire" }];
  assert.equal(resumeCeasefires(indefinite, "2019-01-01", 10), indefinite);
});

test("only both leads may pause their war, and nobody speaks for a third player", () => {
  const coalition = { ...opening, sideA: [A, C] };
  assert.equal(canPauseWar(coalition, A, B, [A]), true);
  assert.equal(canPauseWar(coalition, C, B, [C]), false);
  assert.equal(canPauseWar(coalition, B, A, [A, C]), false);
  const second = { ...opening, sideB: [C], id: "east" };
  const duplicate = { ...opening, sideB: [A], sideA: [B], id: "other-record" };
  const both = answer(offer({ ...world, wars: [opening, second, duplicate] }).world, "accept").world;
  assert.deepEqual(both.wars.map(w => w.status), ["ceasefire", "active", "ceasefire"]);
  const relations = relationsOf({ wars: both.wars, incursion: () => true, incursionFoes: () => ["borduria", "cisland"] });
  assert.equal(relations.hostile(A, B), false);
  assert.equal(relations.hostile(A, C), true);
  assert.deepEqual(relations.hostileKeys(A), ["cisland"]);
  assert.deepEqual(relations.foesOf(A), ["cisland"]);
  assert.ok(wearinessOf(step(both, 5).warWeariness, A) > 62);
});

test("early resumption and attacking stances cannot manufacture fighting across the frozen line", () => {
  const signed = agreed();
  const result = applyWarUpdates({ world: signed, updates: [
    { id: ref, op: "resume", actors: [A], opponents: [B], eventIds: ["clash"] },
  ], events: [{ id: "clash", title: "Clash", date: "2016-02-28" }], stopDate: "2016-04-04" });
  assert.equal(result.wars[0].status, "ceasefire");
  const kit = worldOf({ layout: ["AABB"], legend: { A, B }, wars: signed.wars, players: [A, B] });
  const a = kit.stand(A, 0, 2, { mode: "conquer" });
  kit.stand(B, 0, 2, { mode: "attack", east: .1 });
  kit.order({ owner: A, kind: "take", issued: "2016-02-18", units: [a.id], regions: [kit.id(0, 2)] });
  const outcome = kit.run(7);
  assert.deepEqual(outcome.incursions, []);
  assert.deepEqual(outcome.battles, []);
  assert.deepEqual(outcome.flips, []);
});

test("both front engines resume on the first unprotected shift, including when a single jump spans the deadline", () => {
  const warsBefore = agreed().wars;
  for (const days of [1, 6, 7, 8, 30, 180]) {
    const input = { warsBefore, fromDate: date, days };
    const forces = forcesMoments(input).filter(m => m.wars?.some(w => w.status === "active"));
    const fronts = planFrontMoments({ ...input, warStages: [warsBefore] }).filter(m => m.op === "resume");
    assert.deepEqual(forces.map(m => m.day), days > 7 ? [7] : []);
    assert.deepEqual(fronts.map(m => m.day), days > 7 ? [7] : []);
  }
});

test("events without a ledger update, duplicate starts, and direct captures respect the pause date", () => {
  const freeze = agreed();
  const early = { id: "east", title: "Battle", date: "2016-02-26", combatants: [A, B] };
  const later = { ...early, id: "later", date: expiry };
  const unrelated = { ...early, id: "north", combatants: [A, C] };
  const movement = { id: "coast", date, impacts: { regionControlOps: [
    { op: "control", regionId: "Coast", toCode: B }, { op: "control", regionId: "West", fromCode: "AL", toCode: B },
    { op: "control", regionId: "Hill", fromCode: C, toCode: B },
  ] } };
  const lie = { id: "another", op: "start", eventIds: ["east"], actors: [B], opponents: [A] };
  const other = { id: "second", op: "start", eventIds: ["north"], actors: [A], opponents: [C] };
  const filtered = updates => holdPlayersWars({ world: freeze, wars: freeze.wars, events: [early, unrelated, movement, later],
    players: [A], updates, resolve: name => name === "AL" ? A : name });
  assert.deepEqual(filtered([]).events.map(event => event.id), ["north", "coast", "later"]);
  assert.deepEqual(filtered([lie, other]).updates, [other]);
  assert.deepEqual(filtered([]).events[1].impacts.regionControlOps, [movement.impacts.regionControlOps[2]]);
  assert.equal(movement.impacts.regionControlOps.length, 3);
  assert.deepEqual(filtered([{ ...lie, eventIds: [], baselineDate: date }]).updates, []);
  const ledger = applyWarUpdates({ world: freeze, updates: [lie], events: [early], stopDate: "2016-04-04" });
  assert.equal(ledger.wars.length, 1);
  assert.equal(ledger.wars[0].status, "ceasefire");
  const resume = applyWarUpdates({ world: freeze, updates: [{ ...lie, op: "resume", id: ref }], events: [{ ...early, date: "2016-03-20" }] });
  assert.equal(resume.wars[0].status, "active");
  assert.equal(resume.wars[0].lastUpdatedDate, expiry);
});

test("a dated resumption recorded at the end of a jump never costs the last protected day", () => {
  const warsBefore = agreed().wars;
  for (const days of [1, 7, 8, 24]) {
    const input = { warsBefore, warsAfter: [{ ...opening, lastUpdatedDate: addGameDays(date, days) }], fromDate: date, days };
    const shifts = forcesMoments(input).filter(row => row.wars?.some(war => war.status === "active"));
    assert.deepEqual(shifts.map(row => row.day), days > 7 ? [7] : []);
    const moments = planFrontMoments(input).filter(row => row.op === "resume");
    assert.deepEqual(moments.map(row => row.day), days > 7 ? [7] : []);
  }
  for (const end of [6, 8]) {
    const input = { warsBefore, warsAfter: [{ ...opening, status: "ended", endedDate: addGameDays(date, end) }], fromDate: date, days: 12 };
    const moments = planFrontMoments(input).filter(row => row.op === "resume");
    assert.deepEqual(moments.map(row => row.day), end > 7 ? [7] : []);
  }
});

test("a transfer without an origin still respects a truce on sparse maps and in divided regions", () => {
  const freeze = agreed();
  const catalog = [{ id: "North", country: A }, { id: "South", country: C }];
  const transfer = { regionId: "North", toCode: B };
  const claim = { regionId: "North", claimantCode: B, drop: true };
  const events = [{ id: "territory", date, impacts: {
    regionTransfers: [transfer, { ...transfer, fromCode: C }, { ...transfer, heldBy: C }, { ...transfer, regionId: "South" }],
    regionClaims: [claim, { ...claim, drop: false, toCode: "" }],
    regionControlOps: [{ ...transfer, toCode: "", actorCode: B, op: "contest" }],
  } }];
  const result = holdPlayersWars({ wars: freeze.wars, world: freeze, catalog, events, updates: [null] });
  assert.deepEqual(result.events[0].impacts.regionTransfers, events[0].impacts.regionTransfers.slice(2));
  assert.deepEqual(result.events[0].impacts.regionControlOps, []);
  assert.deepEqual(result.events[0].impacts.regionClaims, [claim]);
  assert.equal(freeze.regionOwnershipOverrides.North, undefined);
});
