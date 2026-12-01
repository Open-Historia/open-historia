import test from "node:test";
import assert from "node:assert/strict";
import {createOptionalAnswerCorrection} from "./optionalAnswerCorrection.js";
import {createJumpBudget} from "./requestBudget.js";
const first={payload:{events:["first"]}},second={payload:{events:["second"]}};
const review=(missingKeys,stopDate="2026-02-20",restore=()=>{},eventCount=3)=>({missing:missingKeys.length,missingKeys,stopDate,feedback:"Correct missing elections",restore,eventCount,eventCeiling:3});
const args=(result,review,attempt,budget)=>({result,review,attempt,budget,spender:"jumpRetry"});
test("optional correction uses only existing unreserved budget and retains the valid answer on failure",()=>{
  const budget=createJumpBudget({cap:3,only:["jump"]});
  budget.reserve("future",1);
  assert.equal(budget.take("jump"),true);
  const correction=createOptionalAnswerCorrection();
  let restored=0;
  assert.equal(correction.consider(args(first,review(["a"],undefined,()=>restored++),1,budget)).feedback,"Correct missing elections");
  assert.equal(budget.spent,1);
  assert.equal(budget.take("jumpRetry"),true);
  assert.equal(correction.recover(),first);
  assert.equal(restored,1);
  assert.equal(correction.recover(),null);
  assert.equal(budget.free,0);
  assert.equal(createOptionalAnswerCorrection().consider(args(first,review(["a"]),1,budget)).result,first);
});
test("only improved coverage at the same stop date without new omissions or excess events replaces the first answer",()=>{
  for(const [newReview,expected] of [
    [review(["a"]),second],
    [review(["a","b"]),first],
    [review(["c"]),first],
    [review([],"2026-02-19"),first],
    [review([],undefined,undefined,4),first],
  ]){
    const c=createOptionalAnswerCorrection();
    const budget=createJumpBudget({cap:3,only:["jump"]});
    let restored=0;
    c.consider(args(first,review(["a","b"],undefined,()=>restored++),1,budget));
    assert.equal(c.consider(args(second,newReview,2,budget)).result,expected);
    assert.equal(restored,expected===first?1:0);
  }
});
test("no extra request for complete answers, unavailable budget or a second answer",()=>{
  const c=createOptionalAnswerCorrection(),budget=createJumpBudget({cap:3,only:["jump"]});
  assert.equal(c.consider(args(first,review([]),1,budget)).result,first);
  assert.equal(c.consider(args(first,review(["a"]),2,budget)).result,first);
  assert.equal(c.consider(args(first,review(["a"]),1,null)).result,first);
  assert.equal(c.consider(args(first,review(["a"]),1,createJumpBudget({cap:3,only:["institutionBallots"]}))).result,first);
});

import fs from "node:fs";
test("the real task runner reviews only fully validated answers, charges its normal retry and recovers before fallback but after cancellation",()=>{
  const source=fs.readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
  const begin=source.indexOf("const runJsonTask = async");
  const end=source.indexOf("const RAW_RESPONSE_LIMIT",begin);
  const runner=source.slice(begin,end);
  const validation=runner.indexOf("if (validation.valid && validatePayload)");
  const review=runner.indexOf("if (validation.valid && reviewValidPayload)");
  const accepted=runner.indexOf("if (validation.valid) {",review);
  assert.ok(validation>=0&&review>validation&&accepted>review);
  assert.match(runner,/budget\.take\(outputAttempt === 1 \? \(spender \|\| taskKey\) :/);
  assert.match(runner,/noFallbackError = error;\s*taskError = normalizeString\(error\.message\)/);
  const cancel=runner.indexOf("if (cancelledAll &&");
  const recover=runner.indexOf("const retainedCorrection = optionalCorrection.recover()");
  const noFallback=runner.indexOf("if (noFallbackError &&");
  const salvage=runner.indexOf("if (salvageCandidate)");
  assert.ok(cancel>=0&&recover>cancel&&noFallback>recover&&salvage>noFallback);
  assert.doesNotMatch(source,/reviewValidPayload: context\.amend \|\| !electionAttention\.selected\.length \? null/);
  assert.match(source,/if \(!storylineError\) \{\s*segmentNativeOutcomes = boundNativeOutcomes;\s*acceptedSkippedNativeBeats = attemptSkippedNativeBeats;/);
  assert.match(source,/onAccepted: \(draft\) => \{ segmentDraft = draft;/);
  const verify=source.indexOf("verifyElectionResolutionSources(freshEvents,");
  const receipt=source.indexOf("refreshElectionCoverageReceipt(receipt, result.electionAttention",verify);
  const journal=source.indexOf("electionAttention: result.electionAttention,",receipt);
  assert.ok(verify>=0&&receipt>verify&&journal>receipt);
});
