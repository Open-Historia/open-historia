import test from "node:test";
import assert from "node:assert/strict";
import {scenarioMilitaryRoster} from "./scenarioMilitary.js";
import {militaryProfileDraft,militaryProfileBaseline,militaryProfilePatch,readMilitaryProfileDraft,moveMilitaryMusterPoint} from "./designerMilitaryDraft.js";
const world={ownerCodes:["Republic A","Republic B"],polityOverrides:{"Republic A":{name:"Republic A",population:10000,military:{land:35,readiness:0,manpowerShare:1.5,cavalryShare:.1,extension:{keep:true}}},"Republic B":{military:{land:12}}},groups:{g:{name:"Group C",population:200,military:{quality:20}}},relations:[{id:"unchanged"}]};
test("native profile draft preserves zero, clears a field, and updates only its scope",()=>{
 const row=scenarioMilitaryRoster(world).find(r=>r.key==="Republic A"),base=militaryProfileBaseline(world,row),draft=militaryProfileDraft(base);
 assert.equal(draft.readiness,"0");assert.equal(draft.air,"");assert.equal(draft.cavalryShare,"10");
 draft.land="40";draft.readiness="";draft.muster=[["50","14"],["100","75"]];
 const fresh=structuredClone(world);fresh.polityOverrides["Republic B"].military.land=13;
 const result=militaryProfilePatch(fresh,row,base,draft);
 assert.equal(result.error,"");assert.deepEqual(Object.keys(result.worldPatch),["polityOverrides"]);
 const updated=result.worldPatch.polityOverrides;
 assert.equal(updated["Republic A"].population,10000);assert.equal(updated["Republic A"].military.land,40);assert.equal(updated["Republic A"].military.readiness,undefined);
 assert.deepEqual(updated["Republic A"].military.extension,{keep:true});assert.deepEqual(updated["Republic A"].military.muster,[[.5,14],[1,75]]);
 assert.equal(updated["Republic B"].military.land,13);assert.equal(world.polityOverrides["Republic A"].military.land,35);
});
test("group writes stay in groups; conflicts and invalid edits fail closed",()=>{
 const row=scenarioMilitaryRoster(world).find(r=>r.group),base=militaryProfileBaseline(world,row),draft=militaryProfileDraft(base);
 draft.quality="25";assert.deepEqual(Object.keys(militaryProfilePatch(world,row,base,draft).worldPatch),["groups"]);
 const changed=structuredClone(world);changed.groups.g.military.quality=40;
 assert.ok(militaryProfilePatch(changed,row,base,draft).error);
 for(const [key,value] of [["land","101"],["readiness","1.5"],["manpowerShare","0"],["menPerCounter","0"],["siegeShare","-1"]]){
  assert.ok(readMilitaryProfileDraft({...draft,[key]:value}).error,key);
 }
 assert.ok(readMilitaryProfileDraft({...draft,muster:[["60","20"],["50","30"]]}).error);
});

test("dragging either mobilisation point preserves the other and native precision",()=>{
 const points=[[.5,14],[1,75]];
 const first=moveMilitaryMusterPoint(points,0,20.36,.6012,100);
 assert.deepEqual(first,[[.601,20.4],[1,75]]);
 const second=moveMilitaryMusterPoint(points,1,92.24,.8756,100);
 assert.deepEqual(second,[[.5,14],[.876,92.2]]);
 assert.deepEqual(points,[[.5,14],[1,75]]);
 for(const [index,day,share] of [[0,500,2],[0,-5,-1],[1,-5,-1],[1,500,2]]){
  const next=moveMilitaryMusterPoint(points,index,day,share,100);
  assert.deepEqual(next[1-index],points[1-index]);
  assert.ok(next[0][0]<next[1][0]&&next[0][1]<next[1][1]);
  assert.ok(next[index][0]>=.001&&next[index][0]<=1&&next[index][1]>=.1&&next[index][1]<=100);
  const draft=militaryProfileDraft({muster:next});
  assert.equal(readMilitaryProfileDraft(draft).error,"");
 }
 assert.deepEqual(moveMilitaryMusterPoint(points,1,4000,1,4000),[[.5,14],[1,3650]]);
 assert.deepEqual(moveMilitaryMusterPoint(points,0,NaN,.5,100),points);
});
test("a country's men per counter, no longer offered on the Countries tab, survives an edit of its profile",()=>{
 const draft=militaryProfileDraft({menPerCounter:4000,quality:40});
 const read=readMilitaryProfileDraft({...draft,quality:"60"});
 assert.equal(read.error,"");
 assert.equal(read.military.menPerCounter,4000);
 assert.equal(read.military.quality,60);
});
