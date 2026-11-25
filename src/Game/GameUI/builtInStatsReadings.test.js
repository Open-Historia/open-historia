import test from "node:test";
import assert from "node:assert/strict";
import {NATIONAL_NATIVE_METRICS} from "../../runtime/statIndexDefinitions.js";
import {builtInStatsReadings,builtInReadingCategories,filterBuiltInStatsReadings} from "./builtInStatsReadings.js";
test("author catalog follows the native registry, including private cash and derived monthly growth",()=>{
 const rows=builtInStatsReadings();
 assert.deepEqual(rows.map(r=>r.id),Object.keys(NATIONAL_NATIVE_METRICS));
 assert.ok(rows.every(r=>r.kind===NATIONAL_NATIVE_METRICS[r.id].kind&&r.description&&r.unit&&r.behavior));
 assert.match(rows.find(r=>r.id==="treasuryCash").behavior,/Private/);
 assert.match(rows.find(r=>r.id==="gdpGrowthMonthly").behavior,/annual/);
});

test("catalogue categories cover every native reading independently of dashboard sections",()=>{
 const rows=builtInStatsReadings();
 assert.deepEqual(builtInReadingCategories(),["economy","population","national"]);
 assert.deepEqual(filterBuiltInStatsReadings({category:"population"}).map(r=>r.id),["totalPopulation","annualPopulationGrowth"]);
 assert.equal(filterBuiltInStatsReadings({category:"economy"}).length,9);
 assert.equal(filterBuiltInStatsReadings({category:"national"}).length,8);
 assert.deepEqual(builtInReadingCategories().flatMap(category=>filterBuiltInStatsReadings({category}).map(r=>r.id)).sort(),rows.map(r=>r.id).sort());
});
test("search intersects category and can match localized labels, with no selection returning all readings",()=>{
 assert.deepEqual(filterBuiltInStatsReadings({category:"population",search:"  GROWTH "}).map(r=>r.id),["annualPopulationGrowth"]);
 assert.deepEqual(filterBuiltInStatsReadings({category:"national",search:"GDP"}),[]);
 assert.deepEqual(filterBuiltInStatsReadings({category:"population",search:"iedzivotaji",translate:s=>s==="Total population"?"Iedzivotaji":s}).map(r=>r.id),["totalPopulation"]);
 assert.deepEqual(filterBuiltInStatsReadings({}),builtInStatsReadings());
});
