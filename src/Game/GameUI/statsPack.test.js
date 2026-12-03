import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {normalizeStatSheetDefinition,serializeStatSheet,defaultStatsLayout,addStatsSystemWidget,addStatsWidget,setStatsSectionLimit,STATS_SYSTEM_WIDGET,STATS_FINANCE_WIDGET,compileCustomStatGrowthRules,statSheetKeys,MAX_CUSTOM_STATS} from "../../runtime/statIndexDefinitions.js";
import {statsPackFromDraft,statsDraftFromPack,assertStatsImportBaselines,MAX_STATS_PACK_BYTES} from "./statsPack.js";
import {customizeStats,standardStats} from "./advancedStatsDraft.js";
import {initialDesignerHistory,recordDesignerEdit,replayDesignerEdit} from "./designerEditHistory.js";
const fixture=()=>{
 const d=normalizeStatSheetDefinition({sections:[{key:"economy",label:"Economy",stats:[
  {key:"output",label:"Output",kind:"currency",nativeMetric:"gdp",color:"#abcdef",colorBands:{mode:"change",thresholds:[-.1,.1],colors:["#ef4444","#94a3b8","#34d399"]}},
  {key:"cash",label:"Cash",kind:"currency",nativeMetric:"treasuryCash"},
  {key:"stock",label:"Factories",kind:"number",compoundGrowth:{rateKey:"rate",period:"year"},description:"Production sites",simulationInfluence:"Affects industrial capacity.",decimals:2,compact:true},
  {key:"rate",label:"Growth",kind:"percentage",minimum:-10,maximum:20},
 ]},{key:"society",label:"Society",stats:[
  {key:"mix",label:"Industry mix",kind:"composition",composition:{totalStatKey:"stock",categories:[{key:"a",label:"A",color:"#123456"},{key:"b",label:"B",color:"#654321"}]}},
  {key:"pop",label:"Population groups",kind:"composition",composition:{mode:"dynamic",maxCategories:5,totalMetric:"totalPopulation"}},
  {key:"people",label:"Population",kind:"number",nativeMetric:"totalPopulation"}
 ]}]});
 let layout=setStatsSectionLimit(defaultStatsLayout(d.sections),d.sections,"economy",2);
 layout=addStatsSystemWidget(layout,d.sections,"economy",STATS_FINANCE_WIDGET).layout;
 layout=addStatsSystemWidget(layout,d.sections,"society",STATS_SYSTEM_WIDGET).layout;
 layout=addStatsWidget(layout,d.sections,"output","society").layout;
 return {...d,layout};
};
test("pack round trip preserves complete canonical definition, IDs, connections, dependencies and widget layout",()=>{
 const source=fixture(),before=structuredClone(source);
 const pack=statsPackFromDraft({...source,startingStatBaselines:{Latvia:{native:{gdp:1}}},countryStats:{secret:1}});
 assert.deepEqual(Object.keys(pack).sort(),["definition","schema","version"]);
 assert.deepEqual(pack.definition,serializeStatSheet(source));
 const restored=statsDraftFromPack(JSON.stringify(pack));
 assert.deepEqual(restored,source);assert.deepEqual(source,before);
 assert.deepEqual(compileCustomStatGrowthRules(restored),compileCustomStatGrowthRules(source));
 assert.deepEqual(statSheetKeys(restored),["stock","rate","mix","pop"]);
 assert.equal(restored.sections[0].stats[0].nativeMetric,"gdp");
 assert.equal(restored.sections[1].stats[0].composition.totalStatKey,"stock");
 assert.equal(restored.sections[1].stats[1].composition.totalMetric,"totalPopulation");
 assert.equal(restored.layout.widgets.filter(w=>w.metricKey==="output").length,2);
});
test("standard, empty drafts and oversized definitions cannot be exported or silently truncated",()=>{
 assert.throws(()=>statsPackFromDraft(standardStats()));
 assert.throws(()=>statsPackFromDraft({custom:true,sections:[{key:"e",label:"E",stats:[]}]}));
 const sections=Array.from({length:3},(_,s)=>({key:"s"+s,label:"S"+s,stats:Array.from({length:20},(_,i)=>({key:"m"+s+"n"+i,label:"M"+i,kind:"number"}))}));
 const full={custom:true,version:2,sections};
 assert.equal(statsDraftFromPack(JSON.stringify(statsPackFromDraft(full))).sections.flatMap(s=>s.stats).length,MAX_CUSTOM_STATS);
 const tooMany={...full,sections:[...sections,{key:"extra",label:"Extra",stats:[{key:"extra",label:"Extra",kind:"index"}]}]};
 assert.throws(()=>statsPackFromDraft(tooMany));
 const pack=statsPackFromDraft(full);pack.definition.sections.push(tooMany.sections.at(-1));
 assert.throws(()=>statsDraftFromPack(JSON.stringify(pack)));
 assert.throws(()=>statsDraftFromPack(" ".repeat(MAX_STATS_PACK_BYTES+1)));
});
test("invalid and lossy imports fail closed instead of changing identities or dropping fields",()=>{
 const mutations=[
  p=>p.version=99,p=>p.schema="unrelated",p=>p.world={},
  p=>p.definition.version=3,p=>p.definition.sections[0].stats[0].nativeMetric="unknown",
  p=>p.definition.sections[0].stats[0].kind="number",
  p=>p.definition.sections[0].stats[1].key="output",
  p=>p.definition.sections[0].stats[2].compoundGrowth.rateKey="missing",
  p=>p.definition.sections[1].stats[0].composition.totalStatKey="missing",
  p=>p.definition.sections[0].stats[2].description="x".repeat(451),
  p=>p.definition.sections[0].stats[2].unexpected="discarded",
  p=>p.definition.sections[0].stats[2].kind="unknown",
  p=>p.definition.layout.widgets[0].metricKey="missing",
 ];
 for(const mutate of mutations){const p=statsPackFromDraft(fixture());mutate(p);assert.throws(()=>statsDraftFromPack(JSON.stringify(p)),undefined,mutate.toString());}
 assert.throws(()=>statsDraftFromPack("{broken"));
 assert.throws(()=>statsDraftFromPack("null"));
});
test("destination baselines are never copied or discarded; incompatible definitions refuse import",()=>{
 const world={ownerCodes:["Latvia"],polityOverrides:{Latvia:{name:"Latvia"}}};
 const baselines={Latvia:{native:{gdp:42000000000,totalPopulation:1800000},customStats:{stock:100}}};
 const before=structuredClone(baselines),d=statsDraftFromPack(JSON.stringify(statsPackFromDraft(fixture())));
 assert.doesNotThrow(()=>assertStatsImportBaselines(d,baselines,world));
 assert.throws(()=>assertStatsImportBaselines(customizeStats(),baselines,world),/Unknown or connected statistic stock/);
 assert.deepEqual(baselines,before);
 assert.equal(world.countryStats,undefined);
 assert.doesNotThrow(()=>assertStatsImportBaselines(customizeStats(),{Latvia:{native:baselines.Latvia.native}},world));
});
test("import is a single undoable definition transaction",()=>{
 const before=customizeStats(),after=statsDraftFromPack(JSON.stringify(statsPackFromDraft(fixture())));
 const history=recordDesignerEdit(initialDesignerHistory(),{kind:"stats",before,after});
 assert.equal(history.past.length,1);
 const undone=replayDesignerEdit(history,true,()=>after);assert.deepEqual(undone.value,before);
 const redone=replayDesignerEdit(undone.history,false,()=>before);assert.deepEqual(redone.value,after);
});
test("transfer controls use the existing toolbar, file bridge and draft callback, not a second store",()=>{
 const source=readFileSync(new URL("./AdvancedStatsWorkspace.jsx",import.meta.url),"utf8");
 assert.match(source,/DesignerModeBar[\s\S]*Import custom statistics[\s\S]*Export custom statistics/);
 assert.match(source,/saveTextToDisk\(JSON.stringify\(statsPackFromDraft\(value\)/);
 assert.match(source,/acceptFor\("\.json,application\/json"\)/);
 assert.match(source,/assertStatsImportBaselines\(next,current.baselines,current.world\)/);
 assert.match(source,/current.onChange\(next\)/);
 assert.match(source,/window.confirm\(uiString\("Replace the current custom statistics\?/);
 assert.match(source,/transferToken.current!==token/);
});

test("actual desktop scenario save/reopen and new campaign retain transferred definitions and destination readings",async t=>{
 const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path");
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-stats-pack-"));process.env.OH_DATA_DIR=dir;
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=await import("../../../server/libraryStore.js");
 const source=store.createScenario({name:"Source dashboard"}).scenario.id;
 const destination=store.createScenario({name:"Destination dashboard"}).scenario.id;
 const sourceWorld={ownerSchema:4,customRegions:true,ownerCodes:["France"],polityOverrides:{France:{name:"France"}},startingStatBaselines:{France:{customStats:{stock:999},native:{gdp:50000000000,totalPopulation:4000000}}}};
 const destinationWorld={ownerSchema:4,customRegions:true,ownerCodes:["Latvia"],polityOverrides:{Latvia:{name:"Latvia"}},startingStatBaselines:{Latvia:{native:{gdp:42000000000,totalPopulation:1800000,budgetBalance:0}}}};
 store.updateScenario(source,{world:sourceWorld,statsDefinition:serializeStatSheet(fixture())});
 store.updateScenario(destination,{world:destinationWorld});
 const before=store.exportScenarioBundle(source);
 const pack=statsPackFromDraft(normalizeStatSheetDefinition(before.assets.stats.data));
 const next=statsDraftFromPack(JSON.stringify(pack));
 assertStatsImportBaselines(next,destinationWorld.startingStatBaselines,destinationWorld);
 const gameBefore=store.createGame({name:"Before transfer",scenarioId:destination}).game.id;
 const oldWorld=structuredClone(store.getGameDetails(gameBefore).data.world);
 store.updateScenario(destination,{statsDefinition:serializeStatSheet(next)});
 const saved=store.exportScenarioBundle(destination);
 assert.deepEqual(saved.assets.stats.data,pack.definition);
 assert.deepEqual(saved.data.world.startingStatBaselines,destinationWorld.startingStatBaselines);
 assert.deepEqual(store.exportScenarioBundle(source).assets.stats.data,before.assets.stats.data);
 assert.deepEqual(store.getScenarioDetails(source).data.world.startingStatBaselines,sourceWorld.startingStatBaselines);
 assert.deepEqual(store.getGameDetails(gameBefore).data.world,oldWorld);
 const gameAfter=store.createGame({name:"After transfer",scenarioId:destination}).game.id;
 const world=store.getGameDetails(gameAfter).data.world;
 assert.equal(world.countryStats.Latvia.economy.gdp,42000000000);
 assert.equal(world.countryStats.Latvia.population.total,1800000);
 assert.equal(world.countryStats.Latvia.customStats?.stock,undefined);
 assert.equal(world.countryStats.France,undefined);
 assert.deepEqual(world.customStatGrowthRules,compileCustomStatGrowthRules(next));
});
