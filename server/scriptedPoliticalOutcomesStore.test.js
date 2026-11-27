/*! Open Historia - N023 authored Political World portability. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../src/runtime/gameState.js";
import { getPoliticalProfile } from "../src/runtime/politicalActors.js";
import { normalizeScriptedEvents } from "./gameFeatures.js";
import { prepareNativeScriptedOutcomes, bindNativeScriptedOutcomes, verifyNativeScriptedRecords, verifyNativeScriptedOutcomes, verifyNativeScriptedCoverage } from "../src/Game/AI/scriptedNativeOutcomes.js";
import { ensureScriptedEventsWithImpacts } from "../src/Game/AI/scriptedEventImpacts.js";
import { giveSegmentEventIds } from "../src/Game/AI/ledgerPins.js";
import { planScriptedEvents, commitScriptedEventPlan } from "../src/Game/AI/scriptedEventResolution.js";
import { journalTurn, truncateTurn } from "../src/Game/AI/intervene.js";

test("N023 political authored scenario and game portability, atomic turn persistence, and prefix replay", async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-scripted-political-"));
  process.env.OH_DATA_DIR=dir;
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=await import("./libraryStore.js");
  const country="Testland", origin="1914-03-20", first="1914-03-21", second="1914-03-24";
  const world=normalizeWorldState({customRegions:true,ownerCodes:[country],
    polityOverrides:{[country]:{code:country,name:country,status:"active"}},
    politicalActors:{byPolity:{[country]:{polityKey:country,government:{form:"Republic",headOfState:"Old President",legislatureSeats:100,rulingPartyIds:["civic"]},
      parties:[{id:"civic",name:"Civic Party",seats:60,support:{percent:55}},{id:"labour",name:"Labour Party",seats:40}]}}}});
  const beats=normalizeScriptedEvents([
    {id:"election",date:first,text:"The president is replaced.",impactRows:[{type:"appoint_officeholder",polity:country,office:"headOfState",leader:"New President"}],
      outcomes:[{id:"yes",text:"Civic loses seats",weight:1,impactRows:[{type:"set_party_seats",polity:country,partyId:"civic",seats:"20"},{type:"set_party_support",polity:country,partyId:"civic",percent:"0"}]}]},
    {id:"dissolution",date:second,text:"Civic dissolves.",impactRows:[{type:"dissolve_party",polity:country,partyId:"civic"},{type:"vacate_office",polity:country,office:"headOfState"}]}
  ]);
  const scenario=store.createScenario({name:"Political QA"}).scenario.id;
  store.updateScenario(scenario,{world,features:{worldDirection:{scriptedEvents:beats}}});
  const scenarioClone=store.importScenarioBundle(JSON.parse(JSON.stringify(store.exportScenarioBundle(scenario)))).scenario.id;
  const stored=store.getScenarioDetails(scenarioClone).scenario.features.worldDirection.scriptedEvents;
  assert.deepEqual(stored,beats);
  const gameId=store.createGame({name:"Political QA campaign",scenarioId:scenarioClone,setActive:true}).game.id;
  const fresh=normalizeWorldState(store.getGameDetails(gameId).data.world);
  const base={actions:[],chat:[],colors:{},events:[],game:{country,round:1,startDate:origin,gameDate:origin,scriptedEventState:{}},world:fresh};
  store.writeRuntimeTurnState(base);
  const plan=planScriptedEvents(stored,{world:fresh,playerPolities:[country],random:()=>0});
  assert.equal(plan.eligible.length,2);
  const req=prepareNativeScriptedOutcomes(plan.eligible,fresh);
  const candidate={events:ensureScriptedEventsWithImpacts([],plan.eligible).events};
  giveSegmentEventIds(candidate.events);
  const bound=bindNativeScriptedOutcomes(candidate,plan.eligible,req,fresh);
  verifyNativeScriptedRecords(bound,candidate,fresh);
  verifyNativeScriptedCoverage(plan.eligible,bound);
  assert.equal(bound.length,5);
  const events=normalizeEvents(candidate.events);
  const result=applyEventImpactsToWorld({world:fresh,events,requirePoliticalActorOps:true,scriptedPoliticalOutcomes:bound});
  verifyNativeScriptedOutcomes(bound,result.world,events,{appliedPoliticalOutcomes:result.appliedScriptedPoliticalOutcomes});
  const receipts=commitScriptedEventPlan({},plan,{throughDate:second}).state;
  store.writeRuntimeTurnState({...base,events,game:{...base.game,round:2,gameDate:second,scriptedEventState:receipts},world:result.world});
  const imported=store.importGameBundle(JSON.parse(JSON.stringify(store.exportGameBundle(gameId)))).game.id;
  for(const id of [gameId,imported]){
    const data=store.exportGameBundle(id).data;
    const a=getPoliticalProfile(normalizeWorldState(data.world),country);
    assert.equal(a.government.headOfState,undefined);
    assert.equal(a.parties.find(p=>p.id==="civic"),undefined);
    assert.deepEqual(a.government.rulingPartyIds,[]);
    verifyNativeScriptedRecords(bound,{events:normalizeEvents(data.events)},fresh);
    assert.equal(planScriptedEvents(stored,{world:data.world,resolvedState:data.game.scriptedEventState}).eligible.length,0);
  }
  store.setActiveGame(gameId);
  store.writeRuntimeTurnState(base);
  const restored=store.getGameDetails(gameId).data;
  assert.deepEqual(restored.game.scriptedEventState,{});
  assert.equal(getPoliticalProfile(normalizeWorldState(restored.world),country).parties.find(p=>p.id==="civic").seats,60);
  const cut=truncateTurn(journalTurn({events,scriptedNativeOutcomes:bound,scriptedEventState:receipts}),1,{originDate:origin});
  assert.equal(cut.result.scriptedNativeOutcomes.length,3);
  const prefix=applyEventImpactsToWorld({world:normalizeWorldState(restored.world),events:cut.result.events,requirePoliticalActorOps:true,scriptedPoliticalOutcomes:cut.result.scriptedNativeOutcomes});
  verifyNativeScriptedOutcomes(cut.result.scriptedNativeOutcomes,prefix.world,cut.result.events,{appliedPoliticalOutcomes:prefix.appliedScriptedPoliticalOutcomes});
  store.writeRuntimeTurnState({...base,events:cut.result.events,game:{...base.game,round:2,gameDate:first,scriptedEventState:cut.result.scriptedEventState},world:prefix.world});
  const partial=store.getGameDetails(gameId).data;
  const a=getPoliticalProfile(normalizeWorldState(partial.world),country);
  assert.equal(a.government.headOfState.name,"New President");
  assert.equal(a.parties.find(p=>p.id==="civic").seats,20);
  assert.equal(a.parties.find(p=>p.id==="civic").support.percent,0);
  assert.deepEqual(Object.keys(partial.game.scriptedEventState),["election"]);
  assert.deepEqual(planScriptedEvents(stored,{world:partial.world,resolvedState:partial.game.scriptedEventState}).eligible.map(b=>b.id),["dissolution"]);
});
