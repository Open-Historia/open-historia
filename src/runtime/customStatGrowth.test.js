import test from "node:test";
import assert from "node:assert/strict";
import {normalizeStatSheetDefinition, serializeStatSheet, compileCustomStatGrowthRules, seedCustomStatGrowth} from "./statIndexDefinitions.js";
import {applyCountryStatPatchToWorld, applyEventImpactsToWorld, normalizeWorldState} from "./gameState.js";
import {normalizeCountryStatSheet} from "./countryStats.js";
const definition = () => ({version:2,sections:[{key:"economy",label:"Economy",stats:[
 {key:"output",label:"Output",kind:"currency",minimum:0,decimals:2,compoundGrowth:{rateKey:"growth",period:"month"}},
 {key:"growth",label:"Growth",kind:"percentage",minimum:-50,maximum:50,decimals:2},
 {key:"people",label:"People",kind:"number",minimum:0,compoundGrowth:{rateKey:"demographic",period:"year"}},
 {key:"demographic",label:"Demography",kind:"percentage",minimum:-20,maximum:20,decimals:2},
 {key:"independent",label:"Other",kind:"index"}
]}]});
const fresh = () => seedCustomStatGrowth({countryStats:{Aland:normalizeCountryStatSheet({
 customStats:{output:49400000000,growth:0.4,people:1858000,demographic:0.2,independent:70},
 economy:{gdp:49400000000},population:{total:1858000}
})},polityOverrides:{Aland:{code:"Aland",name:"Aland"}}},definition());
const turn=(world,from,to,events=[])=>applyEventImpactsToWorld({world,events,motion:{originDate:from,statsToDate:to,round:2}}).world;
const values=world=>world.countryStats.Aland.customStats;
const event=(date,stats)=>({id:"qa-"+date,date,title:"Dated change",description:"A canonical changed reading.",impacts:{polityChanges:[{code:"Aland",stats}]}});
test("explicit compound links persist and compile to a bounded frozen contract",()=>{
 const d=normalizeStatSheetDefinition(definition());
 assert.deepEqual(normalizeStatSheetDefinition(serializeStatSheet(d)),d);
 const rules=compileCustomStatGrowthRules(d);
 assert.equal(rules.length,2);assert.equal(rules[0].targetKey,"output");assert.equal(rules[0].period,"month");
 assert.equal(rules[1].period,"year");assert.deepEqual(normalizeWorldState(fresh()).customStatGrowthRules,rules);
});
test("link rejects unknown source, native owner, wrong type, extra field and unbounded rates",()=>{
 for(const edit of [
 rows=>rows[0].compoundGrowth.rateKey="missing",
 rows=>rows[0].nativeMetric="gdp",
 rows=>rows[1].kind="number",
 rows=>rows[1].nativeMetric="gdpGrowth",
 rows=>rows[0].compoundGrowth.formula="eval",
 rows=>rows[1].maximum=100000,
 rows=>rows[0].compoundGrowth.period="day",
 rows=>rows[0].minimum=-1,
 ]){
  const d=definition();edit(d.sections[0].stats);assert.throws(()=>normalizeStatSheetDefinition(d),/growth|Growth|native|Native/);
 }
});
test("accepted native turn progresses independent custom links without rewriting native macro or unrelated readings",()=>{
 const before=fresh(),after=turn(before,"2026-01-01","2027-01-01");
 const expected=49400000000*Math.pow(1.004,365/(365.2425/12));
 assert.equal(values(after).output,Number(expected.toFixed(2)));
 assert.equal(values(after).people,Math.round(1858000*Math.pow(1.002,365/365.2425)));
 assert.equal(values(after).independent,70);
 assert.equal(after.countryStats.Aland.economy.gdp,before.countryStats.Aland.economy.gdp);
 assert.equal(after.countryStats.Aland.population.total,before.countryStats.Aland.population.total);
 assert.deepEqual(values(before),{output:49400000000,growth:0.4,people:1858000,demographic:0.2,independent:70});
 assert.deepEqual(turn(after,"2026-01-01","2027-01-01").countryStats,after.countryStats);
});
test("same dates and dated driver edit produce partition-identical custom results",()=>{
 const before=fresh(),shock=event("2026-07-01",{customStats:{growth:-0.3}});
 const whole=turn(before,"2026-01-01","2027-01-01",[shock]);
 let split=before;
 const dates=["2026-01-01","2026-02-01","2026-03-01","2026-04-01","2026-05-01","2026-06-01","2026-07-01","2026-08-01","2026-09-01","2026-10-01","2026-11-01","2026-12-01","2027-01-01"];
 for(let i=1;i<dates.length;i++)split=turn(split,dates[i-1],dates[i],dates[i]===shock.date?[shock]:[]);
 assert.deepEqual(values(split),values(whole));
 assert.deepEqual(split.countryStats.Aland.continuity.customGrowthAnchors,whole.countryStats.Aland.continuity.customGrowthAnchors);
});
test("explicit dated stock shock resets the compound anchor, no replay of previous output",()=>{
 const after=turn(fresh(),"2026-01-01","2027-01-01",[event("2026-07-01",{customStats:{output:1000}})]);
 assert.equal(values(after).output,Number((1000*Math.pow(1.004,184/(365.2425/12))).toFixed(2)));
});
test("missing/invalid drivers never invent values or backfill unassessed time; zero is real",()=>{
 const base=fresh();
 delete base.countryStats.Aland.customStats.growth;
 let after=turn(base,"2026-01-01","2026-07-01");
 assert.equal(values(after).output,49400000000);
 applyCountryStatPatchToWorld(after,"Aland",{customStats:{growth:0}});
 after=turn(after,"2026-07-01","2026-08-01");
 assert.equal(values(after).output,49400000000);
 applyCountryStatPatchToWorld(after,"Aland",{customStats:{growth:999}});
 after=turn(after,"2026-08-01","2026-09-01");
 assert.equal(values(after).output,49400000000);
 applyCountryStatPatchToWorld(after,"Aland",{customStats:{growth:1}});
 after=turn(after,"2026-09-01","2026-10-01");
 assert.equal(values(after).output,Number((49400000000*Math.pow(1.01,30/(365.2425/12))).toFixed(2)));
});
test("no graph means no independent progression; pre-existing anchors are not scenario seeds",()=>{
 const before=fresh();delete before.customStatGrowthRules;
 assert.deepEqual(turn(before,"2026-01-01","2027-01-01").countryStats,before.countryStats);
 const progressed=turn(fresh(),"2026-01-01","2027-01-01");
 const seeded=seedCustomStatGrowth(progressed,definition());
 assert.equal(seeded.countryStats.Aland.continuity?.customGrowthAnchors,undefined);
 assert.equal(progressed.countryStats.Aland.continuity.customGrowthAnchors.output.lastDate,"2027-01-01");
});

test("bounded growth saturates consistently and a later rate reduction starts at the actual cap",()=>{
 const d=definition();d.sections[0].stats[0].maximum=110;
 const base=seedCustomStatGrowth({countryStats:{Aland:{customStats:{output:100,growth:50}}},polityOverrides:{Aland:{name:"Aland",code:"Aland"}}},d);
 const change=event("2026-07-01",{customStats:{growth:-10}});
 const one=turn(base,"2026-01-01","2027-01-01",[change]);
 const middle=turn(base,"2026-01-01","2026-04-01");
 assert.equal(values(middle).output,110);
 const two=turn(middle,"2026-04-01","2027-01-01",[change]);
 assert.deepEqual(values(two),values(one));assert.ok(values(one).output<110);
});
test("zero stock and missing stock remain distinct and provider patches cannot inject anchors",()=>{
 const base=fresh();base.countryStats.Aland.customStats.output=0;delete base.countryStats.Aland.customStats.people;
 const progressed=turn(base,"2026-01-01","2026-02-01");
 assert.equal(values(progressed).output,0);assert.equal(values(progressed).people,undefined);
 const anchors=structuredClone(progressed.countryStats.Aland.continuity.customGrowthAnchors);
 applyCountryStatPatchToWorld(progressed,"Aland",{continuity:{customGrowthAnchors:{output:{lastDate:"2099-01-01"}}}});
 assert.deepEqual(progressed.countryStats.Aland.continuity.customGrowthAnchors,anchors);
});
test("invalid frozen rule state fails closed",()=>{
 const w=fresh();w.customStatGrowthRules[0].rateKey="output";assert.throws(()=>normalizeWorldState(w),/Custom Stats growth/);
});


test("legacy index-only definitions cannot hide an invalid executable rule",()=>{
 assert.throws(()=>normalizeStatSheetDefinition({indices:[{compoundGrowth:{rateKey:"missing",period:"month"}}]}),/section-based/);
});
