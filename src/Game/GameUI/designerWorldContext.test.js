import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {pendingStartingHistoryContext,startingHistoryDraftState} from "./designerWorldContext.js";
import {patchScenarioFeatureDraft} from "./scriptedEventAuthoring.js";
import {normalizeFeatureSettings} from "../../../server/gameFeatures.js";

test("starting history requires the relevant saved chronology and rules, not unrelated shared draft edits",()=>{
 const saved={gameDate:"1912-01-01",country:"France",language:"English",startingTimelineText:"Past",simulationRules:"Rules",prompts:{a:1,b:2},name:"Before"};
 assert.deepEqual(pendingStartingHistoryContext({...saved,name:"After",description:"draft",prompts:{b:2,a:1}},saved),[]);
 assert.deepEqual(pendingStartingHistoryContext({...saved,gameDate:"1912-01-02",startingTimelineText:"Revised",simulationRules:"Different"},saved),["gameDate","startingTimelineText","simulationRules"]);
});
test("explicitly saving absent history as empty does not itself block navigation",()=>{
 assert.deepEqual(startingHistoryDraftState({saved:null,briefing:"Briefing"}),{dirty:false,canSave:true,locked:false});
 assert.deepEqual(startingHistoryDraftState({saved:{},briefing:"Briefing"}),{dirty:false,canSave:false,locked:false});
 for(const change of [{changed:true},{canonicalDirty:true}]){
  assert.deepEqual(startingHistoryDraftState(change),{dirty:true,canSave:true,locked:true});
 }
 assert.deepEqual(startingHistoryDraftState({busy:true}),{dirty:false,canSave:false,locked:true});
});
test("the native feature draft setter preserves incomplete events and structured outcomes when toggling other settings",()=>{
 const valid={id:"beat",date:"1912-03-01",title:"Beat",text:"Text",trigger:{mode:"rules",operator:"all",percent:35,conditions:[]},outcomes:[{id:"a",weight:1,text:"A"},{id:"b",weight:2,text:"B"}]};
 const incomplete={id:"new",date:"",title:"Writing",text:""};
 const original=normalizeFeatureSettings({worldDirection:{eventPace:140,priorityRules:"Keep this"}});
 original.worldDirection.scriptedEvents=[valid,incomplete];
 const disabled=patchScenarioFeatureDraft(original,"worldDirection",{enabled:false});
 assert.deepEqual(disabled.worldDirection.scriptedEvents,[valid,incomplete]);
 assert.equal(disabled.worldDirection.enabled,false);
 assert.equal(disabled.worldDirection.eventPace,140);
 assert.equal(disabled.worldDirection.priorityRules,"Keep this");
 const other=patchScenarioFeatureDraft(disabled,"espionage",{enabled:false});
 assert.deepEqual(other.worldDirection,disabled.worldDirection);
 assert.equal(normalizeFeatureSettings(other).worldDirection.scriptedEvents.length,1);
 assert.deepEqual(patchScenarioFeatureDraft(other,"worldDirection",{scriptedEvents:[]}).worldDirection.scriptedEvents,[]);
 assert.equal(original.worldDirection.enabled,true);
});
test("World routes native domain saves separately and retains shared feature ownership",()=>{
 const read=name=>fs.readFileSync(new URL(name,import.meta.url),"utf8");
 const designer=read("./AdvancedScenarioDesigner.jsx"),parent=read("./libraryBar.jsx"),panel=read("./PrehistoryPanel.jsx"),features=read("./FeaturesSectionEditor.jsx");
 assert.match(parent,/savedForm=\{buildScenarioEditorState\(details\)\}/);
 assert.match(designer,/!pendingHistoryContext.length&&<PrehistoryPanel[^>]*onDetailsChange=\{onDetailsChange\}[^>]*onDomainState=\{handleHistoryDomain\}/);
 assert.match(designer,/updateDomainLock\("history",next.busy\|\|next.dirty\)/);
 assert.match(designer,/onChange=\{next=>recordField\("features",next\)\}/);
 assert.match(designer,/<ScriptedEventsEditor inline value=\{events\}/);
 assert.match(designer,/patchScenarioFeatureDraft\(form.features,"worldDirection",fields\)/);
 assert.match(designer,/onChange=\{next=>patch\(\{scriptedEvents:next\}\)\}/);
 assert.match(read("./ScriptedEventsEditor.jsx"),/inline\?Boolean\(regionPicker\):managerOpen/);
 assert.match(designer,/!e.currentTarget.contains\(e.target\)/);
 assert.match(panel,/if\(operationRef.current!==token\)return;/);
 assert.match(panel,/if \(operationRef.current!==controller \|\| controller.signal.aborted\) return;/);
 assert.match(panel,/saveScenario\(scenarioId, \{ worldPatch \}\)/);
 assert.match(features,/onChange\(patchScenarioFeatureDraft\(features,key,patch\)\)/);
 assert.doesNotMatch(designer,/Timeline integration pending/);
});
