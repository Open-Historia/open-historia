import test from "node:test";
import assert from "node:assert/strict";
import {NATIONAL_NATIVE_METRICS} from "../../runtime/statIndexDefinitions.js";
import {builtInStatsReadings} from "./builtInStatsReadings.js";
test("author catalog follows the native registry, including private cash and derived monthly growth",()=>{
 const rows=builtInStatsReadings();
 assert.deepEqual(rows.map(r=>r.id),Object.keys(NATIONAL_NATIVE_METRICS));
 assert.ok(rows.every(r=>r.kind===NATIONAL_NATIVE_METRICS[r.id].kind&&r.description&&r.unit&&r.behavior));
 assert.match(rows.find(r=>r.id==="treasuryCash").behavior,/Private/);
 assert.match(rows.find(r=>r.id==="gdpGrowthMonthly").behavior,/annual/);
});
