import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
// Exercise both actual production validator initialization and lifecycle loop.
const source=fs.readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
const start=source.indexOf("  let validationBaseWorld = null;");
const end=source.indexOf("  for (const { impacts, path } of containers) {",source.indexOf("  let lifecycleValidationWorld = null;",start));
assert.ok(start>=0&&end>start);
const block=source.slice(start,end);
const run=Function("world","containers","normalizeWorldState","normalizeArray","normalizeString","normalizeUnitTypes","applyInstitutionLifecycleImpactBatchCore","playerCountry","players","institutionLifecycleAuthority","strict","drop",block+"return {unitIds,lifecycleValidationWorld};");
test("STATS8-004: native validation seed is lazy and shared; lifecycle operations still advance sequentially",()=>{
 const world={units:[{id:"old"}],institutionMarker:"unchanged"};
 for(const [unitOps,institutionLifecycleOps,expected] of [[[],[],0],[[{}],[],1],[[],[{}],1],[[{}],[{},{}],1]]){
  let calls=0,lifecycleCalls=0;
  const lifecycle=({world,chats,ops})=>{
   assert.equal(world.lifecycleCalls??0,lifecycleCalls++);
   return {world:{...world,lifecycleCalls},chats,applied:[{op:ops[0]}],rejected:[]};
  };
  const result=run(world,[{path:"event",impacts:{unitOps,institutionLifecycleOps}}],w=>{calls++;return structuredClone(w);},v=>Array.isArray(v)?v:[],v=>String(v??"").trim(),()=>[],lifecycle,"Player",["Player"],"npc",false,()=>assert.fail("Unexpected refusal"));
  assert.equal(calls,expected);
  assert.deepEqual([...result.unitIds],unitOps.length?["old"]:[]);
  assert.deepEqual(result.lifecycleValidationWorld,institutionLifecycleOps.length?{...world,lifecycleCalls:institutionLifecycleOps.length}:null);
  assert.deepEqual(world,{units:[{id:"old"}],institutionMarker:"unchanged"});
 }
});
