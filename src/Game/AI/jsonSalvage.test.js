/*! Open Historia — model-output JSON salvage tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/jsonSalvage.test.js
//
// Runs without node_modules: jsonSalvage.js is import-free.

import test from "node:test";
import assert from "node:assert/strict";
import {
  ANSWER_SENTINEL,
  ANSWER_SENTINEL_DIRECTIVE,
  extractJsonPayload,
  parseLooseJson,
  parseWithoutTrailingFields,
  repairLooseJson,
  stripBeforeSentinel,
  unwrapMimickedToolCall,
} from "./jsonSalvage.js";

const TOOL = "submit_jump_result";

test("well-formed output is returned untouched", () => {
  const parsed = extractJsonPayload('{"stopDate":"2032-11-02","events":[]}');
  assert.deepEqual(parsed, { stopDate: "2032-11-02", events: [] });
});

test("an intact block still wins over a later unterminated one", () => {
  const parsed = extractJsonPayload('{"stopDate":"2032-11-02"} and then {"stopDate":"bad"');
  assert.deepEqual(parsed, { stopDate: "2032-11-02" });
});

// The reported nemotron failure: the model mimicked a tool call, opened TWO
// arrays around it and closed only one. Every byte of the turn was there —
// 16 events and their projectOps — and all of it fell back for one bracket.
test("a mimicked tool call missing its outer bracket still yields the arguments", () => {
  const raw = `[
[
{
"name":"submit_jump_result",
"parameters":{
"events":[{"date":"2032-11-01","title":"Hyperion battalion assigned","description":"Deployed."}],
"stopDate":"2032-11-02",
"summary":"A wave of programme initiations.",
"clearActions":true,
"interactive":null,
"diplomaticOutreach":[]
}
}
]`;
  const args = unwrapMimickedToolCall(extractJsonPayload(raw), TOOL);
  assert.equal(args.stopDate, "2032-11-02");
  assert.equal(args.events.length, 1);
  assert.equal(args.clearActions, true);
});

// A player's log (a small local model behind koboldcpp): after its lookup
// rounds the model "answered … without calling the output function" and wrote
// the call out as text, in the OpenAI wire's own shape. The Projects board
// rejected it, "$ must be object; received array", and held a turn whose
// events were already written. The envelope below is the one in that log.
const wireCall = (args, name = TOOL) => `[
{
"id": "call_001",
"type": "function",
"function": {
"name": ${JSON.stringify(name)},
"arguments": ${args}
}
}
]`;

test("an answer written as the wire's own tool call yields the arguments", () => {
  const raw = wireCall(`{
"events": [
{
"date": "2014-04-25",
"title": "Putin Travels to Army Bases for Reforms",
"description": "Vladimir Putin departed for multiple army garrisons.",
"playerRelated": true,
"impacts": { "actionIds": ["order-0-muufk1ha-2mpuvlu"] }
}
],
"stopDate": "2014-05-25",
"summary": "The period saw the implementation of military reforms."
}`);
  const parsed = extractJsonPayload(raw);
  assert.ok(Array.isArray(parsed), "the text itself parses to the array the schema refused");
  const args = unwrapMimickedToolCall(parsed, TOOL);
  assert.equal(args.stopDate, "2014-05-25");
  assert.equal(args.events.length, 1);
  assert.deepEqual(args.events[0].impacts.actionIds, ["order-0-muufk1ha-2mpuvlu"]);
});

test("the wire's call is unwrapped whether its arguments are an object or the JSON string the wire carries", () => {
  const payload = { stopDate: "2014-05-25", events: [{ title: "Путин начал инспекцию военных баз" }] };
  const asString = wireCall(JSON.stringify(JSON.stringify(payload)));
  assert.deepEqual(unwrapMimickedToolCall(extractJsonPayload(asString), TOOL), payload);
  const asObject = wireCall(JSON.stringify(payload));
  assert.deepEqual(unwrapMimickedToolCall(extractJsonPayload(asObject), TOOL), payload);
  // Not in an array, and without the id and type a model may leave out.
  const bare = { function: { name: TOOL, arguments: payload } };
  assert.deepEqual(unwrapMimickedToolCall(bare, TOOL), payload);
  assert.deepEqual(unwrapMimickedToolCall({ index: 0, id: "call_1", type: "function", function: { name: TOOL, arguments: payload } }, TOOL), payload);
});

test("a wire call to another function is not the answer", () => {
  // A lookup the model wrote out instead of making: there is no payload in it.
  const lookup = extractJsonPayload(wireCall('{"owner": "Russian Federation", "limit": 100}', "list_regions"));
  assert.equal(unwrapMimickedToolCall(lookup, TOOL), lookup);
});

test("only a wire call is unwrapped: a payload with a field named function is left alone", () => {
  const payload = { stopDate: "2014-05-25", events: [] };
  // With no tool to check the name against, the call has to be nothing but a call.
  assert.deepEqual(unwrapMimickedToolCall([{ id: "call_001", type: "function", function: { name: "anything", arguments: payload } }], null), payload);
  const withMore = { id: "call_001", type: "function", function: { name: "anything", arguments: payload, note: "extra" } };
  assert.equal(unwrapMimickedToolCall(withMore, null), withMore);
  // Fields the wire does not have beside `function`: a payload of its own.
  const record = { function: { name: TOOL, arguments: payload }, summary: "A quarter passes." };
  assert.equal(unwrapMimickedToolCall(record, TOOL), record);
  const otherType = { id: "call_001", type: "custom", function: { name: TOOL, arguments: payload } };
  assert.equal(unwrapMimickedToolCall(otherType, TOOL), otherType);
  // Arguments that are no object leave the answer as it was, for the schema to refuse.
  for (const args of ["not json", [payload], 7, null]) {
    const call = { id: "call_001", type: "function", function: { name: TOOL, arguments: args } };
    assert.equal(unwrapMimickedToolCall(call, TOOL), call);
  }
});

test("a brace inside a string is not counted as structure", () => {
  const parsed = extractJsonPayload('Here you go: {"summary":"the {plan} is set","events":[{"title":"a [b] c"}]} done.');
  assert.equal(parsed.summary, "the {plan} is set");
  assert.equal(parsed.events[0].title, "a [b] c");
});

test("a comma inside a string does not disqualify the envelope", () => {
  const parsed = extractJsonPayload('[[{"summary":"US, Canada, Australia"}]');
  assert.deepEqual(parsed, [[{ summary: "US, Canada, Australia" }]]);
});

// Everything below is a genuinely truncated response. Closing these off would
// hand the engine a shortened turn dressed up as a complete one, so salvage
// must decline and let the caller fall back.
test("a response cut off mid-string is not salvaged", () => {
  assert.equal(
    extractJsonPayload('{"stopDate":"2032-11-02","events":[{"title":"One"},{"title":"Tw'),
    null,
  );
});

test("a response cut off between values is not salvaged", () => {
  assert.equal(extractJsonPayload('{"events":[{"title":"One"},{"title":"Two"}'), null);
});

test("a response cut off on a dangling comma is not salvaged", () => {
  assert.equal(extractJsonPayload('{"events":[{"title":"One"}],'), null);
});

test("a response cut off mid-number is not salvaged", () => {
  assert.equal(extractJsonPayload('{"events":[{"title":"One","progress":7'), null);
});

test("unsalvageable text still returns null", () => {
  assert.equal(extractJsonPayload("I'm sorry, I can't produce that."), null);
});

test("an unclosed object is not salvaged even when it ends on a closed value", () => {
  assert.equal(extractJsonPayload('{"events":[{"title":"One"}]'), null);
});

test("an unclosed array mid-list is not salvaged", () => {
  assert.equal(extractJsonPayload('[{"title":"One"},{"title":"Two"}'), null);
});

test("a complete inner list inside the unclosed envelope is kept whole", () => {
  const parsed = extractJsonPayload('[[{"a":1},{"b":2}]');
  assert.deepEqual(parsed, [[{ a: 1 }, { b: 2 }]]);
});

test("a bare unclosed bracket is not salvaged", () => {
  assert.equal(extractJsonPayload("[["), null);
});

// ---------------------------------------------------------------------------
// The answer sentinel
//
// <think> tags only help when a model emits them. Several do not — they narrate
// the plan as ordinary content and never switch to answering (a 192-second,
// correct, entirely useless plan ending "Let's craft 11 events"). The sentinel
// gives such a model a defined moment to stop, and gives us a cut point that
// does not depend on guessing where prose ends.

test("everything before the sentinel is discarded", () => {
  const reply = `We need to produce JSON with 11 events. Let's craft them.
${ANSWER_SENTINEL}
{"summary":"A quarter passes.","events":[]}`;
  assert.deepEqual(extractJsonPayload(reply), { summary: "A quarter passes.", events: [] });
});

// A model that restates the instruction while planning would otherwise have its
// own plan read as the answer, so the LAST marker wins, not the first.
test("a sentinel quoted inside the reasoning does not win", () => {
  const reply = `First I will think, then I write ${ANSWER_SENTINEL} followed by the object.
Still planning here: 11 events, dates spread across the span.
${ANSWER_SENTINEL}
{"summary":"real answer","events":[]}`;
  assert.deepEqual(extractJsonPayload(reply), { summary: "real answer", events: [] });
});

test("stripBeforeSentinel leaves text without a sentinel untouched", () => {
  // Every model that already answers correctly must be unaffected.
  assert.equal(stripBeforeSentinel('{"a":1}'), '{"a":1}');
  assert.equal(stripBeforeSentinel(""), "");
  assert.equal(stripBeforeSentinel(null), "");
  assert.deepEqual(extractJsonPayload('{"summary":"no sentinel needed"}'), { summary: "no sentinel needed" });
});

test("the sentinel composes with the existing think-block stripping", () => {
  const reply = `<think>internal</think>
${ANSWER_SENTINEL}
{"summary":"both handled"}`;
  assert.deepEqual(extractJsonPayload(reply), { summary: "both handled" });
});

test("the directive actually names the marker it asks for", () => {
  assert.ok(ANSWER_SENTINEL_DIRECTIVE.includes(ANSWER_SENTINEL));
});

// A DeepSeek V4 Flash field report: copying the board prompt's `Operation "Name"`
// title into its answer left one unescaped pair of quotes, and the whole reply
// stopped being JSON — which held the turn. Verbatim from the log.
test("a quote copied into a string without its backslash no longer sinks the reply", () => {
  const raw = '{"projectOps":[{"op":"update","projectId":"project-0-mtuaa589-l1rt3ud","name":"Operation "Саммит Нормандской четвёрки"","eventIndex":0,"progress":18,"lastUpdate":"Инициатива начала реализацию."}]}';
  const parsed = extractJsonPayload(raw);
  assert.equal(parsed?.projectOps?.[0]?.name, 'Operation "Саммит Нормандской четвёрки"');
  assert.equal(parsed.projectOps[0].projectId, "project-0-mtuaa589-l1rt3ud");
  assert.equal(parsed.projectOps[0].progress, 18);
});

test("a quote mid-string is content; only a quote before a separator closes the string", () => {
  assert.deepEqual(
    extractJsonPayload('{"note":"he called it "the plan" in public","ok":true}'),
    { note: 'he called it "the plan" in public', ok: true },
  );
});

test("quotes that were escaped properly are left exactly as they were", () => {
  assert.deepEqual(extractJsonPayload('{"note":"a \\"b\\" c"}'), { note: 'a "b" c' });
});

test("extractJsonArray: strict first, then the repairs, then the first balanced array in the text", async () => {
  const { extractJsonArray } = await import("./jsonSalvage.js");
  assert.deepEqual(extractJsonArray("[]"), []);
  assert.deepEqual(extractJsonArray('[{"a":1}]'), [{ a: 1 }]);
  assert.deepEqual(extractJsonArray('[{"a":1},]'), [{ a: 1 }], "a trailing comma is repaired");
  assert.deepEqual(extractJsonArray("[{“a”:“b”}]"), [{ a: "b" }], "smart quotes are repaired");
  assert.deepEqual(extractJsonArray('[{"a":1}] // nothing else moved'), [{ a: 1 }], "a remark after the array is ignored");
  assert.deepEqual(extractJsonArray('Here you go: [{"a":1}] and [{"b":2}]'), [{ a: 1 }], "the first array wins");
  assert.deepEqual(extractJsonArray('{"wrapper":true} [{"a":1}]'), [{ a: 1 }], "an object before the array is skipped");
  assert.equal(extractJsonArray('{"a":1}'), null, "an object alone is not an array");
  assert.equal(extractJsonArray("no json here"), null);
  assert.equal(extractJsonArray(""), null);
});

// ---------------------------------------------------------------------------
// An answer written as a JavaScript object rather than as JSON.
//
// The first real time skip asked of Gemini as JSON text wrote its events as
// JSON and its unit ops, three levels down, with no quotes on their keys. The
// whole answer stopped parsing, and the skip cost a second request.

test("the answer a real skip wrote, bare keys three levels down, is read", () => {
  const written = `{
  "events": [
    {
      "date": "2016-01-05",
      "title": "United States Army Initiates Exercise Northern Vanguard",
      "impacts": {
        "actionIds": ["probe-order-1"],
        "unitOps": [
          {
            op: "spawn",
            unit: {
              name: "Northern Vanguard Task Force",
              type: "armor",
              strength: 100,
              at: "Fort Drum, New York"
            }
          }
        ]
      }
    }
  ],
  "stopDate": "2016-01-31"
}`;
  assert.throws(() => JSON.parse(written), "it is not JSON as written");
  const read = extractJsonPayload(written);
  assert.equal(read.events[0].impacts.unitOps[0].op, "spawn");
  assert.deepEqual(read.events[0].impacts.unitOps[0].unit, { name: "Northern Vanguard Task Force", type: "armor", strength: 100, at: "Fort Drum, New York" });
  assert.equal(read.stopDate, "2016-01-31");
  assert.deepEqual(parseLooseJson(written), read);
});

test("bare keys, single quotes, comments, trailing commas and a copied ? are each repaired", () => {
  assert.deepEqual(parseLooseJson('{a: 1, b_2: "x", $c: [true, null]}'), { a: 1, b_2: "x", $c: [true, null] });
  assert.deepEqual(parseLooseJson("{'name': 'O\\'Brien', 'quote': 'he said \"no\"'}"), { name: "O'Brien", quote: 'he said "no"' });
  assert.deepEqual(parseLooseJson('{"a": 1, // the first\n "b": 2 /* and the second */}'), { a: 1, b: 2 });
  assert.deepEqual(parseLooseJson('{"a": [1, 2,], "b": {"c": 3,},}'), { a: [1, 2], b: { c: 3 } });
  assert.deepEqual(parseLooseJson('{"note"?: "kept", regionName?: "Terespol", "ok" ? : true}'), { note: "kept", regionName: "Terespol", ok: true });
  assert.deepEqual(parseLooseJson('[{op: "move", unitId: "u-1"}, {op: "remove", unitId: "u-2"}]'), [{ op: "move", unitId: "u-1" }, { op: "remove", unitId: "u-2" }]);
});

test("nothing inside a string is touched", () => {
  const text = '{note: "op: spawn, unit: {name: x} // not a comment", "path": "C:/a/*b*/c", q: "is it? : yes", \'s\': "it\'s"}';
  assert.deepEqual(parseLooseJson(text), {
    note: "op: spawn, unit: {name: x} // not a comment",
    path: "C:/a/*b*/c",
    q: "is it? : yes",
    s: "it's",
  });
});

test("a bare word that is not a key is left alone, so what was not an object still does not parse", () => {
  assert.equal(repairLooseJson('{"a": tru, "b": 1}'), '{"a": tru, "b": 1}', "a value is never quoted for the model");
  assert.equal(parseLooseJson('{"a": tru, "b": 1}'), null);
  assert.equal(repairLooseJson("[north, south]"), "[north, south]", "words in a list are not keys");
  assert.equal(parseLooseJson("Here is the plan: move the army."), null);
  assert.equal(parseLooseJson(""), null);
});

test("well-formed JSON is never rewritten: the repair is only tried after a strict parse fails", () => {
  const text = '{"a":"x: y","b":[1,2],"c":{"d":"it\'s // fine"}}';
  assert.deepEqual(parseLooseJson(text), JSON.parse(text));
  assert.equal(repairLooseJson(text), text, "and would have come back as it was");
});

test("an answer cut off mid-object is still not an answer", () => {
  assert.equal(parseLooseJson('{events: [{title: "A war", impacts: {unitOps: [{op: "move"'), null, "a shortened turn is never applied as the whole one");
});

// ---------------------------------------------------------------------------
// The long text at the end of a time skip's answer. A skip is one request, and
// it carries the agents' reports and the history document's fold last: the
// longest free text in the answer, and what an answer that runs out of room
// loses. Neither may cost the turn written in full before it.

// Built from character codes, so no escape here depends on how this file was
// written out.
const BACKSLASH = String.fromCharCode(92);
const LINE_BREAK = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
const TURN_EVENTS = [
  { date: "2016-01-05", title: "A depot opens", description: "A depot opens at the railhead.", impacts: { unitOps: [{ op: "move", unitId: "u1", at: "Denver" }] } },
  { date: "2016-01-09", title: "Talks stall", description: "Talks stall in Geneva." },
];
const TURN = `{"events":${JSON.stringify(TURN_EVENTS)},"stopDate":"2016-01-31","summary":"A quiet month.","warUpdates":""`;
const REPORTS = ',"agentReports":[{"agent":"agent_1","exchanges":[]}]';
const RIDERS = ["agentReports", "history"];

test("a line break or a tab written straight into a string is read as the text it is", () => {
  const written = `${TURN}${REPORTS},"history":{"summary":"S","document":"2015 to 2016${LINE_BREAK}${LINE_BREAK}${TAB}The corridor opened."}}`;
  assert.throws(() => JSON.parse(written), "not JSON as written");
  const parsed = extractJsonPayload(written);
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.history.document, `2015 to 2016${LINE_BREAK}${LINE_BREAK}${TAB}The corridor opened.`, "the same text, with its breaks");
  // With a quote copied in bare as well: both repairs together.
  const both = extractJsonPayload(`${TURN},"history":{"summary":"S","document":"The "Northern" line.${LINE_BREAK}It opened."}}`);
  assert.equal(both.history.document, `The "Northern" line.${LINE_BREAK}It opened.`);
  // An escape that was written is left exactly as it was.
  const escaped = `${TURN},"history":{"summary":"S","document":"One${BACKSLASH}nTwo"}}`;
  assert.deepEqual(extractJsonPayload(escaped), JSON.parse(escaped));
  // Outside a string a line break is only layout, and stays that.
  assert.equal(repairLooseJson(`{${LINE_BREAK}  "a": 1${LINE_BREAK}}`), `{${LINE_BREAK}  "a": 1${LINE_BREAK}}`);
});

test("an answer broken or cut off inside a rider keeps the turn before it", () => {
  // Cut off in the history document: the reports before it are complete.
  const inHistory = `${TURN}${REPORTS},"history":{"summary":"S","document":"2015 to 2016${BACKSLASH}nThe corridor ope`;
  assert.equal(extractJsonPayload(inHistory), null, "not readable as it stands");
  const first = parseWithoutTrailingFields(inHistory, RIDERS);
  assert.deepEqual(first.dropped, ["history"]);
  assert.deepEqual(first.value.events, TURN_EVENTS, "every event, whole");
  assert.equal(first.value.stopDate, "2016-01-31");
  assert.equal(first.value.agentReports.length, 1, "and the reports that were finished");
  assert.equal("history" in first.value, false);

  // Broken by a bare quote, then cut off.
  const brokenThenCut = parseWithoutTrailingFields(`${TURN}${REPORTS},"history":{"summary":"S","document":"The "Northern" corridor ope`, RIDERS);
  assert.deepEqual(brokenThenCut.dropped, ["history"]);

  // Cut off in the reports: nothing after them was begun.
  const inReports = parseWithoutTrailingFields(`${TURN},"agentReports":[{"agent":"agent_1","exchanges":[{"counterpart":"Fra`, RIDERS);
  assert.deepEqual(inReports.dropped, ["agentReports"]);
  assert.deepEqual(inReports.value.events, TURN_EVENTS);
  assert.equal("agentReports" in inReports.value, false);

  // A report that talks about "history": the key is found by where it stands,
  // not by the word.
  const talkative = parseWithoutTrailingFields(`${TURN},"agentReports":[{"agent":"agent_1","exchanges":[{"counterpart":"France","messages":[{"speaker":"Russia","text":"We spoke of the "history": of it`, RIDERS);
  assert.deepEqual(talkative.dropped, ["agentReports"]);
});

test("a turn cut off before its riders is never closed and applied", () => {
  // The rule balancedJsonCandidates keeps: a turn lands as it was written or
  // not at all. Only what comes AFTER the whole turn may be let go.
  assert.equal(parseWithoutTrailingFields(`{"events":${JSON.stringify(TURN_EVENTS)},"stopDate":"2016-01-31","summary":"A quiet mon`, RIDERS), null, "cut off in the summary");
  assert.equal(parseWithoutTrailingFields(`{"events":[${JSON.stringify(TURN_EVENTS[0])},{"date":"2016-01-09","title":"Talks st`, RIDERS), null, "cut off in the events");
  // An event that happens to name a rider does not make one.
  const named = `{"events":[{"date":"2016-01-05","title":"History","description":"The word ${BACKSLASH}"history${BACKSLASH}": appears, and agentReports too."}],"stopDate":"2016-01-31","summary":"S."${REPORTS},"history":{"summary":"S","document":"broken "quote`;
  const rescued = parseWithoutTrailingFields(named, RIDERS);
  assert.deepEqual(rescued.dropped, ["history"]);
  assert.equal(rescued.value.events.length, 1);
  assert.equal(rescued.value.agentReports.length, 1);
  // Nothing to cut, nothing returned: an answer without riders that does not
  // parse is simply not an answer, and one that parses is never passed here.
  assert.equal(parseWithoutTrailingFields(`{"events":[],"stopDate":"2016-01-31","summary":"S"`, RIDERS), null);
  assert.equal(parseWithoutTrailingFields("no object here", RIDERS), null);
  assert.equal(parseWithoutTrailingFields(`${TURN}${REPORTS}}`, []), null, "and no riders named means none to drop");
});

// ---- The answer is the object the contract asks for (a player's log, 2026-10-12) -----------------
// A time skip on an OpenAI-compatible endpoint came back as the model's
// planning, some thirty thousand characters of it, with small JSON in it. The
// first fragment that parsed was taken for the answer and the skip fell back
// with "$.events is required." The words below are that log's.

const PLANNING = [
  "The previous answer failed validation - it seems I returned an array instead of an object. Let me construct the correct JSON object now.",
  "",
  "I need to produce the submit_jump_result JSON object with:",
  "- summary (string)",
  '- stopDate: "2016-01-04"',
  "- events: 3-6 events",
  "",
  '3. Jan 3: President Obama signs directive establishing joint anti-kaiju program (the player\'s order outcome). actionIds: ["action-0-mv5syueg-okgdywp"]. Build marker: "Joint Anti-Kaiju Program Office" at region: Washington DC, country: United States.',
  'unitOps: {"op":"spawn","unit":{"name":"Armed Forces of the Philippines Joint Task Force Kalasag","type":"infantry","at":"city: Manila, country: Philippines"}} and then the storyline.',
  'Both allowed: "impacts.createdChats when an event prompts it, diplomaticOutreach for an approach of their own".',
].join("\n");
const ANSWER = { summary: "Three days.", stopDate: "2016-01-04", events: [{ date: "2016-01-02", title: "Landfall at Manila Bay", description: "It came ashore at dawn." }] };
const REQUIRED = ["events", "stopDate", "summary"];
const fit = (value) => (value && typeof value === "object" && !Array.isArray(value) ? REQUIRED.filter((key) => value[key] !== undefined).length : 0);
const byContract = (text, options = {}) => extractJsonPayload(text, { prefer: fit, fullFit: REQUIRED.length, ...options });

test("without a contract to go by, the first fragment of the planning is what was taken", () => {
  // What the reader did, and still does for a caller that names no contract.
  assert.equal(extractJsonPayload(`${PLANNING}\n\n${JSON.stringify(ANSWER)}`).op, "spawn");
});

test("planning followed by the answer: the answer is taken, wherever it stands", () => {
  assert.deepEqual(byContract(`${PLANNING}\n\n${JSON.stringify(ANSWER)}`), ANSWER);
  assert.deepEqual(byContract(`${PLANNING}\n\n\`\`\`json\n${JSON.stringify(ANSWER, null, 2)}\n\`\`\`\nThat is the turn.`), ANSWER);
  // In the middle, with more planning after it.
  assert.deepEqual(byContract(`${PLANNING}\n${JSON.stringify(ANSWER)}\nCount check: {"ok":true}`), ANSWER);
});

test("planning with no answer in it yields nothing, and never a scrap of the planning", () => {
  assert.equal(byContract(PLANNING), null);
  assert.equal(byContract(`${PLANNING}\nEvent list final: [1, 2, 3]`), null);
});

test("a draft and then the answer: the one that has more of the contract, and of two that have it all, the last", () => {
  const draft = { events: [] };
  const first = { ...ANSWER, summary: "A first go." };
  assert.deepEqual(byContract(`Draft: ${JSON.stringify(draft)}\nFinal: ${JSON.stringify(ANSWER)}`), ANSWER);
  assert.deepEqual(byContract(`Final: ${JSON.stringify(ANSWER)}\nA scrap: ${JSON.stringify(draft)}`), ANSWER);
  assert.deepEqual(byContract(`${JSON.stringify(first)}\nNo, better:\n${JSON.stringify(ANSWER)}`), ANSWER);
});

test("the whole reply being one value, it is the answer, fitting or not", () => {
  // The caller's own check says what is wrong with it.
  assert.deepEqual(byContract('{"timelineEvents":[]}'), { timelineEvents: [] });
  assert.deepEqual(byContract("[1,2]"), [1, 2]);
  assert.deepEqual(byContract(JSON.stringify(ANSWER)), ANSWER);
});

test("an answer in the wrong shape with a line of words round it is still handed on", () => {
  const misshapen = { timelineEvents: [{ date: "2016-01-02", title: "Landfall", description: "It came ashore at dawn, and the city woke to sirens." }] };
  assert.deepEqual(byContract(`Here is the turn:\n${JSON.stringify(misshapen)}`), misshapen);
});

test("a bracket the planning left open does not hide the answer after it", () => {
  const text = `Plan [Action Planning: first the landfall, then { the program\n${PLANNING}\n${JSON.stringify(ANSWER)}`;
  assert.deepEqual(byContract(text), ANSWER);
  // The older reader stops at that bracket, which is what kept it from half-landing a cut answer.
  assert.equal(extractJsonPayload(`Plan [Action Planning: ${JSON.stringify(ANSWER)}`), null);
});

test("an answer that was cut off is not half-landed by reading on inside it", () => {
  const cut = JSON.stringify({ ...ANSWER, events: [...ANSWER.events, { date: "2016-01-03", title: "A second event", description: "Cut he" }] }).slice(0, -30);
  assert.equal(byContract(cut), null);
  assert.equal(byContract(`Here it is: ${cut}`), null);
  // The finished event inside it would fit a list of events; it is a piece of an answer and is left.
  const fitsEvents = (value) => (Array.isArray(value) ? 3 : fit(value));
  assert.equal(extractJsonPayload(cut, { prefer: fitsEvents, fullFit: 3 }), null);
});

test("read for the whole contract or nothing, reasoning gives up only a complete answer", () => {
  const whole = (text) => byContract(text, { minFit: REQUIRED.length });
  assert.equal(whole(PLANNING), null);
  assert.equal(whole(`${PLANNING}\n{"events":[]}`), null);
  assert.equal(whole('{"events":[]}'), null);
  assert.deepEqual(whole(`${PLANNING}\n${JSON.stringify(ANSWER)}`), ANSWER);
});

test("a think block is taken off before anything is read", () => {
  assert.deepEqual(byContract(`<think>${PLANNING}</think>${JSON.stringify(ANSWER)}`), ANSWER);
  assert.deepEqual(byContract(`${PLANNING}</think>\n${JSON.stringify(ANSWER)}`), ANSWER);
  assert.equal(byContract(`<think>${PLANNING} ${JSON.stringify(ANSWER)}</think>`), null);
});

test("Haze fallback: recover the missing closing-quote escape in a JSON-encoded agreement without changing its contents", () => {
  const effects = { months: 12, onSign: [], perYear: [{ type: "stat", party: "New Republica", stat: "indices.internationalReputation", change: 2 }], onEnd: [], onBreak: [] };
  const row = "neon-silk-accord-2017~start~trade_economic~New Republica, United Europe, Celestial Republic~8~The Neon Silk Trade Accord~Exclusive luxury textile exports for art and antiques~" + JSON.stringify(effects);
  const expected = { summary: "A week.", stopDate: "2017-10-16", events: [{ date: "2017-10-16", title: "Accord", description: "The pact was signed.", impacts: { agreementUpdates: [row] } }] };
  const good = JSON.stringify(expected);
  const bad = good.replace('\\"onSign\\":', '\\"onSign":');
  assert.notEqual(bad, good);
  assert.throws(() => JSON.parse(bad), SyntaxError);
  assert.deepEqual(parseLooseJson(bad), expected);
  assert.deepEqual(byContract(String.fromCharCode(96).repeat(3) + "json\n" + bad + "\n" + String.fromCharCode(96).repeat(3)), expected);
  assert.deepEqual(byContract(bad), expected);
  assert.deepEqual(JSON.parse(parseLooseJson(bad).events[0].impacts.agreementUpdates[0].split("~").at(-1)), effects);
  assert.equal(parseLooseJson(bad.slice(0, -5)), null);
  assert.equal(byContract(bad.slice(0, -5), { minFit: REQUIRED.length }), null);
});

test("nested JSON property escaping is recovered in another value, not confused with an outer key", () => {
  const outerKey = 'meta {"onSign';
  const expected = { [outerKey]: 3, argsJson: JSON.stringify({ patch: { goals: ["A", "B"] } }), note: 'a "b" c' };
  const good = JSON.stringify(expected);
  const bad = good.replace('\\"goals\\":', '\\"goals":').replace('\\"b\\"', '"b"');
  assert.throws(() => JSON.parse(bad), SyntaxError);
  assert.deepEqual(parseLooseJson(bad), expected);
  assert.deepEqual(parseLooseJson(good), expected);
  assert.equal(parseLooseJson('{"value":"{\\"patch":'), null);
});
