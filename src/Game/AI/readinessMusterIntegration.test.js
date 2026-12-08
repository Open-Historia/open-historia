import test from "node:test";
import assert from "node:assert/strict";
import { frontWorldReaders } from "./frontTurn.js";
import { normalizeWarSettings, warSettingsOf } from "../../runtime/warSettings.js";
import { compactWarSettings, withWarSettings, withWarMechanic } from "../GameUI/scenarioWarSettings.js";
import { DEFAULT_MUSTER, musterTable } from "../../runtime/mustering.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
const world={countryStats:{Aland:{military:{readiness:100}},Borduria:{military:{readiness:0}},Neutral:{military:{readiness:50}},Custom:{military:{readiness:75,muster:[[.4,12],[1,60]]}}}};
test("readiness mobilization is a strictly explicit opt-in and compacts back to the original scenario",()=>{
 assert.equal(warSettingsOf(world).readinessMuster,undefined);
 assert.equal(normalizeWarSettings({readinessMuster:"true"}).readinessMuster,undefined);
 const form=withWarSettings(null,{readinessMuster:true});
 assert.equal(form.readinessMuster,true);
 assert.deepEqual(compactWarSettings(JSON.parse(JSON.stringify(form))),form);
 assert.equal(withWarSettings(form,{readinessMuster:false}),null);
 assert.equal(withWarMechanic(form,"muster",false).readinessMuster,true);
 const saved=normalizeWorldState({...world,warSettings:form});
 assert.equal(saved.warSettings.readinessMuster,true);
});
test("the actual world reader scales only known readiness when both existing mechanics are on, without refitting curves",()=>{
 const old=frontWorldReaders(world);
 assert.deepEqual(old.musterOf("Aland"),{table:musterTable(DEFAULT_MUSTER),head:21});
 const readers=frontWorldReaders({...world,warSettings:{readinessMuster:true}});
 assert.equal(readers.musterOf("Aland").readinessDuration,150);
 assert.equal(readers.musterOf("Borduria").readinessDuration,250);
 assert.deepEqual(readers.musterOf("Neutral"),old.musterOf("Neutral"));
 assert.deepEqual(readers.musterOf("Unknown"),old.musterOf("Unknown"));
 assert.deepEqual(readers.musterOf("Aland").table,old.musterOf("Aland").table);
 assert.equal(readers.musterOf("Custom").readinessDuration,175);
 assert.deepEqual(readers.musterOf("Custom").table,musterTable([[.4,12],[1,60]]));
 for(const mechanic of ["muster","military"]){
  const disabled=frontWorldReaders({...world,warSettings:{readinessMuster:true,mechanics:{[mechanic]:false}}});
  assert.deepEqual(disabled.musterOf("Aland"),old.musterOf("Aland"));
 }
});
