import test from "node:test";
import assert from "node:assert/strict";
import { pinLedgersToEvents } from "./ledgerPins.js";
import { screenBoundLedgerProvenance } from "./ledgerProvenance.js";
import { normalizeWorldStorylineEventLinks } from "./nativeWorldDirector.js";
import { sortTimelineEventsChronologically } from "../../runtime/timelineOrder.js";
import { readFileSync } from "node:fs";

const names = ["Republic of Latvia","Republic of Latgale","Republic of Yemen","Syrian Arab Republic","Islamic Republic of Iran","Bolivarian Republic of Venezuela","United States of America"];
const world = {polityOverrides:Object.fromEntries(names.map(name=>[name,{code:name,name}])),storylines:[{id:"secession",participants:names.slice(0,2)}]};
const place = name => [{kind:"country",name}];
test("Jan 15 regression: valid IDs with unrelated declared scope cannot contaminate storyline or puppet provenance",()=>{
 const candidate = {
  events:[
   {date:"2026-01-02",title:"Administrative control",places:[{kind:"city",name:"Daugavpils"}]},
   {date:"2026-01-02",title:"Yemen referendum",places:place(names[2]),storylineIds:["secession"]},
   {date:"2026-01-13",title:"Syrian offensive",combatants:[names[3]],places:place(names[3])},
   {date:"2026-01-09",title:"Iranian crackdown",places:place(names[4])},
   {date:"2026-01-08",title:"Venezuelan development",places:place(names[5])},
  ],
  storylineUpdates:"secession~active~65~50~2026-01-01~unrest~Secession~Republic of Latgale,Republic of Latvia~1,2,3~Administrative control",
  puppetUpdates:"install~United States of America~Bolivarian Republic of Venezuela~client~60~open~4~Political alignment",
 };
 pinLedgersToEvents(candidate);
 sortTimelineEventsChronologically(candidate);
 const notes=screenBoundLedgerProvenance(candidate,world);
 assert.deepEqual(notes.map(n=>n.title),["Yemen referendum","Syrian offensive","Iranian crackdown"]);
 assert.equal(candidate.events.length,5);
 assert.equal(candidate.events.find(e=>e.title==="Yemen referendum").storylineIds.length,0);
 assert.deepEqual(candidate.storylineUpdates[0].eventIds,["segment-1-event-1"]);
 assert.deepEqual(candidate.puppetUpdates,[]);
 normalizeWorldStorylineEventLinks(candidate);
 assert.deepEqual(candidate.storylineUpdates[0].eventIndexes,[0]);
});
test("scope evidence is positive, cross-border links survive, unknown/city-only scope is not guessed, and baseline rows stay baseline",()=>{
 const candidate = {
  events:[
   {id:"foreign",places:place(names[4]),concerns:[names[5]]},
   {id:"city",places:[{kind:"city",name:"Daugavpils"}]},
   {id:"unknown",actors:["Not in this catalogue"],places:place(names[4])},
   {id:"disjoint",places:place(names[4])},
  ],
  puppetUpdates:[
   {id:"linked",overlord:names[6],puppet:names[5],eventIds:["foreign","disjoint"]},
   {id:"baseline",overlord:names[6],puppet:names[5],eventIds:[]},
  ],
  storylineUpdates:[
   {id:"secession",participants:[],eventIds:["city","unknown"]},
   {id:"bad",participants:[names[0]],eventIds:["disjoint"]},
  ],
 };
 const notes=screenBoundLedgerProvenance(candidate,world);
 assert.deepEqual(notes.map(n=>n.recordId),["bad","linked"]);
 assert.deepEqual(candidate.storylineUpdates.map(r=>r.id),["secession"]);
 assert.deepEqual(candidate.storylineUpdates[0].eventIds,["city","unknown"]);
 assert.deepEqual(candidate.puppetUpdates.map(r=>r.eventIds),[["foreign"],[]]);
});
test("skip performs scope check after native event changes and before ledger validation/authority",()=>{
 const source=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 const start=source.indexOf("const politicalClaimContext = preparePoliticalClaimContext(candidate)");
 const guard=source.indexOf("screenBoundLedgerProvenance(candidate, ledgerWorld)",start);
 assert.ok(start>=0 && guard>source.indexOf("if (worldChangeError) return worldChangeError;",start));
 assert.ok(guard<source.indexOf("const ledgerError = validateSegmentLedgers(candidate",start));
});
