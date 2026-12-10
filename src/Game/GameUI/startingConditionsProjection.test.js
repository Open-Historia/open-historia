import test from "node:test";
import assert from "node:assert/strict";
import {buildScenarioCountryOptions,isOfferedCountry} from "../../runtime/newGameWorld.js";
import {selectedStartingPolity,filterStartingPolities} from "./startingConditionsProjection.js";
test("roster uses native playable country keys, display names and landless factions",()=>{
 const world={ownerCodes:["FRA","DEU","Z01"],polityOverrides:{FRA:{name:"French Republic"},exile:{name:"Government in Exile"}}};
 const options=buildScenarioCountryOptions(world,[{code:"FRA",name:"France"},{code:"DEU",name:"Germany"},{code:"Z01",name:"Technical"}]);
 assert.deepEqual(options.map(o=>o.code),["FRA","DEU","exile"]);
 assert.strictEqual(selectedStartingPolity(options,"FRA"),options[0]);
 assert.strictEqual(selectedStartingPolity(options,"French Republic"),options[0]);
 assert.strictEqual(selectedStartingPolity(options,"Government in Exile"),options[2]);
 assert.deepEqual(filterStartingPolities(options,"french fra"),[options[0]]);
 assert.deepEqual(filterStartingPolities(options,"government exile"),[options[2]]);
 assert.equal(selectedStartingPolity(options,"Z01"),null);
 assert.equal(isOfferedCountry("Z01",options),false);
 assert.equal(selectedStartingPolity(options,""),null);
});
test("ambiguous display names never silently choose a different canonical polity",()=>{
 const a={code:"one",name:"Republic"},b={code:"two",name:"Republic"};
 const options=Object.freeze([Object.freeze(a),Object.freeze(b)]);
 assert.equal(selectedStartingPolity(options,"Republic"),null);
 assert.strictEqual(selectedStartingPolity(options,"two"),b);
 assert.deepEqual(filterStartingPolities(options,"republic two"),[b]);
 assert.deepEqual(filterStartingPolities(options,"no match"),[]);
 assert.deepEqual(filterStartingPolities(options,""),options);
});
