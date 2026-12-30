/*! Open Historia — bargaining from the campaign record. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { formationRow } from "../../runtime/forces/state.js";
import { peaceOutlook } from "../../runtime/peaceOutlook.js";
import { buildDiplomaticTurnInstruction, diplomaticMemoryContextEntry, parseDiplomaticEnvelope } from "../../runtime/diplomaticEnvelope.js";
import { peaceReplyNames, reviewSettlement } from "../../runtime/peaceReplyNames.js";
import { readPeaceVerdict } from "../../runtime/peaceTerms.js";
import { describePeaceTalk, peaceContext, preparePeaceTalk } from "./warStatsPrompt.js";
import { answerPeaceProposal } from "./warAndPeace.js";
import { peaceCandidate } from "./peaceInitiative.js";
import { clockOutreach } from "./clockDiplomacy.js";

const date = "2016-05-01";
const war = { id: "ab", startedDate: "2016-02-01", sideA: ["A"], sideB: ["B"], status: "active" };
const puppet = { subject: "B", overlord: "A", kind: "satellite" };
const terms = { territory: "as held", puppet };
const conditions = (lost, record, tired = 0) => {
  const regions = n => Object.fromEntries(Array.from({ length: n }, (_, i) => ["b" + i, "B"]));
  const captured = regions(lost);
  return {
    customRegions: true, wars: [war],
    regionOwnershipOverrides: { a: "A", ...regions(100), ...Object.fromEntries(Object.keys(captured).map(k => [k, "A"])) },
    regionSovereigntyOverrides: captured,
    warWeariness: [{ country: "B", value: tired }],
    forcesWarLog: { ab: record },
    peaceOffers: [{ id: "p", warId: war.id, from: "A", to: "B", terms, status: "open", round: 8, source: "player" }],
  };
};
const outlook = (world, country = "B") => peaceOutlook(world, war, country, peaceContext(world).read("ab", country), date);
const captures = s => Array.from({ length: 5 }, () => ({ d: "2016-04-29", k: "region", s }));
const collapse = { strength: [[date, 969, 17, 100, 75]], lost: [352742, 222646], moments: captures(0) };
const relief = { strength: [["2016-04-06", 120, 60, 90, 40], [date, 30, 150, 70, 90]], moments: captures(1) };

test("losing 93% can make political dependency preferable to defeat, without signing anything", () => {
  const world = conditions(93);
  const original = structuredClone(world);
  const view = outlook(world);
  assert.ok(view.suits(terms));
  assert.ok(view.suits({ ...terms, territory: "restored" }));
  assert.ok(!view.suits({ ...terms, reparations: { payer: "B", receiver: "A", share: .10, years: 20 } }));
  assert.ok(!view.suits({ territory: "restored", annexed: { country: "B", by: "A" } }));
  for (const form of ["line", "field"]) {
    const brief = describePeaceTalk({ world, player: "A", speaker: "B", date, form });
    assert.match(brief, /93% by count/);
    assert.match(brief, /serve B better.*accepting this subordinate status/s);
    assert.doesNotMatch(brief, /One feasible alternative|Consider a concrete counteroffer/);
  }
  assert.equal(answerPeaceProposal(world, { from: "B", to: "A" }).world, world);
  assert.deepEqual(original, world);
});

test("changes on the same front can reverse both the bargain and the value of a pause", () => {
  assert.ok(!outlook(conditions(62)).suits(terms));
  const world = conditions(62, collapse, 94.5);
  assert.deepEqual(outlook(world).power, [12.75, 969]);
  assert.ok(outlook(world).suits(terms));
  assert.ok(outlook(world).respite > .12);
  assert.ok(outlook(world, "A").respite < -.08);
  const brief = describePeaceTalk({ world, player: "B", speaker: "A", date });
  assert.match(brief, /Refuse a temporary ceasefire/);
  const recovering = conditions(93, relief);
  assert.ok(!outlook(recovering).suits(terms));
  assert.ok(outlook(recovering).respite < -.08);
});

test("a costly advance can make a short respite worthwhile without forfeiting the gains", () => {
  const world = conditions(40, { strength: [[date, 105, 80, 90, 85]], moments: captures(0).slice(0, 1) });
  assert.ok(outlook(world, "A").respite < -.08);
  world.warResources = [{ country: "A", value: 0 }];
  world.warWeariness = [{ country: "A", value: 98 }];
  assert.ok(outlook(world, "A").respite > .12);
  assert.ok(!outlook(world, "A").restored);
});

test("old wars, sparse knowledge, past and future movements do not create momentum", () => {
  for (const bad of [{ ...collapse, closed: date }, { ...collapse, sides: [["B"], ["A"]] },
    { strength: [["2016-02-02", 999, 1, 100, 2]], moments: [{ d: "2016-02-02", k: "region", s: 0 },
      { d: "2016-05-02", k: "region", s: 0 }, { d: date, k: "battle", s: 1 }] }]) {
    const world = conditions(60, bad);
    world.forcesWarLog.other = collapse;
    assert.equal(outlook(world).balance, 0);
    assert.equal(outlook(world).momentum, 0);
    assert.ok(!outlook(world).suits(terms));
  }
});

test("the initiative on both clocks weighs a verified recovery against continuing losses", () => {
  const catalog = Array.from({ length: 100 }, (_, i) => ({ id: "b" + i, country: "B" })).concat({ id: "a", country: "A" });
  const letters = record => {
    const world = { ...conditions(46, record), peaceOffers: [] };
    const game = { country: "A", gameDate: date, round: 10 };
    const candidate = peaceCandidate({ world, catalog, players: ["A"], round: 10, date });
    const bids = clockOutreach({ world, game, catalog, t: v => v });
    assert.equal(Boolean(candidate), Boolean(bids.length));
    return bids;
  };
  assert.equal(letters(relief).length, 0);
  assert.ok(letters(collapse)[0].peaceOffer.reparationsPercent > letters(null)[0].peaceOffer.reparationsPercent);
});

test("the roster supersedes a stale report, counts allied strength and ignores other armies", () => {
  const world = conditions(93, relief);
  world.wars = [{ ...war, sideA: ["A", "C"] }];
  world.forces = { formations: [
    { owner: "A", strength: 100 }, { owner: "C", strength: 50 }, { owner: "B", strength: 25 },
    { owner: "D", strength: 100 }, { owner: "B", strength: -1 },
  ] };
  const view = peaceOutlook(world, world.wars[0], "B", { lost: .93, taken: 0 }, date);
  assert.deepEqual(view.power, [.25, 1.5]);
  const rows = world.forces.formations.slice(0, 4).map((u, i) =>
    formationRow({ ...u, id: "unit-" + i, lng: 1, lat: 1, kind: "infantry" }));
  const saved = { ...world, forces: { formations: JSON.parse(JSON.stringify(rows)) } };
  assert.deepEqual(peaceOutlook(saved, world.wars[0], "B", { lost: .93, taken: 0 }, date).power, view.power);
  assert.match(describePeaceTalk({ world, player: "A", speaker: "B", date }), /yours 0.3, theirs 1.5/);
  const fresh = { ...world, forcesWarLog: {} };
  assert.match(describePeaceTalk({ world: fresh, player: "A", speaker: "B", date }), /yours 0.3, theirs 1.5/);
  assert.doesNotMatch(describePeaceTalk({ world: fresh, player: "A", speaker: "B" }), /undefined/);
});

test("retaining domestic powers can make a counteroffer viable while a puppet state is too costly", () => {
  const world = conditions(67, null, 85);
  const view = outlook(world);
  const withStatus = kind => view.margin({ ...terms, puppet: { ...puppet, kind } });
  assert.ok(withStatus("client") > withStatus("protectorate"));
  assert.ok(withStatus("protectorate") > withStatus("satellite"));
  assert.ok(withStatus("satellite") < 0 && withStatus("client") > 0);
  assert.match(describePeaceTalk({ world, player: "A", speaker: "B", date }), /puppet~B~(?:protectorate|client)/);
  assert.equal(world.peaceOffers.length, 1);
});

test("a previous war cannot supply a pending demand or a balance for a fresh war", () => {
  const world = conditions(45, { ...collapse, opened: "2015-09-10" });
  world.peaceOffers[0].warId = "closed";
  const request = () => describePeaceTalk({ world, player: "A", speaker: "B", date });
  assert.doesNotMatch(request(), /has put these terms|Latest war report|accepting this subordinate/);
  world.wars.push({ ...war, id: "closed" });
  assert.match(request(), /A has put these terms/);
});

test("the current letter carries the decision after older correspondence, in and out of negotiations", () => {
  const world = conditions(93, collapse, 95);
  const talk = preparePeaceTalk({ world, player: "A", speaker: "B", date });
  assert.equal(talk.formal, true);
  assert.match(talk.turn, /Prefer PEACE:accept/);
  assert.match(talk.turn, /Each side keeps its current holdings/);
  assert.match(talk.turn, /satellite = A controls our government/);
  assert.match(talk.turn, /domestic decisions, diplomacy and defence would all pass to A/);
  assert.doesNotMatch(talk.turn, /protectorate =|client =/);
  const negotiate = preparePeaceTalk({ world: conditions(93, relief), player: "A", speaker: "B", date });
  assert.match(negotiate.turn, /protectorate = A runs our foreign policy and defence/);
  assert.match(negotiate.turn, /client = Our government depends on A's backing/);
  const fresh = { ...world, peaceOffers: [] };
  assert.match(preparePeaceTalk({ world: fresh, player: "B", speaker: "A", date }).turn, /reject a temporary truce/);
  assert.match(preparePeaceTalk({ world: fresh, player: "A", speaker: "B", date }).turn, /Never use PEACE:accept/);
  assert.equal(preparePeaceTalk({ world: fresh, player: "C", speaker: "B", date }).turn, "");
  const yes = parseDiplomaticEnvelope("PEACE:accept\nWe agree to the submitted terms.\nDIPLOMATIC_MEMORY:Previously only if compensated.");
  const answer = answerPeaceProposal(world, { from: "B", to: "A", players: ["A"], round: 8, date,
    verdict: readPeaceVerdict(yes.peace, { from: "B", to: "A" }) });
  assert.equal(answer.outcome, "peace");
  assert.equal(yes.reply, "We agree to the submitted terms.");
});

test("conditional or contradictory consent never signs, including a decision before the public reply", () => {
  for (const text of [
    "We will sign only if our parliament agrees.",
    "Принимаем только при условии, что наши войска останутся на границе.",
    "Wir akzeptieren nur unter der Bedingung, dass alle Gefangenen freikommen.",
    "Nous signons à condition que ces garanties soient écrites.",
    "Kun hvis vores regering kan fortsætte.",
    "我们同意，前提是保留自治权。",
  ]) assert.equal(parseDiplomaticEnvelope("PEACE:accept\n" + text).peace, "");
  const split = parseDiplomaticEnvelope("PEACE:accept\nOne question remains.\nPEACE:decline");
  assert.equal(split.peace, "");
  assert.equal(split.reply, "One question remains.");
  for (const text of ["accept only if compensated", "accept; pay~B~5~1", "counter as held; puppet~B~A",
    "offer restored; annex~B~A", "counter restored; satellite~A~B", "counter restored; puppet~C~client",
    "offer as held; puppet~B~client; puppet~A~client"]) {
    assert.equal(readPeaceVerdict(text, { from: "A", to: "B" }), null, text);
  }
});

test("exact translated names do not change who signs or turn a client into a satellite", () => {
  const label = s => s === "client" ? "клиент" : s;
  const from = "Kazakhstan", to = "Denmark";
  const terms = "counter as held; puppet~Казахстан~клиент; pay~丹麦~1~5; condition~Казахстан";
  const reply = readPeaceVerdict(peaceReplyNames(terms, from, to, label), { from, to });
  assert.deepEqual(reply.terms.puppet, { subject: from, overlord: to, kind: "client" });
  assert.equal(reply.terms.reparations.payer, to);
  assert.deepEqual(reply.terms.conditions, ["Казахстан"]);
  const partial = terms.replace("Казахстан", "Казах");
  assert.equal(readPeaceVerdict(peaceReplyNames(partial, from, to, label), { from, to }), null);
});

test("a counteroffer keeps every bill and cession or stays off the table", () => {
  const parties = { from: "A", to: "B" };
  const proposal = suffix => readPeaceVerdict("counter restored; " + suffix, parties);
  for (const bad of [
    "pay~C~2~4", "pay~A~2", "pay~A~2~0", "pay~A~2~2; pay~B~1~4",
    "pay~A~100~3", "pay~A~2~60", "pay~A~1~2.5", "pay~A~1~five", "pay~A~2~3~5",
    "cede~West~C", "cede~~A", "cede~East~A; cede~East~B", "annex~A; cede~West~A",
    "ground~unknown", "condition~", "condition~" + "x".repeat(221),
    "condition~" + "x".repeat(2401), "puppet~B~satellite; pay~C~1~2",
  ]) assert.equal(proposal(bad), null, bad.slice(0, 60));
  const ok = proposal("cede~West~A; pay~B~1,5 %~3 ans; condition~Amnistie");
  assert.equal(ok.terms.reparations.share, .015);
  assert.deepEqual(ok.terms.cessions, [{ region: "West", to: "A" }]);
  assert.deepEqual(ok.terms.conditions, ["Amnistie"]);
  const conditional = parseDiplomaticEnvelope("PEACE:accept\nOnly if they withdraw.\nDIPLOMATIC_MEMORY:War is over.");
  assert.equal(conditional.peace, "");
  assert.equal(conditional.memorySummary, "");
});

test("a full handover cannot be signed by a reply that explicitly reserves domestic autonomy", () => {
  const world = conditions(93, relief);
  const settle = (verdict, reply) => answerPeaceProposal(world, { from: "B", to: "A", players: ["A"], round: 8, date, verdict, reply });
  const reply = "Мы не готовы принять статус полной марионетки.";
  const bid = { ...terms, conditions: ["Сохранение титула и автономии внутренних дел"] };
  for (const [verdict, message] of [
    [{ verdict: "accept" }, reply],
    [{ verdict: "accept" }, "We will not accept full subordination."],
    [{ verdict: "accept" }, "We will retain domestic autonomy."],
    [{ verdict: "accept" }, "Мы согласны, поскольку это позволит сохранить внутреннюю автономию."],
    [{ verdict: "accept" }, "Страна сохраняет внутреннее самоуправление."],
    [{ verdict: "accept" }, "We agree only if we can keep our government."],
    [{ verdict: "counter", terms: bid }, "Nous proposons ces conditions."],
    [{ verdict: "counter", terms: { ...terms, conditions: ["Internal autonomy"] } }, ""],
    [{ verdict: "offer", terms: { ...terms, conditions: ["内政自主"] } }, ""],
  ]) {
    const refused = settle(verdict, message);
    assert.equal(refused.world, world);
    assert.equal(refused.outcome, "");
    assert.equal(refused.reason, "conflicting terms");
  }
  const offered = settle({ verdict: "counter", terms: { ...bid, puppet: { ...puppet, kind: "protectorate" } } }, reply);
  assert.equal(offered.outcome, "offered");
  assert.equal(offered.world.peaceOffers.at(-1).terms.puppet.kind, "protectorate");
  assert.equal(settle({ verdict: "accept" }, "We surrender domestic autonomy to save our country.").outcome, "peace");
  assert.equal(settle({ verdict: "accept" }, "We cannot retain domestic autonomy. We accept as written.").outcome, "peace");
  assert.equal(settle({ verdict: "accept" }, "Мы не сохраним внутреннюю автономию, но согласны.").outcome, "peace");
});

test("an explicit border in the reply and the settlement must agree, without inferring any consent", () => {
  const world = conditions(93, relief);
  const review = (territory, reply) => answerPeaceProposal(world, { from: "B", to: "A", players: ["A"], date, reply,
    verdict: { verdict: "counter", terms: { territory } } });
  for (const [territory, text] of [
    ["restored", "We propose peace on the basis of the current front line, where each side retains the territories it currently holds."],
    ["restored", "Каждая сторона сохраняет занятые территории."],
    ["as held", "We propose a return to the pre-war borders."],
    ["as held", "Предлагаем восстановить довоенные границы."],
  ]) {
    assert.equal(review(territory, text).world, world);
    const consistent = review(territory === "restored" ? "as held" : "restored", text);
    assert.equal(consistent.outcome, "offered");
  }
  assert.equal(review("restored", "We reject the claim that each side keeps the ground it holds.").outcome, "offered");
  assert.equal(review("restored", "Chaque partie conserve son gouvernement.").outcome, "offered");
});

test("a successful counterattack does not turn the share of home territory lost into territory held", () => {
  const recovering = conditions(93, relief);
  const talk = preparePeaceTalk({ world: recovering, speaker: "B", player: "A", date });
  assert.match(talk.turn, /at most 7% remains outside enemy occupation/);
  assert.match(talk.turn, /almost all your home territory is still lost/);
  assert.match(talk.brief, /land lost by B/);
  assert.doesNotMatch(preparePeaceTalk({ world: recovering, speaker: "A", player: "B", date }).turn, /at most 7%/);
});

test("diplomatic replies drop the current translated transcript label, keeping quotations and ordinary dates", () => {
  const id = { speakingAs: "Spain", playerCountry: "Portugal", gameDate: "2016-01-10", chatLanguage: "ru" };
  const clean = text => parseDiplomaticEnvelope(text, id).reply;
  assert.equal(clean("PEACE:accept\n[10 января 2016] [Испания]: Согласны."), "Согласны.");
  assert.equal(clean("[Испания]: Согласны."), "Согласны.");
  assert.equal(clean("[10 января 2016] Копия письма"), "[10 января 2016] Копия письма");
  assert.equal(clean("[3 января 2016] [Испания]: Нет."), "[3 января 2016] [Испания]: Нет.");
  assert.equal(clean("«[Испания]: Нет». Теперь мы согласны."), "«[Испания]: Нет». Теперь мы согласны.");
  assert.throws(() => clean("[10 января 2016] [Португалия]: Согласны."), /speaker mismatch/);
});

test("a counter cannot promise a country or an unrelated region as one district", () => {
  const world = conditions(93, relief);
  const regions = [{ id: "b97", name: "Port", country: "B" }, { id: "c", name: "Island", country: "C" }];
  const review = name => answerPeaceProposal(world, { from: "B", to: "A", regions, players: ["A"], date,
    verdict: readPeaceVerdict("counter restored; cede~" + name + "~A", { from: "B", to: "A" }) });
  for (const name of ["B", "Island", "Atlantis"]) {
    assert.equal(review(name).world, world);
    assert.equal(review(name).reason, "unknown cession");
  }
  assert.equal(review("Port").outcome, "offered");
  assert.equal(review("b97").outcome, "offered");
});

test("a reply cannot add an unrecorded cession or reserve a protectorate's foreign policy", () => {
  const world = conditions(93, relief);
  const counter = { territory: "restored", puppet: { ...puppet, kind: "protectorate" } };
  const propose = reply => answerPeaceProposal(world, { from: "B", to: "A", players: ["A"], date, reply,
    verdict: { verdict: "counter", terms: counter } });
  for (const text of [
    "In exchange, we cede the region of Westport.",
    "We retain control of our foreign policy.",
    "Мы сохраним контроль над внутренними делами и внешним представительством.",
  ]) assert.equal(propose(text).world, world);
  assert.equal(propose("We retain control of domestic policy.").outcome, "offered");
  assert.equal(propose("We cannot cede Westport.").outcome, "offered");
  assert.equal(propose("We cede no territory.").outcome, "offered");
});

test("a recovering government can trade a change of borders for limited powers in both rooms", () => {
  const world = conditions(93, relief);
  const review = form => preparePeaceTalk({ world, player: "A", speaker: "B", date, form });
  const reply = review("line");
  const choice = "restored; puppet~B~protectorate";
  assert.ok(reply.turn.includes("PEACE:counter restored; puppet~B~client"));
  assert.ok(reply.turn.includes("A asks for satellite"));
  assert.ok(reply.turn.includes("PEACE:counter " + choice));
  assert.ok(review("field").brief.includes('"' + choice + '"'));
  assert.ok(reply.turn.includes("PEACE:counter restored; pay~B~0.5~5"));
  const correct = readPeaceVerdict("counter " + choice, { from: "B", to: "A" });
  assert.ok(outlook(world).suits(correct.terms));
  world.peaceOffers.unshift({ ...world.peaceOffers[0], id: "p0", from: "B", to: "A", status: "declined", terms: correct.terms });
  assert.ok(!review("line").turn.includes("PEACE:counter " + choice));
  world.peaceOffers[1].terms = { ...terms, conditions: ["Keep all commitments"] };
  assert.doesNotMatch(review("line").turn, /^PEACE:counter /mu);
});

test("contradictory powers and borders never enter the diplomatic record or private memory as an agreement", () => {
  const world = conditions(93, relief);
  const identity = { speakingAs: "B", playerCountry: "A", formalPeace: true, peaceSession: "ab", peaceBid: terms };
  const act = (line, message) => {
    const raw = "PEACE:" + line + "\n" + message + "\nDIPLOMATIC_MEMORY:Signed.";
    return reviewSettlement(parseDiplomaticEnvelope(raw, identity), { text: raw, decision: { kind: "accession" } }, identity);
  };
  for (const [line, text] of [
    ["counter restored; puppet~B~satellite", "We propose peace on the current front line, but we insist on our sovereignty."],
    ["counter as held; puppet~B~satellite; condition~сохранение суверенитета в вопросах внешней политики и обороны", "Мы предлагаем иной статус."],
    ["counter as held; puppet~B~protectorate", "We will keep sole authority over our foreign policy."],
    ["accept", "This allows us to govern our own domestic affairs."],
    ["accept", "Мы не можем принять статус марионетки."],
    ["accept", "Мы согласны, только если вы уйдёте."],
    ["counter restored; puppet~B~A", "Here is our proposal."],
  ]) {
    const reply = act(line, text);
    assert.equal(reply.reply, text);
    assert.equal(reply.peace, "", text);
    assert.equal(reply.memorySummary, "");
    assert.equal(reply.decision, null);
  }
  assert.equal(act("accept", "We accept. You retain control of our foreign policy.").peace, "accept");
  assert.equal(act("accept", "Мы согласны. Контроль над нашей внешней политикой переходит к вам.").memorySummary, "Signed.");
  assert.equal(act("counter as held; puppet~B~protectorate", "This allows us to govern our own domestic affairs.").peace,
    "counter as held; puppet~B~protectorate");
  assert.equal(world.peaceOffers[0].status, "open");
  assert.throws(() => act("invalid", ""), /visible diplomatic reply/);
  const ordinary = { text: "Agreed.", decision: { kind: "trade_economic" } };
  const independent = reviewSettlement(parseDiplomaticEnvelope(ordinary.text), ordinary, { ...identity, formalPeace: false });
  assert.equal(independent.decision, ordinary.decision);
});

test("a previous wartime refusal remains dated without echoing it as the final instruction", () => {
  const priorMemory = "We will never discuss dependence. Our banks will honour the existing loan.";
  const from = { speakingAs: "B", playerCountry: "A", priorMemory };
  const entry = diplomaticMemoryContextEntry(priorMemory, "2016-03-01");
  const turn = buildDiplomaticTurnInstruction({ ...from, atWar: true });
  assert.ok(entry.parts[0].text.includes(priorMemory));
  assert.ok(entry.parts[0].text.includes("2016-03-01"));
  assert.ok(!turn.includes(priorMemory));
  assert.match(turn, /Keep actual commitments/);
  assert.ok(buildDiplomaticTurnInstruction(from).includes(priorMemory));
  assert.match(buildDiplomaticTurnInstruction({ atWar: true }), /No durable memory/);
});

test("an exhausted, encircled army values time to recover without inventing territorial losses", () => {
  const full = { kind: "infantry", strength: 100, tired: 0, stock: 12, lng: 1, lat: 1 };
  const make = changed => {
    const world = conditions(0, { strength: [["2016-04-20", 2, 2, 100, 100], [date, 2, 2, 100, 100]] });
    world.forces = { formations: ["A", "B", "A", "B"].map((owner, i) =>
      ({ ...full, id: "f" + i, owner, ...(owner === "B" ? changed : {}) })) };
    return world;
  };
  const earlier = outlook(make({}));
  assert.deepEqual(earlier.readiness, [1, 1]);
  const tired = outlook(make({ tired: 1 }));
  const short = outlook(make({ tired: 1, stock: 0 }));
  const world = make({ tired: 1, stock: 0, pocket: 3 });
  const trapped = outlook(world);
  assert.ok(earlier.balance > tired.balance && tired.balance > short.balance && short.balance > trapped.balance);
  assert.deepEqual(trapped.power, [2, 2]);
  assert.equal(trapped.momentum, 0);
  assert.equal(trapped.lost, 0);
  assert.ok(trapped.respite > .12);
  assert.ok(outlook(world, "A").respite < -.08);
  assert.ok(!trapped.suits(terms));
  const compressed = { ...world, forces: { formations: JSON.parse(JSON.stringify(world.forces.formations.map(formationRow))) } };
  assert.deepEqual(outlook(compressed).readiness, trapped.readiness);
  assert.match(describePeaceTalk({ world: compressed, player: "A", speaker: "B", date }), /Fatigue, supply and encirclement/);
  const old = make({ stock: undefined, awaiting: true });
  assert.equal(outlook(old).balance, 0);
});

test("in a counteroffensive the last instruction distinguishes land still to recover from land occupied abroad", () => {
  const world = conditions(26, relief);
  const instruction = (speaker, player) => preparePeaceTalk({ world, player, speaker, date }).turn;
  assert.match(instruction("B", "A"), /at most 74%.*You occupy none/);
  assert.match(instruction("A", "B"), /Your side occupies 26%/);
});
