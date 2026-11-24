/*! Open Historia - scoped assessment worker persistence regression. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { mergeCountryStatPatch, normalizeCountryStatSheet } from "../../runtime/countryStats.js";
import { statAssessmentContext } from "../../runtime/statAssessmentReceipts.js";

test("G5A: the real Stats worker writes only the assessed patch, retains native carries, and fences stale writes", async () => {
  const prior=mergeCountryStatPatch(null,{
    territorialComponents:[{geography:"Germany",group:"core",population:83_000_000,gdpPerCapita:60000}],
    economy:{gdpGrowth:2,publicDebt:40,budgetBalance:0},population:{annualGrowthRate:1.5},
    customStats:{cohesion:70,grain:20},
  },{continuity:{assessedDate:"2026-01-01",assessedRound:1,lastProgressedDate:"2026-01-08",progressionBlocked:true}});
  prior.continuity.populationRemainder=0.4;prior.continuity.gdpRemainder=0.7;
  const previous=normalizeCountryStatSheet(prior);
  let world={countryStats:{Germany:structuredClone(previous),France:{customStats:{grain:40}}},otherCanon:{unchanged:true}};
  const originalFetch=globalThis.fetch, originalSelf=globalThis.self;
  const messages=[],writes=[];
  try {
    globalThis.self={postMessage:message=>messages.push(message)};
    globalThis.fetch=async (url,init={})=>{
      assert.equal(url,"/qa/world");
      if(init.method==="PUT"){
        world=JSON.parse(init.body);writes.push(structuredClone(world));
      }
      return Response.json(world);
    };
    await import("./countryStatsWorker.js");
    const context=statAssessmentContext("manual-custom",[{id:"event-1"}],[{id:"event-1"}],[{metric:"customStats.cohesion",value:72,events:[1]}]);
    const commit=async (expectedPrevious,patch)=>{
      messages.length=0;
      await globalThis.self.onmessage({data:{type:"persist",id:42,payload:{
        code:"Germany",sheet:patch,replaceComponents:false,expectedPrevious,
        continuity:{assessedDate:"2026-01-09",assessedRound:2},
        assessmentContext:context,
        date:"2026-01-09",round:2,urls:{world:"/qa/world"},
      }}});
      assert.equal(messages.length,1);
      assert.equal(messages[0].error,undefined);
      return messages[0].result;
    };
    const accepted=await commit(previous,{customStats:{cohesion:72}});
    assert.equal(writes.length,1);
    assert.equal(accepted.sheet.customStats.cohesion,72);
    assert.equal(accepted.sheet.customStats.grain,20);
    assert.deepEqual(accepted.sheet.territorialComponents,previous.territorialComponents);
    assert.equal(accepted.sheet.continuity.populationRemainder,0.4);
    assert.equal(accepted.sheet.continuity.gdpRemainder,0.7);
    assert.equal(accepted.sheet.continuity.progressionBlocked,true);
    assert.equal(accepted.sheet.continuity.lastProgressedDate,"2026-01-08");
    assert.deepEqual(world.countryStats.France,{customStats:{grain:40}});
    assert.deepEqual(world.otherCanon,{unchanged:true});
    assert.ok(accepted.historySeries.length);
    assert.deepEqual(accepted.sheet.statAssessmentReceipts, [{version:1,id:"stat-assessment-v1:1",date:"2026-01-09",round:2,kind:"manual-custom",shownCount:1,evidenceRefs:context.evidenceRefs,changes:[{metric:"customStats.cohesion",before:70,after:72,evidenceIndexes:[0]}]}]);
    assert.deepEqual(writes[0].countryStats.Germany.statAssessmentReceipts,accepted.sheet.statAssessmentReceipts);
    const beforeStale=structuredClone(world);
    assert.deepEqual(await commit(previous,{economy:{gdp:4}}),{staleAssessment:true});
    assert.equal(writes.length,1);
    assert.deepEqual(world,beforeStale);
    world.projectFinanceDebt=[{owner:"Germany",otherMinor:1}];
    assert.deepEqual(await commit(normalizeCountryStatSheet(world.countryStats.Germany),{economy:{gdp:6e12}}),{delegatedToCanonical:true});
    assert.equal(writes.length,1);
  } finally {
    globalThis.fetch=originalFetch;
    if(originalSelf===undefined)delete globalThis.self;else globalThis.self=originalSelf;
  }
});
