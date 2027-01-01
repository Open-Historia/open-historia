// The advisor carrying out what the player told it to do (advisorCarryOut.js):
// the block's contract, how an entry is read, and that each kind reaches the
// door the player would have used, in the panel that wires them (advisor.jsx).
// Run: node --test src/Game/AI/advisorCarryOut.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CARRY_OUT_FENCE,
  CARRY_OUT_KINDS,
  CARRY_OUT_MAX_ENTRIES,
  buildAdvisorCarryOutDirective,
  carryOutAdvisorDeeds,
  readCarryOutBlock,
} from "./advisorCarryOut.js";
import { advisorDelivery } from "../GameUI/advisorDelivery.js";
import { clockPatch, dayPlan } from "../../runtime/continuousDay.js";
import { parseAdvisorReply } from "../GameUI/advisorReply.js";
import { redactHistoricalAdvisorActionBlocks } from "./advisorActionHistory.js";
import { advisorDeedsOfAnswer, withAdvisorAutopilot, withAdvisorAutopilotKind } from "./advisorAutopilot.js";
import { advisorCanMakeStatements, advisorPublicStatementDoor, makeAdvisorPublicStatementDoor } from "./advisorPublicStatement.js";
import { chatParticipantKey, foldGeneratedChatsIntoStorage, isLifecycleNegotiationChat } from "./chatFold.js";
import { assertCampaignUnchanged } from "../../runtime/campaignGuard.js";
import { nextChatActivityOrdinal, promoteChatActivity } from "../../runtime/chatInboxOrder.js";
import { eventsFromLegacyChat } from "../../runtime/chatThreads.js";
import { normalizeChatEntry, normalizeChats, normalizeGameData } from "../../runtime/gameState.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { TURN_RUNNING_NOTE } from "./simulationStatus.js";
import { hasActorControl, playerChatsFor, playerWriteOptions } from "../../runtime/playerControlActions.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { replaceActorRecords } from "../../runtime/playerControlTransition.js";
import { hasChatDiplomaticAuthority } from "../../runtime/groupParties.js";
import { checkedPeaceTerms, peaceTable } from "./advisorPeace.js";
import { playerDiplomacy } from "./warAndPeace.js";

const advisorSource = readFileSync(new URL("../GameUI/advisor.jsx", import.meta.url), "utf8");
const mainSource = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
const gameplaySource = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");

test("the contract names the block, every kind, the player and the terms form, and keeps proposals for what is only recommended", () => {
  const text = buildAdvisorCarryOutDirective({ player: "Syldavia", statements: true, deals: true, termsForm: "in the game's form" });
  assert.match(text, /^\[Carrying Out the Player's Tasks\]/);
  assert.match(text, new RegExp("```" + CARRY_OUT_FENCE));
  for (const kind of CARRY_OUT_KINDS) assert.match(text, new RegExp(`"kind":"${kind}"`), kind);
  // A public statement is its own feature, never a Rostra post.
  assert.doesNotMatch(text, /Rostra/);
  assert.match(text, /It is Syldavia's letter, in Syldavia's own voice/);
  assert.match(text, /the terms in the game's form/);
  assert.match(text, /The ```actions block is only for what you recommend without being told to/);
  assert.match(text, /ask one short question and carry nothing out/);
  // A statement is one the reply drafted in the feature's own block, by its place.
  assert.match(text, /draft it in your publicstatement block as \[Official public communications\] says/);
  assert.match(text, /\{"kind":"statement","draft":<its place in that block, from 1>\}/);
  // A deal is the advisor's words; the leader writes the treaty.
  assert.match(text, /\{"kind":"deal","to":\["<its exact name>"\],"text":"<the deal in Syldavia's words/);
  // Where neither door is open (the default), neither is offered.
  const quiet = buildAdvisorCarryOutDirective({ player: "Syldavia" });
  assert.doesNotMatch(quiet, /"kind":"statement"/);
  assert.doesNotMatch(quiet, /"kind":"deal"/);
});

test("the advisor is given the contract one-to-one only, with the Actions section told not to contradict it", () => {
  assert.match(mainSource, /discussionOnly \|\| meetingMode \? "" : buildAdvisorCarryOutDirective\(\{/);
  assert.match(mainSource, /buildAdvisorActionsDirective\(variables\.plannedActionsWithIds, \{ carryOut: !meetingMode \}\)/);
  assert.match(mainSource, /termsForm: TERMS_FORM/);
  // Statements are offered through their own feature's door, where that
  // feature lets the advisor draft one; deals where the chat proposes them.
  assert.match(mainSource, /statements: advisorHandles\(gameData, "statements"\) && advisorCanMakeStatements\(\)\s*&& permitsPublicDraft\(recipient\?\.id \|\| CHIEF_ADVISOR_THREAD, recipient, \{ discussionOnly, meetingMode, sharedGame: isSharedMultiplayerSession\(\) \}\),/);
  assert.match(mainSource, /deals: !isSharedMultiplayerSession\(\),/);
  assert.equal(advisorCanMakeStatements(), true);
  assert.equal(typeof advisorPublicStatementDoor, "function");
  // And the reply is read by the same rules.
  assert.match(advisorSource, /statements: advisorCanMakeStatements\(\) && permitsPublicDraft\(threadId, recipient, \{ sharedGame: inSharedGame\(\) \}\),/);
  assert.match(advisorSource, /drafts: Array\.isArray\(carryOutDrafts\) \? carryOutDrafts\.length : 0,/);
  assert.match(advisorSource, /deals: !inSharedGame\(\),/);
});

test("each entry is read by its shape: orders as Action ops, the rest as deeds, and what cannot be done is said", () => {
  const { orders, deeds, problems } = readCarryOutBlock([
    { kind: "order", title: "Mobilise the reserves", text: "Call up the second class." },
    { kind: "Order", id: "action-7", text: "Only the first class." },
    { kind: "order", id: "action-8", remove: true },
    { kind: "letter", to: ["France", "Spain", "france"], text: "Talks in Geneva." },
    { kind: "letter", to: "Belgium", text: "A single name is a list of one." },
    { kind: "peace", to: ["Borduria"], terms: "as held; pay~Borduria~2~5", text: "We propose peace." },
    { kind: "statement", draft: 2 },
    { kind: "Deal", to: ["Free Danube League"], text: "A grain corridor for two years; we pay its upkeep." },
    { kind: "peace", to: ["Borduria", "Ruritania"], terms: "restored" },
    { kind: "letter", to: [], text: "To nobody." },
    { kind: "letter", to: ["France"], text: "   " },
    { kind: "decree", text: "Not a kind." },
    { kind: "order", remove: true },
    "not an object",
  ], { statements: true, drafts: 2, deals: true });
  assert.deepEqual(orders, [
    { title: "Mobilise the reserves", text: "Call up the second class.", kind: "action" },
    { id: "action-7", text: "Only the first class." },
    { id: "action-8", remove: true },
  ]);
  assert.deepEqual(deeds, [
    { kind: "letter", to: ["France", "Spain"], text: "Talks in Geneva.", terms: "" },
    { kind: "letter", to: ["Belgium"], text: "A single name is a list of one.", terms: "" },
    { kind: "peace", to: ["Borduria"], text: "We propose peace.", terms: "as held; pay~Borduria~2~5" },
    { kind: "statement", to: [], text: "", terms: "", draft: 1 },
    { kind: "deal", to: ["Free Danube League"], text: "A grain corridor for two years; we pay its upkeep.", terms: "" },
  ]);
  assert.equal(problems.length, 6);
  assert.match(problems[0], /Carry-out entry 9 put peace to more than one government/);
  assert.match(problems[1], /entry 10 named no government/);
  assert.match(problems[2], /entry 11 was a letter with nothing in it/);
  assert.match(problems[3], /entry 12 was not one of the kinds/);
  assert.match(problems[4], /entry 13 removed an order without naming which/);
  assert.match(problems[5], /entry 14 was not an object/);
  // A statement names a draft the reply made; a deal goes to one partner.
  const wrong = readCarryOutBlock([
    { kind: "statement", draft: 3 },
    { kind: "statement", text: "Words, not a draft." },
    { kind: "deal", to: ["France", "Spain"], text: "Two at once." },
    { kind: "deal", to: ["France"], text: " " },
  ], { statements: true, drafts: 2, deals: true });
  assert.deepEqual(wrong.deeds, []);
  assert.match(wrong.problems[0], /entry 1 named no statement drafted in the reply/);
  assert.match(wrong.problems[1], /entry 2 named no statement drafted in the reply/);
  assert.match(wrong.problems[2], /entry 3 put a deal to more than one/);
  assert.match(wrong.problems[3], /entry 4 was a deal with nothing in it/);
  // One deal a reply: each is a request of its leader's, and a reply that put one to every power would spend one each.
  const many = readCarryOutBlock([
    { kind: "deal", to: ["France"], text: "A loan." },
    { kind: "deal", to: ["Spain"], text: "A port." },
    { kind: "letter", to: ["Spain"], text: "Greetings." },
  ], { deals: true });
  assert.deepEqual(many.deeds.map((deed) => [deed.kind, deed.to[0]]), [["deal", "France"], ["letter", "Spain"]]);
  assert.match(many.problems[0], /entry 2 was another deal: one reply puts one deal, so it waits for the next reply/);
  assert.match(buildAdvisorCarryOutDirective({ deals: true }), /one partner, and one deal in a reply: put the next in your next reply/);
});

test("a block that is no list, too long, or a statement in a game that cannot make one does nothing", () => {
  assert.deepEqual(readCarryOutBlock(null), { orders: [], deeds: [], problems: [] });
  assert.match(readCarryOutBlock({ kind: "letter" }).problems[0], /was not a list/);
  const many = Array.from({ length: CARRY_OUT_MAX_ENTRIES + 1 }, () => ({ kind: "statement", draft: 1 }));
  const tooMany = readCarryOutBlock(many, { statements: true, drafts: 1 });
  assert.equal(tooMany.deeds.length, 0);
  assert.match(tooMany.problems[0], /more than 16 entries/);
  const noStatements = readCarryOutBlock([{ kind: "statement", draft: 1 }], { drafts: 1 });
  assert.deepEqual(noStatements.deeds, []);
  assert.match(noStatements.problems[0], /a public statement, which cannot be made here/);
  const noDeals = readCarryOutBlock([{ kind: "deal", to: ["France"], text: "A trade pact." }]);
  assert.deepEqual(noDeals.deeds, []);
  assert.match(noDeals.problems[0], /a deal, which cannot be proposed here/);
});

test("the reply's block is taken out of what the player reads, and out of the advisor's replayed history", () => {
  const reply = "I have written to France.\n```carryout\n[{\"kind\":\"letter\",\"to\":[\"France\"],\"text\":\"Talks.\"}]\n```\n";
  const parsed = parseAdvisorReply(reply);
  assert.equal(parsed.text, "I have written to France.");
  assert.deepEqual(parsed.carryOut, [{ kind: "letter", to: ["France"], text: "Talks." }]);
  assert.deepEqual(parsed.carryOutProblems, []);
  const none = parseAdvisorReply("Nothing to do.");
  assert.equal(none.carryOut, null);
  const broken = parseAdvisorReply("Done.\n```carryout\n[{\"kind\":\"letter\",}\n```\n");
  assert.equal(broken.carryOut, null);
  assert.match(broken.carryOutProblems[0], /The carry-out block was invalid JSON/);
  assert.equal(broken.text, "Done.");
  // Streaming: an open block is hidden, not shown as JSON.
  assert.doesNotMatch(parseAdvisorReply("Writing.\n```carryout\n[{\"kind\":", { streaming: true }).text, /kind/);
  assert.equal(redactHistoricalAdvisorActionBlocks(reply).trim(), "I have written to France.");
});

test("each deed reaches its own door, in order; one refused costs only itself", async () => {
  const calls = [];
  const doors = {
    letter: async (deed) => { calls.push(["letter", deed.to, deed.text]); return { to: deed.to.map((name) => `${name}!`) }; },
    peace: async (deed) => { calls.push(["peace", deed.to, deed.terms, deed.text]); throw new Error("Borduria is not at war with you."); },
    deal: async (deed) => { calls.push(["deal", deed.to, deed.text]); return { to: ["Free Danube League"] }; },
    statement: async (deed, reply) => { calls.push(["statement", deed.draft, reply]); return { to: [] }; },
  };
  const receipts = await carryOutAdvisorDeeds([
    { kind: "letter", to: ["France"], text: "Talks." },
    { kind: "peace", to: ["Borduria"], terms: "restored", text: "" },
    { kind: "deal", to: ["free danube league"], text: "A grain corridor.", terms: "" },
    { kind: "statement", to: [], text: "", terms: "", draft: 0 },
  ], doors, { threadId: "chief", replyId: "advisor-reply-1" });
  assert.deepEqual(calls, [
    ["letter", ["France"], "Talks."],
    ["peace", ["Borduria"], "restored", ""],
    ["deal", ["free danube league"], "A grain corridor."],
    ["statement", 0, { threadId: "chief", replyId: "advisor-reply-1" }],
  ]);
  assert.deepEqual(receipts, [
    { kind: "letter", to: ["France!"], ok: true, error: "" },
    { kind: "peace", to: ["Borduria"], ok: false, error: "Borduria is not at war with you." },
    { kind: "deal", to: ["Free Danube League"], ok: true, error: "" },
    { kind: "statement", to: [], ok: true, error: "" },
  ]);
  const missing = await carryOutAdvisorDeeds([{ kind: "letter", to: ["France"], text: "x" }], {});
  assert.equal(missing[0].ok, false);
});

test("the panel sends each kind through the door the player would have used", () => {
  const doors = advisorSource.slice(advisorSource.indexOf("const carryOutDoors = {"), advisorSource.indexOf("const carryOutReply = async"));
  assert.ok(doors.length > 100);
  // Ordinary letters ask for a reply. Peace has its own procedure.
  assert.match(doors, /letter: \(\{ to, text, own, guard, recovery \}\) => postAdvisorLetter\(\{ countryNames: to, text, byAdvisor: own !== true, guard, recovery \}\)/);
  // Peace: the war between the two, the game's terms form read, a letter, and
  // the chat's own peace door.
  assert.match(doors, /warBetween\(/);
  assert.match(doors, /checkedPeaceTerms\(deed, world, player\)/);
  assert.match(doors, /const letter = await postAdvisorLetter\(\{\s*countryNames: to, guard,\s*requestReply: false,/);
  assert.match(doors, /sendPeaceAnswer\(table\.offerId \? "counter" : "propose", table\.offerId \|\| war\.id, settled,\s*\{ to: to\[0\], chatId: letter\.chatId, messageId: letter\.messageId \}\)/);
  // A statement only through the public statements feature's own door, and
  // never as a Rostra post.
  assert.match(doors, /\.\.\.\(advisorCanMakeStatements\(\) \? \{ statement: advisorPublicStatementDoor \} : \{\}\)/);
  assert.doesNotMatch(advisorSource, /withPlayerPost/);
  // A deal: the chat's Propose deal door, to the one named, outside a shared game.
  assert.match(doors, /\.\.\.\(inSharedGame\(\) \? \{\} : \{ deal: \(\{ to, text \}\) => proposeAdvisorDeal\(\{ name: to\[0\], text \}\) \}\)/);
  // Orders: the Proceed button's own approval, marked as the advisor's.
  const reply = advisorSource.slice(advisorSource.indexOf("const carryOutReply = async"), advisorSource.indexOf("const askAdvisor = async"));
  assert.match(reply, /const carryOutReply = async \(\{ threadId, replyId, proposals, deeds, round, leftCampaign, byAdvisor = true \}\)/);
  assert.match(reply, /await approveAdvisorAction\(\{[\s\S]*?byAdvisor,/);
  assert.match(reply, /carryOutAdvisorDeeds\(deeds, guardedDoors, \{ threadId, replyId \}\)/);
  // The orders join the proposals after the actions block's own, marked.
  assert.match(advisorSource, /const reviewedOps = actionsProposal === null && !handed\.orders\.length \? null : \[\.\.\.proposedOps, \.\.\.handed\.orders\];/);
  assert.match(advisorSource, />= proposedOps\.length \? \{ \.\.\.proposal, byAdvisor: true \} : proposal/);
});

// Exercise the real gameplay entry point with an in-memory chat store. The
// rest of gameplay.js imports the browser and the model transports.
const letterStore = ({ chats = [], shared = false, switched = false, changeCampaign = false, live = null } = {}) => {
  const game = live || { country: "France", round: 2, gameDate: "2016-03-01",
    ...(switched ? { playerControl: { version: 1, revision: 1, formerCountries: ["Italy"] } } : {}) };
  const world = { polityOverrides: { France: { name: "France" }, Italy: { name: "Italy" } } };
  const state = { world, chats: normalizeChats(chats), events: [], campaign: "current", fresh: { ...game }, busy: false };
  let serial = 0;
  let tail = Promise.resolve();
  const write = async (fn, options) => {
    if (shared) assert.equal(options, undefined);
    else assert.deepEqual(options, playerWriteOptions(game, "current"));
    const mine = playerChatsFor(state.chats, game, world);
    const next = await fn(mine);
    if (!next) return null;
    state.chats = [...normalizeChats(next), ...state.chats.filter(row => !mine.includes(row))];
    return state.chats;
  };
  const enqueue = (...args) => {
    const pending = tail.then(() => write(...args));
    tail = pending.catch(() => {});
    return pending;
  };
  const scope = {
    assertCampaignUnchanged, playerWriteOptions, hasActorControl, chatParticipantKey, normalizeChatEntry,
    isLifecycleNegotiationChat, foldGeneratedChatsIntoStorage, nextChatActivityOrdinal, promoteChatActivity,
    activeCampaignId: () => state.campaign, isSimulationBusy: () => state.busy,
    JSON_URLS: { game: "game" }, normalizeGameData, diffGameDays, TURN_RUNNING_NOTE,
    readJson: async (url, opts) => {
      assert.equal(url, "game");
      assert.equal(opts.force, true);
      state.onRead?.();
      return state.fresh;
    },
    inSharedGame: () => false, hostingSharedGame: () => shared,
    normalizeArray: value => value, normalizeString: value => String(value ?? "").trim(),
    mintDemandId: prefix => prefix + ++serial, regionKey: name => name.toLowerCase(),
    readGameStateBundle: async () => ({ game, world, chats: [] }),
    resolveInvitees: async ([name]) => {
      if (changeCampaign) state.campaign = "other";
      return [{ name }];
    },
    mutatePlayerChatsState: shared ? assert.fail : enqueue, mutateChatsState: shared ? enqueue : assert.fail,
    assertActorStamp, checkedPeaceTerms, hasChatDiplomaticAuthority, playerDiplomacy, playerChatsFor, replaceActorRecords,
    peaceRegionCatalog: async () => state.regions ?? [], filterToRenderedRegions: rows => rows,
    humanCountriesOf: g => [g.country],
    mutateCanonicalTurnState: async (change, options) => {
      assert.deepEqual(options, { expectedGameId: "current", strictDocuments: true, preserveApprovedEvents: true });
      const next = await change({ game: state.fresh, world: state.world, chats: state.chats });
      if (state.failed) throw new Error("Write failed");
      state.world = next.world;
      state.chats = normalizeChats(next.chats);
    },
    window: { dispatchEvent: event => {
      assert.equal(event.type, "oh:diplomacy-chats-updated");
      assert.equal(state.chats[0].id, event.detail.chatId);
      state.events.push(event.detail);
    } },
  };
  const body = gameplaySource.slice(gameplaySource.indexOf("export const postAdvisorLetter = async"));
  const source = body.slice("export ".length, body.indexOf("\n};") + 3);
  state.send = new Function(...Object.keys(scope), source + "\nreturn postAdvisorLetter;")(...Object.values(scope));
  return state;
};

test("advisor letters keep message identity in the ordinary chat, including a logged group after an actor switch", async () => {
  const group = { countries: [{ name: "Germany" }, { name: "Belgium" }], player: "France", messages: [] };
  const current = { ...group, id: "ordinary", title: "Talks" };
  const store = letterStore({ switched: true, chats: [
    { ...group, id: "other-player", player: "Italy" },
    { ...group, id: "council", institutionId: "union" },
    { ...group, id: "hearing", lifecycleInstitutionId: "union", lifecycleCaseIds: ["join"] },
    { ...group, id: "closed", status: "closed" },
    { ...current, events: eventsFromLegacyChat(current) },
  ] });
  const letter = { countryNames: ["Belgium", "France", "Germany", "Germany"], text: "Can we meet?" };
  const first = await store.send(letter);
  const second = await store.send({ ...letter, byAdvisor: false });
  assert.deepEqual(first, { chatId: "ordinary", messageId: "msg1", to: ["Belgium", "Germany"] });
  assert.equal(second.chatId, first.chatId);
  assert.notEqual(first.messageId, second.messageId);
  const saved = store.chats[0];
  assert.deepEqual(saved.messages.map(row => [row.id, row.role, row.replyRequest, !!row.byAdvisor]), [
    ["msg1", "user", "letter", true], ["msg2", "user", "letter", false],
  ]);
  assert.equal(saved.events.filter(event => event.replyRequest === "letter").length, 2);
  assert.equal(saved.title, "Talks");
  assert.ok(store.chats.slice(1).every(chat => !chat.messages.length));
  assert.equal(store.events.length, 2);
});

test("private letters ask once, peace and shared messages never ask, and a campaign switch cancels the write", async () => {
  const letter = { countryNames: ["Germany"], text: "Talks?" };
  const solo = letterStore({ switched: true });
  const posted = await solo.send(letter);
  assert.equal(solo.chats[0].player, "France");
  assert.equal(solo.chats[0].messages[0].replyRequest, "letter");
  const peace = await solo.send({ ...letter, requestReply: false });
  assert.equal(peace.chatId, posted.chatId);
  assert.equal(solo.chats[0].messages.at(-1).id, peace.messageId);
  assert.equal(solo.chats[0].messages.at(-1).replyRequest, undefined);
  const shared = letterStore({ shared: true });
  await shared.send(letter);
  assert.equal(shared.chats[0].messages[0].replyRequest, undefined);
  const changed = letterStore({ changeCampaign: true });
  await assert.rejects(changed.send(letter), { campaignSwitched: true });
  assert.deepEqual([changed.chats, changed.events], [[], []]);
});

test("a letter checks delegated authority at prepare and again inside the canonical write", async () => {
  const store = letterStore();
  const seen = [];
  const letter = { countryNames: ["Germany"], text: "Talks?", guard: ({ game }) => {
    seen.push(game.round);
    if (game.round !== 2) throw new Error("Old round");
  } };
  store.fresh.round++;
  await assert.rejects(store.send(letter), /Old round/);
  assert.deepEqual(seen, [2, 3]);
  assert.deepEqual([store.chats, store.events], [[], []]);
  store.fresh.round = 2;
  store.onRead = () => { store.busy = true; };
  await assert.rejects(store.send(letter), { message: TURN_RUNNING_NOTE });
  assert.equal(store.chats.length, 0);
  store.onRead = null;
  store.busy = false;
  await store.send(letter);
  assert.deepEqual(seen.slice(-2), [2, 2]);
  assert.equal(store.events.length, 1);
});

test("simultaneous recovery of one refused letter writes and wakes the reply worker only once", async () => {
  const recovery = { replyId: "advisor-reply-abc", index: 0, since: "2016-03-01" };
  const letter = { countryNames: ["Germany", "Belgium"], text: "Talks?", recovery };
  const store = letterStore({ switched: true });
  const [one, two] = await Promise.all([store.send(letter), store.send(letter)]);
  assert.deepEqual(one, two);
  assert.equal(store.events.length, 1);
  assert.equal(store.chats[0].messages.length, 1);
  assert.equal(store.chats[0].messages[0].replyRequest, "letter");
  assert.equal(store.chats[0].messages[0].byAdvisor, true);
  const restarted = letterStore({ switched: true, chats: store.chats });
  assert.deepEqual(await restarted.send(letter), one);
  assert.equal(restarted.events.length, 0);
  await assert.rejects(restarted.send({ ...letter, text: "Changed task" }));
  await assert.rejects(restarted.send({ ...letter, countryNames: ["Germany"] }));
  const normal = await restarted.send({ ...letter, recovery: null });
  assert.notEqual(normal.messageId, one.messageId);
  assert.equal(restarted.chats[0].messages.length, 2);
});

test("a manual recovery reconciles only the same sender, exact words, audience and date, including old undated entries", async () => {
  const recovery = { replyId: "advisor-reply-abc", index: 3, since: "2016-03-01" };
  const letter = { countryNames: ["Germany", "Belgium"], text: "Talks?", recovery };
  const line = { id: "original", role: "user", speaker: "France", text: letter.text, time: recovery.since };
  const chat = { id: "old", countries: [{ name: "Belgium" }, { name: "Germany" }], status: "closed", player: "France" };
  for (const time of [line.time, "2016-03-02", ""]) {
    const store = letterStore({ switched: true, chats: [{ ...chat, messages: [{ ...line, time }] }] });
    assert.deepEqual(await store.send(letter), { chatId: chat.id, messageId: line.id, to: letter.countryNames });
    assert.equal(store.events.length, 0);
    assert.equal(store.chats[0].status, "closed");
  }
  const others = [
    { player: "Italy" }, { countries: [{ name: "Germany" }] }, { institutionId: "union" },
    { lifecycleInstitutionId: "union", lifecycleCaseIds: ["join"] },
    ...[{ time: "2016-02-29" }, { speaker: "Italy" }, { role: "leader" }, { text: "Talks." }]
      .map(change => ({ messages: [{ ...line, ...change }] })),
  ].map((change, i) => ({ ...chat, messages: [line], ...change, id: "other-" + i }));
  const store = letterStore({ switched: true, chats: others });
  const sent = await store.send(letter);
  assert.notEqual(sent.messageId, line.id);
  assert.equal(store.events.length, 1);
});

test("a recovery cannot follow a campaign or actor switch, run in a shared game, or retry a peace offer", async () => {
  const recovery = { replyId: "advisor-reply-abc", index: 1 };
  const letter = { countryNames: ["Germany"], text: "Talks?", recovery };
  const store = letterStore();
  await assert.rejects(letterStore({ shared: true }).send(letter));
  await assert.rejects(letterStore({ shared: true }).send({ ...letter, recovery: null, guard: () => {} }));
  await assert.rejects(store.send({ ...letter, requestReply: false }));
  await assert.rejects(store.send({ ...letter, recovery: { ...recovery, replyId: "bad/id" } }));
  await assert.rejects(store.send({ ...letter, recovery: { ...recovery, index: -1 } }));
  store.fresh.country = "Italy";
  await assert.rejects(store.send(letter));
  store.fresh.country = "France";
  store.fresh.playerControl = { version: 1, revision: 2, formerCountries: ["Italy"] };
  await assert.rejects(store.send(letter));
  store.onRead = () => { store.campaign = "other"; };
  await assert.rejects(store.send(letter), { campaignSwitched: true });
  assert.deepEqual([store.chats, store.events], [[], []]);
});

// The statement door is the public statement card's own Publish: the reply's
// saved draft, the review captured, and the exact draft committed, confirmed.
test("a statement the reply drafted is published through the public statements feature's own door", async () => {
  const drafted = { title: "On the Danube", body: "We seek peace with all our neighbours.", audience: { kind: "worldwide", target: "" } };
  const calls = [];
  const parts = {
    readAdvisorMessages: async () => "saved",
    findPublicDraftReply: (saved, threadId, replyId) => { calls.push(["find", saved, threadId, replyId]); return { text: "reply text" }; },
    parseAdvisorReply: (text) => { calls.push(["parse", text]); return { publicDrafts: [null, drafted] }; },
    capturePublicReview: async () => ({ campaignId: "c1", defaultIssuerId: "government", issuers: [{ id: "government", label: "Government of Syldavia" }] }),
    normalizePublicDraft: (draft) => ({ ...draft }),
    commitPublicReview: async (args) => { calls.push(["commit", args]); return {}; },
  };
  const door = makeAdvisorPublicStatementDoor(async () => parts);
  const done = await door({ draft: 1 }, { threadId: "chief", replyId: "advisor-reply-9" });
  assert.deepEqual(done, { to: [] });
  assert.deepEqual(calls[0], ["find", "saved", "chief", "advisor-reply-9"]);
  const commit = calls.find((call) => call[0] === "commit")[1];
  assert.equal(commit.confirmed, true);
  assert.equal(commit.draftId, "advisor-reply-9:public:1", "the id the card itself publishes under");
  assert.equal(commit.index, 1);
  assert.deepEqual(commit.draft, { ...drafted, issuerId: "government" });
  assert.equal(commit.review.selectedIssuerId, "government");
  assert.deepEqual(commit.review.approvedDraft, { ...drafted, issuerId: "government" });
  // One it did not draft is refused, with nothing published.
  await assert.rejects(door({ draft: 0 }, { threadId: "chief", replyId: "advisor-reply-9" }), /not in the reply/);
  assert.equal(calls.filter((call) => call[0] === "commit").length, 1);
  // The real door goes to the card's own functions, and never to Rostra.
  const source = readFileSync(new URL("./advisorPublicStatement.js", import.meta.url), "utf8");
  assert.match(source, /import\("\.\.\/\.\.\/runtime\/publicPublication\.js"\)/);
  assert.doesNotMatch(source, /import\([^)]*rostra/i);
});

// The deal door is the chat's Propose deal: the leader answers the advisor's
// words as a proposal, and the treaty it writes is carried out as the chat's is.
test("a deal reaches the chat's own Propose deal door, as the advisor's proposal", () => {
  const body = gameplaySource.slice(gameplaySource.indexOf("export const proposeAdvisorDeal = async"));
  const deal = body.slice(0, body.indexOf("\n};") + 3);
  assert.ok(deal.length > 100);
  assert.match(deal, /sendAdvisorDraftedMessage\(\{ countryName: name, text: terms, proposal: true, byAdvisor: true \}\)/);
  assert.match(deal, /answerTreatyInChat\(\{ speaker: sent\.to, line: sent\.treaty, chatId: normalizeString\(sent\.chat\?\.id\), proposal: terms, expected: sent\.expected \}\)/);
  // The one-off leader request is asked as a proposal, like the chat's.
  assert.match(gameplaySource, /proposal: proposal === true,/);
  assert.match(mainSource, /buildDiplomaticSystemPrompt\(participantNames \|\| \[\], playerCountry, speakingAs, \{ chatId, proposal, playerMessage, onIdentity: value => \{ identity = value; \} \}\)/);
  // No number of the game's own in it.
  assert.doesNotMatch(deal, /\d/);
  // Peace keeps its own door.
  assert.match(advisorSource, /sendPeaceAnswer\(table\.offerId \? "counter" : "propose", table\.offerId \|\| war\.id, settled/);
});

// "the advisor is sending messages automatically when not in autopilot mode" (the owner, 2026-12-26).
test("without Autopilot nothing an answer writes leaves the country until the player sends it", () => {
  const deeds = [
    { kind: "letter", to: ["France"], text: "Talks.", terms: "" },
    { kind: "peace", to: ["Borduria"], text: "", terms: "restored" },
    { kind: "deal", to: ["Spain"], text: "A port.", terms: "" },
    { kind: "statement", to: [], text: "", terms: "", draft: 0 },
  ];
  const kinds = (list) => list.map((deed) => deed.kind);
  for (const game of [null, {}, withAdvisorAutopilot({ country: "Syldavia" }, false)]) {
    const { now, waiting } = advisorDeedsOfAnswer(deeds, game);
    assert.deepEqual(now, []);
    assert.deepEqual(kinds(waiting), ["letter", "peace", "deal"], "the statement has its own Publish card");
  }
  const on = withAdvisorAutopilot({ country: "Syldavia" }, true);
  assert.deepEqual(kinds(advisorDeedsOfAnswer(deeds, on).now), ["letter", "deal", "statement"]);
  assert.deepEqual(kinds(advisorDeedsOfAnswer(deeds, on).waiting), ["peace"]);
  assert.deepEqual(kinds(advisorDeedsOfAnswer(deeds, on, deeds[1]).now), kinds(deeds));
  // Diplomacy kept in the player's own hands waits, switch or no switch.
  const kept = advisorDeedsOfAnswer(deeds, withAdvisorAutopilotKind(on, "diplomacy", false));
  assert.deepEqual(kinds(kept.now), ["statement"]);
  assert.deepEqual(kinds(kept.waiting), ["letter", "peace", "deal"]);
});

test("the advisor is told whether its letters go out or wait, and the panel sends one only on the player's click", () => {
  const waits = buildAdvisorCarryOutDirective({ player: "Syldavia", deals: true });
  assert.match(waits, /never sent by your reply: each is shown under it with a Send button/);
  assert.match(waits, /never say it was sent/);
  assert.doesNotMatch(waits, /goes out at once|put to them at once/);
  const sends = buildAdvisorCarryOutDirective({ player: "Syldavia", deals: true, sends: true });
  assert.match(sends, /goes out at once/);
  assert.match(sends, /put to them at once/);
  assert.doesNotMatch(sends, /Send button/);
  assert.match(mainSource, /sends: advisorHandles\(gameData, "diplomacy"\)/);
  assert.match(advisorSource, /: \{ orders: carryOut\.orders, deeds: \[\], peace: \[\] \};/);
  assert.match(advisorSource, /advisorDeedsOfAnswer\(carryOut\.deeds, gameAsAnswered, directPeace\)/);
  assert.match(advisorSource, /onSend=\{\(\) => onSendWaiting\(msg\.id, index\)\}/);
  assert.match(advisorSource, /carryOutAdvisorDeeds\(\[\{ \.\.\.deed, own: true \}\], carryOutDoorsRef\.current/);
});

test("midnight during a batch stamps each chat with its delivery date and never repeats the first letter", async () => {
  const game = withAdvisorAutopilot({ country: "France", round: 2, gameDate: "2016-03-01" }, true);
  const turn = { ...game, revision: 0, automatic: true, autopilot: true };
  const store = letterStore({ live: game });
  const base = { game: { ...game }, world: { simulationHistory: [] }, colors: {} };
  const plan = dayPlan(game, base.world);
  const { patch } = clockPatch({ ...base, events: [] }, { base, plan, world: base.world, colors: {}, changes: [], events: [] });
  let reads = 0;
  store.onRead = () => {
    if (++reads !== 2) return;
    Object.assign(game, patch.game);
    store.fresh = { ...game };
  };
  const submit = advisorDelivery({
    turn, readGame: async () => ({ ...game }), stillHere: () => true,
    readClockHistory: () => patch.world.simulationHistory, pause: async () => {},
  });
  const letters = [
    { kind: "letter", to: ["Belgium"], text: "Welcome." },
    { kind: "letter", to: ["Germany", "Italy"], text: "Please join us." },
  ];
  const receipts = await carryOutAdvisorDeeds(letters, {
    letter: ({ to, text }) => submit("letter", guard => store.send({ countryNames: to, text, guard })),
  });
  assert.deepEqual(receipts.map(r => [r.to, r.ok]), letters.map(row => [row.to, true]));
  assert.equal(reads, 3);
  assert.equal(store.events.length, 2);
  assert.equal(store.chats.length, 2);
  const lines = store.chats.flatMap(chat => chat.messages).sort((a, b) => a.time.localeCompare(b.time));
  assert.deepEqual(lines.map(m => [m.text, m.time, m.replyRequest]), [
    ["Welcome.", "2016-03-01", "letter"], ["Please join us.", "2016-03-02", "letter"],
  ]);
});

test("a solo peace letter and its formal offer are saved together, or neither is", async () => {
  for (const switched of [true, false]) {
    const store = letterStore({ switched });
    const war = { id: "one", status: "active", sideA: ["France"], sideB: ["Italy"] };
    store.world.wars = [war];
    store.world.regionOwnershipOverrides = { p: "France", r: "Italy" };
    const peace = { table: peaceTable(store.world, "France", "Italy"), terms: "as held" };
    const send = () => store.send({ countryNames: ["Italy"], text: "Our terms.", requestReply: false, peace });
    store.failed = true;
    await assert.rejects(send(), /Write failed/);
    store.failed = false;
    store.world.wars = [{ ...war, sideB: ["Italy", "Spain"] }];
    await assert.rejects(send(), /turn changed/);
    assert.equal(store.chats.length + store.events.length, 0);
    assert.equal(store.world.peaceOffers, undefined);
    store.world.wars = [war];
    const sent = await send();
    const [offer] = store.world.peaceOffers;
    assert.equal(offer.to, "Italy");
    assert.equal(offer.chatId, sent.chatId);
    assert.equal(offer.messageId, sent.messageId);
    assert.equal(offer.messageId, store.chats[0].messages[0].id);
    assert.equal(store.chats[0].messages[0].replyRequest, undefined);
    await assert.rejects(send(), /turn changed/);
    assert.equal(store.chats[0].messages.length, 1);
    assert.equal(store.events.length, 1);
  }
});

test("a confirmed advisor proposal checks the occupied province against the latest campaign before posting", async () => {
  const store = letterStore({ switched: false });
  store.world.wars = [{ id: "one", status: "active", sideA: ["France"], sideB: ["Italy"] }];
  store.world.regionOwnershipOverrides = { p: "France", r: "Italy", v: "France" };
  store.world.regionSovereigntyOverrides = { v: "Italy" };
  const peace = { table: peaceTable(store.world, "France", "Italy"), terms: "as held; cede~Port~Italy" };
  const send = () => store.send({ countryNames: ["Italy"], text: "Our terms.", requestReply: false, peace });
  await assert.rejects(send(), /turn changed/);
  assert.equal(store.chats.length, 0);
  assert.equal(store.world.peaceOffers, undefined);
  store.regions = [{ id: "p", name: "Paris" }, { id: "r", name: "Rome" }, { id: "v", name: "Port" }];
  const sent = await send();
  const [offer] = store.world.peaceOffers;
  assert.equal(offer.messageId, sent.messageId);
  assert.deepEqual(offer.terms.cessions, [{ region: "Port", to: "Italy" }]);
  assert.equal(store.world.wars[0].status, "active");
});
