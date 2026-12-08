import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {rateMilitaryBatch} from "../AI/militaryRating.js";
import {militaryLookup} from "../../runtime/militaryStats.js";
import {defaultCustomStatSheetDefinition} from "../../runtime/statIndexDefinitions.js";
import {seedScenarioStatBaselines} from "../../runtime/scenarioStatBaselines.js";
import {peopleFor} from "../../runtime/militaryPower.js";
import {scenarioMilitaryRoster,withMilitaryRatings} from "./scenarioMilitary.js";
import {militaryEntryId} from "./designerMilitaryDraft.js";
import {militaryGenerationInput,newMilitaryCheckpoint,validMilitaryCheckpoint,militaryReview,militaryReviewSummary,militaryGenerationTargets,nextStagedMilitaryRequest,recordMilitaryBatch,retryMilitaryIncomplete,selectMilitaryProposal,planMilitaryAssessmentApply,runMilitaryAssessment,saveMilitaryCheckpoint,readMilitaryCheckpoint,clearMilitaryCheckpoint} from "./militaryGeneration.js";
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

test("review differentiates changed, unchanged, incomplete and not yet assessed profiles",()=>{
 const d=base(),input=militaryGenerationInput(d,definition);
 let cp=newMilitaryCheckpoint(input,"all");
 cp=recordMilitaryBatch(cp,{wanted:[byName(input,"A"),byName(input,"B"),byName(input,"C")].map(r=>({...r,key:militaryEntryId(r)}))},[
  {name:"A",military:{...full,quality:81,readiness:0}},
  {name:"C",military:full},
 ]);
 const summary=militaryReviewSummary(militaryReview(cp));
 assert.deepEqual(summary,{remaining:1,complete:2,incomplete:1,changed:1,unchanged:1,selected:2});
 cp=selectMilitaryProposal(cp,idOf(input,"A"),"quality",false);
 assert.equal(militaryReviewSummary(militaryReview(cp)).selected,1);
 assert.equal(militaryReviewSummary(militaryReview(cp)).changed,1);
});

test("257 already-rated entities really are reassessed through the native request and desktop store; five calls is partial",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-military-reassessment-"));const oldDir=process.env.OH_DATA_DIR;process.env.OH_DATA_DIR=dir;
 t.after(()=>{if(oldDir===undefined)delete process.env.OH_DATA_DIR;else process.env.OH_DATA_DIR=oldDir;fs.rmSync(dir,{recursive:true,force:true});});
 const store=await import("../../../server/libraryStore.js");
 const id=store.createScenario({name:"Reassessment QA"}).scenario.id;
 const names=Array.from({length:257},(_,i)=>"Land "+i),old={...full,quality:40,technology:40},revised={...old,quality:65,technology:70,readiness:75};
 store.updateScenario(id,{world:{ownerSchema:4,customRegions:true,ownerCodes:names,polityOverrides:Object.fromEntries(names.map(name=>[name,{name,population:10000,military:old}]))}});
 const beforeGame=store.createGame({scenarioId:id,name:"Before"}).game.id;
 const details=store.getScenarioDetails(id),input=militaryGenerationInput(details,null);
 let calls=0;
 const rate=opts=>rateMilitaryBatch(opts,{call:async(sys,msg)=>{
  calls++;assert.equal(opts.rated.length,(calls-1)*20);assert.equal(Boolean(opts.pickFrom),calls===1);
  return JSON.stringify({polities:(opts.pickFrom??opts.polities).slice(0,20).map(p=>({polity:p.name,population:p.population,military:revised}))});
 }});
 const persist=()=>{};
 let cp=await runMilitaryAssessment(newMilitaryCheckpoint(input,"all"),{budget:5,persist,rate});
 assert.equal(input.roster.length,257);assert.equal(calls,5);
 assert.deepEqual(militaryReviewSummary(militaryReview(cp)),{remaining:157,complete:100,incomplete:0,changed:100,unchanged:0,selected:300});
 assert.equal(store.getScenarioDetails(id).data.world.polityOverrides[names[0]].military.quality,40);
 cp=await runMilitaryAssessment(cp,{budget:8,persist,rate});
 assert.equal(calls,13);assert.equal(nextStagedMilitaryRequest(cp),null);
 assert.deepEqual(militaryReviewSummary(militaryReview(cp)),{remaining:0,complete:257,incomplete:0,changed:257,unchanged:0,selected:771});
 const plan=planMilitaryAssessmentApply(details,null,cp);assert.equal(plan.error,undefined);
 const saved=store.updateScenario(id,{worldPatch:plan.worldPatch});
 const newGame=store.createGame({scenarioId:id,name:"After"}).game.id;
 const afterLookup=militaryLookup(store.getGameDetails(newGame).data.world),beforeLookup=militaryLookup(store.getGameDetails(beforeGame).data.world);
 for(const name of names){assert.deepEqual(saved.data.world.polityOverrides[name].military,revised);assert.deepEqual(afterLookup(name),revised);assert.deepEqual(beforeLookup(name),old);}
});
test("review table exposes staged deltas and distinguishes incomplete runs before Apply",()=>{
 const src=fs.readFileSync(new URL("./DesignerMilitaryGeneration.jsx",import.meta.url),"utf8");
 assert.match(src,/tableFields=.*"readiness"/);
 assert.match(src,/shown\(field,review.changes\[field\]\)/);
 assert.match(src,/remaining>max\*MILITARY_BATCH_MOST/);
 assert.match(src,/remaining\|\|incomplete\?uiString\("This assessment is incomplete/);
 assert.match(src,/No changed figures were proposed/);
 assert.match(src,/planMilitaryAssessmentApply\(fresh,def,cp\)/);
});

test("STATS8-010 native readiness binding controls missing work, completeness and AI request without inventing a rating",async()=>{
 const d=base();d.data.world.polityOverrides.C.military={...full,readiness:0};
 const bound={custom:true,version:2,sections:[{key:"national",label:"National",stats:[{key:"readiness",label:"Military readiness",kind:"index",nativeMetric:"militaryReadiness"}]}]};
 const input=militaryGenerationInput(d,bound);
 assert.equal(input.includeReadiness,true);
 assert.deepEqual(militaryGenerationTargets(input,"missing").map(r=>r.name),["A","B","Group"]);
 assert.deepEqual(militaryGenerationTargets(militaryGenerationInput(d,null),"missing").map(r=>r.name),["B","Group"]);
 let cp=newMilitaryCheckpoint(input,"missing");
 cp=await runMilitaryAssessment(cp,{budget:1,persist:()=>{},rate:async options=>{
  assert.equal(options.includeReadiness,true);
  return rateMilitaryBatch(options,{call:async(sys,msg)=>{
   assert.match(sys,/scenario displays native military readiness/);
   assert.match(msg[0].parts[0].text,/Group \(group\)/);
   return JSON.stringify({polities:[{polity:"A",military:{readiness:75}},{polity:"B",population:7000,military:full},{polity:"Group",military:full}]});
  }});
 }});
 assert.equal(cp.lastError,"");
 const review=militaryReview(cp);
 assert.equal(review.find(r=>r.row.name==="A").complete,true);
 assert.equal(review.find(r=>r.row.name==="B").complete,false);
 assert.equal(review.find(r=>r.row.name==="Group").complete,true);
 assert.deepEqual(review.find(r=>r.row.name==="A").changes,{readiness:75});
 const patch=planMilitaryAssessmentApply(d,bound,cp).worldPatch;
 assert.equal(patch.polityOverrides.A.military.readiness,75);
 assert.equal(patch.polityOverrides.B.military.readiness,undefined);
 assert.equal(patch.polityOverrides.C.military.readiness,0);
 assert.equal(d.data.world.polityOverrides.A.military.readiness,undefined);
 assert.ok(!validMilitaryCheckpoint(cp,militaryGenerationInput(d,null)));
});
