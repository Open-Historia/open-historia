import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {FEATURE_DEFINITIONS,normalizeFeatureSettings,resolveFeatures} from "../../../server/gameFeatures.js";
import {simulationGroups,simulationTransportAvailability} from "./designerSimulation.js";
import {patchScenarioFeatureDraft} from "./scriptedEventAuthoring.js";

test("simulation groups cover each native feature exactly once",()=>{
 const keys=simulationGroups().flatMap(g=>g.keys);
 assert.deepEqual([...keys].sort(),FEATURE_DEFINITIONS.map(d=>d.key).sort());
 assert.equal(keys.length,new Set(keys).size);
});
test("transport availability uses effective native dependencies without clearing authored settings",()=>{
 const off=normalizeFeatureSettings({fronts:{enabled:false,air:false,navies:false,seaTransport:true,airTransport:true,railTransport:true}});
 assert.equal(off.fronts.battlefields,false);
 assert.deepEqual(simulationTransportAvailability(off),{rail:true,sea:false,air:false});
 const on=patchScenarioFeatureDraft(off,"fronts",{navies:true,air:true});
 assert.deepEqual(simulationTransportAvailability(on),{rail:true,sea:true,air:true});
 assert.equal(on.fronts.battlefields,false);
 assert.equal(off.fronts.navies,false);
 assert.equal(resolveFeatures(on,{fronts:{navies:false}}).fronts.navies,false);
});
test("switches preserve exact raw priority text, incomplete events and unrelated numeric readings",()=>{
 const draft=normalizeFeatureSettings({worldDirection:{eventPace:103,worldShare:37},idleDiplomacy:{averageMinutes:15}});
 draft.worldDirection.priorityRules="Unfinished rules ";
 draft.worldDirection.scriptedEvents=[{id:"draft",date:"",text:""}];
 const next=patchScenarioFeatureDraft(draft,"espionage",{enabled:false});
 assert.equal(next.worldDirection.priorityRules,"Unfinished rules ");
 assert.equal(next.worldDirection.eventPace,103);
 assert.equal(next.worldDirection.worldShare,37);
 assert.deepEqual(next.worldDirection.scriptedEvents,draft.worldDirection.scriptedEvents);
 assert.equal(next.idleDiplomacy.averageMinutes,15);
 assert.equal(normalizeFeatureSettings(next).worldDirection.priorityRules,"Unfinished rules");
 assert.equal(draft.espionage.enabled,true);
});
test("simulation uses the shared draft, native catalogue and existing owner routes",()=>{
 const read=name=>fs.readFileSync(new URL(name,import.meta.url),"utf8");
 const ui=read("./DesignerSimulationWorkspace.jsx"),parent=read("./AdvancedScenarioDesigner.jsx");
 assert.match(parent,/<DesignerSimulationWorkspace form=\{form\} onChange=\{recordField\}/);
 assert.match(ui,/patchScenarioFeatureDraft\(form.features,key,fields\)/);
 assert.match(ui,/onChange\("projectFundingMode",value\)/);
 assert.match(ui,/setting.type==="scripted-events"[\s\S]*?onClick=\{onWorld\}/);
 assert.doesNotMatch(ui,/saveScenario\(|localStorage|writeJson\(|uploadScenarioAsset\(/);
});
test("the land war switch is named for what it is, and rail transport is hidden with its value kept in saves",()=>{
 const wars=FEATURE_DEFINITIONS.find(d=>d.key==="fronts");
 assert.equal(wars.settings.find(s=>s.key==="battlefields").label,"Land war");
 assert.deepEqual(wars.settings.filter(s=>s.hidden).map(s=>s.key),["railTransport","seaTransport"]);
 const kept=normalizeFeatureSettings({fronts:{railTransport:false}});
 assert.equal(kept.fronts.railTransport,false);
 assert.deepEqual(simulationTransportAvailability(kept),{rail:false,sea:true,air:true});
});
