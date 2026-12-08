import test from "node:test";
import assert from "node:assert/strict";
import { actorStamp, assertActorStamp } from "../../server/runtimeActorTransition.js";
import { planPlayerControlTransition, actorRecords, replaceActorRecords } from "./playerControlTransition.js";
import { describeFormerGovernmentGoals } from "./playerControlGoals.js";
import { normalizeGameData, normalizeWorldState } from "./gameState.js";
import { advisorOfSeat, withSeatAdvisor } from "./seatAdvisors.js";
import { interceptTableOf, withInterceptTable } from "./spycraft.js";
import { sealOf } from "./spySeal.js";
import { playerGoalOf } from "./playerGoal.js";

const A="Republic of Latvia",B="Grand Duchy of Luxembourg",C="Republic of Lithuania";
const stampA="a".repeat(64),stampB="b".repeat(64);
const fixture=()=>({
  game:{country:A,round:2,gameDate:"2026-02-01"},
  world:normalizeWorldState({
    polityOverrides:{[A]:{code:A,name:A},[B]:{code:B,name:B},[C]:{code:C,name:C}},
    projects:[{id:"latvian-project",name:"Latvian investment"},{id:"lux-project",name:"Luxembourg investment",ownerCode:B}],
    playerGoals:{[A]:{text:"Strengthen the Baltic economy"},[B]:{text:"Improve fiscal resilience"},[C]:{text:"Unrelated shared seat goal"}},
    spySeal:stampA,seatSeals:{[B]:stampB}, actionSuggestions:[],
  }),
  actions:[{id:"latvian-order",title:"Latvian order"},{id:"lux-order",ownerCode:B,title:"Lux order"}],
  chats:[{id:"latvian-thread",messages:[]},{id:"lux-thread",player:B,messages:[]}],
  advisor:withSeatAdvisor([{role:"user",text:"Riga cabinet"},{role:"advisor-contact",id:"contact-a",name:"Latvian minister"}],B,[{role:"user",text:"Lux cabinet"}]),
  intercepts:withInterceptTable({[C]:{reportId:"a",cipher:"cipher-a"}},B,{[A]:{reportId:"b",cipher:"cipher-b"}}),
});
const transition=(docs,target)=>({...docs,...planPlayerControlTransition(docs,{target,eligibleCountries:[A,B,C],expectedActor:actorStamp(docs.game),legacyOwner:A})});

test("A to B to A rotates independent cabinet, encrypted intercept table and seal while keeping world ownership",()=>{
  const base=fixture(),before=structuredClone(base);
  const lux=transition(base,B);
  assert.deepEqual(base,before);
  assert.equal(lux.game.country,B);
  assert.equal(lux.game.playerControl.revision,1);
  assert.deepEqual(lux.game.playerControl.formerCountries,[A]);
  assert.equal(lux.world.projects[0].ownerCode,A);
  assert.equal(lux.world.projects[1].ownerCode,B);
  assert.deepEqual(actorRecords(lux.actions,lux.game,lux.world,"ownerCode").map(row=>row.id),["lux-order"]);
  assert.deepEqual(actorRecords(lux.chats,lux.game,lux.world,"player").map(row=>row.id),["lux-thread"]);
  assert.deepEqual(advisorOfSeat(lux.advisor,"").map(row=>row.text),["Lux cabinet"]);
  assert.equal(advisorOfSeat(lux.advisor,A)[0].text,"Riga cabinet");
  assert.deepEqual(interceptTableOf(lux.intercepts,""),interceptTableOf(base.intercepts,B));
  assert.equal(sealOf(lux.world,""),stampB);
  assert.equal(sealOf(lux.world,A),stampA);
  lux.actions=replaceActorRecords(lux.actions,[{id:"new-lux",title:"New order"}],lux.game,lux.world,"ownerCode");
  lux.chats=replaceActorRecords(lux.chats,[{id:"new-lux-chat",messages:[]}],lux.game,lux.world,"player");
  const back=transition(lux,A);
  assert.equal(back.game.playerControl.revision,2);
  assert.deepEqual(back.game.playerControl.formerCountries,[B]);
  assert.throws(()=>assertActorStamp(actorStamp(base.game),back.game),/controlling actor or campaign clock changed/);
  assert.equal(back.actions.find(row=>row.id==="new-lux").ownerCode,B);
  assert.deepEqual(actorRecords(back.actions,back.game,back.world,"ownerCode").map(row=>row.id),["latvian-order"]);
  assert.deepEqual(actorRecords(back.chats,back.game,back.world,"player").map(row=>row.id),["latvian-thread"]);
  assert.deepEqual(back.advisor,base.advisor);
  assert.deepEqual(back.intercepts,base.intercepts);
  assert.equal(back.world.spySeal,stampA);
  assert.equal(playerGoalOf(back.world,B),"Improve fiscal resilience");
  assert.equal(normalizeGameData(back.game).playerControl.revision,2);
  assert.equal(normalizeWorldState(back.world).projects[0].ownerCode,A);
});
test("former government goal reaches the simulation without turning it into a human or exposing unrelated goals",()=>{
  const base=fixture();
  assert.equal(describeFormerGovernmentGoals(base.world,base.game,[A]),"");
  const lux=transition(base,B);
  const text=describeFormerGovernmentGoals(lux.world,lux.game,[B]);
  assert.match(text,/Republic of Latvia: "Strengthen the Baltic economy"/);
  assert.match(text,/independently simulated NPCs/);
  assert.doesNotMatch(text,/Improve fiscal resilience|Unrelated shared seat goal/);
  assert.equal(describeFormerGovernmentGoals(lux.world,{...lux.game,humanCountries:[A,B]},[A,B]),"");
  const back=transition(lux,A);
  assert.match(describeFormerGovernmentGoals(back.world,back.game,[A]),/Grand Duchy of Luxembourg: "Improve fiscal resilience"/);
  assert.equal(describeFormerGovernmentGoals({...back.world,polityOverrides:{...back.world.polityOverrides,[B]:{status:"dissolved"}}},back.game,[A]),"");
});
test("scoped edits cannot mutate, remove or reuse foreign identities",()=>{
  const lux=transition(fixture(),B);
  const change=next=>replaceActorRecords(lux.actions,next,lux.game,lux.world,"ownerCode");
  assert.throws(()=>change([{id:"latvian-order",title:"Overwrite"}]),/foreign record identity/);
  assert.throws(()=>change([{id:"fresh",ownerCode:A}]),/cannot reassign/);
  assert.deepEqual(change([]),[lux.actions[0]]);
  assert.equal(change([{id:"lux-order",title:"Edited"}])[0],lux.actions[0]);
});
test("malformed persisted actor histories fail closed",()=>{
  const game=fixture().game;
  for (const formerCountries of [undefined,"France",[""],[game.country],["France","FRANCE"]]) {
    assert.throws(()=>actorStamp({...game,playerControl:{version:1,revision:1,formerCountries}}),/invalid former controlling actors/);
  }
});
test("ambiguous roots, stale requests, unknown and dissolved targets fail before any mutation",()=>{
  const base=fixture(),opts={target:B,eligibleCountries:[A,B],expectedActor:actorStamp(base.game),legacyOwner:A};
  assert.throws(()=>planPlayerControlTransition(base,{...opts,target:C}),/not a live polity/);
  assert.throws(()=>planPlayerControlTransition(base,{...opts,legacyOwner:B}),/confirm the original/);
  assert.throws(()=>planPlayerControlTransition(base,{...opts,expectedActor:{...opts.expectedActor,round:1}}),/clock changed/);
  assert.throws(()=>planPlayerControlTransition({...base,advisor:withSeatAdvisor(base.advisor,A,[{role:"user",text:"duplicate"}])},opts),/ambiguous or invalid private actor record/);
  assert.throws(()=>planPlayerControlTransition({...base,world:{...base.world,polityOverrides:{...base.world.polityOverrides,[B]:{status:"dissolved"}}}},opts),/dissolved/);
  assert.throws(()=>planPlayerControlTransition({...base,world:{...base.world,seatBoards:{[B]:[{id:"guest",name:"Guest work"}]}}},opts),/unreconciled seat project board/);
});

test("a switch cannot strand an already-applied pending physical unit order",()=>{
  const base=fixture();
  base.actions.push({id:"pending-deploy",status:"planned",unitRevert:{unitId:"pending-unit",remove:true}});
  assert.throws(()=>transition(base,B),/resolve or withdraw pending unit orders/);
  base.actions.at(-1).status="resolved";
  assert.equal(transition(base,B).game.country,B);
});

test("a switch cannot retarget unattributed pending event outreach",()=>{
  const base=fixture();
  const next={...base,world:{...base.world,pendingEventOutreach:[{id:"pending",sourceEventId:"event"}]}};
  assert.throws(()=>transition(next,B),/resolve pending event outreach/);
  assert.throws(()=>transition({...base,world:{...base.world,pendingEventOutreach:{}}},B),/resolve pending event outreach/);
  assert.equal(transition({...base,world:{...base.world,pendingEventOutreach:[]}},B).game.country,B);
});
