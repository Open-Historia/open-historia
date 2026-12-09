import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../src/runtime/gameState.js";
import { journalTurn, truncateTurn } from "../src/Game/AI/intervene.js";
import { advancePoliticalBackgroundSimulation } from "../src/runtime/politicalBackground.js";
import { advancePoliticalBackgroundKernel } from "../src/runtime/politicalBackgroundKernel.js";

test("approval assessment and executive succession survive native turn application, desktop round-trip and prefix replay",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-approval-"));
  process.env.OH_DATA_DIR=dir;
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=await import("./libraryStore.js");
  const country="Testland", origin="2026-01-01", first="2026-02-01", end="2026-03-01";
  const opening=normalizeWorldState({customRegions:true,ownerCodes:[country],
    polityOverrides:{[country]:{code:country,name:country,status:"active"}},
    politicalActors:{byPolity:{[country]:{
      polityKey:country,politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
      government:{form:"Republic",headOfGovernment:"Old Premier",approval:60},
      politicalPressures:{issues:{cost_of_living:{salience:80,lean:100,strain:50,persistence:.9}}},
    }}},politicalSimulation:{lastProcessedDate:origin,lastProcessedRound:1}});
  const scenario=store.createScenario({name:"Approval QA"}).scenario.id;
  store.updateScenario(scenario,{world:opening});
  const gameId=store.createGame({name:"Approval QA campaign",scenarioId:scenario,setActive:true}).game.id;
  const base={actions:[],chat:[],colors:{},events:[],game:{country,round:1,startDate:origin,gameDate:origin},world:opening};
  store.writeRuntimeTurnState(base);
  const event=(date,id,operation)=>({date,id,title:"Government development",description:"Government development.",concerns:[country],impacts:{politicalActorOps:[{polityKey:country,...operation}]}});
  const events=normalizeEvents([
    event(first,"event-ai-r0002-20260201-001",{op:"set-government",patch:{approval:45}}),
    event(end,"event-ai-r0002-20260301-002",{op:"replace-leader",office:"headOfGovernment",leader:"New Premier"}),
  ]);
  const run=async (world,events,toDate)=>{
    const settled=applyEventImpactsToWorld({world,events,requirePoliticalActorOps:true}).world;
    return (await advancePoliticalBackgroundSimulation({world:settled,previousWorld:world,events,fromDate:origin,toDate,round:2,backgroundAdvance:async payload=>advancePoliticalBackgroundKernel(payload)})).world;
  };
  const approval=w=>normalizeWorldState(w).politicalActors.byPolity[country].government.approval;
  const full=await run(opening,events,end);
  assert.equal(approval(full),undefined);
  store.writeRuntimeTurnState({...base,events,game:{...base.game,round:2,gameDate:end},world:full});
  const imported=store.importGameBundle(JSON.parse(JSON.stringify(store.exportGameBundle(gameId)))).game.id;
  assert.equal(approval(store.getGameDetails(imported).data.world),undefined);
  store.setActiveGame(gameId);
  store.writeRuntimeTurnState(base);
  const restored=normalizeWorldState(store.getGameDetails(gameId).data.world);
  assert.equal(approval(restored),60);
  const cut=truncateTurn(journalTurn({events}),1,{originDate:origin});
  const prefix=await run(restored,cut.result.events,first);
  assert.equal(approval(prefix),45);
  store.writeRuntimeTurnState({...base,events:cut.result.events,game:{...base.game,round:2,gameDate:first},world:prefix});
  assert.equal(approval(store.getGameDetails(gameId).data.world),45);
});
