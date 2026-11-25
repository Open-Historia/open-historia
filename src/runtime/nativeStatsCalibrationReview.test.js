import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCountryStatSheet } from "./countryStats.js";
import { normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { nativeStatsCalibrationEligible, nativeStatsCalibrationAllowed, previewNativeStatsCalibration, applyReviewedNativeStatsCalibration } from "./nativeStatsCalibrationReview.js";

const country="Federacao do Brasil",date="1981-07-01",round=9;
const definition=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency"},{key:"loyalty",label:"Loyalty",kind:"index"}]}]});
const worldOf=()=>({countryStats:{[country]:normalizeCountryStatSheet({economy:{gdp:150000,publicDebt:45,budgetBalance:-2.5},population:{total:150000000},customStats:{gdp:580000000000,loyalty:70},continuity:{assessedDate:"1980-01-01",assessedRound:1,customStatFingerprint:"custom-stats-v1-old",customStatEvidenceIds:["e1"],gdpRemainder:.25,populationRemainder:.4}}),France:{stability:70}},projects:[{id:"p1"}]});
const basisOf=()=>({country,date,round,definition,territory:{mode:"legal",fingerprint:"territory-1",plan:[{geography:"Brazil core"}]},sourceDigest:"a".repeat(64),economicEvidenceIds:[]});
const estimateOf=()=>({components:[{geography:"Brazil core",group:"core",population:150000000,gdpPerCapita:4000}],populationCalibration:{mode:"campaign_reconstruction",historyAuthorityCutoff:"1980-01-01",basis:"Scenario start and current native geography."},economicCalibration:{mode:"campaign_reconstruction",historyAuthorityCutoff:"1980-01-01",basis:"Nominal starting estimate rebased to accounting units.",anchorYear:1980,anchorCurrency:"USD",nominalGdpBillions:200,nominalGdpPerCapita:1333.333333,rebasedGdpPerCapita2026Usd:4000,divergenceEventIds:[]},continuity:{assessedDate:date,assessedRound:round,stateFingerprint:"stats-new",territorialFingerprint:"territory-1",accountedEventIds:[],populationCalibrationVersion:2}});
const preview=(world=worldOf(),basis=basisOf(),estimate=estimateOf())=>previewNativeStatsCalibration({world,basis,estimate});

test("G5K N024: preview derives new mapped backend without changing either established reading until explicit approval",()=>{
 const world=worldOf(),before=structuredClone(world),basis=basisOf(),review=preview(world,basis);
 assert.deepEqual(world,before);
 assert.equal(review.before.gdp,150000);assert.equal(review.after.gdp,600000000000);
 assert.equal(review.before.population,150000000);assert.equal(review.after.population,150000000);
 assert.throws(()=>applyReviewedNativeStatsCalibration({world,basis,review,approved:false}),/approval/i);
 const next=applyReviewedNativeStatsCalibration({world,basis,review,approved:true});
 assert.deepEqual(world,before);
 const saved=next.countryStats[country];
 assert.equal(saved.economy.gdp,600000000000);assert.equal(saved.economy.publicDebt,45);assert.equal(saved.economy.budgetBalance,-2.5);
 assert.deepEqual(saved.customStats,before.countryStats[country].customStats);
 assert.equal(saved.continuity.customStatFingerprint,"custom-stats-v1-old");
 assert.deepEqual(saved.continuity.customStatEvidenceIds,["e1"]);
 assert.equal(saved.continuity.lastProgressedDate,date);
 assert.equal(saved.continuity.populationRemainder,undefined);assert.equal(saved.continuity.gdpRemainder,undefined);
 assert.equal(saved.statAssessmentReceipts.at(-1).kind,"manual-native-calibration");
 assert.deepEqual(saved.statAssessmentReceipts.at(-1).changes,[{metric:"economy.gdp",before:150000,after:600000000000}]);
 assert.ok(next.countryStatsHistory[country]);
 assert.deepEqual(next.countryStats.France,before.countryStats.France);assert.deepEqual(next.projects,before.projects);
 assert.throws(()=>applyReviewedNativeStatsCalibration({world:next,basis,review,approved:true}),/changed|eligible/i);
});
test("G5K: only an unresolved monetary custom aggregate is eligible, not a standard, landless or established component ledger",()=>{
 const s=worldOf().countryStats[country];
 assert.equal(nativeStatsCalibrationEligible(s,definition),true);
 assert.equal(nativeStatsCalibrationEligible(s,{custom:false}),false);
 assert.equal(nativeStatsCalibrationEligible({...s,territorialScope:"nonterritorial"},definition),false);
 assert.equal(nativeStatsCalibrationEligible({...s,territorialComponents:estimateOf().components},definition),false);
 assert.equal(nativeStatsCalibrationEligible({population:{total:1000000}},definition),false);
});
test("G5K: rejected stale basis, edited prior, invalid geography, implausible output and noncanonical metadata are nonmutating",()=>{
 const world=worldOf(),basis=basisOf(),review=preview(world,basis),before=structuredClone(world);
 for(const changed of [{...basis,date:"1981-07-02"},{...basis,round:10},{...basis,sourceDigest:"b".repeat(64)},{...basis,territory:{...basis.territory,fingerprint:"territory-2"}}]){
   assert.throws(()=>applyReviewedNativeStatsCalibration({world,basis:changed,review,approved:true}),/changed/i);
 }
 const edited=worldOf();edited.countryStats[country].customStats.loyalty=71;
 assert.throws(()=>applyReviewedNativeStatsCalibration({world:edited,basis,review,approved:true}),/changed/i);
 for(const estimate of [
  {...estimateOf(),components:[{...estimateOf().components[0],geography:"Wrong"}]},
  {...estimateOf(),components:[{...estimateOf().components[0],gdpPerCapita:.001}]},
  {...estimateOf(),components:[]},
  {...estimateOf(),economicCalibration:{...estimateOf().economicCalibration,divergenceEventIds:["invented"]}},
  {...estimateOf(),continuity:{...estimateOf().continuity,customStatFingerprint:"forged"}},
 ])assert.throws(()=>preview(world,basis,estimate));
 assert.deepEqual(world,before);
});

test("held foreign custom sheet is a reviewed repair, not an unguarded foreign calibration",()=>{
 const world=worldOf(),sheet=world.countryStats[country];
 assert.equal(nativeStatsCalibrationAllowed(sheet,definition,{own:false}),false);
 sheet.continuity.progressionBlocked=true;
 assert.equal(nativeStatsCalibrationAllowed(sheet,definition,{own:false}),true);
 assert.equal(nativeStatsCalibrationAllowed(sheet,definition,{own:false,shared:true}),false);
 const before=structuredClone(world),basis=basisOf(),review=preview(world,basis);
 assert.deepEqual(world,before);
 assert.throws(()=>applyReviewedNativeStatsCalibration({world,basis,review,approved:false}),/approval/i);
 const next=applyReviewedNativeStatsCalibration({world,basis,review,approved:true});
 assert.equal(next.countryStats[country].continuity.progressionBlocked,false);
 assert.equal(next.countryStats[country].continuity.lastProgressedDate,date);
 assert.deepEqual(next.countryStats[country].customStats,sheet.customStats);
 assert.equal(nativeStatsCalibrationAllowed(next.countryStats[country],definition,{own:false}),false);
 const mapped={...sheet,territorialComponents:estimateOf().components};
 assert.equal(nativeStatsCalibrationAllowed(mapped,definition,{own:false}),true);
 assert.equal(nativeStatsCalibrationAllowed({...mapped,continuity:{}},definition,{own:true}),false);
});
