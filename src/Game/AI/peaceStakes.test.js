/*! Open Historia — bargaining from the regions actually offered. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { plantProduct } from "../../runtime/factoryAtlas.js";
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { peaceOutlook } from "../../runtime/peaceOutlook.js";
import { readPeaceVerdict } from "../../runtime/peaceTerms.js";
import { peaceContext, preparePeaceTalk } from "./warStatsPrompt.js";
import { peaceAlternatives } from "./peaceReply.js";
import { peaceStakes } from "./peaceStakes.js";
import { groundReader, termsImpacts } from "./warAndPeace.js";

const date = "2016-03-01";
const war = { id: "ad", startedDate: "2016-01-01", sideA: ["A"], sideB: ["D"], status: "active" };
const cede = region => ({ region, to: "A" });
const restored = (...names) => ({ territory: "restored", cessions: names.map(cede) });
const held = { territory: "as held" };
const half = { region: "D0", to: "D" };
const districts = (code, count) => Array.from({ length: count }, (_, n) =>
  ({ id: code + "-" + n, name: code + n, country: code, owner: code }));
const every = (catalog, field) => Object.fromEntries(catalog.map(row => [row.id, field(row)]));
const situation = (size = 20, lost = 10) => {
  const away = districts("A", 20), home = districts("D", size);
  const catalog = [...away, ...home];
  const world = { customRegions: true, wars: [war],
    regionOwnershipOverrides: every(catalog, r => r.country),
    regionSovereigntyOverrides: every(home.slice(0, lost), r => r.country) };
  Object.assign(world.regionOwnershipOverrides, every(home.slice(0, lost), () => "A"));
  const appraise = peaceStakes(world, war, catalog, "D", "A");
  const view = peaceOutlook(world, war, "D", groundReader(world)(war.id, "D"), date, appraise);
  return { world, catalog, appraise, view };
};
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + " differs from " + y);

test("ceding twelve regions costs more than ten and a small country's districts matter proportionately", () => {
  const { view, appraise } = situation();
  const names = districts("D", 20).map(row => row.name);
  const offer = n => restored(...names.slice(0, n));
  close(appraise(offer(12)).lost, .6);
  close(appraise(offer(1)).lost, .05);
  close(situation(4, 2).appraise(offer(1)).lost, .25);
  close(view.margin(offer(10)), view.margin(held));
  close(view.margin(offer(10)) - view.margin(offer(12)), .1);
  close(view.margin({ ...held, cessions: [half] }) - view.margin(held), .05);
  assert.equal(appraise(offer(10)).outputLost, null);
  assert.equal(appraise({ ...held, cessions: [cede("D0")] }), null);
  assert.equal(appraise(restored("D0", "D-0")), null);
});

test("exchanging regions prices the holdings offered in return and the two governments see opposite changes", () => {
  const { world, catalog, appraise } = situation(4, 1);
  const terms = { territory: "restored", cessions: [cede("D0"), { region: "A1", to: "D" }] };
  const reverse = peaceStakes(world, war, catalog, "A", "D");
  close(appraise(terms).value, -.25 + .05);
  close(reverse(terms).value, .25 - .05);
  assert.equal(appraise(restored("Nonexistent")), null);
  assert.equal(peaceStakes(world, war, [], "A", "D"), null);
});

test("only the holder's share of divided land is counted and a return cannot recover a region twice", () => {
  const { world, catalog } = situation(4, 0);
  world.forces = { bases: { "D-0": "D" }, shares: { "D-0": { A: .3, D: .7 } } };
  const appraise = peaceStakes(world, war, catalog, "D", "A");
  close(appraise(held).lost, .3 / 4);
  close(appraise({ ...held, cessions: [half] }).lost, 0);
  close(appraise({ ...held, cessions: [cede("D0")] }).lost, .25);
  close(appraise(restored("D0")).lost, .25);
  close(appraise(restored()).lost, 0);
});

test("a counter preserves the payment and other transfers and never repeats a rejected package", () => {
  const { world, catalog, view } = situation(5, 3);
  const bid = { ...restored("D0", "D1", "D2"),
    reparations: { payer: "D", receiver: "A", share: .01, years: 5 } };
  const open = { id: "offer", warId: war.id, from: "A", to: "D", terms: bid, round: 2, status: "open", source: "player" };
  world.peaceOffers = [open];
  const options = peaceAlternatives(view, open, [], "D", "A");
  assert.equal(options.length, 1);
  const read = readPeaceVerdict("counter " + options[0].record, { from: "D", to: "A" });
  assert.deepEqual(read.terms.reparations, bid.reparations);
  assert.equal(read.terms.cessions.length, 2);
  assert.ok(view.suits(read.terms));
  const result = termsImpacts(world, read.terms, { from: "D", to: "A", regions: catalog });
  assert.equal(result.missed.length, 0);
  assert.equal(peaceAlternatives(view, open, [read], "D", "A").some(c => c.record === options[0].record), false);
  assert.deepEqual(peaceAlternatives(view, { ...open, terms: { ...bid, conditions: ["Bilateral talks"] } }, [], "D", "A"), []);
  const talk = preparePeaceTalk({ world, speaker: "D", player: "A", date, catalog, form: "decision" });
  assert.match(talk.brief, /would give up 60% of your own regions/u);
  assert.ok(talk.turn.includes(options[0].record));
});

test("the 2016 ledger prices home industries including plants built during play", () => {
  const world = JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url)));
  const stock = { ...war, sideA: ["Portugal"], sideB: ["Spain"] };
  const regions = Object.entries(world.regionOwnershipOverrides).map(([id, owner]) => ({ id, name: id, owner, country: owner }));
  const book = factoryRegions(world);
  const areas = [...book.areas.values()].filter(row => row.title === "Spain").sort((a, b) => plantProduct(b) - plantProduct(a));
  const costly = areas[0].id, small = areas.at(-1).id;
  const price = (id, w = world) => peaceContext(w, { catalog: regions }).appraise(stock, "Spain", "Portugal")({
    territory: "restored", cessions: [{ region: id, to: "Portugal" }] });
  const a = price(costly), b = price(small);
  close(a.lost, b.lost);
  assert.ok(a.value < b.value && a.outputLost > b.outputLost);
  const built = { ...world, modernDayTrade: { industry: { Spain: {
    civil: 6, locations: { [small]: { civil: 6 } },
  } } } };
  assert.ok(price(small, built).outputLost > b.outputLost);
  const next = { ...world, regionOwnershipOverrides: { ...world.regionOwnershipOverrides, [costly]: "Portugal" },
    regionSovereigntyOverrides: { ...world.regionSovereigntyOverrides, [costly]: "Spain" } };
  const check = peaceStakes(next, stock, regions, "Spain", "Portugal");
  close(check(held).value, a.value);
  close(check(held).outputLost, a.outputLost);
});

test("for equal concessions, prefer land the recipient already holds in either order", () => {
  const { view } = situation(5, 2);
  const demands = ["D0", "D1", "D2", "D3"];
  const count = { payer: "D", receiver: "A", years: 5, share: .01 };
  const propose = (names, prior = []) => {
    const terms = { ...restored(...names), reparations: count };
    const [option] = peaceAlternatives(view, { from: "A", to: "D", terms }, prior, "D", "A");
    return option;
  };
  const first = propose(demands);
  assert.equal(first.terms.cessions.length, 1);
  assert.ok(["D0", "D1"].includes(first.terms.cessions[0].region));
  assert.deepEqual(propose([...demands].reverse()).terms, first.terms);
  const other = propose(demands, [first]);
  assert.equal(other.terms.cessions.length, 1);
  assert.notDeepEqual(other.terms.cessions, first.terms.cessions);
  assert.ok(["D0", "D1"].includes(other.terms.cessions[0].region));
  assert.deepEqual(other.terms.reparations, count);
});

test("a refusal can keep the payment and reciprocal return without repeating a rejected region", () => {
  const { view } = situation(5, 1);
  const incoming = { ...restored("D0", "D2"), cessions: [cede("D2"), { region: "A0", to: "D" }, cede("D0")],
    reparations: { payer: "D", receiver: "A", share: .01, years: 5 } };
  const open = { from: "A", to: "D", terms: incoming };
  const options = peaceAlternatives(view, open, [], "D", "A");
  assert.equal(options.length, 1);
  assert.deepEqual(options[0].terms.reparations, incoming.reparations);
  assert.ok(options[0].terms.cessions.some(c => c.to === "D" && c.region === "A0"));
  assert.ok(!options[0].terms.cessions.some(c => c.region === "D2"));
  assert.ok(view.suits(options[0].terms));
});

test("the political reply separates land recovered today from land ceded under the offer", () => {
  const { world, catalog } = situation(5, 2);
  const active = (...names) => {
    world.peaceOffers = [{ id: "p", warId: war.id, from: "A", to: "D", terms: restored(...names),
      round: 1, status: "open", source: "player" }];
    return preparePeaceTalk({ world, speaker: "D", player: "A", date, catalog });
  };
  assert.match(active("D0").turn, /recover some of your home territory/);
  assert.match(active("D0", "D1").brief, /unchanged from today/);
  const proposal = active("D0", "D1", "D2", "D3");
  assert.match(proposal.brief, /lose more of your home territory/);
  assert.match(proposal.turn, /counter is signed instead: You recover/);
  assert.doesNotMatch(proposal.brief, /Consider a concrete counteroffer with the old borders/);
});

test("a reply cannot demand a named region for us while assigning it to the other side", async () => {
  const { parseDiplomaticEnvelope } = await import("../../runtime/diplomaticEnvelope.js");
  const { reviewSettlement } = await import("../../runtime/peaceReplyNames.js");
  const { answerPeaceProposal } = await import("./warAndPeace.js");
  const { peaceEnvelope } = await import("./peaceDecision.js");
  const { world, catalog } = situation(5, 2);
  const names = ["Лесной", "Портовый", "Восточный", "Приозёрный"];
  names.forEach((name, i) => { catalog.find(r => r.id === "D-" + i).name = name; });
  const put = restored(...names);
  world.peaceOffers = [{ id: "p", warId: war.id, from: "A", to: "D", terms: put,
    round: 1, status: "open", source: "player" }];
  const id = { speakingAs: "D", playerCountry: "A", formalPeace: true, peaceSession: war.id, peaceBid: put };
  const counterTerms = "restored; cede~Лесной~A; cede~Восточный~A; cede~Приозёрный~A; pay~D~1~5";
  const reply = "Если сосед хочет сохранить контроль над Портовым, пусть отдаст нам Лесной, Восточный и Приозёрный.";
  for (const raw of ["PEACE:counter " + counterTerms + "\n" + reply + "\nDIPLOMATIC_MEMORY:mistaken",
    peaceEnvelope({ toolInput: { decision: "counter", counterTerms, reply, memorySummary: "mistaken" } })]) {
    const parsed = reviewSettlement(parseDiplomaticEnvelope(raw, id), { text: raw }, id);
    assert.equal(parsed.peace, "");
    assert.equal(parsed.memorySummary, "");
    assert.equal(parsed.reply, reply);
  }
  for (const line of ["accept", "counter " + counterTerms]) {
    const verdict = readPeaceVerdict(line, { from: "D", to: "A" });
    const answer = answerPeaceProposal(world, { date, round: 2, from: "D", to: "A", verdict, reply, regions: catalog });
    assert.equal(answer.reason, "conflicting terms");
    assert.equal(answer.world, world);
    assert.equal(world.peaceOffers[0].status, "open");
    assert.equal(world.wars[0].status, "active");
  }
});

test("a reciprocal trade, earlier demands and similar names do not reverse explicit concessions", async () => {
  const { conflictsWithTerms } = await import("../../runtime/peaceReservations.js");
  const terms = { territory: "restored", cessions: [cede("Hill"), { region: "Hill Town", to: "D" }] };
  for (const sentence of ["We keep Hill Town and give you Hill.", "We will cede Hill, but we retain Hill Town.",
    "We will not cede Hill Town.", "We previously wanted Hill.", "We keep Hill View.",
    "Если вы сохраняете за собой Hill Town, о чём тогда вести речь?", "Мы оставляем себе Hill Town, уступаем вам Hill.", "Мы не требуем вернуть нам Hill."]) {
    assert.equal(conflictsWithTerms(terms, "D", sentence), false, sentence);
  }
  for (const sentence of ["We keep Hill.", "We will cede Hill Town.", "We keep Hill Town and Hill.",
    "Верните нам Hill.", "Оставляем за собой Hill.", "Мы оставляем за собой только Hill.",
    "Вернёмся к довоенным границам, но оставим за нами Hill.", "Мы сохраняем контроль над Hill.", "Мы уступаем вам Hill Town.",
    "我们保留Hill。", "我们割让Hill Town。", "Wir behalten Hill.", "Nous gardons Hill.", "Vi beholder Hill.", "Conservamos Hill."]) {
    assert.equal(conflictsWithTerms(terms, "D", sentence), true, sentence);
  }
});

test("the diplomatic check recognises translated region names and exact IDs", async () => {
  const { conflictsWithTerms } = await import("../../runtime/peaceReservations.js");
  const { loadRegionLabels } = await import("../../runtime/regionLabels.js");
  const { default: regions } = await import("../../runtime/generated/regionIndex.js");
  const catalog = regions.filter(([id]) => id === "BLR.7_1" || id === "BLR.5_1").map(([id, name]) => ({ id, name }));
  const terms = restored("BLR.7_1");
  await loadRegionLabels("ru");
  assert.equal(conflictsWithTerms(terms, "D", "Мы оставляем за собой Минск.", null, catalog, "ru"), true);
  assert.equal(conflictsWithTerms(terms, "D", "Мы оставляем за собой Минскую область.", null, catalog, "ru"), false);
  assert.equal(conflictsWithTerms(terms, "D", "We keep Minsk.", null, catalog, "en"), true);
  assert.equal(conflictsWithTerms(terms, "D", "We keep Minsk Region.", null, catalog, "en"), false);
});

test("reparations must agree with the letter, including the direction of payment", async () => {
  const { conflictsWithTerms } = await import("../../runtime/peaceReservations.js");
  const terms = { ...restored("D0"), reparations: { payer: "D", receiver: "A", years: 5, share: .01 } };
  const lower = { ...terms, reparations: { ...terms.reparations, share: .005, years: 3 } };
  for (const sentence of [
    "Считаем выплату 1% ВВП слишком обременительной. Готовы ограничить её до 0,5% в течение тех же пяти лет.",
    "Мы согласны на 0,5% ВВП.", "We accept 0.5% of GDP.", "Мы выплатим вам 1% ВВП в год в течение 3 лет.", "Вы выплатите нам репарации.",
    "We will pay reparations of 2% of GDP for 5 years.", "You will pay us reparations.",
    "We will receive reparations.", "Our counteroffer requires no reparations.", "Предлагаем мир без репараций.",
    "Nos réparations seront de 0,5 % du PIB.", "Reparationen von 2 % des BIP.", "Reparaciones del 2 % del PIB.",
    "Krigserstatning på 2 % af BNP.", "我们支付赔款，按国内生产总值的2%。", "سندفع تعويضات بنسبة ٢٪.",
  ]) assert.equal(conflictsWithTerms(terms, "D", sentence), true, sentence);
  for (const sentence of ["We will pay you 1% of GDP for 5 years.", "You will receive reparations.",
    "Our output has fallen 30%. We will pay reparations of 1% for 5 years.",
    "We cannot afford another 3 years of fighting. This settlement is affordable.",
    "Потеря 50% территории за 2 года войны не оставляет выбора. Мы согласны выплатить 1% ВВП на 5 лет.",
    "Выплатим вам репарации. Промышленное производство упало на 40%.", "Мы выплатим вам 1,00% ВВП ежегодно."]) {
    assert.equal(conflictsWithTerms(terms, "D", sentence), false, sentence);
  }
  for (const sentence of ["Вместо 1% предлагаем выплатить 0,5% ВВП. Срок выплаты сокращаем с 5 до 3 лет.",
    "We propose to reduce reparations from 1% for 5 years to 0.5% for 3 years."]) {
    assert.equal(conflictsWithTerms(lower, "D", sentence, terms), false, sentence);
    assert.equal(conflictsWithTerms(terms, "D", sentence, lower), true, sentence);
  }
  assert.equal(conflictsWithTerms(restored("D0"), "D", "We will pay you reparations of 1% of GDP."), true);
  assert.equal(conflictsWithTerms(restored("D0"), "D", "We propose peace without reparations.", terms), false);
});

test("the border rule runs before named exchanges at offer, reply and signature on a custom map", async () => {
  const { answerPeaceProposal, playerDiplomacy } = await import("./warAndPeace.js");
  const { world, catalog } = situation(4, 1);
  const end = { regions: catalog, players: ["A"], date, round: 3 };
  const propose = (map, terms) => playerDiplomacy(map, { ...end, terms, country: "A", ref: "ad", op: "propose" });
  const reply = (map, terms) => answerPeaceProposal(map, { ...end, from: "D", to: "A",
    verdict: terms ? { verdict: "counter", terms } : { verdict: "accept" } });
  for (const [territory, to, wrong] of [["as held", "D", "A"], ["restored", "A", "D"]]) {
    const terms = { territory, cessions: [{ region: "D0", to }] };
    const repeated = { territory, cessions: [{ region: "D0", to: wrong }] };
    const response = reply(world, terms);
    assert.equal(response.outcome, "offered", response.reason);
    const signed = playerDiplomacy(response.world, { ...end, op: "accept", ref: response.world.peaceOffers[0].id, country: "A" });
    assert.ok(signed.accepted);
    assert.equal(signed.world.regionOwnershipOverrides["D-0"], to);
    assert.deepEqual(signed.world.peaceTreaties[0].terms.cessions, terms.cessions);
    assert.equal(signed.world.peaceTreaties[0].terms.conditions, undefined);
    const put = propose(world, terms);
    assert.equal(put.error, "");
    assert.equal(reply(put.world).world.regionOwnershipOverrides["D-0"], to);
    assert.equal(reply(world, repeated).reason, "unknown cession");
    assert.equal(propose(world, repeated).error, "unknown-region");
    const double = { territory, cessions: [...terms.cessions, { region: "D-0", to }] };
    assert.equal(reply(world, double).world, world);
    assert.equal(propose(world, double).world, world);
  }
  const offer = propose(world, { ...held, cessions: [half], reparations: { payer: "D", receiver: "A", years: 5, share: .01 } });
  const changed = { ...offer.world, regionSovereigntyOverrides: {},
    regionOwnershipOverrides: { ...world.regionOwnershipOverrides, "D-0": "D" } };
  assert.equal(reply(changed).world, changed, "an old occupation cannot become a written condition while the money changes hands");
  assert.equal(changed.peaceOffers[0].status, "open");
  assert.equal(reply(changed).reason, "unknown-region");
  const { peaceProjection } = await import("./warAndPeace.js");
  const projection = peaceProjection(changed, war, { ...end, ...changed.peaceOffers[0], details: true });
  assert.equal(projection.error, "unknown-region");
  assert.deepEqual(projection.retained, { id: "D-0", name: "D0", to: "D" });
  const unrelated = peaceProjection(changed, war, { ...end, from: "D", to: "A", terms: restored("Missing"), details: true });
  assert.equal(unrelated.retained, undefined);
  const incoming = reply(world, { ...held, cessions: [half] }).world.peaceOffers;
  const stale = { ...changed, peaceOffers: incoming };
  const react = op => playerDiplomacy(stale, { ...end, country: "A", ref: incoming[0].id, op });
  assert.equal(react("accept").error, "unknown-region");
  assert.equal(react("accept").world, stale);
  assert.equal(react("decline").world.peaceOffers[0].status, "declined");
});

test("a reciprocal counter's letter and payment are printed from the same record as the card", async () => {
  const { parseDiplomaticEnvelope } = await import("../../runtime/diplomaticEnvelope.js");
  const { reviewSettlement } = await import("../../runtime/peaceReplyNames.js");
  const { peaceWording } = await import("../GameUI/peaceDraft.js");
  const id = { speakingAs: "A", playerCountry: "D", formalPeace: true, peaceSession: war.id, peaceBid: restored("D0") };
  const counter = (record, text) => {
    const raw = "PEACE:counter restored; " + record + "\n" + text + "\nDIPLOMATIC_MEMORY:second account";
    return reviewSettlement(parseDiplomaticEnvelope(raw, id), { text: raw }, id, peaceWording);
  };
  const exchange = counter("cede~Vale~A; cede~Port~D; pay~A~1~5", "We propose giving you Vale and Port.");
  assert.match(exchange.reply, /Vale passes to A; Port passes to D/);
  assert.match(exchange.reply, /A pays D reparations of 1% .* 5 years/);
  assert.doesNotMatch(exchange.reply, /Vale and Port/);
  assert.equal(exchange.memorySummary, "");
  const terms = readPeaceVerdict(exchange.peace, { from: "A", to: "D" }).terms;
  assert.equal(terms.cessions.length, 2);
  assert.equal(terms.reparations.payer, "A");
  const reason = "This compromise will spare our people another winter of fighting.";
  assert.equal(counter("cede~Port~D", reason).reply, reason);
  assert.equal(counter("cede~Port~D", "We keep Port.").peace, "");
  assert.equal(counter("cede~Port~D; pay~A~1~5", "We will pay you 2% for 5 years.").peace, "");
});
