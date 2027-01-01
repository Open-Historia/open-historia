/*! Open Historia — the diplomatic calendar. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { mayReadEvent, dayReports, newsAlerts, newsFeeds } from "../../runtime/clockNews.js";
import { changesBetween, clockInterruption, clockPatch, dayPlan } from "../../runtime/continuousDay.js";
import { clockReasons } from "../../runtime/continuousClock.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { applyInstitutionLifecycleCommandCore, institutionBusinessDue } from "../../runtime/institutionLifecycleCore.js";
import { termsOfLetter } from "../../runtime/peaceTerms.js";
import { PUPPET_COUP_LOYALTY } from "../../runtime/puppets.js";
import { spyEventForLedger } from "../../runtime/spycraft.js";
import { freshLetterId, netLossForLetter } from "./peaceInitiative.js";
import { answerPeaceProposal, offerPeace, playerDiplomacy } from "./warAndPeace.js";
import { clockInstitutions, clockIntelligence, clockOutreach, commitClockDiplomacy, prepareClockLetters } from "./clockDiplomacy.js";

const game = { country: "Aland", round: 8, gameDate: "2016-01-31" };
const catalog = ["Aland", "Borduria"].flatMap(country =>
  Array.from({ length: 10 }, (_, i) => ({ id: country[0] + i, country })));
const polityOverrides = Object.fromEntries(["Aland", "Borduria"].map(name => [name, { name, code: name }]));
const gameMap = (loss = 4) => ({
  wars: [{ id: "ab", sideA: ["Aland"], sideB: ["Borduria"], status: "active" }],
  regionOwnershipOverrides: Object.fromEntries(Array.from({ length: loss }, (_, i) => ["B" + i, "Aland"])),
  regionSovereigntyOverrides: Object.fromEntries(Array.from({ length: loss }, (_, i) => ["B" + i, "Borduria"])),
});
const words = {
  t: (key, args) => key.replace(/\{\{(\w+)\}\}/g, (_, field) => args[field]),
  nameOf: n => ({ Aland: "Home", Borduria: "Abroad" }[n] || n),
};
const send = (world, settings = game) => clockOutreach({ world, game: settings, catalog, ...words });

test("the first real setback brings negotiable terms consistent with the map and reparations ledger", () => {
  const world = gameMap();
  const [letter] = send(world);
  assert.equal(letter.speaker, "Borduria");
  assert.equal(letter.to, "Aland");
  assert.equal(letter.openingMessage, "Would you consider these terms to end the war?");
  const payment = letter.peaceOffer;
  assert.equal(payment.reparationsPayer, "Borduria");
  assert.ok(send(gameMap(8))[0].peaceOffer.reparationsPercent > payment.reparationsPercent);
  const made = offerPeace(world, { from: letter.speaker, to: letter.to, terms: termsOfLetter(payment), players: ["Aland"],
    round: game.round, messageId: "msg-peace-8-borduria-aland", source: "skip" });
  assert.equal(made.offer.terms.reparations.receiver, "Aland");
  assert.equal(made.offer.terms.reparations.share * 100, payment.reparationsPercent);
  assert.equal(clockInterruption(world, made.world, "Aland"), clockReasons.peace);
  const copy = normalizeWorldState(JSON.parse(JSON.stringify(made.world)));
  assert.deepEqual(send(copy), []);
  const answer = op => playerDiplomacy(copy, { op, ref: made.offer.id, country: "Aland", players: ["Aland"], round: 8 });
  const declined = answer("decline").world;
  assert.equal(declined.wars[0].status, "active");
  assert.deepEqual(send(declined, { ...game, round: 11 }), []);
  assert.equal(send(declined, { ...game, round: 12 }).length, 1);
  const ended = answer("accept").world;
  assert.equal(ended.wars[0].status, "ended");
  assert.deepEqual(send(ended), []);
  assert.equal(ended.reparations.length, 1);
});

test("no unsolicited bid at a stalemate, from a human side, during a ceasefire or outside a war", () => {
  assert.deepEqual(send(gameMap(2)), []);
  assert.deepEqual(send(gameMap(0)), []);
  assert.deepEqual(send({}, game), []);
  assert.deepEqual(send(gameMap(7), { ...game, country: "Borduria" }), []);
  const world = gameMap();
  world.wars[0].status = "ceasefire";
  assert.deepEqual(send(world), []);
});

test("a call from an old save pauses only on delivery, even without a new war", async () => {
  const call = { id: "call-w", ally: "Aland", defender: "Borduria", status: "open", round: 2 };
  const state = { callsToArms: [call] };
  const deliver = ({ world, generatedChats, nextGame }) => {
    const message = { id: "msg-call-w", text: "Come to our defence", speaker: call.defender };
    generatedChats.push({ countries: [{ name: call.defender }], messages: [message] });
    return { ...world, callsToArms: [{ ...call, messageId: message.id, askedRound: nextGame.round }] };
  };
  const prep = world => prepareClockLetters({ world, game, catalog, ...words, deliver });
  assert.equal(clockInterruption({}, state, "Aland"), "");
  const posted = await prep(state);
  assert.equal(clockInterruption(state, posted.world, "Aland"), clockReasons.ally);
  assert.equal(clockInterruption(state, posted.world, "Other"), "");
  assert.equal((await prep(posted.world)).letters.length, 0);
  assert.equal((await prep({ callsToArms: [{ ...call, status: "lapsed" }] })).letters.length, 0);
});

test("two actionable letters survive concurrent outgoing mail and retry after a reply", () => {
  const countries = [{ name: "Borduria" }];
  const letter = id => ({ countries, messages: [{ id, text: "Come to our defence", speaker: "Borduria" }] });
  const letters = ["msg-call-first", "msg-call-second", "msg-peace-8-borduria-aland"].map(letter);
  const thread = { countries, id: "new", status: "open", messages: [{ id: "player", text: "What happened?" }] };
  const patch = { game, world: {}, chats: [thread] };
  const latest = { chats: [] };
  commitClockDiplomacy(latest, patch, letters);
  assert.equal(patch.chats.length, 1);
  assert.equal(patch.chats[0].messages[1].time, game.gameDate);
  patch.chats[0].messages.push({ id: "reply", text: "Please wait" });
  commitClockDiplomacy(latest, patch, letters);
  assert.deepEqual(patch.chats[0].messages.map(m => m.id), ["player", "msg-call-first", "msg-call-second", "msg-peace-8-borduria-aland", "reply"]);
  assert.equal(thread.messages.length, 1);
});

test("a refused demand is charged exactly once across reload and seeds unrest without forcing a revolt", () => {
  const world = { polityOverrides, puppets: [{ id: "ab", overlord: "Aland", puppet: "Borduria",
    kind: "satellite", loyalty: PUPPET_COUP_LOYALTY, status: "active", secrecy: "open" }] };
  const latest = { chats: [{ id: "letter", demands: [{ id: "d", status: "refused", by: "Aland", target: "Borduria" }] }] };
  const patch = { game, world, events: [] };
  commitClockDiplomacy(latest, patch);
  assert.equal(world.puppets[0].loyalty, PUPPET_COUP_LOYALTY);
  assert.deepEqual(patch.world.chargedRefusals, ["letter:d"]);
  assert.equal(patch.world.puppets[0].loyalty, PUPPET_COUP_LOYALTY - 10);
  assert.equal(patch.world.storylines.length, 1);
  patch.world = normalizeWorldState(JSON.parse(JSON.stringify(patch.world)));
  commitClockDiplomacy(latest, patch);
  assert.equal(patch.world.puppets[0].loyalty, PUPPET_COUP_LOYALTY - 10);
  assert.equal(patch.world.storylines.length, 1);
  assert.equal(patch.world.puppets[0].status, "active");
});

const found = (options = {}) => applyInstitutionLifecycleCommandCore({
  world: { ownerCodes: ["Aland", "Borduria"] }, playerCountry: "Aland", date: "2015-01-01",
  command: { type: "found", name: "Union", minimumFoundingMembers: 1, withdrawalMode: "notice", withdrawalNoticeDays: 180, ...options },
});

test("a withdrawal changes membership on the charter date and creates a single report without private reasons", () => {
  const founded = found();
  const institutionId = founded.institution.id;
  const notice = applyInstitutionLifecycleCommandCore({
    world: founded.world, playerCountry: "Aland", date: "2015-01-01",
    command: { type: "withdraw", institutionId, polity: "Aland", authority: "player", reason: "Private details" },
  });
  const before = notice.world;
  const events = [];
  assert.equal(institutionBusinessDue(before, "2015-06-29"), false);
  assert.equal(clockInstitutions({ world: before, game: { ...game, gameDate: "2015-06-29" }, events, ...words }).world, before);
  const { world, withdrawals } = clockInstitutions({ world: before, game: { ...game, gameDate: "2015-06-30" }, events, ...words });
  const nowMember = w => w.institutions.byId[institutionId].members.some(m => m.polity === "Aland");
  assert.equal(nowMember(before), true);
  assert.equal(nowMember(world), false);
  assert.equal(events.length, 1);
  assert.equal(events[0].title, "Home Leaves Union");
  assert.doesNotMatch(events[0].description, /Private details/);
  assert.equal(dayReports({ before, after: world, withdrawals, country: "Aland" }).length, 0);
  assert.equal(institutionBusinessDue(world, game.gameDate), false);
});

test("an unanswered invitation expires for its principals without becoming world news", () => {
  const { world } = found({ minimumFoundingMembers: 2, invitees: ["Borduria"] });
  const events = [];
  const after = clockInstitutions({ world, game, events, ...words }).world;
  assert.equal(events.length, 1);
  assert.equal(events[0].title, "Invitation for Abroad to Join Union Lapses");
  assert.equal(mayReadEvent(events[0], game.country), true);
  assert.equal(mayReadEvent(events[0], "Other"), false);
  assert.equal(institutionBusinessDue(after, game.gameDate), false);
  const unrelated = [];
  clockInstitutions({ world, game: { ...game, country: "Other" }, events: unrelated, ...words });
  assert.deepEqual(unrelated, []);
});

test("private discoveries never reach the world feed while a public expulsion changes relations once", () => {
  const spy = { owner: "Borduria", target: "Aland" };
  const report = { id: "clock-espionage-8-0", date: game.gameDate, title: "Agent detected", source: "espionage", notable: true };
  for (const [kind, country] of [["discovered", "Aland"], ["suspected", "Borduria"], ["lost", "Aland"]]) {
    const event = spyEventForLedger(report, { kind }, spy, [country]);
    assert.deepEqual(event.audience, [country]);
    assert.equal(newsFeeds([event], game.gameDate, "Other").all.length, 0);
    const feeds = newsFeeds([event], game.gameDate, country);
    assert.equal(feeds.world.length, 0);
    assert.equal(newsAlerts({ date: "2016-01-30", known: new Set(), queue: [] }, feeds, game.gameDate, false).queue.length, 1);
  }
  const exposed = spyEventForLedger(report, { kind: "exposed" }, spy, ["Aland"]);
  assert.equal(mayReadEvent(exposed, "Other"), true);
  const after = clockIntelligence({
    world: { polityOverrides }, game, events: [exposed],
    resolve: ({ world }) => ({ world, espionageRelationUpdates: [{ a: "Aland", b: "Borduria", score: -45, status: "strained",
      eventIds: [report.id], eventIndexes: [], summary: "Agent publicly expelled." }] }),
  });
  assert.equal(after.relations[0].score, -45);
  assert.deepEqual(after.relations[0].sourceEventIds, [report.id]);
});

test("a change to agents, demands or memberships while a day is in flight invalidates its forecast", () => {
  const base = { game, world: {}, colors: {} };
  const next = { ...base, world: { countryStats: {} } };
  const prepared = { ...next, base, plan: dayPlan(game, base.world), events: [], changes: changesBetween(base.world, next.world) };
  for (const key of ["spies", "intelligence", "puppets", "chargedRefusals", "institutions", "storylines", "powerStatus"]) {
    assert.equal(clockPatch({ ...base, world: { [key]: ["changed"] }, events: [] }, prepared).retry, true, key);
  }
});

test("a real setback can reopen talks during one clock round without recycling an old letter", () => {
  const opening = gameMap(4);
  const from = "Borduria", to = "Aland", players = [to];
  const messageId = "msg-peace-8-borduria-aland";
  const terms = termsOfLetter(send(opening)[0].peaceOffer);
  const proposal = offerPeace(opening, {
    from, to, players, terms, messageId, round: 8, date: "2016-01-03",
    netLossAtOffer: netLossForLetter(opening, from, to, catalog),
  });
  assert.equal(proposal.offer.netLossAtOffer, .4);
  const dismissed = playerDiplomacy(proposal.world, { country: to, op: "decline", ref: proposal.offer.id,
    date: "2016-01-14", round: 8, players });
  const state = normalizeWorldState(JSON.parse(JSON.stringify(dismissed.world)));
  assert.equal(state.peaceOffers[0].answeredDate, "2016-01-14");
  const shift = (loss, date = "2016-01-21", round = 8) =>
    send({ ...state, ...gameMap(loss) }, { ...game, gameDate: date, round });
  assert.deepEqual(shift(9, "2016-01-20"), []);
  assert.deepEqual(shift(4, "2016-07-14", 17), [], "time alone makes no new concessions");
  assert.deepEqual(shift(5), []);
  const revised = shift(7)[0];
  assert.ok(revised.peaceOffer.reparationsPercent > terms.reparations.share * 100);
  assert.match(revised.openingMessage, /worsened/);
  const unique = freshLetterId(messageId, state.peaceOffers, "2016-01-21");
  assert.notEqual(unique, messageId);
  const next = { ...state, ...gameMap(7) };
  const filed = offerPeace(next, { from, to, players, terms: termsOfLetter(revised.peaceOffer), round: 8, messageId: unique,
    date: "2016-01-21", netLossAtOffer: netLossForLetter(next, from, to, catalog) });
  assert.equal(filed.world.peaceOffers.length, 2);
  assert.deepEqual(filed.world.peaceOffers.map(row => row.status), ["declined", "open"]);
  assert.deepEqual(send({ ...filed.world, ...gameMap(10) }), []);
  assert.equal(playerDiplomacy(filed.world, { country: to, op: "accept", ref: proposal.offer.id, players }).world, filed.world);
});

test("in danger of collapse a prior demand can become a counterproposal for the old borders, never a signature", () => {
  const country = "Aland", from = "Borduria", players = [country];
  const proposal = playerDiplomacy(gameMap(4), { country, players, to: from, ref: "ab", op: "propose",
    date: "2016-01-10", round: 8, terms: { territory: "as held", puppet: { subject: from, overlord: country, kind: "satellite" } } });
  const refusal = answerPeaceProposal(proposal.world, { from, to: country, verdict: { verdict: "decline" },
    players, round: 8, date: "2016-01-15" });
  assert.equal(refusal.outcome, "declined");
  const exhausted = { ...refusal.world, ...gameMap(9), warWeariness: [{ country: from, value: 95 }] };
  const [letter] = send(exhausted);
  assert.equal(letter.peaceOffer.territory, "restored");
  assert.equal(letter.peaceOffer.moreTerms, "puppet~Borduria~satellite");
  const filed = offerPeace(exhausted, { from, to: country, terms: termsOfLetter(letter.peaceOffer),
    players, date: game.gameDate, round: 8 });
  assert.equal(filed.world.wars[0].status, "active");
  assert.equal(filed.world.puppets?.length ?? 0, 0);
  assert.equal(filed.offer.terms.puppet.subject, from);
  const signed = playerDiplomacy(normalizeWorldState(filed.world), { country, players, op: "accept",
    ref: filed.offer.id, round: 8, date: game.gameDate, regions: catalog }).world;
  assert.equal(signed.wars[0].status, "ended");
  assert.equal(signed.puppets[0].puppet, from);
  assert.equal(signed.puppets[0].overlord, country);
  assert.equal(signed.regionOwnershipOverrides.B1, from);
  for (const other of [
    { ...exhausted, ...gameMap(4) },
    { ...exhausted, peaceOffers: [{ ...exhausted.peaceOffers[0], status: "withdrawn" }] },
    { ...exhausted, wars: [{ ...exhausted.wars[0], id: "another" }] },
    { ...exhausted, puppets: [{ puppet: from, overlord: "Cisland", status: "active" }] },
  ]) assert.equal(send(other)[0]?.peaceOffer.moreTerms, undefined);
});
