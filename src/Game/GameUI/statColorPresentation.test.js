import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStatSheetDefinition,serializeStatSheet,assertCustomStatsAsset,statColorBandColor } from "../../runtime/statIndexDefinitions.js";
import { conditionalStatColor } from "./statColorPresentation.js";
const colors=["#ef4444","#94a3b8","#34d399"];
const rule={mode:"change",thresholds:[-.1,.1],colors};
const stat={key:"output",label:"Output",kind:"currency",nativeMetric:"gdp",color:"#abcdef",colorBands:rule};
const def=row=>({sections:[{key:"e",label:"Economy",stats:[row]}]});
test("optional bands persist without changing source identity and reject malformed or unsupported rules",()=>{
 const d=normalizeStatSheetDefinition(def(stat));
 assert.deepEqual(d.sections[0].stats[0].colorBands,rule);
 assert.equal(d.sections[0].stats[0].nativeMetric,"gdp");
 assert.deepEqual(normalizeStatSheetDefinition(serializeStatSheet(d)),d);
 assert.doesNotThrow(()=>assertCustomStatsAsset(def(stat)));
 for(const colorBands of [null,{...rule,thresholds:[1,1]},{...rule,thresholds:[1,0]},{...rule,thresholds:["0",1]},{...rule,colors:["red",...colors.slice(1)]},{...rule,extra:true}]){
  assert.throws(()=>assertCustomStatsAsset(def({...stat,colorBands})),/colour bands/);
 }
 assert.throws(()=>assertCustomStatsAsset(def({...stat,nativeMetric:"treasuryCash"})),/colour bands/);
 assert.throws(()=>assertCustomStatsAsset(def({key:"intelligenceService",label:"Intelligence",kind:"index",colorBands:rule})),/colour bands/);
});
test("native inflation bands use actual stored rate and exact threshold boundaries",()=>{
 const inflation={kind:"percentage",colorBands:{mode:"value",thresholds:[3,8],colors}};
 assert.equal(statColorBandColor(inflation,0),colors[0]);
 assert.equal(statColorBandColor(inflation,3),colors[1]);
 assert.equal(statColorBandColor(inflation,8),colors[2]);
 assert.equal(statColorBandColor(inflation,null),undefined);
});
test("change uses last earlier recorded date, not chart window, same-day revision, or future values",()=>{
 const history=[{date:"2026-01-01",gdp:100},{date:"2026-01-15",round:1,gdp:95},{date:"2026-01-15",round:2,gdp:94},{date:"2026-02-01",gdp:120}];
 const scope={date:"2026-01-15",round:2};
 assert.equal(conditionalStatColor(stat,94,{history,historyScope:scope}),colors[0]);
 assert.equal(conditionalStatColor(stat,101,{history,historyScope:scope}),colors[2]);
 assert.equal(conditionalStatColor(stat,100,{history,historyScope:scope}),colors[1]);
 assert.equal(conditionalStatColor(stat,100,{history:[],historyScope:scope}),undefined);
 assert.equal(conditionalStatColor(stat,100,{history,historyScope:{}}),undefined);
 assert.equal(conditionalStatColor(stat,100,{history:[{date:"2026-01-01",gdp:0}],historyScope:scope}),undefined);
 assert.equal(conditionalStatColor(stat,100,{history:[{date:"2026-01-01",gdp:95},{date:"2026-01-14"}],historyScope:scope}),undefined);
 assert.equal(conditionalStatColor(stat,100,{history:[{date:"2026-01-01",gdp:95,customStats:{output:95}}],historyScope:scope}),undefined);
});
test("percentage change is percentage points; index change is points; counts use relative %",()=>{
 const pct={kind:"percentage",key:"rate",colorBands:{...rule,thresholds:[-2,2]}};
 assert.equal(statColorBandColor(pct,4,3),colors[1]);
 assert.equal(statColorBandColor(pct,6,3),colors[2]);
 assert.equal(statColorBandColor({...pct,kind:"index"},6,3),colors[2]);
 assert.equal(statColorBandColor({...pct,kind:"number"},4,3),colors[2]);
});
