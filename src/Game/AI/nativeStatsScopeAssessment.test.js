import test from "node:test";
import assert from "node:assert/strict";
import { prepareNativeScopeAssessment } from "./nativeStatsScopeAssessment.js";

const prior={continuity:{progressionBlocked:true},territorialComponents:[
 {geography:"Home",group:"core",population:100,gdpPerCapita:1000},
 {geography:"Old Colony",group:"overseas/dependent",population:50,gdpPerCapita:500},
]};
const regions=[{id:"1",name:"Home",baseOwner:"France",sovereign:"France"},
 {id:"2",name:"Renamed Colony",baseOwner:"France",sovereign:"France"},
 {id:"3",name:"New",baseOwner:"Neighbour",sovereign:"France"}];
const legacy={basis:{country:"France",date:"1912-03-04",round:13,territory:{scopeRegions:regions}},
 expectedPrevious:prior,scopeDraft:{kind:"legacy",regions,membership:[
 {geography:"Home",regionIds:["1"]},{geography:"Old Colony",regionIds:[]},
 ]},scopeContext:"Campaign canon"};
const additions=input=>({basis:{...legacy.basis,scopeReview:input},expectedPrevious:prior,
 scopeDraft:{kind:"additions",rows:[{geography:"New",regionIds:["3"],names:["New"]}]},scopeContext:"Campaign canon"});
const mapping={status:"estimate",reason:"The former name identifies the renamed colony.",rows:[{geography:"Old Colony",regionIds:["2"]}]};
const estimate={status:"estimate",reason:"Estimated from the campaign era.",rows:[{geography:"New",group:"overseas/dependent",population:10,gdpPerCapita:600,basis:"Era-appropriate estimate, uncertain."}]};

test("a single preparation maps only missing identities, values only new components, and returns a review without writing",async()=>{
 const requests=[],submissions=[];
 const result=await prepareNativeScopeAssessment({initial:legacy,
 ask:async req=>{requests.push(req);return {toolInput:requests.length===1?mapping:estimate}},
 propose:async(input,draft)=>{submissions.push({input,draft});return submissions.length===1?additions(input):{intent:"reconcile",basis:{...draft.basis,scopeReview:input}}}});
 assert.equal(requests.length,2);
 assert.equal(submissions.length,2);
 assert.deepEqual(submissions[0].input.membership,[{geography:"Home",regionIds:["1"]},{geography:"Old Colony",regionIds:["2"]}]);
 assert.equal(submissions[1].input.additions[0].regionIds[0],"3");
 assert.equal(submissions[1].input.additions[0].population,10);
 assert.match(submissions[1].input.additions[0].source,/AI estimate/i);
 assert.equal(result.intent,"reconcile");
 assert.doesNotMatch(requests[0].userMessage,/"population":100/);
 assert.match(requests[1].userMessage,/Campaign canon/);
});

test("unique exact names need no AI mapping request and an existing native review needs none at all",async()=>{
 const full=structuredClone(legacy);full.scopeDraft.membership[1].regionIds=["2"];
 let asked=0,proposed=0;
 const review={intent:"reconcile"};
 assert.equal(await prepareNativeScopeAssessment({initial:full,ask:async()=>{asked++;},propose:async input=>{proposed++;assert.equal(input.membership.length,2);return review;}}),review);
 assert.equal(await prepareNativeScopeAssessment({initial:review,ask:async()=>{asked++},propose:async()=>{proposed++}}),review);
 assert.equal(asked,0);assert.equal(proposed,1);
});

test("refuses invented or claimed regions, extra fields, duplicate mappings and noncanonical additions without mutation",async()=>{
 for(const bad of [
 {...mapping,rows:[{geography:"Old Colony",regionIds:["unknown"]}]},
 {...mapping,rows:[{geography:"Old Colony",regionIds:["1"]}]},
 {...mapping,rows:[{geography:"Home",regionIds:["2"]}]},
 {...mapping,rows:[{geography:"Old Colony",regionIds:["2","2"]}]},
 {...mapping,rows:[{geography:"Old Colony",regionIds:["2"],population:999}]},
 {status:"insufficient",reason:"Cannot determine identity",rows:[]},
 ]){
  let called=0;
  const r=await prepareNativeScopeAssessment({initial:legacy,ask:async()=>({toolInput:bad}),propose:async()=>{called++}});
  assert.equal(called,0);assert.equal(r.scopeDraft.kind,"legacy");assert.ok(r.scopeProblem);
 }
 const draft=additions({source:"Current map match",membership:[{geography:"Home",regionIds:["1"]},{geography:"Old Colony",regionIds:["2"]}],additions:[]});
 for(const bad of [
 {...estimate,rows:[{...estimate.rows[0],population:0}]},
 {...estimate,rows:[{...estimate.rows[0],geography:"Home"}]},
 {...estimate,rows:[{...estimate.rows[0],regionIds:["2"]}]},
 ]){
  let called=0;
  const r=await prepareNativeScopeAssessment({initial:draft,ask:async()=>({toolInput:bad}),propose:async()=>{called++}});
  assert.equal(called,0);assert.equal(r.scopeDraft.kind,"additions");assert.ok(r.scopeProblem);
 }
});

test("provider failure keeps the draft, cancellation and native staleness propagate, and no retry loop",async()=>{
 let asks=0;
 const offline=await prepareNativeScopeAssessment({initial:legacy,ask:async()=>{asks++;throw Error("offline")},propose:async()=>assert.fail()});
 assert.equal(asks,1);assert.equal(offline.scopeDraft.kind,"legacy");
 const c=new AbortController();
 await assert.rejects(prepareNativeScopeAssessment({initial:legacy,signal:c.signal,ask:async()=>{c.abort();return {toolInput:mapping}},propose:async()=>assert.fail()}),{name:"AbortError"});
 await assert.rejects(prepareNativeScopeAssessment({initial:legacy,ask:async()=>({toolInput:mapping}),propose:async()=>{throw Error("campaign changed")}}),/campaign changed/);
 const looping=await prepareNativeScopeAssessment({initial:legacy,ask:async()=>({toolInput:mapping}),propose:async()=>legacy});
 assert.equal(looping.scopeDraft.kind,"legacy");assert.ok(looping.scopeProblem);
});


test("player-facing reconciliation uses automatic preparation and named fallback rather than raw IDs or required sources",async()=>{
 const fs=await import("node:fs");
 const ui=fs.readFileSync(new URL("../GameUI/NativeStatsCalibrationReview.jsx",import.meta.url),"utf8");
 const game=fs.readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.match(game,/return prepareNativeScopeAssessment\(\{initial,propose,signal,/);
 assert.match(game,/scopeDraftBasis:draft\?\.basis,scopeDraftPrevious:draft\?\.expectedPrevious/);
 assert.match(ui,/<details(?: data-oh-part="[^"]+")?>\s*<summary>\{uiString\("Review manually"\)\}/);
 assert.doesNotMatch(ui,/<textarea|<datalist|Stable region ID|parseIds\(/);
 assert.match(ui,/region\.name\}\{region\.baseOwner/);
 assert.match(ui,/review\.basis\.scopeReview && <ScopeChanges review=\{review\}\/>/);
 assert.match(ui,/confirmNativeStatsCalibration\(\{ review, approved:true/);
});
