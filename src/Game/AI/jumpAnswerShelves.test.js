// Run: node --test src/Game/AI/jumpAnswerShelves.test.js
//
// "Scripted events don't work at all or have any effect, Geopolitical events
// don't happen anymore" (a player's report, 2026-11-03): the model wrote each
// event's changes on the event itself, and the check cut them all out as "not
// allowed". They are put where they belong first.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { foldJumpTool, getGameplayTool, validateGameplayPayload } from "./gameplaySchemas.js";
import { EVENT_IMPACT_KEYS, reshelveJumpAnswer } from "./jumpAnswerShelves.js";
import { decodeWorldStorylineUpdates, validateWorldStorylinePayload, normalizeWorldStorylineEventLinks, applyWorldStorylineUpdates } from "./nativeWorldDirector.js";
import { pinLedgersToEvents } from "./ledgerPins.js";

const answer = (events, extra = {}) => ({ events, stopDate: "2026-01-31", summary: "A month.", ...extra });

test("an event's own changes written on the event go into its impacts, beside any written there", () => {
  const { payload, moved } = reshelveJumpAnswer(answer([{
    id: "e1", date: "2026-01-09", title: "Yemen conquers the south", description: "…",
    regionTransfers: [{ regionId: "YEM.1_1", fromCode: "Southern Transitional Council", toCode: "Republic of Yemen" }],
    polityChanges: { country: "Southern Transitional Council", dissolve: true },
    impacts: { regionTransfers: [{ regionId: "YEM.2_1", toCode: "Republic of Yemen" }] },
  }]));
  const [event] = payload.events;
  assert.deepEqual(event.impacts.regionTransfers.map((entry) => entry.regionId), ["YEM.2_1", "YEM.1_1"]);
  assert.equal(event.impacts.polityChanges.length, 1, "one written alone is a list of one");
  assert.equal(event.regionTransfers, undefined);
  assert.deepEqual(moved.map((entry) => entry.to), ["impacts.polityChanges", "impacts.regionTransfers"]);
});

test("a ledger record written on an event goes into the answer's ledger, an object bound to its event", () => {
  const { payload } = reshelveJumpAnswer(answer([
    { id: "e1", date: "2026-01-08", title: "Venezuela becomes a client", description: "…", puppetUpdates: [{ op: "install", overlord: "United States", puppet: "Venezuela", kind: "client" }] },
    { id: "e2", date: "2026-01-30", title: "Syria makes peace", description: "…", warUpdates: "war-syria~end~~~2~Peace signed", relationUpdates: "" },
  ], { warUpdates: "war-x~escalate~A~B~1~", puppetUpdates: "" }));
  assert.deepEqual(payload.puppetUpdates, [{ op: "install", overlord: "United States", puppet: "Venezuela", kind: "client", eventIds: ["e1"] }]);
  assert.equal(payload.warUpdates, "war-x~escalate~A~B~1~\nwar-syria~end~~~2~Peace signed", "lines stay one text");
  assert.equal(payload.relationUpdates, undefined, "an empty one moves nothing");
  assert.equal(payload.events[1].warUpdates, undefined);
});

test("a ledger record written inside an event's impacts goes to the answer's ledger, citing that event", () => {
  // As four unheld live answers in four wrote the author's client state and war (2026-11-03).
  const { payload, moved } = reshelveJumpAnswer(answer([
    { id: "e1", date: "2026-01-02", title: "Quiet", description: "…" },
    {
      id: "e2", date: "2026-01-04", title: "Venezuela becomes a client", description: "…",
      impacts: { puppetUpdates: "install~United States~Venezuela~client~70~open~~Client state", regionTransfers: [{ regionId: "GUY.3_1", toCode: "Venezuela" }] },
    },
    { id: "e3", date: "2026-01-10", title: "France invades Belgium", description: "…", impacts: { warUpdates: ["war-fr-be~start~France~Belgium~3~Invasion"] } },
  ], { puppetUpdates: "" }));
  assert.equal(payload.puppetUpdates, "install~United States~Venezuela~client~70~open~2~Client state", "the event it was written on, by number");
  assert.equal(payload.warUpdates, "war-fr-be~start~France~Belgium~3~Invasion", "a number it gave is kept");
  assert.deepEqual(Object.keys(payload.events[1].impacts), ["regionTransfers"], "the event's own changes stay");
  assert.deepEqual(payload.events[2].impacts, {}, "an impacts left empty is still an object");
  assert.deepEqual(moved.map((entry) => `${entry.field}>${entry.to}`), ["impacts.puppetUpdates>puppetUpdates", "impacts.warUpdates>warUpdates"]);
  assert.equal(validateGameplayPayload("jumpForward", payload).valid, true);
});

test("a ledger under a made-up name is that ledger", () => {
  // Gemma 4 31B wrote the author's client state as impacts.puppetOps (2026-11-03).
  const { payload } = reshelveJumpAnswer(answer([
    { id: "e1", date: "2026-01-04", title: "Venezuela becomes a client", description: "…", impacts: { puppetOps: ["install~United States~Venezuela~client~70~open~~"] } },
  ], { warOps: "war-x~start~A~B~1~" }));
  assert.equal(payload.puppetUpdates, "install~United States~Venezuela~client~70~open~1~");
  assert.equal(payload.warUpdates, "war-x~start~A~B~1~");
  assert.equal(payload.warOps, undefined);
  assert.deepEqual(payload.events[0].impacts, {});
  assert.equal(validateGameplayPayload("jumpForward", payload).valid, true);
});

test("a ledger line naming its event by date or id is given that event's number, where exactly one is meant", () => {
  const { payload } = reshelveJumpAnswer(answer([
    { id: "e1", date: "1940-09-05", title: "Chelyabinsk plant", description: "…", impacts: { actionIds: ["action-0-x"] } },
    { id: "e2", date: "1940-09-14", title: "Neutrality pact", description: "…", impacts: { actionIds: ["action-2-y"] } },
    { id: "e3", date: "1940-09-14", title: "Another the same day", description: "…" },
    { id: "e4", date: "1940-09-20", title: "Talks", description: "…" },
  ], {
    agreementUpdates: [
      "pact~start~neutrality~Soviet Union,Japan~action-2-y~Soviet-Japanese Pact~Neutrality",
      "talks~start~other~Soviet Union,Japan~1940-09-20~Talks~Talks",
      "same-day~start~other~A,B~1940-09-14~Two events that day~…",
      "kept~start~other~A,B~2,4~Numbers~…",
    ].join("\n"),
    relationUpdates: "Soviet Union~Japan~20~cordial~e4~Warmer",
  }));
  assert.deepEqual(payload.agreementUpdates.split("\n").map((line) => line.split("~")[4]), ["2", "4", "1940-09-14", "2,4"],
    "an order's id and a date of one event become its number; a date two events share is left alone");
  assert.equal(payload.relationUpdates, "Soviet Union~Japan~20~cordial~4~Warmer", "an event's id becomes its number");
});

test("an answer with nothing out of place is handed back as it came", () => {
  const given = answer([{ date: "2026-01-02", title: "Quiet", description: "…" }]);
  const { payload, moved } = reshelveJumpAnswer(given);
  assert.equal(payload, given);
  assert.deepEqual(moved, []);
  assert.deepEqual(reshelveJumpAnswer(null), { payload: null, moved: [] });
});

test("the skip's answer passes its check with a ledger as a list, and the skip reshelves before it checks", () => {
  const { payload } = reshelveJumpAnswer(answer([{ id: "e1", date: "2026-01-08", title: "Client", description: "…", puppetUpdates: [{ op: "install", overlord: "United States", puppet: "Venezuela" }] }]));
  assert.equal(validateGameplayPayload("jumpForward", payload).valid, true);
  assert.equal(validateGameplayPayload("jumpForward", { ...payload, puppetUpdates: 5 }).valid, false);
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const shelf = gameplay.indexOf("const prepared=prepareJumpAnswer(taskKey,parsed");
  assert.ok(shelf > 0 && shelf < gameplay.indexOf("let validation = parsed", shelf));
});

test("what is put into an event's impacts is what a skip's impacts take, the folded skip's included, and nothing gone", () => {
  // (The Politics tab's partyOps were one until they were folded into the Political World's own ops.)
  const impacts = (tool) => Object.keys(tool.schema.properties.events.items.properties.impacts.properties);
  const jump = getGameplayTool("jumpForward");
  assert.deepEqual([...EVENT_IMPACT_KEYS].sort(), [...new Set([...impacts(jump), ...impacts(foldJumpTool(jump))])].sort());
});

test("native local claims and causal rows cannot point at a different event by counting",()=>{
 const a=answer([
  {date:"2026-01-09",title:"Iran",description:"Iran",places:["country: Iran"]},
  {date:"2026-01-08",title:"Venezuela",description:"Venezuela",concerns:["Venezuela","United States"],politicalClaims:"Venezuela~leadership",puppetUpdates:"install~United States~Venezuela~client~60~open~1~Client"},
  {date:"2026-01-02",title:"Latgale",description:"Latgale",concerns:["Latgale"],storylineUpdates:"secession~active~65~50~2026-01-01~unrest~Secession~Latgale~1~Control"},
 ]);
 const {payload}=reshelveJumpAnswer(a);
 assert.equal(payload.politicalClaims,"2~Venezuela~leadership");
 assert.equal(payload.puppetUpdates.split("~")[6],"2");
 assert.equal(payload.storylineUpdates.split("~")[8],"3");
 assert.equal(validateGameplayPayload("jumpForward",payload).valid,true);
 assert.equal(reshelveJumpAnswer(payload).moved.length,0);
 assert.ok(!Object.hasOwn(payload.events[1],"politicalClaims"));
 assert.ok(!Object.hasOwn(payload.events[1],"puppetUpdates"));
 const tool=getGameplayTool("jumpForward").schema;
 for(const key of ["politicalClaims","puppetUpdates","storylineUpdates"])assert.equal(tool.properties.events.items.properties[key].type,"string");
 assert.equal(tool.properties.puppetUpdates,undefined);
 assert.equal(tool.properties.politicalClaims,undefined);
});
test("event-local objects use enclosing event even if provider supplied conflicting ids",()=>{
 const {payload}=reshelveJumpAnswer(answer([
  {id:"e1",date:"2026-01-02",title:"First",description:"First"},
  {id:"e2",date:"2026-01-03",title:"Second",description:"Second",puppetUpdates:{op:"install",overlord:"A",puppet:"B",eventIds:["e1"],eventIndexes:[0]},politicalClaims:""},
 ]));
 assert.deepEqual(payload.puppetUpdates[0].eventIds,["e2"]);
 assert.equal(payload.puppetUpdates[0].eventIndexes,undefined);
 assert.equal(payload.events[1].politicalClaims,undefined);
});

test("event pressure evidence survives reshelving and both checked jump answer shapes", () => {
  const packed="A~reform~positive~major~true";
  const canonical={polityKey:"A",issue:"reform",direction:"positive",intensity:"major",contentious:true};
  const {payload}=reshelveJumpAnswer(answer([{date:"2026-01-09",title:"Reform protest",description:"Public demand",concerns:["A"],politicalPressureSignals:[packed]}]));
  assert.deepEqual(payload.events[0].impacts.politicalPressureSignals,[packed]);
  for(const rows of [[packed],[canonical]]) {
    const candidate=answer([{...payload.events[0],impacts:{politicalPressureSignals:rows}}]);
    for(const task of ["jumpForward","autoJumpForward"]) {
      assert.ok(getGameplayTool(task),task);
      assert.equal(validateGameplayPayload(task,candidate).valid,true,task);
    }
  }
  const sent=getGameplayTool("jumpForward").schema.properties.events.items.properties.impacts.properties.politicalPressureSignals;
  assert.equal(sent.maxItems,4);
  assert.equal(sent.items.type,"string");
});

test("Haze: event-local storyline state survives the omitted event-number separator", () => {
  const state = "; Budget deadlock over Shield Wall funding lowers national unity.";
  const row = "obama-and-trump~active~88~82~2015-12-01~crisis~Trump and Obama~United States~" + state;
  const {payload} = reshelveJumpAnswer(answer([{date:"2016-12-30",title:"Budget deadlock",description:".",storylineUpdates:row}], {stopDate:"2017-01-25"}));
  assert.equal(validateGameplayPayload("jumpForward",payload).valid,true);
  normalizeWorldStorylineEventLinks(payload);
  assert.equal(payload.storylineUpdates[0].state,state);
  assert.deepEqual(payload.storylineUpdates[0].eventIndexes,[0]);
  assert.equal(validateWorldStorylinePayload(payload,{stopDate:"2017-01-25"}),"");
});

const earlierStory = "holding-the-coalitions-together~active~82~70~2016-01-01~crisis~Holding the Blocs Together~Islamic Union~eventNumbersCSV~The crackdown has shifted the PFM from a public political movement to a clandestine insurgent force.";
const laterStory = "holding-the-coalitions-together~active~85~75~~~~United Europe~The political crisis has widened.";
const storyEvent = (date, row) => ({date,title:"Political development",description:".",storylineUpdates:row});

test("Haze: distinct causal events consolidate by chronology, preserving participants and references", () => {
  const {payload} = reshelveJumpAnswer(answer([storyEvent("2016-10-20",laterStory),storyEvent("2016-10-03",earlierStory)],{stopDate:"2016-10-27"}));
  assert.equal(validateGameplayPayload("jumpForward",payload).valid,true);
  const rows = decodeWorldStorylineUpdates(payload.storylineUpdates);
  assert.equal(rows.length,1);
  assert.equal(rows[0].state,"The political crisis has widened.");
  assert.equal(rows[0].pressure,85);
  assert.equal(rows[0].startedDate,"2016-01-01");
  assert.equal(rows[0].kind,"crisis");
  assert.equal(rows[0].title,"Holding the Blocs Together");
  assert.deepEqual(rows[0].participants,["Islamic Union","United Europe"]);
  assert.deepEqual(rows[0].eventIndexes,[1,0]);
  assert.equal(payload.events.length,2);
  assert.equal(validateWorldStorylinePayload(payload,{stopDate:"2016-10-27"}),"");
});

test("ambiguous duplicates and genuinely empty storyline state are still rejected", () => {
  const stopDate="2016-10-27";
  for (const input of [
    answer([storyEvent("2016-10-03",earlierStory),storyEvent("2016-10-03",laterStory)],{stopDate}),
    answer([storyEvent("2016-10-03",earlierStory)],{stopDate,storylineUpdates:laterStory}),
    answer([storyEvent("2016-10-03",earlierStory),storyEvent("2016-10-20",laterStory.replace("~~~~","~2016-02-01~~~"))],{stopDate}),
  ]) {
    const {payload}=reshelveJumpAnswer(input);
    assert.match(validateWorldStorylinePayload(payload,{stopDate}),/duplicate storyline id/);
  }
  const {payload}=reshelveJumpAnswer(answer([storyEvent("2016-10-03",earlierStory.split("~").slice(0,9).join("~")+"~")],{stopDate}));
  assert.match(validateWorldStorylinePayload(payload,{stopDate}),/must describe the process state/);
});

test("consolidated storyline survives native event pinning, date sorting and ledger application", () => {
  const {payload}=reshelveJumpAnswer(answer([
    {...storyEvent("2016-10-20",laterStory),id:"later"},
    {...storyEvent("2016-10-03",earlierStory),id:"early"},
  ],{stopDate:"2016-10-27"}));
  pinLedgersToEvents(payload);
  assert.deepEqual(payload.storylineUpdates[0].eventIds,["early","later"]);
  payload.events.reverse(); // actual timeline order differs from wire order
  normalizeWorldStorylineEventLinks(payload);
  assert.deepEqual(payload.storylineUpdates[0].eventIndexes,[0,1]);
  assert.equal(validateWorldStorylinePayload(payload,{stopDate:"2016-10-27"}),"");
  // The same tags screenSegmentPayload attaches before canonical application.
  for(const index of payload.storylineUpdates[0].eventIndexes) payload.events[index].storylineIds=[payload.storylineUpdates[0].id];
  const result=applyWorldStorylineUpdates({world:{},updates:payload.storylineUpdates,events:payload.events,stopDate:payload.stopDate,round:10});
  assert.equal(result.world.storylines.length,1);
  assert.deepEqual(result.world.storylines[0].sourceEventIds,["early","later"]);
  assert.deepEqual(result.world.storylines[0].participants,["Islamic Union","United Europe"]);
  assert.equal(result.world.storylines[0].state,"The political crisis has widened.");
  assert.equal(result.world.storylines[0].accountedThroughDate,"2016-10-27");
});

test("consolidation retains all rows when ordering or field validity is uncertain", () => {
  for(const [date, row] of [
    ["2016-10-20",laterStory.replace("active","unknown")],
    ["2016-10-20",laterStory.replace("85","-1")],
    ["2016-10-20",laterStory.replace("The political crisis has widened.","")],
    ["2016-10-28",laterStory],
    ["bad-date",laterStory],
  ]) {
    const {payload}=reshelveJumpAnswer(answer([storyEvent("2016-10-03",earlierStory),storyEvent(date,row)],{stopDate:"2016-10-27"}));
    assert.equal(decodeWorldStorylineUpdates(payload.storylineUpdates,{limit:Infinity}).length,2);
  }
  const input=answer(Array.from({length:17},(_,i)=>storyEvent("2016-10-"+String(i+1).padStart(2,"0"),earlierStory)),{stopDate:"2016-10-27"});
  assert.equal(decodeWorldStorylineUpdates(reshelveJumpAnswer(input).payload.storylineUpdates,{limit:Infinity}).length,17);
});

test("omitted-slot recovery is positional, independent of language, and does not change complete records",()=>{
  for(const state of ["\u653f\u6cbb\u5371\u6a5f\u304c\u6df1\u307e\u3063\u305f","\u0421\u043e\u0441\u0442\u043e\u044f\u043d\u0438\u0435 \u0438\u0437\u043c\u0435\u043d\u0438\u043b\u043e\u0441\u044c","The process continues~with a detail"]){
    // A literal tilde in the state must already occupy the correct slot, as on the wire.
    const wire=earlierStory.split("~").slice(0,8).join("~")+(state.includes("~")?"~~":"~")+state;
    const {payload}=reshelveJumpAnswer(answer([storyEvent("2016-10-03",wire)],{stopDate:"2016-10-27"}));
    assert.equal(decodeWorldStorylineUpdates(payload.storylineUpdates)[0].state,state);
  }
});

test("captured event-local political claim spellings retain exact effects and event bindings", async () => {
  const {preparePoliticalClaimContext}=await import("./politicalImpactCompleteness.js");
  const nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
  const op={op:"set-government",polityKey:"Russia",argsJson:JSON.stringify({patch:{nextElection}})};
  for(const claim of ["Venezuela~head-of-state;head-of-government","Venezuela~head-of-state;Venezuela~head-of-government"]){
    const raw=answer([{id:"a",politicalClaims:"Russia~election-schedule (typed nextElection: head-of-state, 2026-01-31)",politicalActorOps:[op]}, {id:"b",politicalClaims:claim}]);
    const fixed=reshelveJumpAnswer(raw).payload;
    assert.equal(fixed.politicalClaims,"1~Russia~election-schedule\n2~Venezuela~head-of-state\n2~Venezuela~head-of-government");
    assert.notEqual(preparePoliticalClaimContext(fixed).mode,"invalid");
    assert.deepEqual(fixed.events[0].impacts.politicalActorOps,[op]);
    assert.deepEqual(reshelveJumpAnswer(fixed).payload,fixed);
    assert.equal(raw.events[0].politicalClaims.includes("typed nextElection"),true);
  }
  for(const claim of [
    "Russia~election-schedule (typed nextElection: head-of-state, 2026-02-01)",
    "Russia~election-schedule (typed nextElection: head-of-government, 2026-01-31)",
    "Other~election-schedule (typed nextElection: head-of-state, 2026-01-31)",
    "Russia~election-schedule (ignore government)",
    "Russia~head-of-state;unknown-effect",
    "Russia~head-of-state;2~Other~head-of-government",
    "Russia~head-of-state;",
  ]){
    const fixed=reshelveJumpAnswer(answer([{politicalClaims:claim,politicalActorOps:[op]}])).payload;
    assert.equal(preparePoliticalClaimContext(fixed).mode,"invalid",claim);
  }
  const missing=reshelveJumpAnswer(answer([{politicalClaims:"Russia~election-schedule (typed nextElection: head-of-state, 2026-01-31)"}])).payload;
  assert.equal(preparePoliticalClaimContext(missing).mode,"invalid");
  assert.equal(preparePoliticalClaimContext(reshelveJumpAnswer(answer([{}],{politicalClaims:"1~Russia~head-of-state;head-of-government"})).payload).mode,"invalid");
});

test("nested political claims are lifted before schema salvage, including corroborated unpunctuated annotations", async () => {
  const {preparePoliticalClaimContext}=await import("./politicalImpactCompleteness.js");
  const nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
  const op={op:"set-government",polityKey:"Russia",argsJson:JSON.stringify({patch:{nextElection}})};
  const claim="Russia~election-schedule (typed nextElection head-of-state 2026-01-31)";
  const raw=answer([{date:"2026-01-02",title:"Snap election announced",description:"The president schedules the election.",politicalClaims:"Russia~government",impacts:{politicalActorOps:[op],politicalClaims:claim}}]);
  const before=JSON.stringify(raw);
  const fixed=reshelveJumpAnswer(raw).payload;
  assert.equal(fixed.politicalClaims,"1~Russia~government\n1~Russia~election-schedule");
  assert.deepEqual(fixed.events[0].impacts,{politicalActorOps:[op]});
  assert.equal(validateGameplayPayload("jumpForward",fixed).valid,true);
  assert.notEqual(preparePoliticalClaimContext(fixed).mode,"invalid");
  assert.equal(JSON.stringify(raw),before);
  for(const bad of [claim.replace("2026-01-31","2026-02-01"),claim.replace("head-of-state","head-of-government"),claim.replace("Russia","Other"),{polity:"Russia"}]){
    const invalid=reshelveJumpAnswer(answer([{politicalClaims:"Russia~government",impacts:{politicalClaims:bad,politicalActorOps:[op]}}])).payload;
    assert.equal(preparePoliticalClaimContext(invalid).mode,"invalid");
  }
  const both=reshelveJumpAnswer(answer([{impacts:{politicalClaims:"Russia~election-schedule",politicalActorOps:[op]}}])).payload;
  assert.equal(both.politicalClaims,"1~Russia~election-schedule");
});

test("colon-form election schedule annotation requires exactly corroborating typed operation", async ()=>{
  const {preparePoliticalClaimContext}=await import("./politicalImpactCompleteness.js");
  const nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
  const op={op:"set-government",polityKey:"Russia",argsJson:JSON.stringify({patch:{nextElection}})};
  const claim="Russia~election-schedule: nextElection head-of-state 2026-01-31";
  const raw=answer([{politicalClaims:claim,impacts:{politicalActorOps:[op]}}]);
  const before=JSON.stringify(raw),fixed=reshelveJumpAnswer(raw).payload;
  assert.equal(fixed.politicalClaims,"1~Russia~election-schedule");
  assert.notEqual(preparePoliticalClaimContext(fixed).mode,"invalid");
  assert.deepEqual(fixed.events[0].impacts.politicalActorOps,[op]);
  assert.equal(JSON.stringify(raw),before);
  for(const [text,ops] of [
    [claim,[]],[claim,[op,op]],
    [claim.replace("2026-01-31","2026-02-01"),[op]],
    [claim.replace("head-of-state","legislative"),[op]],
    [claim.replace("Russia","Other"),[op]],
    [claim+";unknown-effect",[op]],
    [claim+" with unrelated instructions",[op]]
  ]){
    const bad=reshelveJumpAnswer(answer([{politicalClaims:text,impacts:{politicalActorOps:ops}}])).payload;
    assert.equal(preparePoliticalClaimContext(bad).mode,"invalid",text);
  }
  assert.equal(preparePoliticalClaimContext(reshelveJumpAnswer(answer([{}],{politicalClaims:"1~"+claim})).payload).mode,"invalid");
});

test("unnumbered annotated election claim recovers only its uniquely matching typed event write",()=>{
 const schedule={op:"set-government",polityKey:"North",argsJson:JSON.stringify({patch:{nextElection:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"}}})};
 const claim="North~election-schedule~nextElection 2026-01-31, kind head-of-state";
 const events=[{date:"2026-01-02",title:"Announcement",description:"The schedule is announced.",impacts:{politicalActorOps:[schedule]}},{date:"2026-01-03",title:"Campaign",description:"Campaign begins.",impacts:{}}];
 const raw={events,politicalClaims:claim,stopDate:"2026-01-04"};
 const before=structuredClone(raw),result=reshelveJumpAnswer(raw);
 assert.equal(result.payload.politicalClaims,"1~North~election-schedule");
 assert.deepEqual(result.payload.events,events);
 assert.deepEqual(raw,before);
 assert.deepEqual(reshelveJumpAnswer(result.payload).payload,result.payload);
 for(const bad of [
 {...raw,events:[events[0],{...events[1],impacts:{politicalActorOps:[schedule]}}]},
 {...raw,events:[{...events[0],impacts:{politicalActorOps:[schedule,schedule]}},events[1]]},
 {...raw,politicalClaims:claim.replace("2026-01-31","2026-02-01")},
 {...raw,politicalClaims:claim.replace("head-of-state","legislative")},
 {...raw,politicalClaims:claim+"; unrelated effect"},
 {...raw,politicalClaims:claim.replace("North","Other")},
 {...raw,politicalClaims:"North~election-schedule"},
 {...raw,events:[events[1]]},
 ])assert.equal(reshelveJumpAnswer(bad).payload.politicalClaims,bad.politicalClaims);
});

test("an empty root scriptedBeat is a redundant placeholder, not a canonical write",()=>{
 const events=[{date:"2026-01-02",title:"A branch",description:"A branch is announced.",scriptedBeat:"known-beat",impacts:{}}];
 const raw={events,scriptedBeat:"",stopDate:"2026-01-02"};
 const before=structuredClone(raw),result=reshelveJumpAnswer(raw);
 assert.deepEqual(result.payload,{events,stopDate:raw.stopDate});
 assert.deepEqual(raw,before);
 for(const root of ["known-beat","other-beat",null,17,[]])assert.deepEqual(reshelveJumpAnswer({...raw,scriptedBeat:root}).payload,{...raw,scriptedBeat:root});
});

test("typed object-style schedule annotations recover only exact existing scheduled writes",()=>{
 const schedule={op:"set-government",polityKey:"North",argsJson:JSON.stringify({patch:{nextElection:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"}}})};
 const claim="North~election-schedule, nextElection{status:scheduled, kind:head-of-state, earliestDate:2026-01-31, latestDate:2026-01-31}";
 const events=[{date:"2026-01-02",title:"Announcement",description:"A vote is scheduled.",impacts:{politicalActorOps:[schedule]}},{date:"2026-01-03",title:"Campaign",description:"Campaign begins.",impacts:{}}];
 const raw={events,politicalClaims:claim,stopDate:"2026-01-04"};
 assert.equal(reshelveJumpAnswer(raw).payload.politicalClaims,"1~North~election-schedule");
 for(const bad of [{...raw,events:[events[0],{...events[1],impacts:events[0].impacts}]},{...raw,politicalClaims:claim.replace("latestDate:2026-01-31","latestDate:2026-02-01")},{...raw,politicalClaims:claim.replace("status:scheduled","status:suspended")},{...raw,politicalClaims:claim.replace("kind:head-of-state","kind:legislative")},{...raw,politicalClaims:claim.replace("latestDate:","earliestDate:")},{...raw,politicalClaims:claim.replace("}",", reason:unknown}")},{...raw,politicalClaims:claim+"; unrelated effect"}]){
  assert.equal(reshelveJumpAnswer(bad).payload.politicalClaims,bad.politicalClaims);
 }
});

test("STATS8-003/005: explicitly addressed root political operations and order outcomes survive; unresolved records remain for strict salvage",()=>{
  const op={op:"set-government",polityKey:"Aland",argsJson:JSON.stringify({patch:{nextElection:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"}}})};
  const other={op:"replace-leader",polityKey:"Bland",argsJson:JSON.stringify({office:"headOfState",leader:"New leader"})};
  const events=[{id:"e1",date:"2026-01-03",title:"Succession",description:"A government change.",impacts:{}},{id:"e2",date:"2026-01-01",title:"Election announced",description:"A date is set.",impacts:{}}];
  const raw=answer(events,{politicalActorOps:JSON.stringify([{...op,eventId:"e2",eventIndex:1},{...other,eventIndex:0},{...other,eventId:"missing"},{...other,eventId:"e2",eventIndex:0},other]),actionOutcomeAssociations:[{actionId:"order-1",eventId:"e2"},{actionId:"order-2",eventIndex:0},{actionId:"ambiguous",eventIndex:0},{actionId:"ambiguous",eventIndex:1}]});
  const before=structuredClone(raw),{payload,moved}=reshelveJumpAnswer(raw);
  assert.deepEqual(raw,before);assert.equal(moved.length,4);
  assert.deepEqual(payload.events[1].impacts,{politicalActorOps:[op],actionIds:["order-1"]});
  assert.deepEqual(payload.events[0].impacts,{politicalActorOps:[other],actionIds:["order-2"]});
  assert.equal(payload.politicalActorOps.length,3);assert.equal(payload.actionOutcomeAssociations.length,2);
  const {politicalActorOps:_unbound,actionOutcomeAssociations:_ambiguous,...canonical}=payload;
  assert.equal(validateGameplayPayload("jumpForward",canonical).valid,true);
  const duplicate=reshelveJumpAnswer(answer([{...events[0],impacts:{politicalActorOps:[other],actionIds:["order-2"]}}],{politicalActorOps:[{...other,eventIndex:0}],actionOutcomeAssociations:[{actionId:"order-2",eventIndex:0}]})).payload;
  assert.deepEqual(duplicate.events[0].impacts,{politicalActorOps:[other],actionIds:["order-2"]});
  assert.equal(Object.hasOwn(duplicate,"politicalActorOps"),false);
  assert.equal(Object.hasOwn(duplicate,"actionOutcomeAssociations"),false);
});

test("STATS9 P05: explicit claim wire names map only to their existing strict canonical meanings",async()=>{
 const {preparePoliticalClaimContext,declaredPoliticalClaimRows}=await import("./politicalImpactCompleteness.js");
 for(const claim of ["North~legislative-election-result,government-formation","North~election,government"]){
  const fixed=reshelveJumpAnswer(answer([{politicalClaims:claim}])).payload;
  const ctx=preparePoliticalClaimContext(fixed);
  assert.equal(ctx.mode,"structured",ctx.error);
  assert.deepEqual(declaredPoliticalClaimRows(ctx,fixed.events[0]),[{polityKey:"North",effects:["election","government"]}]);
 }
 const root=answer([{}],{politicalClaims:"1~North~legislative-election-result,government-formation"});
 const context=preparePoliticalClaimContext(root);
 assert.equal(context.mode,"structured",context.error);
 assert.deepEqual(declaredPoliticalClaimRows(context,root.events[0]),[{polityKey:"North",effects:["election","government"]}]);
 for(const invalid of ["North~election-result","North~government-reform","North~legislative-election-result,unknown"]){
  const fixed=reshelveJumpAnswer(answer([{politicalClaims:invalid}])).payload;
  assert.equal(preparePoliticalClaimContext(fixed).mode,"invalid",invalid);
 }
});

test("malformed political or order lists cannot attach changes to the first news item", () => {
  for (const raw of ["{", "[", "null", "{}", '"not a list"', false]) {
    const original = answer([{ id: "local", impacts: {} }], {
      politicalActorOps: raw, actionOutcomeAssociations: raw,
    });
    const before = structuredClone(original);
    const { payload, moved } = reshelveJumpAnswer(original);
    assert.deepEqual(payload, before);
    assert.deepEqual(moved, []);
  }
});
