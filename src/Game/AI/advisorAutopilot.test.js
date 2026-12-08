// "Advisor runs my country": the switch on the game, the once-a-round claim
// that keeps its turn to one request, and the field a foreign note's own
// request answers in for the player while it is on (advisorAutopilot.js).
// Run: node --test src/Game/AI/advisorAutopilot.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ADVISOR_ASK_FENCE,
  ADVISOR_AUTOPILOT_FIELD,
  ADVISOR_QUESTION_FIELD,
  ADVISOR_QUESTION_SCHEMA,
  ADVISOR_REPLY_FIELD,
  AUTOPILOT_KINDS,
  AUTOPILOT_MODEL_KINDS,
  AUTOPILOT_MODES,
  SEAT_AUTOPILOT_FIELD,
  advisedForces,
  advisorAskDirective,
  advisorAsksFirst,
  advisorAutopilotKinds,
  advisorAutopilotMode,
  advisorAutopilotNotes,
  advisorHandles,
  advisorKindsOfReply,
  advisorNoteQuestion,
  advisorOwnAnswerOrder,
  advisorProjectsOfReply,
  askOfOperation,
  opensOperation,
  orderCommandsTroops,
  advisorQuestionDirective,
  advisorQuestionWords,
  advisorWarAnswers,
  advisorWarChoices,
  askOfPeace,
  autopilotRecordOf,
  autopilotSeenBy,
  pendingAdvisorQuestions,
  readAdvisorAskBlock,
  withAdvisorAutopilotKind,
  withAdvisorAutopilotMode,
  withAdvisorNoteFields,
  withAdvisorQuestions,
  withAutopilotOp,
  withWarAsks,
  advisorAutopilotDue,
  advisorAutopilotOn,
  advisorAutopilotRound,
  advisorAutopilotTurnText,
  advisorReplyDirective,
  advisorReplyMessage,
  claimAdvisorAutopilotRound,
  withAdvisorAutopilot,
  withAdvisorReply,
  withAdvisorReplyField,
  withPlayerSettingsKept,
} from "./advisorAutopilot.js";
import { GAMEPLAY_TOOLS, IDLE_DIPLOMACY_SCHEMA, IDLE_DIPLOMACY_TOOL, validateGameplayPayload } from "./gameplaySchemas.js";

const gameplaySource = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");

test("the switch is off by default, saved on the game, and keeps the round it last ran for", () => {
  assert.equal(advisorAutopilotOn({}), false);
  assert.equal(advisorAutopilotOn(null), false);
  const on = withAdvisorAutopilot({ country: "France", round: 3 }, true);
  assert.equal(advisorAutopilotOn(on), true);
  assert.equal(on.country, "France", "the rest of the game is kept");
  const ran = { ...on, [ADVISOR_AUTOPILOT_FIELD]: { on: true, round: 3 } };
  const off = withAdvisorAutopilot(ran, false);
  assert.equal(advisorAutopilotOn(off), false);
  assert.equal(advisorAutopilotRound(withAdvisorAutopilot(off, true)), 3, "on again in the same turn does not owe the turn twice");
});

test("the advisor owes a round once: claimed before its request, never twice", () => {
  const game = withAdvisorAutopilot({ round: 4 }, true);
  assert.equal(advisorAutopilotDue(game), true);
  const claimed = claimAdvisorAutopilotRound(game);
  assert.ok(claimed);
  assert.equal(advisorAutopilotRound(claimed), 4);
  assert.equal(advisorAutopilotDue(claimed), false);
  assert.equal(claimAdvisorAutopilotRound(claimed), null, "a claimed round is not claimed again");
  // The next skip moves the round on: owed again.
  assert.equal(advisorAutopilotDue({ ...claimed, round: 5 }), true);
  // Off, nothing is owed and nothing is claimed.
  assert.equal(advisorAutopilotDue(withAdvisorAutopilot({ round: 9 }, false)), false);
  assert.equal(claimAdvisorAutopilotRound(withAdvisorAutopilot({ round: 9 }, false)), null);
  // A game on its first round (no round yet) is round 1.
  assert.equal(advisorAutopilotRound(claimAdvisorAutopilotRound(withAdvisorAutopilot({}, true))), 1);
});

test("the advisor's turn is asked by name and date, and points at the carry-out contract", () => {
  const text = advisorAutopilotTurnText({ player: "Syldavia", date: "March 3, 1936" });
  assert.match(text, /Syldavia has handed you the running of the country as of March 3, 1936/);
  assert.match(text, /\[Carrying Out the Player's Tasks\]/);
  assert.match(text, /projects block/);
});

test("the note's tool carries the advisor's reply only while the switch is on, after every other field", () => {
  assert.equal(ADVISOR_REPLY_FIELD in IDLE_DIPLOMACY_TOOL.schema.properties, false, "off by default");
  assert.equal(GAMEPLAY_TOOLS.idleDiplomacy, IDLE_DIPLOMACY_TOOL);
  const on = withAdvisorReplyField(IDLE_DIPLOMACY_TOOL, true);
  const keys = Object.keys(on.schema.properties);
  assert.equal(keys.at(-1), ADVISOR_REPLY_FIELD, "new fields go last");
  assert.deepEqual(keys.slice(0, -1), Object.keys(IDLE_DIPLOMACY_TOOL.schema.properties), "the others keep their order");
  assert.equal(on.schema.properties[ADVISOR_REPLY_FIELD].type, "string");
  assert.equal(on.schema.required.includes(ADVISOR_REPLY_FIELD), false, "optional");
  // A plain string: no bounds Gemini refuses.
  assert.deepEqual(Object.keys(on.schema.properties[ADVISOR_REPLY_FIELD]).sort(), ["description", "type"]);
  const offAgain = withAdvisorReplyField(on, false);
  assert.equal(ADVISOR_REPLY_FIELD in offAgain.schema.properties, false);
  assert.equal(withAdvisorReplyField({ name: "x" }, true).name, "x", "a tool with no object schema is left as it was");
});

test("the note's answer validates with or without the advisor's reply", () => {
  assert.equal(ADVISOR_REPLY_FIELD in IDLE_DIPLOMACY_SCHEMA.properties, true);
  assert.equal(validateGameplayPayload("idleDiplomacy", { chat: null }).valid, true);
  assert.equal(validateGameplayPayload("idleDiplomacy", { chat: null, [ADVISOR_REPLY_FIELD]: "" }).valid, true);
  assert.equal(validateGameplayPayload("idleDiplomacy", { chat: null, [ADVISOR_REPLY_FIELD]: "We accept." }).valid, true);
});

test("the player's words are asked for only in the advisor's block, by name", () => {
  const block = advisorReplyDirective("Borduria");
  assert.match(block, /^\[The player's advisor answers\]/);
  assert.match(block, /Borduria has handed its diplomacy to its own advisor/);
  assert.match(block, new RegExp(`${ADVISOR_REPLY_FIELD} is the only place Borduria's words are ever written`));
});

test("the advisor's line follows the note only while on, with a note, as the player's own line marked as the advisor's", () => {
  const payload = { chat: { title: "Grain" }, [ADVISOR_REPLY_FIELD]: "  We will send the grain.  " };
  const message = advisorReplyMessage({ payload, player: "Syldavia", on: true, id: "msg-1" });
  assert.deepEqual(
    { id: message.id, role: message.role, speaker: message.speaker, text: message.text, byAdvisor: message.byAdvisor },
    { id: "msg-1", role: "user", speaker: "Syldavia", text: "We will send the grain.", byAdvisor: true },
  );
  assert.equal(advisorReplyMessage({ payload, player: "Syldavia", on: false }), null, "turned off while the request ran");
  assert.equal(advisorReplyMessage({ payload: { chat: null, [ADVISOR_REPLY_FIELD]: "Hello" }, player: "Syldavia", on: true }), null, "no note, no reply");
  assert.equal(advisorReplyMessage({ payload: { chat: {}, [ADVISOR_REPLY_FIELD]: "   " }, player: "Syldavia", on: true }), null, "an empty reply is none");
  const built = { id: "c", messages: [{ role: "leader", speaker: "Borduria", text: "Send grain." }] };
  const withReply = withAdvisorReply(built, message);
  assert.deepEqual(withReply.messages.map((entry) => entry.speaker), ["Borduria", "Syldavia"]);
  assert.equal(withAdvisorReply(built, null), built);
  assert.equal(withAdvisorReply(null, message), null);
});

test("the panel takes the advisor's turn once a round, when everything is idle, as one request", () => {
  const advisor = readFileSync(new URL("../GameUI/advisor.jsx", import.meta.url), "utf8");
  const step = advisor.slice(advisor.indexOf("const selectRecipientRef = useRef(null);"), advisor.indexOf("const [autopilotSaving, setAutopilotSaving]"));
  assert.ok(step.length > 200);
  // Waits for the turn pipeline and the panel to be idle, and never in a shared game.
  assert.match(step, /if \(isSimulationBusy\(\) \|\| inSharedGame\(\)\) return;/);
  assert.match(step, /turnInFlightRef\.current \|\| sideEffectPendingRef\.current/);
  // Claims the round on the game before asking, so a failure is not asked again.
  assert.ok(step.indexOf("claimAdvisorAutopilotRound(current)") < step.indexOf("runTurnRef.current?.("));
  assert.match(step, /\{ autopilot: true \}/);
  // Off or paused (outside the campaign), nothing runs.
  assert.match(step, /if \(!autopilotOn \|\| autopilotPaused \|\| !hasBootstrapped/);
  // The turn is one request: no lookup rounds and no completeness check.
  assert.match(advisor, /noLookups: autopilot \}\);/);
  assert.match(advisor, /canPropose: canProposeActions && !autopilot && parseAdvisorReply\(rawReply\)\.carryOut === null,/);
  // Turned off while the reply was written: nothing in it is done unasked.
  assert.match(advisor, /const stillRunning = !autopilot \|\| advisorAutopilotOn\(/);
  assert.match(advisor, /const carryOut = canProposeActions && stillRunning/);
  // The HUD loads the panel while the advisor runs the country.
  const hud = readFileSync(new URL("../GameUI/main.jsx", import.meta.url), "utf8");
  assert.match(hud, /const advisorRunsCountry = useRuntimeState\("game", advisorAutopilotOn\);/);
  // The request itself can skip lookups.
  const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
  assert.match(main, /buildAdvisorSystemPrompt\(\{ recipient: storedRecipient, currentQuestion: userMessage, requestMode, noLookups: noLookups === true \}\)/);
});

test("both foreign-note requests fold the advisor's reply in, and ask for it only while it is on", () => {
  // The quiet-moment pulse and the event reaction: each reads the switch, sends
  // the field and the block only then, and re-reads the switch before using it.
  for (const name of ["maybeSendIdleDiplomacy", "processPendingEventOutreach"]) {
    const start = gameplaySource.indexOf(`export const ${name} = async`);
    assert.ok(start > 0, name);
    const body = gameplaySource.slice(start, gameplaySource.indexOf("\nexport const ", start + 20));
    assert.match(body, /const advisorAnswers = advisorHandles\(bundle\.game, "diplomacy"\) && humanCountriesOf\(bundle\.game\)\.length <= 1;/, name);
    assert.match(body, /toolTransform: \(tool\) => withAdvisorNoteFields\(tool, \{ on: advisorAnswers, ask: advisorAsks \}\)/, name);
    assert.match(body, /\(advisorAnswers \? `\\n\\n\$\{advisorReplyDirective\(/, name);
    assert.match(body, /const gameAsAnswered = await readGameData\(\{ force: true \}\)/, name);
    assert.match(body, /on: advisorAnswers && advisorHandles\(gameAsAnswered, "diplomacy"\),/, name);
    assert.equal((body.match(/runJsonTask\("idleDiplomacy"/g) || []).length, 1, `${name} still makes one request`);
  }
});

// "Advisor runs my country" switched while a skip ran: the skip writes the game it built from the game as it began,
// and put the switch back as it was. What the player set meanwhile is kept as it is now.
test("a switch thrown while a skip runs survives the skip's write", () => {
  const before = { round: 4, gameDate: "1941-06-22" };
  const next = { round: 5, gameDate: "1941-07-22" };
  const now = withAdvisorAutopilot(before, true);
  assert.deepEqual(withPlayerSettingsKept(next, before, now)[ADVISOR_AUTOPILOT_FIELD], { on: true });
  assert.equal(withPlayerSettingsKept(next, before, now).round, 5, "the skip's own fields are its own");
  // Switched off while it ran.
  const on = withAdvisorAutopilot(before, true);
  assert.equal(advisorAutopilotOn(withPlayerSettingsKept({ ...next, [ADVISOR_AUTOPILOT_FIELD]: { on: true } }, on, withAdvisorAutopilot(on, false))), false);
  // Untouched, or not readable: the skip's game as it built it.
  assert.equal(withPlayerSettingsKept(next, before, { ...before }), next);
  assert.equal(withPlayerSettingsKept(next, before, null), next);
  assert.match(gameplaySource, /const nextGameKept = withPlayerSettingsKept\(nextGame, baseGame, gameNow\);/);
  assert.match(gameplaySource, /withWarAsks\(nextGameKept, /);
});

// ---------------------------------------------------------------------------
// The menu, its two modes, and the questions (the owner, 2026-12-07)
// ---------------------------------------------------------------------------

const advisorSource = readFileSync(new URL("../GameUI/advisor.jsx", import.meta.url), "utf8");

test("a game saved with the old single switch reads as it ran: every kind on, in full, with nothing waiting", () => {
  const old = { country: "Syldavia", round: 3, [ADVISOR_AUTOPILOT_FIELD]: { on: true, round: 3 } };
  assert.equal(advisorAutopilotOn(old), true);
  assert.deepEqual(advisorAutopilotKinds(old), { diplomacy: true, actions: true, plans: true, statements: true, army: true, navy: true, air: true });
  assert.equal(advisorAutopilotMode(old), "full");
  assert.equal(advisorAsksFirst(old), false);
  assert.deepEqual(pendingAdvisorQuestions(old), []);
  assert.equal(advisorAutopilotRound(old), 3, "the round it last ran for is kept");
  for (const kind of AUTOPILOT_KINDS) assert.equal(advisorHandles(old, kind), true, kind);
  // Off, it handles nothing, whatever its kinds say.
  for (const kind of AUTOPILOT_KINDS) assert.equal(advisorHandles({ [ADVISOR_AUTOPILOT_FIELD]: { on: false, round: 3 } }, kind), false, kind);
  // The war, handed over with the old switch: the player's country is the engine's to lead.
  assert.deepEqual(advisedForces(old), { land: ["Syldavia"], sea: ["Syldavia"], air: ["Syldavia"], ask: [], answers: [] });
  // A value that is no record reads as off.
  assert.equal(advisorAutopilotOn({ [ADVISOR_AUTOPILOT_FIELD]: true }), false);
});

test("the menu is kept with the game: a switch a kind, and the mode, each changed alone", () => {
  let game = withAdvisorAutopilot({ country: "Syldavia", round: 3 }, true);
  game = withAdvisorAutopilotKind(game, "plans", false);
  assert.equal(advisorHandles(game, "plans"), false);
  assert.equal(advisorHandles(game, "actions"), true, "the others are as they were");
  game = withAdvisorAutopilotMode(game, "ask");
  assert.equal(advisorAutopilotMode(game), "ask");
  assert.equal(advisorAsksFirst(game), true);
  assert.equal(game.country, "Syldavia", "the rest of the game is kept");
  assert.equal(withAutopilotOp(game, { mode: "sometimes" }), game, "a mode there is not changes nothing");
  assert.equal(withAutopilotOp(game, { kind: "weather", value: true }), game, "nor a kind there is not");
  assert.equal(advisorAutopilotMode(withAdvisorAutopilot(game, false)), "ask", "the menu survives the switch");
  assert.deepEqual(AUTOPILOT_MODES, ["full", "ask"]);
  // Thrown while a skip ran, the menu survives the skip's write as the switch does.
  const before = { round: 4 };
  const now = withAdvisorAutopilotMode(withAdvisorAutopilot(before, true), "ask");
  assert.equal(advisorAutopilotMode(withPlayerSettingsKept({ round: 5 }, before, now)), "ask");
});

test("the advisor's own turn is owed only for what it does itself: with the war alone handed over, no request is made", () => {
  let game = withAdvisorAutopilot({ round: 4 }, true);
  assert.equal(advisorAutopilotDue(game), true);
  for (const kind of AUTOPILOT_MODEL_KINDS) game = withAdvisorAutopilotKind(game, kind, false);
  assert.equal(advisorHandles(game, "army"), true);
  assert.equal(advisorAutopilotDue(game), false, "the war is the engine's: it costs no request");
  assert.equal(claimAdvisorAutopilotRound(game), null);
  assert.equal(advisorAutopilotDue(withAdvisorAutopilotKind(game, "diplomacy", true)), true);
});

test("the turn asks only for the kinds handed over, names the rest as the player's own, and in ask mode carries the questions' contract", () => {
  const full = advisorAutopilotTurnText({ player: "Syldavia", date: "March 3, 1936" });
  assert.doesNotMatch(full, /\[Large decisions/);
  assert.doesNotMatch(full, /in their own hands/);
  const some = advisorAutopilotTurnText({ player: "Syldavia", kinds: { diplomacy: false, actions: true, plans: false, statements: false, army: true, navy: false, air: false }, statements: true });
  assert.match(some, /the orders for this turn/);
  assert.doesNotMatch(some, /letters to the governments/);
  assert.doesNotMatch(some, /Open, fund or call off plans/);
  assert.match(some, /Syldavia keeps letters, deals and peace, the Projects board, and public statements in their own hands/);
  assert.match(some, /Syldavia's army is led in the field by the general staff: write no order that moves, raises or stands down troops\./);
  const ask = advisorAutopilotTurnText({ player: "Syldavia", ask: true });
  assert.match(ask, /\[Large decisions are Syldavia's\]/);
  assert.match(ask, new RegExp("```" + ADVISOR_ASK_FENCE + " block"));
  assert.match(ask, /with two to four options/);
  assert.match(ask, /Peace is always Syldavia's to decide/);
  assert.equal(advisorAskDirective({ player: "Syldavia", peace: false }).includes("Peace is always"), false, "diplomacy not handed over: it offers no peace at all");
  // What the player answered in their own words rides in this very message.
  const answered = advisorAutopilotTurnText({ player: "Syldavia", notes: [{ question: "Join the pact?", answer: "Only if Borduria leaves it" }] });
  assert.match(answered, /\[The player's answers\]/);
  assert.match(answered, /- Asked: Join the pact\? Answered: Only if Borduria leaves it/);
});

const askBlock = [
  {
    header: "Alliance",
    question: "Borduria offers a defensive pact. Do we sign?",
    recommended: 2,
    options: [
      { label: "Decline", description: "Stay unaligned", carryout: [{ kind: "letter", to: ["Borduria"], text: "We must decline." }] },
      { label: "Sign the pact", description: "Bound to defend Borduria", carryout: [{ kind: "letter", to: ["Borduria"], text: "We accept." }, { kind: "order", title: "Ratify the pact", text: "Lay the pact before parliament." }, { kind: "deal", to: ["Borduria"], text: "x" }], projects: [{ op: "open", name: "Joint staff talks" }] },
      { label: "Ask for time", description: "Nothing is sent", carryout: [] },
    ],
  },
  { header: "Broken", question: "One option only?", options: [{ label: "Yes" }] },
  "not a question",
];

test("ask mode's questions are read from the reply the turn already asked for: its shape, the recommended option first", () => {
  const { questions, problems } = readAdvisorAskBlock(askBlock, { idOf: (at) => `r1:ask:${at}`, asked: "1936-03-03", round: 4 });
  assert.equal(questions.length, 1);
  assert.equal(problems.length, 2, "an entry that is no question is said, never guessed at");
  const [question] = questions;
  assert.deepEqual({ id: question.id, source: question.source, header: question.header, recommended: question.recommended, asked: question.asked, round: question.round }, { id: "r1:ask:0", source: "advisor", header: "Alliance", recommended: true, asked: "1936-03-03", round: 4 });
  assert.deepEqual(question.options.map((option) => option.label), ["Sign the pact", "Decline", "Ask for time"], "the recommended one first");
  // Each option carries what it does, already written; a deal (a request of its own) is not among what one may hold.
  assert.deepEqual(question.options[0].does.carryout.map((entry) => entry.kind), ["letter", "order"]);
  assert.deepEqual(question.options[0].does.projects, [{ op: "open", name: "Joint staff talks" }]);
  assert.deepEqual(question.options[2].does, {});
  assert.deepEqual(readAdvisorAskBlock(null), { questions: [], problems: [] });
  assert.equal(readAdvisorAskBlock({ header: "x" }).problems.length, 1);
  // Held to what the player handed over.
  const narrow = readAdvisorAskBlock(askBlock, { peace: false, plans: false }).questions[0];
  assert.deepEqual(narrow.options[0].does.carryout.map((entry) => entry.kind), ["order"]);
  assert.equal(narrow.options[0].does.projects, undefined);
  // The reply's parser takes the block out of what the player reads.
  const reply = readFileSync(new URL("../GameUI/advisorReply.js", import.meta.url), "utf8");
  assert.match(reply, /extractFencedJson\(afterCarryOut, ADVISOR_ASK_FENCE, \{ streaming \}\)/);
});

test("the questions come out of the turn's own request and no other: the turn is still one request, and nothing asks again", () => {
  // The one request of the advisor's turn, counted: its questions are read from that reply.
  const turn = advisorSource.slice(advisorSource.indexOf("const askAdvisor = async"), advisorSource.indexOf("// The microphone (AdvisorMic)"));
  assert.ok(turn.length > 2000);
  assert.equal((turn.match(/await sendMessage\(/g) || []).length, 1, "one request a turn");
  assert.match(turn, /readAdvisorAskBlock\(askRaw,/);
  assert.match(turn, /ask: askRaw \} = parseAdvisorReply\(reply,/);
  assert.match(turn, /withAdvisorQuestions\(game, \[\.\.\.askedQuestions, \.\.\.operationQuestions\]\)/);
  // Answering one makes no request at all: none of the doors that ask a model is in it.
  const answer = advisorSource.slice(advisorSource.indexOf("const answerQuestion = async"), advisorSource.indexOf("useEffect(() => { messagesRef.current = messages; }, [messages]);"));
  assert.ok(answer.length > 2000);
  for (const asks of ["sendMessage(", "runTurn", "askAdvisor(", "sendAdvisorGroupMessage(", "checkAdvisorActionCompleteness(", "proposeAdvisorDeal(", "callAI(", "runJsonTask("]) {
    assert.equal(answer.includes(asks), false, `${asks} is not called to answer a question`);
  }
  assert.match(answer, /readCarryOutBlock\(Array\.isArray\(does\.carryout\) \? does\.carryout : null, \{ statements: false, drafts: 0, deals: false \}\)/, "what the option holds is carried out as written; never a deal, which its leader answers in a request");
  assert.match(answer, /await changeAutopilot\(\{ answer \}\);/);
  // And the notes' requests still make one each, with the question in it (below).
});

test("an option picked is applied with no request: the question goes, and what it holds is there to carry out", () => {
  const { questions } = readAdvisorAskBlock(askBlock, { idOf: (at) => `r1:ask:${at}` });
  let game = withAdvisorAutopilotMode(withAdvisorAutopilot({ country: "Syldavia", round: 4 }, true), "ask");
  game = withAdvisorQuestions(game, questions);
  assert.equal(pendingAdvisorQuestions(game).length, 1);
  assert.equal(withAdvisorQuestions(game, questions), game, "asked once");
  const [question] = pendingAdvisorQuestions(game);
  assert.deepEqual(question.options[0].does.carryout[1], { kind: "order", title: "Ratify the pact", text: "Lay the pact before parliament." });
  let requests = 0;
  const model = () => { requests += 1; };
  const answered = withAutopilotOp(game, { answer: { id: question.id, option: 0 } });
  assert.deepEqual(pendingAdvisorQuestions(answered), []);
  assert.deepEqual(advisorAutopilotNotes(answered), []);
  assert.equal(requests, 0, "pure data: no model is reached");
  assert.equal(typeof model, "function");
  assert.equal(withAutopilotOp(game, { answer: { id: question.id, option: 7 } }), game, "an option it has not is no answer");
  assert.equal(withAutopilotOp(game, { answer: { id: "another", option: 0 } }), game);
});

test("an answer in the player's own words is kept for the next request that is made anyway, read once, and then gone", () => {
  const { questions } = readAdvisorAskBlock(askBlock, { idOf: (at) => `r1:ask:${at}` });
  let game = withAdvisorAutopilotMode(withAdvisorAutopilot({ country: "Syldavia", round: 4 }, true), "ask");
  game = withAdvisorQuestions(game, questions);
  const answered = withAutopilotOp(game, { answer: { id: questions[0].id, other: "  Only if Borduria leaves the League first ", note: true } });
  assert.deepEqual(pendingAdvisorQuestions(answered), []);
  assert.deepEqual(advisorAutopilotNotes(answered), [{ question: "Borduria offers a defensive pact. Do we sign?", answer: "Only if Borduria leaves the League first" }]);
  // It rides in the advisor's next turn: the one request that turn already makes.
  const text = advisorAutopilotTurnText({ player: "Syldavia", ask: true, notes: advisorAutopilotNotes(answered) });
  assert.match(text, /Answered: Only if Borduria leaves the League first/);
  // Read with the round's claim (advisor.jsx), it is not sent twice.
  const read = withAutopilotOp(answered, { read: true });
  assert.deepEqual(advisorAutopilotNotes(read), []);
  assert.equal(withAutopilotOp(read, { read: true }), read);
  // Where the advisor's turn is not still to come this round, it rides in the skip instead, as the player's own
  // order: nothing is kept here for a turn that would come a round late.
  const asOrder = withAutopilotOp(game, { answer: { id: questions[0].id, other: "Refuse." } });
  assert.deepEqual(advisorAutopilotNotes(asOrder), []);
  assert.match(advisorSource, /else if \(question\.source !== "war" && !inSharedGame\(\) && advisorAutopilotDue\(game\)\) answer\.note = true;/);
  assert.match(advisorSource, /claimed = withAutopilotOp\(claimed, \{ read: true \}\);/);
  assert.match(advisorSource, /normalizeActionEntry\(\{ kind: "action", source: "order", status: "planned", text: ownOrder,/);
});

test("on its own turn the advisor does only the kinds handed over; peace, where the player decides, is put to them with its terms", () => {
  const carryOut = { orders: [{ title: "Mobilise", kind: "action" }], deeds: [{ kind: "letter", to: ["Borduria"], text: "Hello" }, { kind: "peace", to: ["Borduria"], terms: "white peace", text: "Enough." }, { kind: "statement", to: [], draft: 0 }], problems: [] };
  const all = advisorKindsOfReply(carryOut, { kinds: advisorAutopilotKinds({}) });
  assert.deepEqual([all.orders.length, all.deeds.map((deed) => deed.kind), all.peace.length], [1, ["letter", "peace", "statement"], 0]);
  const noDiplomacy = advisorKindsOfReply(carryOut, { kinds: { ...advisorAutopilotKinds({}), diplomacy: false, actions: false } });
  assert.deepEqual([noDiplomacy.orders.length, noDiplomacy.deeds.map((deed) => deed.kind)], [0, ["statement"]], "the player's side is written only through a switched-on kind");
  const asking = advisorKindsOfReply(carryOut, { kinds: advisorAutopilotKinds({}), ask: true });
  assert.deepEqual(asking.deeds.map((deed) => deed.kind), ["letter", "statement"]);
  assert.equal(asking.peace.length, 1, "by its kind, a fact of the entry: never by its words");
  const question = askOfPeace(asking.peace[0], { id: "r1:peace:0", words: { header: "Peace", question: "Offer peace to Borduria?", offer: "Offer these terms", wait: "Not now", waitNote: "Nothing is sent" } });
  assert.equal(question.recommended, true);
  assert.deepEqual(question.options.map((option) => option.label), ["Offer these terms", "Not now"]);
  assert.equal(question.options[0].description, "white peace");
  assert.deepEqual(question.options[0].does.carryout, [{ kind: "peace", to: ["Borduria"], terms: "white peace", text: "Enough." }]);
  assert.deepEqual(question.options[1].does, {});
  assert.match(advisorSource, /advisorKindsOfReply\(carryOut, \{ kinds: handedKinds, ask: asksFirst \}\)/);
  assert.match(advisorSource, /&& \(!autopilot \|\| handedKinds\.plans === true\);/);
});

test("a foreign note's question rides in the note's own request: a field of its answer, sent only in ask mode", () => {
  const off = withAdvisorNoteFields(IDLE_DIPLOMACY_TOOL, {});
  assert.equal(ADVISOR_QUESTION_FIELD in off.schema.properties, false);
  assert.equal(ADVISOR_QUESTION_FIELD in withAdvisorNoteFields(IDLE_DIPLOMACY_TOOL, { on: true }).schema.properties, false, "in full, there is no question to ask");
  assert.equal(ADVISOR_QUESTION_FIELD in withAdvisorNoteFields(IDLE_DIPLOMACY_TOOL, { ask: true }).schema.properties, false, "nor with diplomacy not handed over");
  const on = withAdvisorNoteFields(IDLE_DIPLOMACY_TOOL, { on: true, ask: true });
  assert.deepEqual(Object.keys(on.schema.properties).slice(-2), [ADVISOR_REPLY_FIELD, ADVISOR_QUESTION_FIELD], "new fields go last");
  assert.equal(on.schema.required.includes(ADVISOR_QUESTION_FIELD), false, "optional");
  // No bounds a provider refuses, anywhere in it.
  assert.doesNotMatch(JSON.stringify(ADVISOR_QUESTION_SCHEMA), /maxItems|minItems|maxLength|minLength|additionalProperties/);
  assert.equal(ADVISOR_QUESTION_FIELD in IDLE_DIPLOMACY_SCHEMA.properties, true);
  const payload = { chat: { title: "Pact" }, [ADVISOR_REPLY_FIELD]: "", [ADVISOR_QUESTION_FIELD]: { header: "Pact", question: "Borduria asks us to join its pact.", recommended: 2, options: [{ label: "Refuse", description: "Stay out", reply: "We must decline." }, { label: "Join", description: "Bound to Borduria", reply: "We accept." }, { label: "No reply written" }] } };
  // Whatever its shape, it never fails the note's answer: a refused answer would be asked for again, a request.
  assert.equal(validateGameplayPayload("idleDiplomacy", { chat: null, [ADVISOR_QUESTION_FIELD]: payload[ADVISOR_QUESTION_FIELD] }).valid, true);
  assert.equal(validateGameplayPayload("idleDiplomacy", { chat: null, [ADVISOR_QUESTION_FIELD]: { options: [{}] } }).valid, true);
  assert.doesNotMatch(JSON.stringify(ADVISOR_QUESTION_SCHEMA), /required/);
  const question = advisorNoteQuestion({ payload, on: true, ask: true, id: "ask-1", to: ["Borduria"], asked: "1936-03-03", round: 4 });
  assert.deepEqual({ source: question.source, to: question.to, recommended: question.recommended }, { source: "note", to: ["Borduria"], recommended: true });
  assert.deepEqual(question.options.map((option) => [option.label, option.does.reply]), [["Join", "We accept."], ["Refuse", "We must decline."]], "each option carries the reply it sends; one with none is no option");
  assert.equal(advisorNoteQuestion({ payload, on: true, ask: false, id: "a", to: ["Borduria"] }), null, "in full, nothing is asked");
  assert.equal(advisorNoteQuestion({ payload, on: false, ask: true, id: "a", to: ["Borduria"] }), null, "turned off while the request ran");
  assert.equal(advisorNoteQuestion({ payload: { ...payload, chat: null }, on: true, ask: true, id: "a", to: ["Borduria"] }), null, "no note, no question");
  assert.equal(advisorNoteQuestion({ payload, on: true, ask: true, id: "a", to: [] }), null);
  assert.match(advisorQuestionDirective("Syldavia"), /Large decisions are Syldavia's own/);
  // Both requests: still one each, the field and its block sent only then, and the reply not sent beside a question.
  for (const name of ["maybeSendIdleDiplomacy", "processPendingEventOutreach"]) {
    const start = gameplaySource.indexOf(`export const ${name} = async`);
    const body = gameplaySource.slice(start, gameplaySource.indexOf("\nexport const ", start + 20));
    assert.match(body, /const advisorAsks = advisorAnswers && advisorAsksFirst\(bundle\.game\);/, name);
    assert.match(body, /toolTransform: \(tool\) => withAdvisorNoteFields\(tool, \{ on: advisorAnswers, ask: advisorAsks \}\)/, name);
    assert.match(body, /\(advisorAsks \? `\\n\\n\$\{advisorQuestionDirective\(/, name);
    assert.match(body, /Question \? null : advisorReplyMessage\(\{/, name);
    assert.equal((body.match(/runJsonTask\("idleDiplomacy"/g) || []).length, 1, `${name} still makes one request`);
  }
});

test("a war's question is kept by what it is, its answer is the decision the engine fights by, and the player's own words decide nothing of it", () => {
  let game = withAdvisorAutopilotMode(withAdvisorAutopilot({ country: "Syldavia", round: 4 }, true), "ask");
  const asks = [
    { owner: "Syldavia", kind: "offensive", key: "offensive|borduria", foes: ["Borduria"], proposes: "attack", date: "1936-03-10" },
    { owner: "Syldavia", kind: "callUpBeyond", key: "callUpBeyond|borduria", foes: ["Borduria"], date: "1936-03-12" },
    { owner: "Borduria", kind: "offensive", key: "offensive|syldavia", foes: ["Syldavia"], proposes: "attack" },
  ];
  game = withWarAsks(game, asks, { round: 5 });
  const waiting = pendingAdvisorQuestions(game);
  assert.deepEqual(waiting.map((question) => [question.source, question.kind, question.owner, question.asked]), [["war", "offensive", "Syldavia", "1936-03-10"], ["war", "callUpBeyond", "Syldavia", "1936-03-12"]], "only the player's own; nobody else's is theirs to answer");
  assert.equal("question" in waiting[0], false, "no words are kept: the panel words it in the player's language");
  assert.deepEqual(advisorWarChoices("offensive"), ["defend", "attack", "all-out"]);
  assert.match(advisorQuestionWords(waiting[0]), /Whether Syldavia's army goes over to the attack against Borduria\./);
  // In full, or with the army not handed over, nothing is asked.
  assert.equal(withWarAsks(withAdvisorAutopilot({ country: "Syldavia" }, true), asks).advisorAutopilot.questions, undefined);
  assert.deepEqual(pendingAdvisorQuestions(withWarAsks(withAdvisorAutopilotKind(withAdvisorAutopilotMode(withAdvisorAutopilot({ country: "Syldavia" }, true), "ask"), "army", false), asks)), []);
  // An answer.
  game = withAutopilotOp(game, { answer: { id: waiting[0].id, choice: "all-out" } });
  assert.deepEqual(advisorWarAnswers(game), [{ key: "offensive|borduria", choice: "all-out" }]);
  assert.deepEqual(advisedForces(game).answers, [{ owner: "Syldavia", key: "offensive|borduria", choice: "all-out" }]);
  assert.equal(withAutopilotOp(game, { answer: { id: waiting[1].id, choice: "perhaps" } }), game, "a choice it has not is no answer: it still waits");
  // Its own words decide nothing of the war (words are no choice): the question is off the list, no answer is kept,
  // no note goes to the advisor (which moves no troops), and the engine may ask it again.
  const before = advisorWarAnswers(game);
  game = withAutopilotOp(game, { answer: { id: waiting[1].id, other: "Yes, call up everyone now", note: true } });
  assert.deepEqual(advisorWarAnswers(game), before, "nothing decided");
  assert.deepEqual(advisedForces(game).answers, [{ owner: "Syldavia", key: "offensive|borduria", choice: "all-out" }], "the engine reads no decision of it");
  assert.deepEqual(pendingAdvisorQuestions(game), []);
  assert.deepEqual(advisorAutopilotNotes(game), [], "not the advisor's to act on");
  assert.equal(withWarAsks(game, asks).advisorAutopilot.questions.length, 1, "still undecided: asked again where the engine still asks");
  assert.equal(withWarAsks(game, asks).advisorAutopilot.questions[0].kind, "callUpBeyond");
  // They are the player's own order to the next time skip, in the request it makes anyway.
  assert.match(advisorOwnAnswerOrder(waiting[1], "Yes, call up everyone now"), /^Yes, call up everyone now \(My decision on: Whether Syldavia calls up men/);
  assert.match(advisorSource, /else if \(question\.source !== "war" && !inSharedGame\(\) && advisorAutopilotDue\(game\)\) answer\.note = true;\s+else ownOrder = advisorOwnAnswerOrder\(question, other\);/);
  // The turn puts them with its own write, from the engine's run: no request.
  assert.match(gameplaySource, /const nextGameAsked = withWarAsks\(nextGameKept, turnForces\?\.asks, \{/);
  assert.match(gameplaySource, /game: nextGameAsked,/);
});

test("the Army switch is the one gate on the player's troops: with it off the advisor's orders and operations move none, and in ask mode an operation is put to the player", () => {
  const armyOff = { diplomacy: true, actions: true, plans: true, statements: true, army: false, navy: true, air: true };
  // Its turn is told the army is the player's: every troop order and every military operation.
  const text = advisorAutopilotTurnText({ player: "Syldavia", kinds: armyOff });
  assert.match(text, /Syldavia keeps the army: every order that moves, raises or stands down troops, and every military operation in their own hands/);
  assert.match(advisorAutopilotTurnText({ player: "Syldavia", kinds: armyOff, ask: true }), /entries exactly as the projects block writes them, none of them an operation/);
  assert.doesNotMatch(advisorAutopilotTurnText({ player: "Syldavia" }), /none of them an operation/);
  // Its projects block, by each entry's kind alone.
  const operation = { op: "create", name: "Operation Thunder", kind: "operation", summary: "Take the pass" };
  const nested = { op: "create", project: { name: "Operation Gale", kind: "operation" } };
  const project = { op: "create", name: "Dams", kind: "project" };
  assert.deepEqual([operation, nested, project, { op: "update", name: "Dams", funding: "high" }].map(opensOperation), [true, true, false, false]);
  assert.deepEqual(advisorProjectsOfReply([operation, project, nested], { kinds: armyOff }), { ops: [project], operations: [], refused: [operation, nested] }, "army kept: no operation opened");
  const armyOn = { ...armyOff, army: true };
  assert.deepEqual(advisorProjectsOfReply([operation, project], { kinds: armyOn }), { ops: [operation, project], operations: [], refused: [] }, "in full, as before");
  assert.deepEqual(advisorProjectsOfReply([operation, project], { kinds: armyOn, ask: true }), { ops: [project], operations: [operation], refused: [] }, "ask: put to the player");
  const words = { header: "Operation", question: "Open the operation Operation Thunder?", open: "Open it", openNote: "x", wait: "Not now", waitNote: "Nothing is opened" };
  const asked = askOfOperation(operation, { id: "r1:operation:0", asked: "1936-03-03", round: 4, words });
  assert.deepEqual(asked.options.map((option) => [option.label, option.does]), [["Open it", { projects: [operation] }], ["Not now", {}]]);
  assert.equal(asked.recommended, true);
  // An ask block's options open no operation with the army kept.
  const block = [{ header: "War", question: "Strike first?", options: [{ label: "Strike", projects: [operation, project] }, { label: "Wait" }] }];
  assert.deepEqual(readAdvisorAskBlock(block, { army: false }).questions[0].options.find((option) => option.label === "Strike").does.projects, [project]);
  assert.deepEqual(readAdvisorAskBlock(block, { army: true }).questions[0].options.find((option) => option.label === "Strike").does.projects, [operation, project]);
  // An order the advisor queued on its own commands the player's troops only with the army handed over; the player's own always.
  const game = withAdvisorAutopilotKind(withAdvisorAutopilot({ country: "Syldavia" }, true), "army", false);
  assert.equal(orderCommandsTroops({ id: "o1", byAdvisor: true }, game, "Syldavia"), false);
  assert.equal(orderCommandsTroops({ id: "o1" }, game, "Syldavia"), true);
  assert.equal(orderCommandsTroops({ id: "o1", byAdvisor: true }, withAdvisorAutopilotKind(game, "army", true), "Syldavia"), true);
  assert.equal(orderCommandsTroops({ id: "o1", byAdvisor: true }, withAutopilotOp(game, { on: true }, "Borduria"), "Borduria"), true, "a seat's own menu");
  // Wired: the skip's order owners, the panel's projects block and its questions.
  assert.match(gameplaySource, /return owner && orderCommandsTroops\(action, baseGame, owner\) \? owner : "";/);
  assert.match(advisorSource, /advisorProjectsOfReply\(projectsProposal, \{ kinds: handedKinds, ask: asksFirst \}\)/);
  assert.match(advisorSource, /proposal: projectsToApply,/);
  assert.match(advisorSource, /withAdvisorQuestions\(game, \[\.\.\.askedQuestions, \.\.\.operationQuestions\]\)/);
  assert.match(advisorSource, /plans: handedKinds\.plans, army: handedKinds\.army \}\)\.questions/);
});

test("a shared game's players each have their own menu, and each sees only their own", () => {
  let game = { country: "Latvia", humanCountries: ["Latvia", "Russia"] };
  game = withAutopilotOp(game, { on: true }, "Russia");
  game = withAutopilotOp(game, { mode: "ask" }, "russia");
  assert.equal(advisorAutopilotOn(game), false, "the host's own is untouched");
  assert.deepEqual(game[SEAT_AUTOPILOT_FIELD], { Russia: { on: true, mode: "ask" } });
  assert.deepEqual(autopilotRecordOf(game, "RUSSIA"), { on: true, mode: "ask" });
  game = withAutopilotOp(game, { on: true }, "Latvia");
  assert.deepEqual(advisedForces(game, ["Latvia", "Russia"]), { land: ["Latvia", "Russia"], sea: ["Latvia", "Russia"], air: ["Latvia", "Russia"], ask: ["Russia"], answers: [] });
  assert.deepEqual(advisedForces(game, ["Latvia"]).land, ["Latvia"], "a seat nobody holds now is nobody's to lead by its old menu");
  const seen = autopilotSeenBy(game, "Russia");
  assert.deepEqual(seen[ADVISOR_AUTOPILOT_FIELD], { on: true, mode: "ask" });
  assert.equal(SEAT_AUTOPILOT_FIELD in seen, false);
  assert.deepEqual(autopilotSeenBy(game, "Latvia")[ADVISOR_AUTOPILOT_FIELD], { on: true });
  assert.equal(ADVISOR_AUTOPILOT_FIELD in autopilotSeenBy(game, "Estonia"), false);
  assert.equal(withAutopilotOp(game, { nothing: 1 }, "Russia"), game);
});
