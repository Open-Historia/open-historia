// "Advisor runs my country": the switch on the game, the once-a-round claim
// that keeps its turn to one request, and the field a foreign note's own
// request answers in for the player while it is on (advisorAutopilot.js).
// Run: node --test src/Game/AI/advisorAutopilot.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ADVISOR_AUTOPILOT_FIELD,
  ADVISOR_REPLY_FIELD,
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
  assert.match(main, /buildAdvisorSystemPrompt\(\{ recipient: storedRecipient, currentQuestion: userMessage, noLookups: noLookups === true \}\)/);
});

test("both foreign-note requests fold the advisor's reply in, and ask for it only while it is on", () => {
  // The quiet-moment pulse and the event reaction: each reads the switch, sends
  // the field and the block only then, and re-reads the switch before using it.
  for (const name of ["maybeSendIdleDiplomacy", "processPendingEventOutreach"]) {
    const start = gameplaySource.indexOf(`export const ${name} = async`);
    assert.ok(start > 0, name);
    const body = gameplaySource.slice(start, gameplaySource.indexOf("\nexport const ", start + 20));
    assert.match(body, /const advisorAnswers = advisorAutopilotOn\(bundle\.game\) && humanCountriesOf\(bundle\.game\)\.length <= 1;/, name);
    assert.match(body, /toolTransform: \(tool\) => withAdvisorReplyField\(tool, advisorAnswers\)/, name);
    assert.match(body, /\(advisorAnswers \? `\\n\\n\$\{advisorReplyDirective\(/, name);
    assert.match(body, /on: advisorAnswers && advisorAutopilotOn\(await readGameData\(\{ force: true \}\)/, name);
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
  assert.match(gameplaySource, /game: nextGameKept,/);
});
