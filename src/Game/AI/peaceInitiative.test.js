/*! Open Historia — peace on the government's own initiative. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { termsOfLetter } from "../../runtime/peaceTerms.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { peaceOffersForThread, placePeaceOffers } from "../GameUI/peacePlacement.js";
import { foldGeneratedChatsIntoStorage } from "./chatFold.js";
import { foldJumpTool, GAMEPLAY_TOOLS, normalizeGameplayPayload, validateGameplayPayload } from "./gameplaySchemas.js";
import { mergeSegmentPayloads } from "./jumpSegments.js";
import { initiativeOutreach, peaceCandidate, peaceDirective, peaceLetterAllowed, withPeaceBid } from "./peaceInitiative.js";
import { sharedLetterOf } from "./sharedLetters.js";
import { offerPeace, playerDiplomacy } from "./warAndPeace.js";

const war = { id: "ab", sideA: ["Aland"], sideB: ["Borduria"], status: "active" };
const catalog = ["Aland", "Borduria"].flatMap(country =>
  Array.from({ length: 10 }, (_, i) => ({ id: country[0] + i, country })));
const territory = (prefix, n, country) => Object.fromEntries(Array.from({ length: n }, (_, i) => [prefix + i, country]));
const world = (lost = 4, extra = {}) => ({
  wars: [war],
  regionOwnershipOverrides: territory("B", lost, "Aland"),
  regionSovereigntyOverrides: territory("B", lost, "Borduria"),
  ...extra,
});
const choice = (state = world(), options = {}) => peaceCandidate({ world: state, players: ["Aland"], round: 8, catalog, ...options });
const previous = (over = {}) => ({ id: "p", warId: "ab", from: "Borduria", to: "Aland", status: "open", round: 3, ...over });
const translate = (key, vars) => key.replace("{{terms}}", vars?.terms);
const terms = { territory: "as held" };

test("a losing government gets a decision without needing a player message", () => {
  const who = choice();
  assert.equal(who.from, "Borduria");
  assert.equal(who.to, "Aland");
  assert.equal(who.lost, 0.4);
  assert.match(peaceDirective(who), /Approach Aland first/);
  assert.equal(peaceDirective(null), "");
  assert.equal(choice(world(1)), null);
  assert.equal(choice(world(4), { catalog: [] }), null);
  assert.equal(choice(world(4), { players: ["Borduria"] }), null);
  assert.equal(choice(world(0, { warWeariness: [{ country: "Borduria", value: 100 }] })), null);
  assert.ok(choice(world(1, { warWeariness: [{ country: "Borduria", value: 65 }] })));
  assert.ok(choice(world(1, { warResources: [{ country: "Borduria", value: 20 }] })));
});

test("split control and this jump's forecast count once without changing the map", () => {
  const state = world(1);
  const untouched = structuredClone(state);
  const forecast = {
    flips: [{ kind: "control", regionId: "B1", to: "Aland" }, { kind: "control", regionId: "B1", to: "Aland" }],
    forces: { bases: { B2: "Borduria" }, shares: { B2: { Borduria: 0.5, Aland: 0.5 } } },
  };
  assert.equal(choice(state), null);
  assert.equal(choice(state, { forecast }).lost, 0.25);
  assert.deepEqual(state, untouched);
});

test("gains across the front offset losses, and simultaneous wars keep the same denominator", () => {
  const state = world(4);
  Object.assign(state.regionOwnershipOverrides, territory("A", 4, "Borduria"));
  Object.assign(state.regionSovereigntyOverrides, territory("A", 4, "Aland"));
  assert.equal(choice(state), null);
  const second = world(4);
  second.wars.push({ id: "bc", sideA: ["Borduria"], sideB: ["Cisland"] });
  second.regionOwnershipOverrides.B6 = "Cisland";
  second.regionSovereigntyOverrides.B6 = "Borduria";
  assert.equal(choice(second).lost, 0.4);
});

test("never speaks for a human side, a ceasefire or a peace already reached", () => {
  for (const status of ["ceasefire", "ended"]) assert.equal(choice(world(6, { wars: [{ ...war, status }] })), null);
  for (const players of [[], ["Aland", "Borduria"], ["Cisland"]]) assert.equal(choice(world(), { players }), null);
  const shared = world(6, { wars: [{ ...war, sideB: ["Borduria", "Cisland"] }] });
  assert.equal(choice(shared, { players: ["Aland", "Cisland"] }), null);
  assert.equal(peaceLetterAllowed({ wars: [] }, "Borduria", "Aland", 8), false);
});

test("pending terms in either direction and earlier segments prevent duplicate contact", () => {
  for (const offer of [previous(), previous({ from: "Aland", to: "Borduria" })]) {
    const state = world(5, { peaceOffers: [offer] });
    assert.equal(choice(state), null);
    assert.equal(peaceLetterAllowed(state, "Borduria", "Aland", 8), false);
  }
  assert.equal(choice(world(), { earlier: [{ diplomaticOutreach: [{ speaker: "Borduria", peaceOffer: terms }] }] }), null);
});

test("a player declining a letter gets three clear turns; the other government's own refusal does not block a new initiative", () => {
  for (const status of ["declined", "lapsed"]) {
    const state = world(4, { peaceOffers: [previous({ status, answeredRound: 5 })] });
    assert.equal(choice(state), null);
    assert.ok(choice(state, { round: 9 }));
  }
  assert.ok(choice(world(4, { peaceOffers: [previous({ from: "Aland", to: "Borduria", status: "declined", answeredRound: 7 })] })));
});

test("only an explicit decision makes a new proposal; an authored letter and its own terms take precedence", () => {
  for (const peaceBid of [undefined, "", "fight on", "letter", "unknown"]) {
    assert.deepEqual(initiativeOutreach({ peaceBid }, choice(), translate), []);
  }
  assert.deepEqual(initiativeOutreach({ peaceBid: "restored" }, null, translate), []);
  const custom = [{ speaker: "Borduria", openingMessage: "Our terms.", peaceOffer: { ...terms, reparationsPercent: 1 } }];
  assert.deepEqual(initiativeOutreach({ diplomaticOutreach: custom, peaceBid: "restored" }, choice(), translate), custom);
  const [offer] = initiativeOutreach({ peaceBid: "restored" }, choice(), translate);
  assert.equal(offer.peaceOffer.territory, "restored");
  assert.match(offer.openingMessage, /every region goes back/);
});

test("manual and automatic jumps ask for the decision only when due, including folded turns", () => {
  for (const task of ["jumpForward", "autoJumpForward"]) {
    const base = GAMEPLAY_TOOLS[task];
    const tool = foldJumpTool(withPeaceBid(base), { board: true, history: true });
    assert.ok(tool.schema.required.includes("peaceBid"));
    assert.deepEqual(tool.schema.properties.peaceBid.enum, ["as held", "restored", "letter", "fight on"]);
    assert.equal(base.schema.properties.peaceBid, undefined);
    const answer = { events: [], stopDate: "1916-01-03", summary: "Negotiations", peaceBid: "as held" };
    const normalized = normalizeGameplayPayload(task, answer);
    assert.equal(validateGameplayPayload(task, normalized).valid, true);
    assert.equal(normalized.peaceBid, answer.peaceBid);
  }
  const code = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(code, /candidateForPeace = isFinalSegment && !context.amend/);
  assert.match(code, /peaceDirective\(candidateForPeace\)/);
  assert.match(code, /payload.diplomaticOutreach = initiativeOutreach\(payload, candidateForPeace, uiString\)/);
});

test("a direct offer reaches only its recipient's chat and stays answerable when reloaded", () => {
  const state = world();
  const diplomaticOutreach = initiativeOutreach({ peaceBid: "as held" }, choice(state), translate);
  const [letter] = mergeSegmentPayloads([{ diplomaticOutreach }]).diplomaticOutreach;
  const players = ["Cisland", "Aland"];
  const routed = sharedLetterOf(letter, { people: players, host: players[0] });
  assert.equal(routed.owner, "Aland");
  const messageId = "msg-peace-8-borduria-aland";
  const made = offerPeace(state, { from: letter.speaker, to: routed.to, terms: termsOfLetter(letter.peaceOffer), players, round: 8, messageId });
  const reloaded = normalizeWorldState(JSON.parse(JSON.stringify(made.world)));
  const thread = { id: "direct", player: routed.owner, status: "open", countries: [{ name: "Borduria" }] };
  const msg = { role: "leader", speaker: letter.speaker, text: letter.openingMessage, id: messageId };
  const prior = { ...thread, messages: [{ ...msg, id: "msg-peace-1-borduria" }] };
  const sent = { ...thread, id: "new", messages: [msg] };
  const chats = foldGeneratedChatsIntoStorage([prior], [sent, sent]);
  assert.equal(chats.length, 1);
  assert.deepEqual(chats[0].messages.map(m => m.id), ["msg-peace-1-borduria", messageId]);
  const shown = peaceOffersForThread({ offers: reloaded.peaceOffers, player: "Aland", chatId: "direct", messageIds: [messageId], counterpart: letter.speaker });
  assert.equal(placePeaceOffers({ offers: shown, drawnIds: [messageId] }).byMessage.get(messageId)[0].id, made.offer.id);
  const answer = op => playerDiplomacy(reloaded, { op, ref: made.offer.id, country: "Aland", players, round: 8 });
  assert.equal(answer("decline").world.wars[0].status, "active");
  assert.equal(answer("accept").world.wars[0].status, "ended");
  assert.equal(reloaded.peaceOffers[0].status, "open");
});
