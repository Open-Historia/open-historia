import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { reviewGroundedPoliticalDraftCore, groundedEnrichmentDelta } from "./groundedReviewCore.js";
import { POLITICAL_WORLD_HISTORICAL_VERIFICATION_TOOL, POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL } from "../politicalWorldGeneratorCore.js";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/grounded-latvia-live.json", import.meta.url), "utf8"));
const create = () => structuredClone(fixture.options);
const fixedNow = "2026-11-28T00:00:00Z";
const confirmed = key => ({toolInput:{verifications:[{
  polityKey:key,verdict:"confirmed",confidence:"high",issue:"",correctionScopes:[],replaceRepresentationEntities:false,correctedIdentityJson:"",
}]}});
const corrected = (key,patch,scopes=["strategic_semantics"],extra={}) => ({toolInput:{verifications:[{
  polityKey:key,verdict:"corrected",confidence:"high",issue:"Synthetic test correction, not a historical finding.",issueKind:"temporal",
  correctionScopes:scopes,replaceRepresentationEntities:false,correctedIdentityJson:JSON.stringify(patch),...extra,
}]}});
const facts = history => [...history[0].parts[0].text.matchAll(/^(F\d+) \[(.+?)\] /gm)].map(m=>({id:m[1],path:m[2]}));
const sentinel = (key,history,challenge=false) => {
  const rows=facts(history);
  assert.ok(rows.length);
  const challenged=challenge?rows.filter(r=>r.path==="goals").map(r=>r.id):[];
  if(challenge) assert.equal(challenged.length,1);
  return {toolInput:{checksJson:JSON.stringify([{polityKey:key,verdict:challenge?"challenge":"clear",confidence:"high",
    issue:challenge?"Synthetic temporal contradiction in goals.":"",...(challenge?{issueKind:"temporal"}:{}),
    checkedFactIds:rows.map(r=>r.id),challengedFactIds:challenged}])}};
};
const mock = key => async (_system,history,opts) => {
  assert.equal(opts.taskKey,"politicalWorldVerification");
  if(opts.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name) return sentinel(key,history);
  assert.equal(opts.tool.name,POLITICAL_WORLD_HISTORICAL_VERIFICATION_TOOL.name);
  return confirmed(key);
};

test("actual archived live grounded actor partitions into native generated-only ownership and passes both existing reviews",async()=>{
  const options=create(),before=structuredClone(options),calls=[],reservations=[];
  const delta=groundedEnrichmentDelta(options.protectedPatch,options.proposal.actorPatch);
  assert.equal(delta.politicalSystem,undefined);
  assert.equal(delta.government.headOfGovernment,undefined);
  assert.ok(delta.parties.every(p=>p.id&&!Object.hasOwn(p,"name")&&!Object.hasOwn(p,"seats")&&!Object.hasOwn(p,"support")));
  const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:2,generatedAt:fixedNow,
    onCall:async c=>reservations.push(c.index),
    callModel:async(s,h,o)=>{
      calls.push(o.tool.name);
      assert.equal(reservations.length,calls.length);
      if(o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name){
        assert.equal(facts(h).length,24);
        assert.ok(facts(h).every(f=>!f.path.includes("government.headOf")&&!f.path.includes("government.legislatureSeats")));
      }
      return mock(options.polityKey)(s,h,o);
    },
  });
  assert.equal(result.ready,true,JSON.stringify(result.errors));
  assert.equal(result.status,"reviewed");
  assert.equal(result.calls,2);
  assert.deepEqual(calls,[POLITICAL_WORLD_HISTORICAL_VERIFICATION_TOOL.name,POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name]);
  assert.deepEqual(result.reviewedProposal,options.proposal);
  assert.equal(result.review.historicalVerification.consensus.agreedConfirmed,1);
  assert.deepEqual(options,before);
});

test("scoped generated correction survives native validation without changing protected baseline or unrelated fields",async()=>{
  const options=create(),key=options.polityKey,newGoals=["Synthetic QA correction to generated goals"];
  const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:2,generatedAt:fixedNow,
    callModel:async(_s,h,o)=>o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name?sentinel(key,h):corrected(key,{goals:newGoals}),
  });
  assert.equal(result.ready,true,JSON.stringify({errors:result.errors,diagnostics:result.review?.historicalVerification?.diagnostics}));
  assert.deepEqual(result.reviewedProposal.actorPatch,{...options.proposal.actorPatch,goals:newGoals});
  assert.equal(result.review.historicalVerification.consensus.agreedCorrected,1);
});

test("protected-field challenge mixed with an admissible correction cannot be silently projected away or cleared later",async()=>{
  const options=create(),key=options.polityKey;let verifierCalls=0;
  const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:5,generatedAt:fixedNow,
    callModel:async(_s,h,o)=>{
      if(o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name)return sentinel(key,h);
      verifierCalls++;
      const goals=["Synthetic QA generated goal"];
      return verifierCalls===1?corrected(key,{government:{headOfGovernment:{name:"Invented PM"}},goals},["officeholders","strategic_semantics"]):corrected(key,{goals});
    },
  });
  assert.equal(result.ready,false);
  assert.equal(result.status,"protected-evidence-conflict");
  assert.equal(result.reviewedProposal,null);
  assert.ok(result.review.historicalVerification.diagnostics.some(b=>b.polities.some(p=>p.protectedOwnershipConflict)));
  assert.equal(options.protectedPatch.government.headOfGovernment.name,fixture.options.protectedPatch.government.headOfGovernment.name);
});

test("protected roster/seat changes and replacement requests fail closed",async()=>{
  for(const kind of ["seat","replace"]){
    const options=create(),key=options.polityKey;let attempts=0;
    const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:5,generatedAt:fixedNow,
      callModel:async(_s,h,o)=>{
        if(o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name)return sentinel(key,h);
        attempts++;
        return attempts===1?corrected(key,{parties:[{id:options.protectedPatch.parties[0].id,seats:99}]},["representation_roster"],{replaceRepresentationEntities:kind==="replace"}):corrected(key,{goals:["Synthetic replacement goal"]});
      }
    });
    assert.equal(result.ready,false,kind);
    assert.equal(result.status,"protected-evidence-conflict",kind);
    assert.equal(result.reviewedProposal,null);
  }
});

test("valid temporal sentinel challenge invokes native adjudication rather than clearing directly",async()=>{
  const options=create(),key=options.polityKey,newGoals=["Synthetic adjudicated goal"];let verifierCalls=0;
  const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:3,generatedAt:fixedNow,
    callModel:async(_s,h,o)=>{
      if(o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name)return sentinel(key,h,true);
      return ++verifierCalls===1?confirmed(key):corrected(key,{goals:newGoals});
    },
  });
  assert.equal(result.ready,true,JSON.stringify(result.errors));
  assert.equal(result.calls,3);
  assert.deepEqual(result.reviewedProposal.actorPatch.goals,newGoals);
  assert.deepEqual(result.review.historicalVerification.consensus.adjudicatedPolities,[key]);
});

test("legacy verifier-shaped sentinel response and partial fact attestation never make a grounded review ready",async()=>{
  for(const kind of ["legacy","partial"]){
    const options=create(),key=options.polityKey;
    const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:3,generatedAt:fixedNow,
      callModel:async(_s,h,o)=>{
        if(o.tool.name!==POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name||kind==="legacy") return confirmed(key);
        const response=sentinel(key,h),rows=JSON.parse(response.toolInput.checksJson);
        rows[0].checkedFactIds.pop();response.toolInput.checksJson=JSON.stringify(rows);return response;
      }
    });
    assert.equal(result.ready,false,kind);
    assert.equal(result.status,"review-incomplete",kind);
    assert.equal(result.reviewedProposal,null);
  }
});

test("invalid inputs, unauthorized dates, changed seed, missing metrics and incomplete enrichment spend no requests",async()=>{
  const edits=[
    [o=>o.historyAuthority.referenceAllowed=false,/explicit historical authority/],
    [o=>o.historyAuthority.scenarioStartDate="2026-01-02",/explicit historical authority/],
    [o=>o.proposal.referenceDates.push("2026-10-03"),/crosses/],
    [o=>o.proposal.referenceDates.push("2026-01-01 (date)"),/canonical reference dates/],
    [o=>o.proposal.referenceDates=Array(33).fill("2026-01-01"),/canonical reference dates/],
    [o=>o.proposal.actorPatch.parties[0].seats++,/capacity|Protected grounded/],
    [o=>o.proposal.actorPatch.parties.pop(),/Protected grounded roster/],
    [o=>delete o.proposal.actorPatch.parties[0].publicDescription,/incomplete/],
    [o=>{delete o.protectedPatch.parties[0].support;delete o.proposal.actorPatch.parties[0].support;},/baseline incomplete/],
    [o=>o.protectedPatch={},/baseline incomplete/],
    [o=>{for(const p of [o.protectedPatch,o.proposal.actorPatch]) {delete p.government.rulingPartyIds;delete p.government.coalitionPartyIds;}},/requires governing alignment/],
  ];
  for(const [edit,error] of edits){
    const options=create();edit(options);
    let calls=0;
    await assert.rejects(reviewGroundedPoliticalDraftCore({...options,maxCalls:2,generatedAt:fixedNow,callModel:async()=>{calls++;throw Error("unexpected");}}),error);
    assert.equal(calls,0);
  }
});

test("explicit budget, provider failure and cancellation do not manufacture readiness",async()=>{
  const options=create(),key=options.polityKey;
  const limited=await reviewGroundedPoliticalDraftCore({...options,maxCalls:1,generatedAt:fixedNow,callModel:mock(key)});
  assert.equal(limited.ready,false);assert.equal(limited.calls,1);assert.match(limited.errors[0],/budget exhausted/);
  const failed=await reviewGroundedPoliticalDraftCore({...options,maxCalls:2,generatedAt:fixedNow,callModel:async()=>{throw Error("offline synthetic provider failure");}});
  assert.equal(failed.ready,false);assert.equal(failed.calls,1);
  const ac=new AbortController();ac.abort();
  let called=0;
  await assert.rejects(reviewGroundedPoliticalDraftCore({...options,maxCalls:2,signal:ac.signal,callModel:async()=>{called++;}}),{name:"AbortError"});
  assert.equal(called,0);
});

test("a protected correction mislabeled naming is not silently cleared",async()=>{
  const options=create(),key=options.polityKey;let verifierCalls=0;
  const result=await reviewGroundedPoliticalDraftCore({...options,maxCalls:5,generatedAt:fixedNow,
    callModel:async(_s,h,o)=>{
      if(o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name)return sentinel(key,h);
      return ++verifierCalls===1?corrected(key,{government:{headOfGovernment:{name:"Invented PM"}}},["officeholders"],{issueKind:"naming"}):confirmed(key);
    },
  });
  assert.equal(result.ready,false);
  assert.equal(result.status,"protected-evidence-conflict");
  assert.equal(result.reviewedProposal,null);
});
