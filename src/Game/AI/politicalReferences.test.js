import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState} from "../../runtime/gameState.js";
import {applyPoliticalActorOperation} from "../../runtime/politicalActorOps.js";
import {getPoliticalProfile} from "../../runtime/politicalActors.js";
import {getGameplayTool,withEventImpacts,validateGameplayPayload} from "./gameplaySchemas.js";
const R="Russian Federation", V="Venezuela", id="custom-party-mwye7o7m";
const fixture=()=>normalizeWorldState({customRegions:true,ownerCodes:[R,V],polityOverrides:{[R]:{name:R,status:"active"},[V]:{name:V,status:"active"}},politicalActors:{byPolity:{[R]:{polityKey:R,politicalSystem:{type:"semi_presidential_republic",representation:"electoral"},government:{headOfState:{name:"President",id:"person-p"},headOfGovernment:{name:"Premier"},rulingPartyIds:["ruling"],nextElection:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"},legislatureSeats:450,legislatureVacancies:0},parties:[{id:"ruling",name:"Ruling party",aliases:["shared"],support:{percent:50,basis:"campaign-derived"},seats:324},{id, name:"Yabloko",aliases:["shared"],support:{percent:2},seats:0},{id:"unknown",name:"Unknown polling"}],powerBlocs:[{id:"bloc-a",name:"Governing core",aliases:["overlap"],leader:{name:"President",id:"person-p"}},{id:"bloc-b",name:"Other bloc",aliases:["overlap"]}]},[V]:{polityKey:V,government:{headOfState:"Other President"},parties:[{id:"other",name:"Other party"}]}}}});
test("STATS9-004 canonical reference page exposes exact identity, basis, office, and obligation without inventing unknown metrics",async()=>{
 const {readPoliticalReferencePage}=await import("./politicalReferences.js");
 const w=fixture(), before=JSON.stringify(w);
 const p=readPoliticalReferencePage(w,R);
 assert.equal(p.polityKey,R);
 assert.equal(p.parties.find(x=>x.id===id).support.percent,2);
 assert.equal(p.parties.find(x=>x.id===id).seats,0);
 assert.equal(p.parties.find(x=>x.id==="unknown").support,undefined);
 assert.equal(p.government.legislatureVacancies,0);
 assert.equal(p.government.headOfState.id,"person-p");
 assert.equal(p.powerBlocs[0].leader.id,"person-p");
 assert.equal(p.electionObligation.id,"election:head-of-state:2026-01-31..2026-01-31");
 p.parties[0].support.percent=1;
 assert.equal(JSON.stringify(w),before);
});
test("STATS9-004 paging and context never truncate a canonical identifier; essential actors first, omitted coverage explicit",async()=>{
 const {readPoliticalReferencePage,buildPoliticalReferenceContext}=await import("./politicalReferences.js");
 const w=fixture();
 const first=readPoliticalReferencePage(w,R,{partyLimit:1,blocLimit:1});
 assert.equal(first.parties[0].id,"ruling");
 assert.equal(first.page.nextPartyOffset,1);
 assert.equal(first.page.nextBlocOffset,1);
 const next=readPoliticalReferencePage(w,R,{partyOffset:1,blocOffset:1,partyLimit:1,blocLimit:1});
 assert.equal(next.parties[0].id,id);
 assert.equal(next.powerBlocs[0].id,"bloc-b");
 const text=buildPoliticalReferenceContext(w,[R,V,R],{maxChars:4200});
 assert.match(text,new RegExp(id));
 assert.ok(text.indexOf("POLITY: "+R)<text.indexOf("POLITY: "+V));
 assert.equal(text.split("POLITY: "+R).length,2);
 assert.ok(text.length<=4200);
 const bounded=buildPoliticalReferenceContext(w,[R,V],{maxChars:900,maxActorChars:700});
 assert.ok(bounded.length<=900);
 assert.match(bounded,/omitted|more|nextPartyOffset/i);
});
test("STATS9-004 generated writes refuse ambiguous party/bloc aliases, exact IDs win and duplicates stay refused",()=>{
 const w=fixture(),before=JSON.stringify(w);
 const run=(op,args)=>applyPoliticalActorOperation(w,{op,polityKey:R,...args});
 assert.equal(run("set-party-support",{partyId:"shared",percent:44}).applied,false);
 assert.equal(run("set-power-bloc-influence",{blocId:"overlap",percent:70}).applied,false);
 assert.equal(run("form-coalition",{rulingPartyIds:["shared"]}).applied,false);
 assert.equal(run("set-government",{patch:{rulingPartyIds:["shared"]}}).applied,false);
 assert.equal(run("create-party",{party:{id:"fake",name:"shared"}}).applied,false);
 assert.equal(run("create-power-bloc",{bloc:{id:"fake",name:"overlap"}}).applied,false);
 assert.equal(JSON.stringify(w),before);
 assert.equal(run("set-party-support",{partyId:"yabloko-party-id",percent:44}).applied,false);
 assert.equal(run("set-party-support",{partyId:id,percent:44}).applied,true);
 assert.equal(getPoliticalProfile(w,R).parties.find(x=>x.id===id).support.percent,44);
});
test("STATS9-004 every sent jump considers concerns and pressure while legacy usable answers remain accepted",()=>{
 for(const task of ["jumpForward","autoJumpForward"]){
  const original=getGameplayTool(task),sent=withEventImpacts(original),event=sent.schema.properties.events.items;
  assert.ok(event.required.includes("concerns"));
  assert.ok(event.properties.impacts.required.includes("politicalPressureSignals"));
  assert.ok(!original.schema.properties.events.items.required.includes("concerns"));
  assert.ok(!(original.schema.properties.events.items.properties.impacts.required||[]).includes("politicalPressureSignals"));
  assert.equal(validateGameplayPayload(task,{events:[{date:"2026-01-02",title:"Quiet",description:"No change."}],stopDate:"2026-01-03",summary:"Quiet."}).valid,true);
 }
});

test("STATS9-004 specialized lookup batch and contracts are scoped to narrator and read-only",async()=>{
 const {withPoliticalWorldLookups,POLITICAL_WORLD_LOOKUP_NAMES}=await import("./politicalWorldLookups.js");
 const {SIMULATION_AUDIENCE,viewerAudience}=await import("./audience.js");
 const {answerLookupCalls}=await import("./toolTurns.js");
 const w=fixture(),before=JSON.stringify(w);
 const base={tools:[{name:"existing"}],maxRounds:2,execute:async(name,args)=>({name,args})};
 assert.equal(withPoliticalWorldLookups(null,{world:w,audience:SIMULATION_AUDIENCE}),null);
 assert.equal(withPoliticalWorldLookups(base,{world:w,audience:viewerAudience([R])}),base);
 const enhanced=withPoliticalWorldLookups(base,{world:w,audience:SIMULATION_AUDIENCE,originDate:"2026-01-01",targetDate:"2026-02-01"});
 assert.deepEqual(enhanced.tools.map(t=>t.name),["existing",...POLITICAL_WORLD_LOOKUP_NAMES]);
 assert.equal(enhanced.maxRounds,2);
 const batch=await answerLookupCalls([
  {id:"1",name:"political_references",args:{requests:[{polity:R},{polity:V}]}},
  {id:"2",name:"political_operation_contract",args:{ops:["set-party-support","set-government"]}},
 ],{execute:enhanced.execute});
 assert.equal(batch.results[0].response.actors.length,2);
 assert.ok(batch.results[0].response.actors[0].parties.some(p=>p.id===id));
 assert.match(batch.results[1].response.guidance,/set-party-support argsJson=/);
 assert.match(batch.results[1].response.guidance,/electionResolution/);
 assert.equal((await enhanced.execute("political_references",{requests:Array(4).fill({polity:R})})).error.length>0,true);
 assert.equal((await enhanced.execute("political_operation_contract",{ops:["set-political-pressures"]})).error.length>0,true);
 assert.deepEqual(await enhanced.execute("existing",{x:1}),{name:"existing",args:{x:1}});
 assert.equal(JSON.stringify(w),before);
});
test("STATS9-004 native preview returns precise refusal, completeness, and pressure feedback without mutating state",async()=>{
 const {previewPoliticalOutcomes}=await import("./politicalWorldLookups.js");
 const w=fixture(),before=JSON.stringify(w);
 const pack=(op,args,polityKey=R)=>({op,polityKey,argsJson:JSON.stringify(args)});
 const proposed={events:[
  {date:"2026-01-31",title:"Election",description:"Election held and office changed.",concerns:[R],politicalClaims:R+"~election,head-of-state",impacts:{politicalActorOps:[pack("replace-leader",{office:"headOfState",leader:"Successor"}),pack("set-party-support",{partyId:"yabloko-party-id",percent:44})],politicalPressureSignals:[R+"~reform~positive~major~true"]}},
  {date:"2026-02-01",title:"Party rise",description:"Independent party polling changed.",politicalClaims:R+"~parties",impacts:{politicalActorOps:[pack("set-party-support",{partyId:id,percent:44})],politicalPressureSignals:[R+"~reform~positive~major~true"]}},
 ]};
 const p=previewPoliticalOutcomes(w,JSON.stringify(proposed),{originDate:"2026-01-01",targetDate:"2026-02-01"});
 assert.equal(p.events.length,2,JSON.stringify(p));
 assert.equal(p.events[0].acceptedOps,1);
 assert.match(p.events[0].refused[0].reason,/Unknown party/);
 assert.equal(p.events[0].pressure.accepted,1);
 assert.equal(p.events[1].acceptedOps,1);
 assert.match(p.events[1].pressure.error,/concerns/);
 assert.ok(p.issues.length);
 assert.match(p.authority,/not.*authorization|not.*approval/i);
 assert.equal(JSON.stringify(w),before);
 assert.ok(previewPoliticalOutcomes(w,JSON.stringify({events:[{date:"2026-03-01",title:"Outside",description:"x"}]}),{targetDate:"2026-02-01"}).error);
 assert.ok(previewPoliticalOutcomes(w,"{}").error);
});
test("STATS9-004 enhanced lookup declarations never displace a baseline folded rider",async()=>{
 const {selectPoliticalLookupSet}=await import("./politicalWorldLookups.js");
 const base={tools:[{name:"base"}]},rich={tools:[{name:"base"},{name:"pw"}]};
 const measure=tools=>tools.length*1000;
 assert.equal(selectPoliticalLookupSet(base,rich,{ceiling:2000,measure}),rich);
 assert.equal(selectPoliticalLookupSet(base,rich,{ceiling:1500,measure}),base);
 assert.equal(selectPoliticalLookupSet(base,rich,{ceiling:500,measure}),base);
});

test("full canonical references preserve established classification, while unknown fields remain absent and pages bounded",async()=>{
 const {readPoliticalReferencePage}=await import("./politicalReferences.js");
 const w=fixture(),party=getPoliticalProfile(w,R).parties.find(p=>p.id===id);
 Object.assign(party,{ideology:"Social democracy",ideologyFamily:"socialDemocracy",subideology:"Social Democracy",politicalPosition:"Centre-left"});
 const frozen=JSON.stringify(w),page=readPoliticalReferencePage(w,R,{maxChars:3000});
 const row=page.parties.find(p=>p.id===id);
 for(const key of ["ideology","ideologyFamily","subideology","politicalPosition"])assert.equal(row[key],party[key]);
 const unknown=page.parties.find(p=>p.id==="unknown");
 assert.ok(unknown);assert.equal(Object.hasOwn(unknown,"ideologyFamily"),false);
 assert.ok(JSON.stringify(page).length<=3000);
 const compact=readPoliticalReferencePage(w,R,{compact:true,maxChars:3000});
 assert.equal(Object.hasOwn(compact.parties.find(p=>p.id===id),"ideologyFamily"),false);
 assert.equal(JSON.stringify(w),frozen);
});
