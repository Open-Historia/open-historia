/*! Open Historia - G5J shared Stats native authority regression. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finalizeCountryStatSheet, mergeCountryStatPatch } from "../../runtime/countryStats.js";
import { DEFAULT_STAT_INDEX_ROWS } from "../../runtime/statIndexDefinitions.js";
import { sharedStatSheetClaim, sharedStatSheetEvidenceDigest } from "../../runtime/sharedStatSheetClaim.js";
import { applySharedStatSheetToWorld, completeSharedStatSheetOf, readSharedStatSheet } from "./sharedStatSheetAuthority.js";
import { buildCustomStatsAssessment, readCustomStatsAssessment } from "./customStatsAssessment.js";

const date="2026-01-08",round=2,name="Estonia";
const rows=DEFAULT_STAT_INDEX_ROWS;
const standard=()=>finalizeCountryStatSheet({capital:"Tallinn",continent:"Europe",government:"Republic",leader:"President",stability:70,
 indices:Object.fromEntries(rows.map(row=>[row.key,55])),territorialScope:"mapped",
 territorialComponents:[{geography:"Estonia",group:"core",population:1000000,gdpPerCapita:10000}],
 population:{annualGrowthRate:1},economy:{currency:"Euro",gdpGrowth:2,inflation:2,unemployment:5,publicDebt:40,budgetBalance:0},
 gdpBreakdown:{agriculture:30,industry:30,services:40}});
const withClaim=basis=>({...basis,visibleClaim:sharedStatSheetClaim({...basis.visibleContinuity,evidenceDigest:"a".repeat(64)})});
const stdBasis=()=>withClaim({name,date,round,definition:{custom:false},indexRows:rows,fundingMode:"gdp-proxy",territory:{mode:"legal",fingerprint:"territory-native",plan:[{geography:"Estonia"}]},
 visibleContinuity:{assessedDate:date,assessedRound:round,territorialFingerprint:"territory-native",stateFingerprint:"stats-native",accountedEventIds:["visible-event"]}});
const customDefinition={version:2,custom:true,sections:[{key:"economy",label:"Economy",stats:[{key:"loyalty",label:"Loyalty",kind:"index"},{key:"prices",label:"Inflation",kind:"percentage",nativeMetric:"inflation"},{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"}]}]};
const customBasis=(definition=customDefinition,fundingMode="gdp-proxy")=>withClaim({name,date,round,definition,fundingMode,authoritativePopulation:1000000,
 visibleContinuity:{assessedDate:date,assessedRound:round,customStatFingerprint:"custom-stats-v1-native",customStatEvidenceIds:["visible-event"]}});
const customSheet=(basis,payload)=>{const p=buildCustomStatsAssessment({previous:null,definition:basis.definition,decision:{reason:"incomplete-baseline"},fundingMode:basis.fundingMode});const r=readCustomStatsAssessment(payload,p,basis.definition,{authoritativePopulation:basis.authoritativePopulation});assert.equal(r.error,"");return mergeCountryStatPatch(null,r.patch);};
const read=(sheet,basis)=>readSharedStatSheet(sheet,basis.visibleClaim,basis);
const hasPrior=(world,country)=>Object.keys(world.countryStats??{}).some(key=>key.toLowerCase()===country.toLowerCase());

test("G5J standard guest output matches the actual native finalized schema and exact territorial plan; real canonical writer does not rescale it",()=>{
 const b=stdBasis(),sheet=standard(),r=read(sheet,b);
 assert.equal(r.error,"");assert.deepEqual(r.patch.territorialComponents,sheet.territorialComponents);
 assert.equal(Object.hasOwn(r.patch.economy,"gdp"),false);
 assert.equal(Object.hasOwn(r.patch.population,"total"),false);
 const world={countryStats:{France:{stability:50}},otherCanon:{retained:true}};
 const next=applySharedStatSheetToWorld(world,b,r,hasPrior);
 assert.equal(next.economy.gdp,sheet.economy.gdp);assert.equal(next.population.total,sheet.population.total);
 assert.deepEqual(next.territorialComponents,sheet.territorialComponents);
 assert.deepEqual(next.continuity.accountedEventIds,["visible-event"]);
 assert.equal(next.continuity.lastProgressedDate,date);
 assert.equal(next.continuity.assessedRound,round);
 assert.equal(next.continuity.populationRemainder,undefined);
 assert.deepEqual(world.countryStats.France,{stability:50});
 assert.deepEqual(world.otherCanon,{retained:true});
 assert.ok(world.countryStatsHistory[name]);
 const frozen=structuredClone(world);
 assert.equal(applySharedStatSheetToWorld(world,b,r,hasPrior),null);assert.deepEqual(world,frozen);
});
test("G5J rejects guest clock/evidence lies, unauthorized metadata, noncanonical numeric coercion and wrong geography",()=>{
 const b=stdBasis(),s=standard(),claim=b.visibleClaim;
 for(const bad of [{...claim,assessedDate:"2026-01-01"},{...claim,assessedRound:1},{...claim,accountedEventIds:["private-event"]},{...claim,stateFingerprint:"stats-stale"},{...claim,evidenceDigest:"b".repeat(64)},{...claim,evidenceDigest:undefined},{...claim,progressionBlocked:false},{...claim,populationRemainder:.4},{...claim,populationCalibrationVersion:999},null]){
  assert.ok(readSharedStatSheet(s,bad,b).error,JSON.stringify(bad));
 }
 for(const bad of [
  {...s,military:{land:100}}, {...s,continuity:claim},{...s,capitalMap:{current:{baseName:"Tallinn"}}},
  {...s,statAssessmentReceipts:[]},{...s,statSourceReconciliations:[]},{...s,customStats:{loyalty:100}},
  {...s,stability:101},{...s,stability:"70"},{...s,economy:{...s.economy,gdp:s.economy.gdp+1}},
  {...s,territorialComponents:[...s.territorialComponents,...s.territorialComponents]},
  {...s,territorialComponents:[{...s.territorialComponents[0],geography:"Latvia"}]},
  {...s,indexKeys:["loyalty"]},{...s,indices:{...s.indices,loyalty:100}},
  {...s,territorialScope:"nonterritorial"}
 ])assert.ok(read(bad,b).error,JSON.stringify(bad));
 const partial={countryStats:{estonia:{economy:{gdp:123}}}};
 const frozen=structuredClone(partial);
 assert.throws(()=>applySharedStatSheetToWorld(partial,b,read(s,b),hasPrior),/no longer current/);assert.deepEqual(partial,frozen);
});
test("G5J standard creator index contract and explicitly nonterritorial national sheet are preserved",()=>{
 const b=stdBasis(),s=standard();
 b.indexRows=[{key:"loyalty",label:"Loyalty"}];
 const customIndex=finalizeCountryStatSheet({...s,indexKeys:["loyalty"],indices:{loyalty:55}});
 const r=read(customIndex,b);assert.equal(r.error,"");
 assert.deepEqual(r.patch.indexKeys,["loyalty"]);
 const landless=finalizeCountryStatSheet({capital:"Exile",continent:"Europe",government:"Council",leader:"Chair",stability:50,indices:s.indices,
  territorialScope:"nonterritorial",territorialComponents:[],economy:{currency:"Euro",gdpGrowth:0,inflation:0,unemployment:0,publicDebt:0,budgetBalance:0},gdpBreakdown:s.gdpBreakdown});
 const lb=stdBasis();lb.territory={mode:"nonterritorial",fingerprint:"",plan:[]};
 const accepted=read(landless,lb);assert.equal(accepted.error,"");
 assert.equal(accepted.patch.territorialScope,"nonterritorial");
 assert.equal(read(landless,stdBasis()).error.includes("territorial scope"),true);
});
test("G5J custom first baseline is rebuilt through the native scoped assessment reader, including zero and native bindings",()=>{
 const b=customBasis(),sheet=customSheet(b,{customStats:{loyalty:0},backend:{population:1000000,gdp:10000000000,budgetBalance:0},nativeReadings:{inflation:2}});
 const r=read(sheet,b);assert.equal(r.error,"");
 const world={countryStats:{France:{stability:80}}},next=applySharedStatSheetToWorld(world,b,r,hasPrior);
 assert.deepEqual(next.customStats,{loyalty:0});assert.equal(next.economy.inflation,2);
 assert.equal(next.economy.budgetBalance,0);assert.equal(next.economy.publicDebt,undefined);
 assert.deepEqual(next.continuity.customNativeAssessmentKeys,["inflation"]);
 assert.deepEqual(next.continuity.customStatEvidenceIds,["visible-event"]);
 for(const bad of [
  {...sheet,customStats:{loyalty:101}},
  {...sheet,customStats:{loyalty:0,prices:2}},
  {...sheet,economy:{...sheet.economy,gdp:4}},
  {...sheet,population:{total:2000000}},
  {...sheet,economy:{...sheet.economy,gdpPerCapita:8000}},
  {...sheet,economy:{...sheet.economy,gdpGrowth:2}},
  {...sheet,territorialComponents:[]},
  {...sheet,continuity:{customStatFingerprint:"forged"}},
 ])assert.ok(read(bad,b).error,JSON.stringify(bad));
 const partial={countryStats:{[name]:{customStats:{loyalty:70},population:{total:1000000}}}};
 assert.equal(completeSharedStatSheetOf(partial,name,b.definition),null);
});
test("G5J explicitly nonmonetary layout remains population-only, but a bound monetary metric still requires GDP",()=>{
 const definition={version:2,custom:true,sections:[{key:"economy",label:"Economy",stats:[{key:"loyalty",label:"Loyalty",kind:"index"}]}]};
 const b=customBasis(definition,"nonmonetary"),sheet=customSheet(b,{customStats:{loyalty:70},backend:{population:1000000}});
 assert.equal(read(sheet,b).error,"");
 const world={projectFundingMode:"nonmonetary",countryStats:{}},next=applySharedStatSheetToWorld(world,b,read(sheet,b),hasPrior);
 assert.equal(next.economy?.gdp,undefined);
 const monetary=customBasis(customDefinition,"nonmonetary");
 assert.ok(read(sheet,monetary).error);
 assert.equal(completeSharedStatSheetOf(world,name,customDefinition),null);
});
test("G5J production writer recomputes the actual host basis under its native lock; no untrusted continuity can bypass the reader",()=>{
 const src=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8"),lazy=readFileSync(new URL("./gameplayLazy.js",import.meta.url),"utf8");
 const take=src.slice(src.indexOf("export const takeCountryStatSheet ="),src.indexOf("export const pendingCountryStatSheet"));
 assert.ok(take.includes("await buildSharedStatSheetBasis(name, live, viewer)"));
 assert.ok(take.includes("JSON.stringify(basis) !== JSON.stringify(expectedBasis)"));
 assert.ok(take.includes("applySharedStatSheetToWorld(latest, basis, reading, hasAnySharedStatRecord)"));
 assert.ok(lazy.includes("continuity: sharedStatSheetClaim(claim)"));
 assert.ok(lazy.includes("sheet: numericSheet"));
});

test("G5J: event content and native context bind the guest claim, but legacy creation timestamps do not",()=>{
 const event={id:"e1",date,title:"Industry",description:"Output increased",createdAt:"2026-11-24T01:00:00Z",impacts:{polityChanges:[{code:name,stats:{economy:{gdpGrowth:3}}}]}};
 const context={sourceState:{stability:60},scenario:{rules:"Native rules"}};
 const digest=sharedStatSheetEvidenceDigest([event],["e1"],context);
 assert.match(digest,/^[0-9a-f]{64}$/);
 assert.equal(sharedStatSheetEvidenceDigest([{...event,createdAt:"2026-11-24T02:00:00Z"}],["e1"],context),digest);
 assert.equal(sharedStatSheetEvidenceDigest([{...event,description:"Edited"},{id:"unrelated"}],["e1"],context),sharedStatSheetEvidenceDigest([{...event,description:"Edited"}],["e1"],context));
 assert.notEqual(sharedStatSheetEvidenceDigest([{...event,description:"Edited"}],["e1"],context),digest);
 assert.notEqual(sharedStatSheetEvidenceDigest([{...event,impacts:{polityChanges:[]}}],["e1"],context),digest);
 assert.notEqual(sharedStatSheetEvidenceDigest([event],["e1"],{...context,scenario:{rules:"Changed"}}),digest);
 assert.equal(sharedStatSheetEvidenceDigest([event],["e1"],{scenario:{rules:"Native rules"},sourceState:{stability:60}}),digest);
});
