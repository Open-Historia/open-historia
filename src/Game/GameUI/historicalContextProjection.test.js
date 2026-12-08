import test from "node:test";
import assert from "node:assert/strict";
import {briefingMetrics,historicalContextCounts} from "./historicalContextProjection.js";
import {emptyScenarioPrehistory} from "../../runtime/scenarioPrehistory.js";
test("briefing counts preserve whitespace and Unicode without rewriting source",()=>{
 assert.deepEqual(briefingMetrics(""),{characters:0,words:0});
 assert.deepEqual(briefingMetrics("   A  B \u{1F600}  "),{characters:11,words:3});
 assert.deepEqual(briefingMetrics(" \t\n"),{characters:3,words:0});
});
test("saved history absence remains distinguishable from explicit empty, scripted counts use shared draft",()=>{
 const features={worldDirection:{scriptedEvents:[{id:"complete",date:"2026-01-01",text:"Event"},{id:"draft",date:"",text:""}]}};
 assert.deepEqual(historicalContextCounts({},features),{events:null,facts:null,scripted:2});
 const history=emptyScenarioPrehistory();
 assert.deepEqual(historicalContextCounts({prehistory:history},features),{events:0,facts:0,scripted:2});
 history.events.push({id:"history-1",date:"1911-01-01",title:"Past",description:"History",kind:"world",importance:"minor",tags:[]});
 history.updates.canonicalUpdates.push({ref:"r",kind:"relation",a:"France",b:"Germany",score:30,summary:"Existing relations"});
 const before=JSON.stringify(history);
 assert.deepEqual(historicalContextCounts({prehistory:history},features),{events:1,facts:1,scripted:2});
 assert.equal(JSON.stringify(history),before);
});
