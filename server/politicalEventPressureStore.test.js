import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorldState, normalizeEvents } from "../src/runtime/gameState.js";
import { journalTurn, truncateTurn } from "../src/Game/AI/intervene.js";
import { advancePoliticalBackgroundSimulation } from "../src/runtime/politicalBackground.js";
import { advancePoliticalBackgroundKernel } from "../src/runtime/politicalBackgroundKernel.js";

test("accepted event pressure and its round cursor survive desktop store export/import and Intervene prefix replay", async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-event-pressure-"));
  process.env.OH_DATA_DIR=dir;
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=await import("./libraryStore.js");
  const country="Testland", origin="2026-01-01", end="2026-02-01";
  const opening=normalizeWorldState({customRegions:true,ownerCodes:[country],
    polityOverrides:{[country]:{code:country,name:country,status:"active"}},
    politicalActors:{byPolity:{[country]:{polityKey:country,government:{form:"Republic"}}}},
    politicalSimulation:{lastProcessedDate:origin,lastProcessedRound:1}});
  const scenario=store.createScenario({name:"Pressure QA"}).scenario.id;
  store.updateScenario(scenario,{world:opening});
  const gameId=store.createGame({name:"Pressure QA campaign",scenarioId:scenario,setActive:true}).game.id;
  const base={actions:[],chat:[],colors:{},events:[],game:{country,round:1,startDate:origin,gameDate:origin},world:opening};
  store.writeRuntimeTurnState(base);
  const event=(issue,date)=>({date,title:issue,description:"Public reaction",concerns:[country],impacts:{politicalPressureSignals:[{polityKey:country,issue,direction:"positive",intensity:"major",contentious:true}]}});
  const events=normalizeEvents([
    {...event("reform","2026-01-15"),id:"event-ai-r0002-20260115-001"},
    {...event("corruption",end),id:"event-ai-r0002-20260201-002"},
  ]);
  const run=(world,events,toDate,round=2,fromDate=origin)=>advancePoliticalBackgroundSimulation({world,events,fromDate,toDate,round,backgroundAdvance:async payload=>advancePoliticalBackgroundKernel(payload)});
  const full=await run(opening,events,end);
  assert.equal(full.skipped,false);
  store.writeRuntimeTurnState({...base,events,game:{...base.game,round:2,gameDate:end},world:full.world});
  const imported=store.importGameBundle(JSON.parse(JSON.stringify(store.exportGameBundle(gameId)))).game.id;
  const issues=w=>normalizeWorldState(w).politicalActors.byPolity[country].politicalPressures.issues;
  for(const id of [gameId,imported]){
    const data=store.exportGameBundle(id).data;
    assert.deepEqual(normalizeEvents(data.events).map(e=>e.impacts.politicalPressureSignals),events.map(e=>e.impacts.politicalPressureSignals));
    assert.deepEqual(issues(data.world),issues(full.world));
    const repeated=await run(normalizeWorldState(data.world),normalizeEvents(data.events),end,3,end);
    assert.equal(repeated.skipped,true);
  }
  store.setActiveGame(gameId);
  store.writeRuntimeTurnState(base);
  const restored=store.getGameDetails(gameId).data;
  const cut=truncateTurn(journalTurn({events}),1,{originDate:origin});
  assert.equal(cut.result.events.length,1);
  const prefix=await run(normalizeWorldState(restored.world),cut.result.events,"2026-01-15");
  assert.ok(issues(prefix.world).reform);
  assert.equal(issues(prefix.world).corruption,undefined);
  assert.equal(issues(prefix.world).reform.recentSources[0].id,events[0].id);
});
