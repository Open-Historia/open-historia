import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCountryStatSheet } from "./countryStats.js";
import { normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { previewNativeStatsCalibration, applyReviewedNativeStatsCalibration, nativeStatsCalibrationAllowed } from "./nativeStatsCalibrationReview.js";

const country="France", date="1912-03-04", round=13;
const definition=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency"}]}]});
const components=[
 {geography:"Home",group:"core",population:39000000,gdpPerCapita:2200},
 {geography:"Colony",group:"overseas/dependent",population:23000000,gdpPerCapita:360},
];
const scope=[{geography:"Home",regionIds:["home"]},{geography:"Colony",regionIds:["colony"]}];
const worldOf=()=>({countryStats:{[country]:normalizeCountryStatSheet({territorialScope:"mapped",territorialComponents:components,economy:{gdpGrowth:2,inflation:1,unemployment:4,publicDebt:66,budgetBalance:-1.5,currency:"Franc"},continuity:{assessedDate:"1912-02-05",assessedRound:8,territorialFingerprint:"old",stateFingerprint:"old-state",progressionBlocked:true,territorialMembership:scope}})},projects:[{id:"p"}]});
const basisOf=(plan=scope,fingerprint="old",intent)=>({country,date,round,definition,territory:{mode:"legal",fingerprint,plan:plan.map((row,index)=>({index:index+1,geography:row.geography})),membership:plan},sourceDigest:"a".repeat(64),economicEvidenceIds:[],...(intent?{intent}:{})});
const estimateOf=(basis,rows=components.map(c=>({...c,gdpPerCapita:c.gdpPerCapita*4})))=>({components:rows,populationCalibration:{mode:"campaign_reconstruction",historyAuthorityCutoff:"1912-01-01",basis:"Controlled fixture."},economicCalibration:{mode:"campaign_reconstruction",historyAuthorityCutoff:"1912-01-01",basis:"Controlled fixture, explicit revaluation.",anchorYear:1912,anchorCurrency:"USD",nominalGdpBillions:12,nominalGdpPerCapita:200,rebasedGdpPerCapita2026Usd:6000,divergenceEventIds:[]},continuity:{assessedDate:date,assessedRound:round,stateFingerprint:"new-state",territorialFingerprint:basis.territory.fingerprint,accountedEventIds:[],populationCalibrationVersion:2}});
test("N059 ordinary held reconciliation refuses an arbitrary internally coherent revaluation",()=>{
 const world=worldOf(),basis=basisOf(),before=structuredClone(world);
 assert.throws(()=>previewNativeStatsCalibration({world,basis,estimate:estimateOf(basis)}),/reconciliation|revaluation/i);
 assert.deepEqual(world,before);
});
test("N059 same proved scope restores progression without replacing the economy or requesting an estimate",()=>{
 const world=worldOf(),basis=basisOf(),before=structuredClone(world);
 const review=previewNativeStatsCalibration({world,basis});
 assert.equal(review.intent,"reconcile");
 assert.deepEqual(review.before,review.after);
 assert.deepEqual(review.expectedNext.territorialComponents,components);
 assert.equal(review.expectedNext.continuity.progressionBlocked,false);
 assert.equal(review.expectedNext.continuity.lastProgressedDate,date);
 assert.throws(()=>applyReviewedNativeStatsCalibration({world,basis,review,approved:false}),/approval/i);
 const next=applyReviewedNativeStatsCalibration({world,basis,review,approved:true});
 assert.deepEqual(next.countryStats[country],review.expectedNext);
 assert.deepEqual(world,before);
 assert.deepEqual(next.projects,world.projects);
});
test("N059 exact stable membership permits rename and whole-component cession without revaluation",()=>{
 const world=worldOf(),basis=basisOf([{geography:"Renamed Home",regionIds:["home"]}],"new");
 basis.territory.priorTitles={colony:"Other"};
 basis.transfers=[{regionId:"colony",from:country,to:"Other",date:"1912-02-14",eventId:"transfer"}];
 const review=previewNativeStatsCalibration({world,basis});
 assert.deepEqual(review.expectedNext.territorialComponents,[{...components[0],geography:"Renamed Home"}]);
 assert.equal(review.after.gdp,85800000000);
 assert.equal(review.after.population,39000000);
 assert.equal(review.accounting.removed.length,1);
 assert.deepEqual(review.expectedNext.continuity.territorialMembership,basis.territory.membership);
});
test("N059 unresolved gain or split cannot silently write new output or discard prior groups",()=>{
 const world=worldOf();
 for(const plan of [
  [...scope,{geography:"New",regionIds:["new"]}],
  [{geography:"Merged",regionIds:["home","colony"]}],
 ])assert.throws(()=>previewNativeStatsCalibration({world,basis:basisOf(plan,"new")}),/unresolved|group|mapping/i);
 const old=worldOf();delete old.countryStats[country].continuity.territorialMembership;
 assert.throws(()=>previewNativeStatsCalibration({world:old,basis:basisOf([{geography:"Owner",regionIds:["home","colony"]}],"new")}),/mapping|scope/i);
});
test("N059 deliberate revaluation is a distinct own-country intent and requires separate explicit confirmation",()=>{
 const world=worldOf(),basis=basisOf(scope,"old","revalue"),estimate=estimateOf(basis);
 assert.equal(nativeStatsCalibrationAllowed(world.countryStats[country],definition,{own:false,intent:"revalue"}),false);
 assert.equal(nativeStatsCalibrationAllowed(world.countryStats[country],definition,{own:true,shared:true,intent:"revalue"}),false);
 const review=previewNativeStatsCalibration({world,basis,estimate});
 assert.equal(review.intent,"revalue");
 assert.throws(()=>applyReviewedNativeStatsCalibration({world,basis,review,approved:true}),/revaluation/i);
 const next=applyReviewedNativeStatsCalibration({world,basis,review,approved:true,revaluationApproved:true});
 assert.equal(next.countryStats[country].economy.gdp,review.after.gdp);
 assert.equal(next.countryStats[country].statAssessmentReceipts.at(-1).kind,"manual-native-revaluation");
});

test("N059 full same-group repartition conserves output and population exactly",()=>{
 const world=worldOf(),prior=world.countryStats[country];
 world.countryStats[country]=normalizeCountryStatSheet({...prior,territorialComponents:components.map(c=>({...c,group:"core",gdpPerCapita:2200}))});
 const basis=basisOf([{geography:"Combined",regionIds:["colony","home"]}],"new");
 const review=previewNativeStatsCalibration({world,basis});
 assert.deepEqual(review.before,review.after);
 assert.deepEqual(review.expectedNext.territorialComponents,[{geography:"Combined",group:"core",population:62000000,gdpPerCapita:2200}]);
});
test("N059 exact donor source covers a whole gained component; changed donor, stale title, and partial transfer are refused",()=>{
 const world=worldOf();
 const donor="Neighbour", donorComponent={geography:"Gained",group:"overseas/dependent",population:12000,gdpPerCapita:400};
 world.countryStats[donor]=normalizeCountryStatSheet({territorialScope:"mapped",territorialComponents:[donorComponent],continuity:{assessedDate:"1912-02-05",territorialFingerprint:"donor-old",progressionBlocked:true,territorialMembership:[{geography:"Gained",regionIds:["gain"]}]}});
 const basis=basisOf([...scope,{geography:"Gain renamed",regionIds:["gain"]}],"new");
 basis.transfers=[{regionId:"gain",from:donor,to:country,date:"1912-02-14",eventId:"transfer"}];
 const before=structuredClone(world),review=previewNativeStatsCalibration({world,basis});
 assert.equal(review.after.gdp-review.before.gdp,4800000);
 assert.equal(review.after.population-review.before.population,12000);
 assert.deepEqual(review.expectedNext.territorialComponents.at(-1),{...donorComponent,geography:"Gain renamed"});
 assert.deepEqual(review.accounting.added,[{country:donor,component:donorComponent,regionIds:["gain"]}]);
 const next=applyReviewedNativeStatsCalibration({world,basis,review,approved:true});
 assert.deepEqual(next.countryStats[donor],before.countryStats[donor]);
 assert.deepEqual(world,before);
 const changed=structuredClone(world);changed.countryStats[donor].territorialComponents[0].gdpPerCapita=401;
 assert.throws(()=>applyReviewedNativeStatsCalibration({world:changed,basis,review,approved:true}),/changed/i);
 for(const transfers of [[],[{...basis.transfers[0],date:"1912-01-01"}],[{...basis.transfers[0],to:"Third"}]]) {
  assert.throws(()=>previewNativeStatsCalibration({world,basis:{...basis,transfers}}),/unresolved/i);
 }
 const partial=structuredClone(world);partial.countryStats[donor].continuity.territorialMembership[0].regionIds.push("gain2");
 assert.throws(()=>previewNativeStatsCalibration({world:partial,basis}),/unresolved/i);
});
test("N059 missing map ID and unproved title loss cannot erase output",()=>{
 const world=worldOf(),basis=basisOf([scope[0]],"new");
 assert.throws(()=>previewNativeStatsCalibration({world,basis}),/unresolved/i);
 basis.transfers=[{regionId:"colony",from:country,to:"Other",date:"1912-02-14",eventId:"transfer"}];
 assert.throws(()=>previewNativeStatsCalibration({world,basis}),/unresolved/i);
 basis.territory.priorTitles={colony:"Third"};
 assert.throws(()=>previewNativeStatsCalibration({world,basis}),/unresolved/i);
});
test("N059 membership survives canonical JSON roundtrip, duplicate identity cannot supply scope proof",()=>{
 const world=worldOf(),prior=world.countryStats[country];
 assert.deepEqual(normalizeCountryStatSheet(JSON.parse(JSON.stringify(prior))).continuity.territorialMembership,scope);
 const bad=structuredClone(prior);bad.continuity.territorialMembership[1].regionIds=["home"];
 assert.deepEqual(normalizeCountryStatSheet(bad).continuity.territorialMembership,[]);
 const basis=basisOf([{geography:"Home",regionIds:["home"]},{geography:"Colony",regionIds:["home"]}],"new");
 assert.throws(()=>previewNativeStatsCalibration({world,basis}),/membership/i);
});
