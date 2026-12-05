import test from "node:test";
import assert from "node:assert/strict";
import {baselineWorkbenchGroups,baselineCompositionEntries,parseBaselineComposition,baselineInputText,parseBaselineNumber} from "./statsBaselineWorkbench.js";
import {baselineNativeRows} from "../../runtime/scenarioStatBaselines.js";
const definition={custom:true,version:2,sections:[
 {key:"economy",label:"Economy",stats:[{key:"gdpMonthly",label:"Monthly growth",kind:"percentage",nativeMetric:"gdpGrowthMonthly"},{key:"gdpAnnual",label:"Annual growth",kind:"percentage",nativeMetric:"gdpGrowth"},{key:"gdpTotal",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"derived",label:"GDP per capita",kind:"currency",nativeMetric:"gdpPerCapita"}]},
 {key:"population",label:"Population",stats:[{key:"people",label:"People",kind:"number",nativeMetric:"totalPopulation"},{key:"quality",label:"Quality",kind:"index"}]}
]};
test("baseline workbench preserves authored section order, deduplicates native ownership and excludes derived readings",()=>{
 const groups=baselineWorkbenchGroups(definition),rows=groups.flatMap(g=>g.stats);
 assert.deepEqual(groups.map(g=>g.key),["economy","population","__native_baselines"]);
 assert.deepEqual(groups[0].stats.map(r=>r.key),["gdpGrowth","gdp"]);
 assert.equal(groups[0].stats[0].label,"Annual GDP growth (%/year)");
 assert.equal(groups[0].stats[0].nativeMetric,"gdpGrowth");
 assert.equal(groups[1].stats[1].family,"customStats");
 assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
 assert.equal(rows.filter(r=>r.family==="native").length,baselineNativeRows(definition).length);
 assert.ok(!rows.some(r=>r.key==="gdpPerCapita"||r.key==="treasuryCash"));
 const standard=baselineWorkbenchGroups(null).flatMap(g=>g.stats);
 assert.ok(standard.some(r=>r.key==="totalPopulation"));
 assert.ok(standard.some(r=>r.key==="gdpGrowth"));
 assert.ok(standard.every(r=>r.family==="native"));
 assert.deepEqual(baselineWorkbenchGroups({...definition,custom:false}).flatMap(g=>g.stats),standard);
});
test("composition input keeps exact zero and rejects incomplete or duplicate categories",()=>{
 const fixed={composition:{categories:[{key:"a",label:"A",color:"#112233"},{key:"b",label:"B",color:"#223344"}]}};
 const blank=baselineCompositionEntries(fixed);
 assert.throws(()=>parseBaselineComposition(fixed,blank));
 const reading=parseBaselineComposition(fixed,[{name:"a",percent:"100"},{name:"b",percent:"0"}]);
 assert.deepEqual(reading.shares,{a:10000,b:0});
 assert.equal(baselineCompositionEntries(fixed,reading)[1].percent,"0");
 assert.throws(()=>parseBaselineComposition(fixed,[{name:"a",percent:"99.99"},{name:"b",percent:"0"}]));
 const dynamic={composition:{mode:"dynamic",maxCategories:3}};
 assert.throws(()=>parseBaselineComposition(dynamic,[{name:"A",percent:"50"},{name:"a",percent:"50"},{name:"Other",percent:"0"}]));
 assert.deepEqual(parseBaselineComposition(dynamic,[{name:"A",percent:"100"},{name:"Other",percent:"0"}]).shares,{A:10000,Other:0});
});

test("long values are grouped for display without changing decimal precision or accepting malformed paste",()=>{
 assert.equal(baselineInputText(42000000000),"42,000,000,000");
 assert.equal(baselineInputText(-12345.006),"-12,345.006");
 assert.equal(baselineInputText(0),"0");
 assert.equal(baselineInputText(undefined),"");
 assert.equal(parseBaselineNumber("42,000,000,000"),42000000000);
 assert.equal(parseBaselineNumber("0.05"),0.05);
 assert.throws(()=>parseBaselineNumber("42,00"));
 assert.throws(()=>parseBaselineNumber("0."));
});


test("intelligence is available in every baseline layout without making live assessment writable",()=>{
 const native=baselineWorkbenchGroups(null).flatMap(g=>g.stats).filter(r=>r.key==="intelligenceService");
 assert.equal(native.length,1);assert.equal(native[0].family,"native");
 const bound={custom:true,version:2,sections:[{key:"national",label:"National",stats:[{key:"spy",label:"Spy service",kind:"index",nativeMetric:"intelligenceService"}]}]};
 const groups=baselineWorkbenchGroups(bound);
 assert.equal(groups[0].stats[0].id,"native:intelligenceService");
 assert.equal(groups[0].stats[0].label,"Spy service");
 assert.equal(groups.flatMap(g=>g.stats).filter(r=>r.family==="native"&&r.key==="intelligenceService").length,1);
 const legacy={custom:true,version:2,sections:[{key:"national",label:"National",stats:[{key:"intelligenceService",label:"Intelligence",kind:"index"}]}]};
 const rows=baselineWorkbenchGroups(legacy).flatMap(g=>g.stats).filter(r=>r.key==="intelligenceService");
 assert.equal(rows.length,2);
 assert.ok(rows.some(r=>r.family==="customStats"&&r.legacyIntelligence));
 assert.ok(rows.some(r=>r.family==="native"));
});
