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
import { parseAdvisorReply } from "../GameUI/advisorReply.js";
import { redactHistoricalAdvisorActionBlocks } from "./advisorActionHistory.js";
import { advisorCanMakeStatements, advisorPublicStatementDoor } from "./advisorPublicStatement.js";

const advisorSource = readFileSync(new URL("../GameUI/advisor.jsx", import.meta.url), "utf8");
const mainSource = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");

test("the contract names the block, every kind, the player and the terms form, and keeps proposals for what is only recommended", () => {
  const text = buildAdvisorCarryOutDirective({ player: "Syldavia", statements: true, termsForm: "in the game's form" });
  assert.match(text, /^\[Carrying Out the Player's Tasks\]/);
  assert.match(text, new RegExp("```" + CARRY_OUT_FENCE));
  for (const kind of CARRY_OUT_KINDS) assert.match(text, new RegExp(`"kind":"${kind}"`), kind);
  // A public statement is its own feature, never a Rostra post.
  assert.doesNotMatch(text, /Rostra/);
  assert.match(text, /It is Syldavia's letter, in Syldavia's own voice/);
  assert.match(text, /the terms in the game's form/);
  assert.match(text, /The ```actions block is only for what you recommend without being told to/);
  assert.match(text, /ask one short question and carry nothing out/);
  // No public statements in the game (the default): none is offered.
  const quiet = buildAdvisorCarryOutDirective({ player: "Syldavia" });
  assert.doesNotMatch(quiet, /"kind":"statement"/);
});

test("the advisor is given the contract one-to-one only, with the Actions section told not to contradict it", () => {
  assert.match(mainSource, /discussionOnly \|\| meetingMode \? "" : buildAdvisorCarryOutDirective\(\{/);
  assert.match(mainSource, /buildAdvisorActionsDirective\(variables\.plannedActionsWithIds, \{ carryOut: !meetingMode \}\)/);
  assert.match(mainSource, /termsForm: TERMS_FORM/);
  // Statements are offered only through their own feature's door, empty here.
  assert.match(mainSource, /statements: advisorCanMakeStatements\(\),/);
  assert.equal(advisorCanMakeStatements(), false);
  assert.equal(advisorPublicStatementDoor, null);
});

test("each entry is read by its shape: orders as Action ops, the rest as deeds, and what cannot be done is said", () => {
  const { orders, deeds, problems } = readCarryOutBlock([
    { kind: "order", title: "Mobilise the reserves", text: "Call up the second class." },
    { kind: "Order", id: "action-7", text: "Only the first class." },
    { kind: "order", id: "action-8", remove: true },
    { kind: "letter", to: ["France", "Spain", "france"], text: "Talks in Geneva." },
    { kind: "letter", to: "Belgium", text: "A single name is a list of one." },
    { kind: "peace", to: ["Borduria"], terms: "as held; pay~Borduria~2~5", text: "We propose peace." },
    { kind: "statement", text: "We seek peace with all our neighbours." },
    { kind: "peace", to: ["Borduria", "Ruritania"], terms: "restored" },
    { kind: "letter", to: [], text: "To nobody." },
    { kind: "letter", to: ["France"], text: "   " },
    { kind: "decree", text: "Not a kind." },
    { kind: "order", remove: true },
    "not an object",
  ], { statements: true });
  assert.deepEqual(orders, [
    { title: "Mobilise the reserves", text: "Call up the second class.", kind: "action" },
    { id: "action-7", text: "Only the first class." },
    { id: "action-8", remove: true },
  ]);
  assert.deepEqual(deeds, [
    { kind: "letter", to: ["France", "Spain"], text: "Talks in Geneva.", terms: "" },
    { kind: "letter", to: ["Belgium"], text: "A single name is a list of one.", terms: "" },
    { kind: "peace", to: ["Borduria"], text: "We propose peace.", terms: "as held; pay~Borduria~2~5" },
    { kind: "statement", to: [], text: "We seek peace with all our neighbours.", terms: "" },
  ]);
  assert.equal(problems.length, 6);
  assert.match(problems[0], /Carry-out entry 8 put peace to more than one government/);
  assert.match(problems[1], /entry 9 named no government/);
  assert.match(problems[2], /entry 10 was a letter with nothing in it/);
  assert.match(problems[3], /entry 11 was not one of the kinds/);
  assert.match(problems[4], /entry 12 removed an order without naming which/);
  assert.match(problems[5], /entry 13 was not an object/);
});

test("a block that is no list, too long, or a statement in a game that cannot make one does nothing", () => {
  assert.deepEqual(readCarryOutBlock(null), { orders: [], deeds: [], problems: [] });
  assert.match(readCarryOutBlock({ kind: "letter" }).problems[0], /was not a list/);
  const many = Array.from({ length: CARRY_OUT_MAX_ENTRIES + 1 }, () => ({ kind: "statement", text: "x" }));
  const tooMany = readCarryOutBlock(many, { statements: true });
  assert.equal(tooMany.deeds.length, 0);
  assert.match(tooMany.problems[0], /more than 16 entries/);
  const noStatements = readCarryOutBlock([{ kind: "statement", text: "Hello" }]);
  assert.deepEqual(noStatements.deeds, []);
  assert.match(noStatements.problems[0], /a public statement, which this game cannot make yet/);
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
    statement: async (deed) => { calls.push(["statement", deed.text]); return {}; },
  };
  const receipts = await carryOutAdvisorDeeds([
    { kind: "letter", to: ["France"], text: "Talks." },
    { kind: "peace", to: ["Borduria"], terms: "restored", text: "" },
    { kind: "statement", to: [], text: "Peace." },
  ], doors);
  assert.deepEqual(calls, [
    ["letter", ["France"], "Talks."],
    ["peace", ["Borduria"], "restored", ""],
    ["statement", "Peace."],
  ]);
  assert.deepEqual(receipts, [
    { kind: "letter", to: ["France!"], ok: true, error: "" },
    { kind: "peace", to: ["Borduria"], ok: false, error: "Borduria is not at war with you." },
    { kind: "statement", to: [], ok: true, error: "" },
  ]);
  const missing = await carryOutAdvisorDeeds([{ kind: "letter", to: ["France"], text: "x" }], {});
  assert.equal(missing[0].ok, false);
});

test("the panel sends each kind through the door the player would have used", () => {
  const doors = advisorSource.slice(advisorSource.indexOf("const carryOutDoors = {"), advisorSource.indexOf("const carryOutReply = async"));
  assert.ok(doors.length > 100);
  // A letter as the advisor's, with no reply asked for.
  assert.match(doors, /letter: \(\{ to, text \}\) => postAdvisorLetter\(\{ countryNames: to, text \}\)/);
  // Peace: the war between the two, the game's terms form read, a letter, and
  // the chat's own peace door.
  assert.match(doors, /warBetween\(/);
  assert.match(doors, /readTermsLine\(terms, \{ from: player, to: to\[0\] \}\)/);
  assert.match(doors, /sendPeaceAnswer\("propose", war\.id, settled, \{ chatId: letter\.chatId, messageId: letter\.messageId \}\)/);
  // A statement only through the public statements feature's own door, and
  // never as a Rostra post.
  assert.match(doors, /\.\.\.\(advisorCanMakeStatements\(\) \? \{ statement: advisorPublicStatementDoor \} : \{\}\)/);
  assert.doesNotMatch(advisorSource, /withPlayerPost/);
  // Orders: the Proceed button's own approval, marked as the advisor's.
  const reply = advisorSource.slice(advisorSource.indexOf("const carryOutReply = async"), advisorSource.indexOf("const askAdvisor = async"));
  assert.match(reply, /await approveAdvisorAction\(\{[\s\S]*?byAdvisor: true,/);
  assert.match(reply, /carryOutAdvisorDeeds\(deeds, carryOutDoors\)/);
  // The orders join the proposals after the actions block's own, marked.
  assert.match(advisorSource, /const reviewedOps = actionsProposal === null && !carryOut\.orders\.length \? null : \[\.\.\.proposedOps, \.\.\.carryOut\.orders\];/);
  assert.match(advisorSource, />= proposedOps\.length \? \{ \.\.\.proposal, byAdvisor: true \} : proposal/);
});
