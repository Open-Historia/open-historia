/*! Open Historia — lenient payload shape tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/lenientPayloads.test.js
//
// One rejected field fails the WHOLE payload, and for a jump that means the
// player's month goes to canned events. These pin the slips a real model made
// (a DeepSeek V4 Flash field report) that normalizeGameplayPayload now absorbs,
// and that the schema is still strict about everything else.

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeGameplayPayload, validateGameplayPayload } from "./gameplaySchemas.js";
import { reshelveJumpAnswer } from "./jumpAnswerShelves.js";
import { validateScriptedEventBindings } from "./worldDirection.js";

const spawnedCarrier = (unitFields = {}) => ({
  op: "spawn",
  unit: {
    id: "unit-1-ru-admiral-kuznetsov",
    name: "Адмирал Кузнецов",
    type: "naval",
    ownerCode: "Russian Federation",
    strength: 85,
    composition: "1 aircraft carrier, 2 destroyers, 3 frigates",
    lng: 37.6176,
    lat: 55.7558,
    regionId: "",
    ...unitFields,
  },
});

const jumpWith = (unitOps) => ({
  summary: "February 2016.",
  stopDate: "2016-03-01",
  clearActions: true,
  events: [{
    date: "2016-02-03",
    title: "UN Security Council adopts new sanctions against North Korea.",
    description: "Resolution 2270 bans coal exports.",
    importance: "major",
    kind: "world",
    playerRelated: true,
    notable: true,
    tags: ["Politics", "Military"],
    warId: "",
    combatants: [],
    impacts: {
      actionIds: [],
      regionTransfers: [],
      polityChanges: [],
      createdChats: [],
      unitOps,
      markerOps: [],
      spyOps: [],
      regionClaims: [],
    },
  }],
  storylineUpdates: "",
  warUpdates: "",
  relationUpdates: "",
  agreementUpdates: "",
});

const unitOf = (payload) => payload.events[0].impacts.unitOps[0].unit;

test("the field-report jump: a posture written as a status no longer fails the month", () => {
  // Exactly what the model sent: status "holding" beside posture "holding".
  const raw = jumpWith([spawnedCarrier({ status: "holding", posture: "holding" })]);
  assert.equal(validateGameplayPayload("jumpForward", raw).valid, false, "the raw payload is the one that failed");

  const normalized = normalizeGameplayPayload("jumpForward", raw);
  const result = validateGameplayPayload("jumpForward", normalized);
  assert.equal(result.valid, true, result.error);
  assert.equal("status" in unitOf(normalized), false);
  assert.equal(unitOf(normalized).posture, "holding");
});

test("a skip answer that still offers a scene has it dropped, not refused", () => {
  // A scene is played only from an interactive event a skip offers; the jump
  // schema has no `catalyst`, the field skips used to fill.
  const raw = { ...jumpWith([spawnedCarrier()]), catalyst: { title: "A summit", premise: "p", opening: "o", choices: ["a", "b"] } };
  assert.equal(validateGameplayPayload("jumpForward", raw).valid, false, "the schema has no catalyst");
  const normalized = normalizeGameplayPayload("jumpForward", raw);
  assert.equal("catalyst" in normalized, false);
  assert.equal(validateGameplayPayload("jumpForward", normalized).valid, true);
  assert.equal(validateGameplayPayload("autoJumpForward", normalizeGameplayPayload("autoJumpForward", { ...raw, catalyst: null })).valid, true);
});

test("a posture word in status becomes the posture when none was given", () => {
  const normalized = normalizeGameplayPayload("jumpForward", jumpWith([spawnedCarrier({ status: "Patrol" })]));
  assert.equal(validateGameplayPayload("jumpForward", normalized).valid, true);
  assert.equal(unitOf(normalized).posture, "patrol");
});

test("a posture the model did give is never overwritten by the status", () => {
  const normalized = normalizeGameplayPayload("jumpForward", jumpWith([spawnedCarrier({ status: "transit", posture: "massing" })]));
  assert.equal(unitOf(normalized).posture, "massing");
  assert.equal("status" in unitOf(normalized), false);
});

test("an unknown status that is not a posture either is dropped, not guessed at", () => {
  const normalized = normalizeGameplayPayload("jumpForward", jumpWith([spawnedCarrier({ status: "deployed" })]));
  assert.equal(validateGameplayPayload("jumpForward", normalized).valid, true);
  assert.equal("status" in unitOf(normalized), false);
  assert.equal("posture" in unitOf(normalized), false);
});

// A posture is one of the schema's eight. Any other word is left out, in English as in French: once "offensive" read
// as assaulting and "offensif" failed the month; now both are no posture, and neither fails the answer.
test("a posture outside the schema's eight is left out, in any language, and the month stands", () => {
  const move = (posture) => ({ op: "move", unitId: "Адмирал Кузнецов", at: "city: Sevastopol, country: Ukraine", posture });
  const read = (posture) => {
    const normalized = normalizeGameplayPayload("jumpForward", jumpWith([spawnedCarrier({ posture }), move(posture)]));
    assert.equal(validateGameplayPayload("jumpForward", normalized).valid, true, posture);
    return normalized.events[0].impacts.unitOps;
  };
  for (const posture of ["offensive", "offensif", "dug in", "retranché", "", "Assaulting!"]) {
    const [spawned, moved] = read(posture);
    assert.equal("posture" in spawned.unit, false, posture);
    assert.equal("posture" in moved, false, posture);
  }
  assert.deepEqual(read("offensive"), read("offensif"));
  const [spawned, moved] = read(" Blockade ");
  assert.equal(spawned.unit.posture, "blockade", "the schema's own word, case and spaces aside");
  assert.equal(moved.posture, "blockade");
});

test("a real status survives, only its case is tidied", () => {
  const normalized = normalizeGameplayPayload("jumpForward", jumpWith([spawnedCarrier({ status: "Engaged" })]));
  assert.equal(unitOf(normalized).status, "engaged");
});

test("the rest of the unit schema is as strict as before", () => {
  const typo = normalizeGameplayPayload("jumpForward", jumpWith([spawnedCarrier({ strenght: 50 })]));
  assert.equal(validateGameplayPayload("jumpForward", typo).valid, false, "a misspelled unit field must still be caught");
});

// The board is shown by name and an op finds its entry by name; an id written
// from habit (a field report's verbatim shape held a turn over one) is left out.
test("projects: an id or projectId written from habit is left out, and the op stands on its name", () => {
  const raw = { projectOps: [{ op: "update", id: "project-0-mtuaa589-l1rt3ud", name: "Саммит", eventIndex: 0, lastUpdate: "x" }, { op: "setback", projectId: "p-2", name: "X", days: 10 }] };
  assert.equal(validateGameplayPayload("projects", raw).valid, false, "the raw payload is the one that failed");
  const normalized = normalizeGameplayPayload("projects", raw);
  assert.equal(validateGameplayPayload("projects", normalized).valid, true);
  assert.deepEqual(normalized.projectOps.map((op) => ["id" in op, "projectId" in op, op.name]), [[false, false, "Саммит"], [false, false, "X"]]);
});

test("a skip's event carries its board ops by name too, whatever ids it was written with", () => {
  const normalized = normalizeGameplayPayload("jumpForward", { stopDate: "2026-02-01", summary: "s", events: [{ date: "2026-01-02", title: "t", description: "d", impacts: { projectOps: [{ op: "setback", projectId: "p-1", name: "Canal", days: 5 }] } }] });
  assert.deepEqual(normalized.events[0].impacts.projectOps, [{ op: "setback", name: "Canal", days: 5 }]);
});

const pulse = (fields) => ({ chat: null, unitOps: [], sighting: null, ...fields });

test("idle diplomacy: silence written as a sentence reads as silence", () => {
  const raw = pulse({ chat: "Quiet pulse — submitting no contact." });
  assert.equal(validateGameplayPayload("idleDiplomacy", raw).valid, false, "the raw payload is the one that failed");

  const normalized = normalizeGameplayPayload("idleDiplomacy", raw);
  assert.equal(validateGameplayPayload("idleDiplomacy", normalized).valid, true);
  assert.equal(normalized.chat, null);
});

test("idle diplomacy: a real note is untouched, and its unit ops get the same leniency", () => {
  const note = { speaker: "Japan", title: "A word", openingMessage: "Hello.", countries: ["Japan"] };
  const normalized = normalizeGameplayPayload("idleDiplomacy", pulse({ chat: note, unitOps: [spawnedCarrier({ status: "exercise" })] }));
  assert.deepEqual(normalized.chat, note);
  assert.equal(validateGameplayPayload("idleDiplomacy", normalized).valid, true);
  assert.equal(normalized.unitOps[0].unit.posture, "exercise");
});

// A chat's participants are names, as the actions reference has always shown
// them. The schema once demanded {code, name} objects — so a model that followed
// the prose failed the schema — and a campaign whose frozen prompt still shows
// that shape must go on working: an object reads as its name.
test("a chat's countries are names; {name} and {code} objects from older prompts read as names", () => {
  const chat = (countries) => ({ title: "Mediation", speaker: "France", openingMessage: "We propose talks.", countries });
  const named = jumpWith([]);
  named.events[0].impacts.createdChats = [chat(["France", "Germany"])];
  named.diplomaticOutreach = [chat(["Italy"])];
  assert.equal(validateGameplayPayload("jumpForward", normalizeGameplayPayload("jumpForward", named)).valid, true);

  const objects = jumpWith([]);
  objects.events[0].impacts.createdChats = [chat([{ name: "France" }, { code: "Germany" }, { name: "" }])];
  objects.diplomaticOutreach = [chat([{ code: "ITA", name: "Italy" }])];
  assert.equal(validateGameplayPayload("jumpForward", objects).valid, false, "the raw shape is the one the schema refuses");
  const normalized = normalizeGameplayPayload("jumpForward", objects);
  assert.deepEqual(normalized.events[0].impacts.createdChats[0].countries, ["France", "Germany"]);
  assert.deepEqual(normalized.diplomaticOutreach[0].countries, ["Italy"]);
  assert.equal(validateGameplayPayload("jumpForward", normalized).valid, true);

  const pulseNote = normalizeGameplayPayload("idleDiplomacy", pulse({ chat: chat([{ name: "Japan" }]) }));
  assert.deepEqual(pulseNote.chat.countries, ["Japan"]);
  assert.equal(validateGameplayPayload("idleDiplomacy", pulseNote).valid, true);
});

test("countryStatSheet: a missing, null or zero statsSchemaVersion is filled before validation", () => {
  assert.equal(normalizeGameplayPayload("countryStatSheet", { capital: "Kyiv" }).statsSchemaVersion, 1);
  assert.equal(normalizeGameplayPayload("countryStatSheet", { statsSchemaVersion: 0 }).statsSchemaVersion, 1);
  assert.equal(normalizeGameplayPayload("countryStatSheet", { statsSchemaVersion: null }).statsSchemaVersion, 1);
  assert.equal(normalizeGameplayPayload("countryStatSheet", { statsSchemaVersion: 2 }).statsSchemaVersion, 2);
  assert.equal(normalizeGameplayPayload("countryStatSheet", "not an object"), "not an object");
});

// A player's log (2026-10-12): a time skip answered with a bare list of events
// was sent back for being "an array instead of an object", and the second
// request came back worse.
test("a bare list of events is read as the skip's events, the fields beside them empty", () => {
  const events = [
    { date: "2016-01-02", title: "Landfall at Manila Bay", description: "It came ashore at dawn." },
    { date: "2016-01-03", headline: "A program is ordered", summary: "The President signs the directive." },
  ];
  const shaped = normalizeGameplayPayload("jumpForward", events);
  assert.equal(shaped.events.length, 2);
  assert.equal(shaped.events[1].title, "A program is ordered");
  assert.equal(shaped.stopDate, "2016-01-03");
  assert.equal(shaped.summary, "");
  assert.equal(validateGameplayPayload("jumpForward", shaped).valid, true, validateGameplayPayload("jumpForward", shaped).error);
  assert.equal(normalizeGameplayPayload("autoJumpForward", events).events.length, 2);
});

test("a list of anything else is left as it is, and said to be the wrong shape", () => {
  for (const value of [["action-0-mv5syueg-okgdywp"], [], [{ op: "spawn" }], [{ title: "A headline and nothing else" }], [1, 2, 3]]) {
    assert.deepEqual(normalizeGameplayPayload("jumpForward", value), value);
    assert.equal(validateGameplayPayload("jumpForward", value).valid, false);
  }
  // Only a time skip: another task's list is that task's business.
  const events = [{ date: "2016-01-02", title: "Landfall", description: "At dawn." }];
  assert.deepEqual(normalizeGameplayPayload("actions", events), events);
});

test("iszlev P0: a stringified event array in jump tool arguments is decoded before normalization and validation",()=>{
 const event={date:"2026-01-02",title:"Transition timetable announced",description:'The council announces a referendum timetable.\n\n"Quoted statement."',digest:"A timetable was announced.",kind:"diplomacy",importance:"major",notable:true,places:["city: Aden","country: Republic of Yemen"],scriptedBeat:"scripted-1j863f9"};
 const turn={summary:"A three-week period.",stopDate:"2026-01-22",clearActions:true,diplomaticOutreach:[],events:[event,{...event,date:"2026-01-03",title:"Follow-up negotiations",scriptedBeat:""}]};
 const raw={...turn,events:JSON.stringify(turn.events)};
 const before=structuredClone(raw);
 for(const key of ["jumpForward","autoJumpForward"]){
  const read=value=>reshelveJumpAnswer(normalizeGameplayPayload(key,value)).payload;
  assert.equal(validateGameplayPayload(key,raw).error,"$.events must be array; received string.");
  const recovered=read(raw);
  assert.deepEqual(recovered,read(turn));
  assert.deepEqual(read({result:raw}),recovered);
  assert.deepEqual(read(recovered),recovered);
  assert.equal(validateGameplayPayload(key,recovered).valid,true);
  assert.equal(validateScriptedEventBindings(recovered.events,[{id:event.scriptedBeat}]),"");
  assert.match(validateScriptedEventBindings(recovered.events,[{id:event.scriptedBeat},{id:"another-beat"}]),/Missing scriptedBeat/);
  assert.match(validateScriptedEventBindings([...recovered.events,recovered.events[0]],[{id:event.scriptedBeat}]),/More than one/);
 }
 assert.deepEqual(raw,before);
});

test("jump event decoding rejects incomplete, wrong-shaped, double-encoded and schema-invalid arrays",()=>{
 const event={date:"2026-01-02",title:"A report",description:"A complete report."};
 const turn={summary:"A period.",stopDate:"2026-01-22",events:[event]};
 for(const value of ["", "not JSON", JSON.stringify(event), JSON.stringify(JSON.stringify([event])), JSON.stringify([event]).slice(0,-1), JSON.stringify([event])+" commentary", "null", "[1]", JSON.stringify([{date:event.date,title:event.title}]), JSON.stringify([{...event,unknownField:true}])]){
  for(const key of ["jumpForward","autoJumpForward"]){
   const normalized=normalizeGameplayPayload(key,{...turn,events:value});
   assert.equal(validateGameplayPayload(key,normalized).valid,false,JSON.stringify(value));
  }
 }
});

test("complete GLM event array with one missing sibling closing brace is recovered without changing content",()=>{
 const a={date:"2026-01-02",title:"A report",description:'A quoted }, { sequence and "statement".',impacts:{polityChanges:[]}};
 const b={date:"2026-01-03",title:"Second report",description:"A complete second report."};
 const broken="["+JSON.stringify(a).slice(0,-1)+","+JSON.stringify(b)+"]";
 const turn={summary:"A period.",stopDate:"2026-01-12",events:[a,b]};
 for(const key of ["jumpForward","autoJumpForward"]){
  const read=v=>reshelveJumpAnswer(normalizeGameplayPayload(key,v)).payload;
  const recovered=read({...turn,events:broken});
  assert.deepEqual(recovered,read(turn));
  assert.equal(validateGameplayPayload(key,recovered).valid,true);
  for(const events of [broken.slice(0,-1),broken+" extra",broken.replace(JSON.stringify(b),'{"garbage":1}'),broken.replace('"impacts":{"polityChanges":[]}', '"impacts":{"polityChanges":[]')]){
   assert.equal(validateGameplayPayload(key,read({...turn,events})).valid,false,events);
  }
 }
});

test("live GLM: recover complete events with premature event closers, not missing tails or duplicate keys",()=>{
 const events=Array.from({length:18},(_,i)=>({date:"2026-01-02",description:'Complete prose with }, "kind": and escaped quotes.',title:"Event "+i,impacts:{},kind:"world",scriptedBeat:i===0?"beat-one":""}));
 const raw={events:"["+events.map((e,i)=>JSON.stringify(e).replace('"impacts":{},','"impacts":{}},')).join(",")+"]",stopDate:"2026-01-11",summary:"Complete period",diplomaticOutreach:""};
 const normalized=normalizeGameplayPayload("jumpForward",raw);
 assert.deepEqual(normalized,normalizeGameplayPayload("jumpForward",{...raw,events,diplomaticOutreach:[]}));
 assert.equal(validateGameplayPayload("jumpForward",normalized).valid,true);
 for(const malformed of [raw.events.slice(0,-1),raw.events+" commentary",raw.events.replace('"kind":"world"','"title":"Overwritten","kind":"world"'),raw.events.replace('"kind":"world"','"ti\\u0074le":"Overwritten","kind":"world"')]){
   assert.equal(typeof normalizeGameplayPayload("jumpForward",{...raw,events:malformed}).events,"string");
 }
 assert.equal(validateGameplayPayload("jumpForward",normalizeGameplayPayload("jumpForward",{...raw,diplomaticOutreach:"There was an actual diplomatic message."})).valid,false);
});

test("live GLM: restore the entire spilled root envelope without losing outer siblings or accepting collisions",()=>{
 const events=[{date:"2026-01-22",title:"A report",description:"A complete report.",scriptedBeat:"one"},{date:"2026-01-26",title:"Second report",description:"A second report.",scriptedBeat:"two"}];
 const expected={events,frontOrders:"",stopDate:"2026-01-28",summary:"A period",warFigures:""};
 const spill=JSON.stringify({...expected,warFigures:undefined}).slice('{"events":'.length);
 const raw={events:spill,warFigures:""};
 const actual=normalizeGameplayPayload("jumpForward",raw);
 assert.deepEqual(actual,normalizeGameplayPayload("jumpForward",expected));
 assert.equal(validateGameplayPayload("jumpForward",actual).valid,true);
 assert.equal(validateScriptedEventBindings(actual.events,[{id:"one"},{id:"two"}]),"");
 assert.equal(normalizeGameplayPayload("jumpForward",{...raw,summary:"Outer presentation"}).summary,"Outer presentation");
 for(const bad of [{...raw,stopDate:"2026-01-29"},{...raw,events:spill.slice(0,-1)},{...raw,events:spill+' trailing words'},{...raw,events:spill.replace('"summary":"A period"','"summary":"A period","summary":"Another"')}]) {
   assert.equal(typeof normalizeGameplayPayload("jumpForward",bad).events,"string");
 }
});

test("redundant actorCode is removed only for the same explicitly named controller",()=>{
 const row={op:"control",regionId:"r",fromCode:"A",toCode:"B",actorCode:"B",note:"Change"};
 const event={date:"2026-01-02",title:"Control changed",description:"A report",impacts:{regionControlOps:[row]}};
 const turn={events:[event],stopDate:"2026-01-11",summary:"A period"};
 const actual=normalizeGameplayPayload("jumpForward",turn);
 assert.equal(Object.hasOwn(actual.events[0].impacts.regionControlOps[0],"actorCode"),false);
 assert.equal(validateGameplayPayload("jumpForward",actual).valid,true);
 assert.equal(row.actorCode,"B");
 for(const other of [{...row,actorCode:"C"},{...row,toCode:""},{...row,toCode:undefined}]){
   const bad=normalizeGameplayPayload("jumpForward",{...turn,events:[{...event,impacts:{regionControlOps:[other]}}]});
   assert.deepEqual(bad.events[0].impacts.regionControlOps[0],other);
   assert.equal(validateGameplayPayload("jumpForward",bad).valid,false);
 }
});

test("live GLM: recover sibling delimiters within a spilled envelope without losing its tail",()=>{
 const events=[{date:"2026-01-02",title:"First report",description:"A complete first report.",impacts:{},scriptedBeat:"one"},{date:"2026-01-03",title:"Second report",description:"A complete second report.",impacts:{},scriptedBeat:"two"}];
 const expected={events,stopDate:"2026-01-11",summary:"Complete period",warUpdates:""};
 const spill=JSON.stringify(expected).slice('{"events":'.length).replace('"impacts":{},','"impacts":{}},');
 const fixed=normalizeGameplayPayload("jumpForward",{events:spill});
 assert.deepEqual(fixed,normalizeGameplayPayload("jumpForward",expected));
 assert.equal(validateGameplayPayload("jumpForward",fixed).valid,true);
 assert.equal(validateScriptedEventBindings(fixed.events,[{id:"one"},{id:"two"}]),"");
 for(const bad of [spill.slice(0,-1),spill+" trailing",spill.replace('"summary":','"stopDate":"2026-01-12","summary":'),spill.replace('"scriptedBeat":"one"','"title":"Duplicate","scriptedBeat":"one"'),spill.replace('"description":"A complete first report.",','')]){
  assert.equal(typeof normalizeGameplayPayload("jumpForward",{events:bad}).events,"string");
 }
 assert.deepEqual(normalizeGameplayPayload("jumpForward",{events:spill,stopDate:"2026-01-11"}),normalizeGameplayPayload("jumpForward",expected));
 assert.equal(typeof normalizeGameplayPayload("jumpForward",{events:spill,stopDate:"2026-01-12"}).events,"string");
});
