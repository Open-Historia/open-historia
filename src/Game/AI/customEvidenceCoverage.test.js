import test from "node:test";
import assert from "node:assert/strict";
import * as module from "./customStatContinuity.js";
const {buildCustomStatContinuity,customStatRefreshDecision,describeFreshCustomStatEvidence,selectFreshCustomStatEvidence,acceptedCustomStatContinuity}=module;
const state={government:"republic"};
const events=Array.from({length:25},(_,i)=>({id:"event-"+(i+1),date:"2026-01-01",title:"Development "+(i+1),description:"Evidence "+(i+1)+" "+"x".repeat(340)}));
const evidence=(rows,prior=null,s=state)=>buildCustomStatContinuity({events:rows,prior,currentState:s,concernsTarget:()=>true});
const initial=evidence([]);
const baseline={customStatFingerprint:initial.fingerprint,customStatEvidenceIds:[]};
const decision=(current,prior)=>customStatRefreshDecision({previousValues:{cohesion:52},requiredKeys:["cohesion"],prior,current});
test("G5E: each accepted bounded batch seals only shown IDs and leaves remaining evidence eligible",()=>{
  let prior=baseline;
  const seen=[];
  while(seen.length<events.length){
    const current=evidence(events,prior);
    const shown=selectFreshCustomStatEvidence(current.freshEvents,{most:8,maxChars:1700});
    assert.ok(shown.length>0);
    assert.equal(decision(current,prior).regenerate,true);
    for(const e of shown){assert.equal(seen.includes(e.id),false);seen.push(e.id);}
    prior=acceptedCustomStatContinuity(current,shown,{prior,reason:"changed-canonical-evidence"});
    assert.deepEqual(prior.customStatEvidenceIds,seen);
    assert.equal(evidence(events,prior).newEventCount,events.length-seen.length);
  }
  assert.deepEqual(seen,events.map(e=>e.id));
  assert.equal(decision(evidence(events,prior),prior).regenerate,false);
  assert.equal(decision(evidence([],prior),prior).regenerate,false);
});
test("G5E: receipt selection and rendered evidence share exact IDs, including character bounds",()=>{
  const current=evidence(events,baseline);
  const shown=selectFreshCustomStatEvidence(current.freshEvents,{maxChars:1300});
  const rendered=describeFreshCustomStatEvidence(current.freshEvents,{maxChars:1300});
  assert.ok(shown.length>0&&shown.length<12);
  assert.deepEqual([...rendered.matchAll(/\[(event-\d+)\]/g)].map(x=>x[1]),shown.map(e=>e.id));
  const sealed=acceptedCustomStatContinuity(current,[...shown,{id:"unrelated"}],{prior:baseline});
  assert.deepEqual(sealed.customStatEvidenceIds,shown.map(e=>e.id));
  assert.ok(evidence(events,sealed).newEventCount>0);
});
test("G5E: initial baseline seal remains compatible, but missing-field repair does not consume pending evidence",()=>{
  const legacy=evidence(events);
  const first=acceptedCustomStatContinuity(legacy,[],{prior:null,reason:"legacy-baseline"});
  assert.equal(first.customStatFingerprint,legacy.fingerprint);
  assert.deepEqual(first.customStatEvidenceIds,legacy.evidenceIds);
  assert.equal(decision(evidence(events,first),first).regenerate,false);
  const current=evidence(events,baseline);
  const repair=acceptedCustomStatContinuity(current,current.freshEvents,{prior:baseline,reason:"incomplete-baseline"});
  assert.deepEqual(repair,baseline);
  assert.equal(evidence(events,repair).newEventCount,25);
});
test("G5E: state-only changes are accepted without inventing or consuming an event",()=>{
  const current=evidence([],baseline,{government:"monarchy"});
  assert.equal(decision(current,baseline).regenerate,true);
  const sealed=acceptedCustomStatContinuity(current,[],{prior:baseline});
  assert.deepEqual(sealed.customStatEvidenceIds,[]);
  assert.equal(decision(evidence([],sealed,{government:"monarchy"}),sealed).regenerate,false);
});


test("G5E: rolling 96-ID coverage never replays an accepted event still in the live window",()=>{
  const all=Array.from({length:130},(_,i)=>({id:"r-"+(i+1),title:"Development"}));
  const first=evidence(all.slice(0,90));
  let prior=acceptedCustomStatContinuity(first,[],{prior:null});
  // Reverse the historical accepted order to exercise nonchronological imports.
  prior={...prior,customStatEvidenceIds:[...prior.customStatEvidenceIds].reverse()};
  const accepted=[];
  for(let i=0;i<5;i++){
    const current=evidence(all,prior);
    assert.equal(current.newEventCount,40-8*i);
    const shown=selectFreshCustomStatEvidence(current.freshEvents,{most:8});
    for(const row of shown)assert.ok(!prior.customStatEvidenceIds.includes(row.id));
    accepted.push(...shown.map(row=>row.id));
    prior=acceptedCustomStatContinuity(current,shown,{prior});
  }
  assert.equal(new Set(accepted).size,40);
  assert.equal(prior.customStatEvidenceIds.length,96);
  assert.equal(evidence(all,prior).newEventCount,0);
  assert.equal(decision(evidence(all.slice(-20),prior),prior).regenerate,false);
});
test("G5E: oversized titles and duplicate live IDs cannot stall the pending queue",()=>{
  const rows=[{id:"long",title:"x".repeat(9000),description:"y".repeat(5000)},{id:"long",title:"x".repeat(9000),description:"z".repeat(5000)},{id:"next",title:"Next"}];
  const current=evidence(rows,baseline);
  assert.equal(current.newEventCount,2);
  const shown=selectFreshCustomStatEvidence(current.freshEvents,{maxChars:500});
  assert.deepEqual(shown.map(e=>e.id),["long"]);
  assert.ok(describeFreshCustomStatEvidence(shown,{maxChars:500}).length<=500);
  const prior=acceptedCustomStatContinuity(current,shown,{prior:baseline});
  assert.deepEqual(evidence(rows,prior).freshEvents.map(e=>e.id),["next"]);
});
