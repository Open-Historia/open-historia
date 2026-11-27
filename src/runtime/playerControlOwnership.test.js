import test from "node:test";
import assert from "node:assert/strict";
import { pinLegacyActorOwnership, recordsOwnedByActor } from "./playerControlOwnership.js";
import { advanceProjectsInWorld, applyProjectOpsToWorld, normalizeActions, normalizeChats, normalizeWorldState } from "./gameState.js";
import { projectOwnerOf, ownerMeans } from "./projectEngine.js";
import { isPlayerProject, canPlayerDirect } from "./projects.js";
import { orderOwner } from "./humanPolities.js";
import { playerGoalOf } from "./playerGoal.js";

const A="Republic of Latvia", B="Grand Duchy of Luxembourg", C="Republic of Lithuania";
const fixture=()=>({
  game:{country:A,gameDate:"2026-01-01",round:1},
  legacyOwner:A,
  world:normalizeWorldState({
    polityOverrides:{[A]:{name:A,code:A,aliases:["Latvian government"]},[B]:{name:B,code:B}},
    projects:[
      {id:"defence",name:"Defence initiative",ownerCode:"",secrecy:"restricted",status:"active",plan:{durationDays:180,monthlyCost:1000}},
      {id:"wind",name:"Offshore wind programme",ownerCode:"",status:"active",plan:{durationDays:365,monthlyCost:2000}},
      {id:"foreign",name:"Foreign railway",ownerCode:B,status:"active",plan:{durationDays:100,monthlyCost:500}},
    ],
    playerGoals:{[A]:{text:"Strengthen the Baltic economy"},[B]:{text:"Improve fiscal resilience"}},
    spies:[{id:"spy-a",target:C,owner:""},{id:"spy-b",target:A,owner:B}],
    projectRecoveryArchive:[
      {id:"archived",board:"world",project:{id:"archived",name:"Old port",extraLegacyProvenance:{value:1}}},
      {id:"archived-seat",board:"seat:"+C,project:{id:"archived-seat",name:"Seat work"}},
      {id:"archived-foreign",board:"world",project:{id:"archived-foreign",name:"Foreign plan",owner:B}},
    ],
    simulationHistory:[{round:1,date:"2026-01-01",plannedActions:[{id:"historical",title:"Old order",text:"Old order"}]}],
  }),
  actions:normalizeActions([{id:"borrowing",title:"Borrow",text:"Stage borrowing"},{id:"outreach",title:"Outreach",text:"Nordic outreach"},{id:"foreign-action",ownerCode:B,title:"Foreign action",text:"Luxembourg order"}]),
  chats:normalizeChats([{id:"baltic",countries:[{name:C}],messages:[{role:"user",text:"Baltic coordination"}]},{id:"foreign-chat",player:B,countries:[{name:C}],messages:[]}]),
});

test("reproduces the old ownership drift and pins the same projects before a switch",()=>{
  const input=fixture(), before=structuredClone(input);
  const project=input.world.projects[0];
  assert.equal(projectOwnerOf(project,B),B);
  assert.equal(isPlayerProject(project,B),true);
  assert.equal(orderOwner(input.actions[0],{country:B}),B);
  const next=pinLegacyActorOwnership(input);
  assert.deepEqual(input,before,"migration is pure");
  assert.equal(next.game,input.game,"migration never changes the active country");
  assert.equal(projectOwnerOf(next.world.projects[0],B),A);
  assert.equal(isPlayerProject(next.world.projects[0],B),false);
  assert.equal(canPlayerDirect(next.world.projects[0],B),false);
  assert.equal(canPlayerDirect(next.world.projects[0],A),true);
  assert.equal(orderOwner(next.actions[0],{country:B}),A);
  assert.equal(next.world.projects[2].ownerCode,B);
  assert.deepEqual(next.world.projects.map(row=>row.id),input.world.projects.map(row=>row.id));
  assert.deepEqual(next.world.projects[0],{...project,ownerCode:A});
  assert.deepEqual(recordsOwnedByActor(next.actions,A,"ownerCode",next.world).map(row=>row.id),["borrowing","outreach"]);
  assert.deepEqual(recordsOwnedByActor(next.actions,B,"ownerCode",next.world).map(row=>row.id),["foreign-action"]);
  assert.deepEqual(recordsOwnedByActor(next.chats,B,"player",next.world).map(row=>row.id),["foreign-chat"]);
  assert.equal(next.chats[0].player,A);
  assert.equal(next.world.spies[0].owner,A);
  assert.equal(next.world.spies[1].owner,B);
  assert.equal(playerGoalOf(next.world,A),"Strengthen the Baltic economy");
  assert.equal(playerGoalOf(next.world,B),"Improve fiscal resilience");
  assert.equal(next.world.playerGoals,input.world.playerGoals);
  assert.equal(next.world.simulationHistory,input.world.simulationHistory);
  assert.equal(next.world.projectRecoveryArchive[0].project.ownerCode,A);
  assert.deepEqual(next.world.projectRecoveryArchive[0].project.extraLegacyProvenance,{value:1});
  assert.equal(next.world.projectRecoveryArchive[1].project.ownerCode,C);
  assert.equal(next.world.projectRecoveryArchive[2].project.owner,B);
  assert.equal(next.world.projectRecoveryArchive[2].project.ownerCode,undefined);
});

test("canonical save normalization retains pinned owners and existing aliases",()=>{
  const next=pinLegacyActorOwnership({...fixture(),legacyOwner:"Latvian government"});
  const normalized=normalizeWorldState(next.world);
  assert.equal(normalized.projects[0].ownerCode,A);
  assert.equal(normalized.spies[0].owner,A);
  assert.equal(normalizeActions(next.actions)[0].ownerCode,A);
  assert.equal(normalizeChats(next.chats)[0].player,A);
  assert.equal(normalized.projectRecoveryArchive[0].project.ownerCode,A);
  const projectTotals=ownerMeans(next.world,A,next.world.projects,B);
  const sameTotals=ownerMeans(next.world,A,next.world.projects,A);
  assert.deepEqual(projectTotals,sameTotals,"explicit ownership makes means independent of active actor");
});

test("pinning twice never duplicates or reassigns records",()=>{
  const input=fixture();
  const next=pinLegacyActorOwnership(input);
  const again=pinLegacyActorOwnership({...next,legacyOwner:A});
  assert.deepEqual(again,next);
  const switched={...next.game,country:B};
  const back=pinLegacyActorOwnership({...next,game:switched,legacyOwner:B});
  assert.deepEqual(back.world,next.world);
  assert.deepEqual(back.actions,next.actions);
  assert.deepEqual(back.chats,next.chats);
});

test("strict actor selection cannot grant an unowned record to a different actor",()=>{
  const input=fixture();
  assert.deepEqual(recordsOwnedByActor(input.actions,A,"ownerCode",input.world),[]);
  assert.deepEqual(recordsOwnedByActor(input.chats,A,"player",input.world),[]);
  assert.deepEqual(recordsOwnedByActor([{id:"alias",ownerCode:"Latvian government"}],A,"ownerCode",input.world).map(row=>row.id),["alias"]);
  assert.throws(()=>recordsOwnedByActor([{id:"bad",ownerCode:42}],A,"ownerCode",input.world),/invalid ownerCode/);
});

test("ambiguous migration, duplicate records, shared state and outstanding loans fail closed",()=>{
  const input=fixture(), before=structuredClone(input);
  assert.throws(()=>pinLegacyActorOwnership({...input,legacyOwner:undefined}),/confirm the original/);
  assert.throws(()=>pinLegacyActorOwnership({...input,game:{...input.game,country:B}}),/confirm the original/);
  assert.throws(()=>pinLegacyActorOwnership({...input,game:{...input.game,humanCountries:[A,B]}}),/shared-game/);
  assert.throws(()=>pinLegacyActorOwnership({...input,world:{...input.world,activeInteractive:{id:"scene"}}}),/interactive scene/);
  assert.throws(()=>pinLegacyActorOwnership({...input,world:{...input.world,projectSeatLoans:{defence:B}}}),/board loans/);
  assert.throws(()=>pinLegacyActorOwnership({...input,actions:[...input.actions,input.actions[0]]}),/duplicate record identity/);
  assert.throws(()=>pinLegacyActorOwnership({...input,world:{...input.world,projectRecoveryArchive:[...input.world.projectRecoveryArchive,{id:"defence",project:input.world.projects[0]}]}}),/duplicate project recovery identity/);
  assert.deepEqual(input,before);
});

test("existing financial state and private project knowledge are not rewritten during pinning",()=>{
  const input=fixture();
  const world={...input.world,nationalTreasury:{accounts:[{owner:A,liquidCashMinor:"123"}]},projectFinance:{accounts:[{owner:A}]},projects:input.world.projects.map((row,i)=>i===2?{...row,known:true,knownBy:{[C]:{spyIds:["spy-c"]}},linkedSpyIds:["spy-a"],verification:"confirmed"}:row)};
  const result=pinLegacyActorOwnership({...input,world});
  assert.equal(result.world.nationalTreasury,world.nationalTreasury);
  assert.equal(result.world.projectFinance,world.projectFinance);
  assert.equal(result.world.projects[2],world.projects[2],"knowledge remains untouched until its own migration");
});

test("an explicitly pinned project remains financed by its own government after switching",()=>{
  const date="2026-01-01";
  const input=fixture();
  const accounts=[A,B].map((owner,index)=>({
    owner,cashAsOfDate:date,liquidCashMinor:(index+1)*1000000000,
    source:{kind:"scenario",id:"fixture:"+owner},
    monthlyCashFlows:{revenueMinor:10000000,ordinaryExpenditureMinor:1000000},
  }));
  const world=normalizeWorldState({
    ...input.world,
    countryStats:{
      [A]:{population:{total:1800000},economy:{gdp:50000000000,publicDebt:40,budgetBalance:0},stability:50},
      [B]:{population:{total:650000},economy:{gdp:90000000000,publicDebt:20,budgetBalance:0},stability:50},
    },
    nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts,settlement:{version:1,receipts:[]}},
  });
  const pinned=pinLegacyActorOwnership({...input,world}).world;
  const advance=host=>advanceProjectsInWorld({baseWorld:pinned,world:pinned,host,fromDate:date,toDate:"2026-01-15",round:2}).world;
  const a=advance(A), b=advance(B);
  assert.deepEqual(a.projects,b.projects);
  assert.deepEqual(a.nationalTreasury,b.nationalTreasury);
  assert.ok(b.projects[0].progress>0);
  assert.ok(b.nationalTreasury.settlement.receipts.find(row=>row.owner===A).ordinaryProjectMinor>0);
  const own=a.nationalTreasury.settlement.receipts.find(row=>row.owner===A);
  const foreign=b.nationalTreasury.settlement.receipts.find(row=>row.owner===B);
  assert.ok(own.ordinaryProjectMinor>foreign.ordinaryProjectMinor);
  const refused=applyProjectOpsToWorld({world:pinned,playerCountry:B,actor:"player",date,ops:[{op:"update",id:"defence",funding:"high"}]});
  assert.equal(refused.world.projects[0].funding,pinned.projects[0].funding);
  assert.ok(refused.refusedProjectIds.includes("defence"));
});

test("unidentified beliefs and colliding seat identities cannot be migrated",()=>{
  const input=fixture();
  const projects=[...input.world.projects,{id:"unidentified",name:"Unidentified belief",belief:true,ownerCode:""}];
  assert.throws(()=>pinLegacyActorOwnership({...input,world:{...input.world,projects}}),/belief has no explicit subject owner/);
  const withoutArchive={...input.world};
  delete withoutArchive.projectRecoveryArchive;
  assert.throws(()=>pinLegacyActorOwnership({...input,world:{...withoutArchive,seatBoards:{[C]:[{id:"defence",name:"Collision"}]}}}),/duplicate or invalid seat project identity/);
});
