import test from "node:test";
import assert from "node:assert/strict";
import {assertScenarioDiplomaticHistoryPatch as guard} from "./scenarioDiplomacyReview.js";
import {emptyScenarioPrehistory} from "./scenarioPrehistory.js";
const game={startDate:"2026-01-01"};
const relation={ref:"r",kind:"relation",a:"Alpha",b:"Beta",score:-20,summary:"Historical",sourceEventRefs:["e"]};
const reciprocal={ref:"a",kind:"agreement",type:"military_access",reciprocal:true,parties:["Alpha","Beta"],title:"Access",terms:"Reciprocal access."};
const fixture=()=>{
 const prehistory=emptyScenarioPrehistory();
 prehistory.events=[{id:"e-id",ref:"e",date:"2020-01-01",title:"History"}];
 prehistory.updates.canonicalUpdates=[relation,reciprocal];
 return {polityOverrides:{Alpha:{name:"Alpha"},Beta:{name:"Beta"},Gamma:{name:"Gamma"}},relations:[],agreements:[],prehistory};
};
test("unrelated native pairs and different agreement roles remain editable while overlapping ownership is refused",()=>{
 const w=fixture();
 const before=structuredClone(w);
 assert.doesNotThrow(()=>guard(w,game,{worldPatch:{relations:[{a:"Alpha",b:"Gamma",score:4}],agreements:[{id:"other",type:"trade_economic",parties:["Alpha","Beta"],title:"Trade",terms:"Trade.",status:"active"}]}}));
 assert.throws(()=>guard(w,game,{worldPatch:{relations:[{a:"Beta",b:"Alpha",score:10}]}}),/Review reconciliation/);
 assert.throws(()=>guard(w,game,{worldPatch:{agreements:[{id:"same",type:"military_access",reciprocalAccess:true,parties:["Beta","Alpha"],title:"Access",terms:"Other terms.",status:"active"}]}}),/Review reconciliation/);
 assert.deepEqual(w,before);
});
test("pending seeds cannot be introduced or resurrected by generic authoring; deliberate removal remains possible",()=>{
 const w=fixture();
 const empty={...w,prehistory:emptyScenarioPrehistory()};
 assert.throws(()=>guard(empty,game,{worldPatch:{prehistory:w.prehistory}}),/Review reconciliation/);
 assert.throws(()=>guard(w,game,{world:empty}),/Review reconciliation/);
 assert.doesNotThrow(()=>guard(w,game,{worldPatch:{prehistory:empty.prehistory}}));
 assert.throws(()=>guard(w,game,{worldPatch:{prehistory:empty.prehistory,relations:[{a:"Alpha",b:"Beta",score:3}]}}),/Review reconciliation/);
});
test("pending historical event references keep their stable binding and starting eligibility",()=>{
 const w=fixture();
 assert.throws(()=>guard(w,game,{gamePatch:{startDate:"2019-01-01"}}),/linked to a pending/);
 assert.throws(()=>guard(w,game,{world:{...w,prehistory:{...w.prehistory,events:[{...w.prehistory.events[0],id:"other-id"}]}}}),/linked to a pending/);
 assert.doesNotThrow(()=>guard(w,game,{worldPatch:{prehistory:{...w.prehistory,events:[{...w.prehistory.events[0],title:"Revised title"}]}}}));
 assert.throws(()=>guard(w,game,{worldPatch:{prehistory:{...w.prehistory,events:[...w.prehistory.events,{...w.prehistory.events[0],id:"duplicate-ref"}]}}}),/linked to a pending/);
});
test("legacy lifecycle updates freeze only the affected native family until compatible review",()=>{
 const w=fixture();w.prehistory.updates.canonicalUpdates=[];
 w.prehistory.updates.relationUpdates=[{a:"Alpha",b:"Beta",score:4}];
 assert.throws(()=>guard(w,game,{worldPatch:{relations:[{a:"Alpha",b:"Gamma",score:1}]}}),/Review reconciliation/);
 assert.doesNotThrow(()=>guard(w,game,{worldPatch:{agreements:[{id:"other",type:"trade_economic",title:"Trade",parties:["Alpha","Gamma"]}]}}));
 assert.doesNotThrow(()=>guard(w,game,{world:{...w,startingTimelineText:"New text"}}));
});
test("unrelated native additions cannot exhaust capacity reserved by a valid pending fact",()=>{
 const names=Array.from({length:24},(_,i)=>"Polity "+i);
 const pairs=names.flatMap((a,i)=>names.slice(i+1).map(b=>({a,b})));
 const w={ownerCodes:names,polityOverrides:Object.fromEntries(names.map(n=>[n,{name:n}])),relations:pairs.slice(0,255).map((p,i)=>({...p,id:"r"+i,score:2})),agreements:[],prehistory:emptyScenarioPrehistory()};
 w.prehistory.updates.canonicalUpdates=[{...pairs[255],kind:"relation",ref:"pending",score:3,summary:"Pending"}];
 assert.throws(()=>guard(w,game,{worldPatch:{relations:[...w.relations,{...pairs[256],id:"new",score:4}]}}),/Review reconciliation/);
});
