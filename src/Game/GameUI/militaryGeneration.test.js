import test from "node:test";
import assert from "node:assert/strict";
import {defaultCustomStatSheetDefinition} from "../../runtime/statIndexDefinitions.js";
import {seedScenarioStatBaselines} from "../../runtime/scenarioStatBaselines.js";
import {peopleFor} from "../../runtime/militaryPower.js";
import {scenarioMilitaryRoster,withMilitaryRatings} from "./scenarioMilitary.js";
import {militaryEntryId} from "./designerMilitaryDraft.js";
import {militaryGenerationInput,newMilitaryCheckpoint,validMilitaryCheckpoint,militaryReview,militaryGenerationTargets,nextStagedMilitaryRequest,recordMilitaryBatch,retryMilitaryIncomplete,selectMilitaryProposal,planMilitaryAssessmentApply,runMilitaryAssessment,saveMilitaryCheckpoint,readMilitaryCheckpoint,clearMilitaryCheckpoint} from "./militaryGeneration.js";
const definition=defaultCustomStatSheetDefinition();
const full={quality:70,technology:65,land:75,sea:0,air:55,spending:60,manpowerShare:10,cavalryShare:.2,siegeShare:.1};
const base=()=>({scenario:{id:"scenario-qa"},data:{game:{gameDate:"2026-01-01"},world:{
 ownerCodes:["A","B","C"],
 polityOverrides:{A:{name:"A",population:5000,military:{...full,quality:80,weariness:4,muster:[[.5,14],[1,75]],extension:{keep:true}}},B:{name:"B",military:{quality:40}},C:{name:"C",population:25000,military:full}},
 groups:{g:{name:"Group",population:200,military:{quality:30}}},
 startingStatBaselines:{A:{native:{totalPopulation:6000,gdp:10000000}},B:{native:{budgetBalance:0}}},
 units:[{id:"old"}],relations:[{id:"unchanged"}],scenarioFronts:[{name:"front"}]
}}});
const byName=(input,name)=>input.roster.find(r=>r.name===name);
const idOf=(input,name)=>militaryEntryId(byName(input,name));
const applyBatch=(cp,ratings)=>recordMilitaryBatch({...cp,calls:cp.calls+1},nextStagedMilitaryRequest(cp),ratings);
test("Statistics population is authoritative; fallback and groups remain independent",()=>{
 const details=base(),world=details.data.world,input=militaryGenerationInput(details,definition);
 const a=byName(input,"A");
 assert.equal(a.population,6000);assert.equal(a.populationSource,"statistics");assert.equal(a.legacyPopulation,5000);assert.equal(a.populationConflict,true);
 assert.equal(byName(input,"C").populationSource,"legacy");
 assert.equal(byName(input,"Group").populationSource,"group");
 assert.equal(byName(input,"B").populationSource,"missing");
 assert.deepEqual(militaryGenerationTargets(input,"missing").map(r=>r.name),["B","Group"]);
 const game=seedScenarioStatBaselines(world,world,definition);
 assert.equal(peopleFor(game,"A"),6000);assert.equal(game.polityOverrides.A.population,5000);
 const old=withMilitaryRatings(world,scenarioMilitaryRoster(world),[{name:"A",population:7000,military:{quality:75}}]).world;
 assert.equal(old.polityOverrides.A.population,5000);assert.equal(old.startingStatBaselines.A.native.totalPopulation,6000);
 const seededScenario=structuredClone(world);delete seededScenario.startingStatBaselines.A;seededScenario.countryStats={A:{population:{total:6500}}};
 assert.equal(byName(militaryGenerationInput({...details,data:{...details.data,world:seededScenario}},null),"A").population,6500);
 const only=structuredClone(world);delete only.polityOverrides.A.population;
 assert.equal(withMilitaryRatings(only,scenarioMilitaryRoster(only),[{name:"A",population:7000,military:{quality:75}}]).world.polityOverrides.A.population,undefined);
 const bad=structuredClone(world);bad.startingStatBaselines.A.native.totalPopulation=1.5;
 assert.equal(scenarioMilitaryRoster(bad)[0].populationSource,"invalid");
});
test("missing-mode proposals preserve authored zero and fields; population requires separate selection",()=>{
 const details=base(),world=details.data.world,input=militaryGenerationInput(details,definition);
 let cp=newMilitaryCheckpoint(input,"missing");
 const request=nextStagedMilitaryRequest(cp);
 assert.equal(request.polities.length,2);
 assert.equal(request.rated.find(r=>r.name==="A").population,6000);
 cp=applyBatch(cp,[{name:"B",population:7000,military:full},{name:"Group",population:999,military:{quality:99}},{name:"Unknown",military:full}]);
 assert.ok(validMilitaryCheckpoint(cp,input));
 const b=militaryReview(cp).find(r=>r.row.name==="B"),g=militaryReview(cp).find(r=>r.row.name==="Group");
 assert.equal(b.complete,true);assert.equal(g.complete,false);assert.equal(b.changes.quality,undefined);assert.equal(b.changes.population,7000);assert.ok(!b.selected.includes("population"));
 assert.equal(g.changes.population,undefined);assert.equal(g.changes.quality,undefined);
 assert.ok(!nextStagedMilitaryRequest(cp));
 const noPop=planMilitaryAssessmentApply(details,definition,cp);
 assert.equal(noPop.worldPatch.startingStatBaselines,undefined);
 cp=selectMilitaryProposal(cp,b.id,"population",true);cp=selectMilitaryProposal(cp,b.id,"air",false);
 const p=planMilitaryAssessmentApply(details,definition,cp);
 assert.ok(!p.error,p.error);
 assert.deepEqual(Object.keys(p.worldPatch).sort(),["polityOverrides","startingStatBaselines"]);
 assert.equal(p.worldPatch.polityOverrides.B.military.quality,40);
 assert.equal(p.worldPatch.polityOverrides.B.military.air,undefined);
 assert.equal(p.worldPatch.polityOverrides.B.military.sea,0);
 assert.equal(p.worldPatch.polityOverrides.B.population,undefined);
 assert.deepEqual(p.worldPatch.startingStatBaselines.B.native,{budgetBalance:0,totalPopulation:7000});
 assert.deepEqual(p.worldPatch.startingStatBaselines.A,world.startingStatBaselines.A);
 assert.equal(world.polityOverrides.B.military.land,undefined);
 const seeded=seedScenarioStatBaselines({...world,...p.worldPatch},{...world,...p.worldPatch},definition);
 assert.equal(peopleFor(seeded,"B"),7000);
 assert.deepEqual(p.worldPatch.polityOverrides.A,world.polityOverrides.A);
 const stale=structuredClone(details);stale.data.world.startingStatBaselines.B.native.totalPopulation=8000;
 assert.ok(planMilitaryAssessmentApply(stale,definition,cp).error);
});
test("standard sheet estimates use native baselines; group estimates never create national baselines",()=>{
 const d=base();delete d.data.world.startingStatBaselines;delete d.data.world.groups.g.population;
 const input=militaryGenerationInput(d,null);let cp=newMilitaryCheckpoint(input,"missing");
 cp=applyBatch(cp,[{name:"B",population:7000,military:full},{name:"Group",population:250,military:full}]);
 cp=selectMilitaryProposal(cp,idOf(input,"B"),"population",true);
 cp=selectMilitaryProposal(cp,idOf(input,"Group"),"population",true);
 const plan=planMilitaryAssessmentApply(d,null,cp);
 assert.equal(plan.worldPatch.polityOverrides.B.population,undefined);assert.equal(plan.worldPatch.groups.g.population,250);assert.deepEqual(plan.worldPatch.startingStatBaselines,{B:{native:{totalPopulation:7000}}});
});
test("full reassessment does not mark a partial answer complete or overwrite unselected fields",()=>{
 const d=base(),input=militaryGenerationInput(d,definition);
 let cp=newMilitaryCheckpoint(input,"all");
 cp=applyBatch(cp,[{name:"A",military:{quality:90,air:0},population:9999},{name:"C",military:full}]);
 assert.equal(militaryReview(cp).find(r=>r.row.name==="A").complete,false);
 assert.equal(militaryReview(cp).find(r=>r.row.name==="C").complete,true);
 assert.equal(militaryReview(cp).find(r=>r.row.name==="B").complete,false);
 cp=selectMilitaryProposal(cp,idOf(input,"A"),"quality",false);
 const p=planMilitaryAssessmentApply(d,definition,cp);
 assert.equal(p.worldPatch.polityOverrides.A.military.quality,80);
 assert.equal(p.worldPatch.polityOverrides.A.military.air,0);
 assert.deepEqual(p.worldPatch.polityOverrides.A.military.extension,{keep:true});
 assert.equal(p.worldPatch.polityOverrides.A.military.weariness,4);assert.deepEqual(p.worldPatch.polityOverrides.A.military.muster,[[.5,14],[1,75]]);
 assert.equal(p.worldPatch.polityOverrides.A.population,5000);
 const retry=retryMilitaryIncomplete(cp);
 assert.ok(validMilitaryCheckpoint(retry,input));assert.ok(nextStagedMilitaryRequest(retry));
 assert.ok(!retry.selection[idOf(input,"A")].includes("quality"));
 const forged=structuredClone(cp);forged.selection[idOf(input,"A")].push("population");
 assert.ok(!validMilitaryCheckpoint(forged,input));
 const stale=structuredClone(d);stale.data.game.gameDate="2027-01-01";
 assert.ok(planMilitaryAssessmentApply(stale,definition,cp).error);
});
test("bounded run checkpoints calls before spending, pauses, restores and uses the native comparative scale",async()=>{
 const d={scenario:{id:"many"},data:{game:{gameDate:"1912-01-01"},world:{ownerCodes:Array.from({length:45},(_,i)=>"Land "+i)}}};
 const input=militaryGenerationInput(d,null),cp=newMilitaryCheckpoint(input,"all"),m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
 let calls=0;
 const rate=async opts=>{
  calls++;assert.equal(readMilitaryCheckpoint("many",storage).calls,calls);
  const names=opts.pickFrom??opts.polities;
  assert.equal(Boolean(opts.pickFrom),calls===1);
  assert.equal(opts.rated.length,(calls-1)*20);
  return names.slice(0,20).map(r=>({name:r.name,military:full,population:10000}));
 };
 const persist=p=>saveMilitaryCheckpoint(p,storage);
 const first=await runMilitaryAssessment(cp,{budget:1,rate,persist});assert.equal(first.calls,1);assert.equal(militaryReview(first).filter(r=>r.complete).length,20);
 const restored=readMilitaryCheckpoint("many",storage);assert.ok(validMilitaryCheckpoint(restored,input));
 const next=await runMilitaryAssessment(restored,{budget:5,rate,persist});assert.equal(next.calls,3);assert.equal(militaryReview(next).filter(r=>r.complete).length,45);
 assert.equal(d.data.world.polityOverrides,undefined);assert.equal(nextStagedMilitaryRequest(next),null);
 clearMilitaryCheckpoint("many",storage);assert.equal(readMilitaryCheckpoint("many",storage),null);
 await assert.rejects(runMilitaryAssessment(cp,{budget:1,persist:()=>{throw Error("disk full");},rate:()=>{throw Error("must not call");}}),/disk full/);
 assert.equal((await runMilitaryAssessment(cp,{budget:5,shouldPause:()=>true,persist,rate})).calls,0);
});
