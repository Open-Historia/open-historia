/*! Open Historia - reviewed initial Treasury estimate regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import * as opening from "./nationalTreasuryOpening.js";
import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { governmentSourceText } from "./recordedGovernmentSource.js";
import { assertFreshScenarioTreasurySeed } from "../../server/scenarioTreasurySeed.js";

const game={country:"France",startDate:"1912-01-01",gameDate:"1912-03-01",round:8};
const event={id:"budget-estimate-source",date:"1912-02-15",title:"Budget adopted",description:"A documented ordinary fiscal plan.",playerRelated:true,agency:{principal:"France"}};
const fixture=()=>normalizeWorldState({projects:[],countryStats:{France:{population:{total:1_000_000},economy:{gdp:500_000_000,budgetBalance:-2,publicDebt:35}}}});
const command=(overrides={})=>({liquidCashMinor:1000,monthlyCashFlows:{revenueMinor:101,ordinaryExpenditureMinor:33},
 basis:"An explicitly reviewed estimate of current unrestricted government cash and ordinary flows.",uncertainty:"No audited liquid cash figure is recorded; this is a scenario estimate.",sources:[{sourceId:event.id,expectedSource:governmentSourceText(event)}],...overrides});
const ctx=(world,overrides={})=>({world,game,events:[event],...overrides});
const preview=(world,raw=command(),overrides={})=>opening.previewTreasuryOpening({...ctx(world,overrides),command:raw});
const apply=(world,review,overrides={})=>opening.applyReviewedTreasuryOpening({...ctx(world,overrides),review,approval:"confirm-treasury-opening-estimate",...overrides});

test("native opening review creates no money until explicit acceptance, then only current-date ledger",()=>{
 const world=fixture(),snapshot=structuredClone(world);
 const review=preview(world);
 assert.deepEqual(world,snapshot);
 assert.equal(Object.hasOwn(world,"nationalTreasury"),false);
 assert.equal(review.account.owner,"France");
 assert.equal(review.account.cashAsOfDate,game.gameDate);
 assert.equal(review.account.openingAssessment.method,"reviewed-estimate");
 assert.deepEqual(review.account.openingAssessment.macroContext,{population:1_000_000,gdp:500_000_000,budgetBalance:-2,publicDebt:35});
 assert.deepEqual(review.account.openingAssessment.evidence,[governmentSourceText(event)]);
 assert.match(review.account.source.id,/^opening-v1:[a-f0-9]{64}$/);
 assert.throws(()=>apply(world,review,{approval:undefined}),/Treasury:/);
 const next=apply(world,review);
 const {nationalTreasury,...rest}=next;
 assert.deepEqual(rest,world);
 assert.deepEqual(nationalTreasury.accounts,[review.account]);
 assert.deepEqual(nationalTreasury.settlement,{version:1,receipts:[]});
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury,nationalTreasury);
 assert.throws(()=>apply(next,review),/Treasury:.*existing/);
});

test("opening accepted in an existing campaign settles only future game days, never historical catch-up",()=>{
 const world=fixture(),next=apply(world,preview(world));
 const after=advanceProjectsInWorld({baseWorld:next,world:next,host:"France",round:9,fromDate:"1912-03-01",toDate:"1912-03-31"}).world;
 assert.equal(after.nationalTreasury.settlement.receipts.length,1);
 const r=after.nationalTreasury.settlement.receipts[0];
 assert.equal(r.fromDate,"1912-03-01");assert.equal(r.toDate,"1912-03-31");
 assert.equal(r.revenueMinor,101);assert.equal(r.ordinaryExpenditureMinor,33);assert.equal(r.closingCashMinor,1068);
 assert.deepEqual(after.nationalTreasury.accounts,next.nationalTreasury.accounts);
});

test("legacy scenarios without fiscal records can accept an explicitly labeled estimate, not invented source events",()=>{
 const world=fixture(),review=preview(world,command({sources:[],liquidCashMinor:0,monthlyCashFlows:{revenueMinor:"9007199254740993",ordinaryExpenditureMinor:0}}),{events:[]});
 const next=apply(world,review,{events:[]});
 assert.equal(next.nationalTreasury.accounts[0].liquidCashMinor,0);
 assert.equal(next.nationalTreasury.accounts[0].monthlyCashFlows.revenueMinor,"9007199254740993");
 assert.deepEqual(next.nationalTreasury.accounts[0].openingAssessment.evidence,[]);
});

test("stale macro, project, source, campaign clock and edited approval fail closed",()=>{
 const world=fixture(),review=preview(world);
 for(const changed of [
  {...world,countryStats:{France:{...world.countryStats.France,economy:{...world.countryStats.France.economy,gdp:501_000_000}}}},
  {...world,simulationRules:"New economic canon"},
  {...world,startingTimelineText:"Changed scenario briefing"},
  {...world,projects:[{id:"new",ownerCode:"France"}]},
 ]) assert.throws(()=>apply(changed,review),/Treasury:/);
 for(const override of [{game:{...game,round:9}},{game:{...game,gameDate:"1912-03-02"}},{events:[]},{events:[event,event]},{events:[{...event,description:"Changed"}]},{events:[{...event,audience:["France"]}]},{events:[{...event,agency:{principal:"Germany"}}]}])assert.throws(()=>apply(world,review,override),/Treasury:/);
 const tampered=structuredClone(review);tampered.account.liquidCashMinor=999;
 assert.throws(()=>apply(world,tampered),/Treasury:/);
});

test("nonmonetary, shared, unseen, group, missing macro and existing authored cash cannot initialize",()=>{
 const world=fixture();
 const existing={version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:game.gameDate,liquidCashMinor:0,source:{kind:"scenario",id:"authored"}}]};
 for(const changed of [{...world,projectFundingMode:"nonmonetary"},{...world,activeInteractive:{id:"scene"}},{...world,groups:{France:{name:"France"}}},{...world,countryStats:{}},{...world,nationalTreasury:existing},{...world,nationalTreasury:{...existing,accounts:[{...existing.accounts[0],owner:"Germany"}]}}])assert.throws(()=>preview(changed),/Treasury:/);
 for(const override of [{shared:true},{unseen:true}])assert.throws(()=>preview(world,command(),override),/Treasury:/);
});

test("exact amounts, complete flows, bounded provenance and valid accepted sources are required",()=>{
 const world=fixture();
 for(const bad of [
  {liquidCashMinor:null},{liquidCashMinor:1.2},{liquidCashMinor:"001"},{liquidCashMinor:-1},
  {monthlyCashFlows:{revenueMinor:100}},{monthlyCashFlows:{revenueMinor:100,ordinaryExpenditureMinor:0,extra:0}},
  {basis:" "},{uncertainty:""},{sources:[{sourceId:event.id,expectedSource:"altered"}]},{sources:Array(9).fill(command().sources[0])},{sources:[command().sources[0],command().sources[0]]},{owner:"Germany"},
 ])assert.throws(()=>preview(world,command(bad)),/Treasury:/);
});

test("opening provenance binds canonical amounts and source context, preserves native rekey and cannot seed a new scenario",()=>{
 const world=fixture(),ledger=apply(world,preview(world)).nationalTreasury;
 for(const mutate of [
  w=>{w.accounts[0].liquidCashMinor=1;},
  w=>{w.accounts[0].openingAssessment.basis="Changed";},
  w=>{delete w.accounts[0].openingAssessment;},
  w=>{w.accounts[0].source.kind="scenario";},
 ]){const altered=structuredClone(ledger);mutate(altered);assert.throws(()=>normalizeNationalTreasury(altered),/Treasury:/);}
 const renamed=normalizeNationalTreasury(ledger,{resolveOwner:owner=>owner==="France"?"French Republic":owner});
 assert.equal(renamed.accounts[0].owner,"French Republic");
 assert.deepEqual(renamed.accounts[0].source,ledger.accounts[0].source);
 assert.equal(renamed.accounts[0].openingAssessment.acceptedOwner,"France");
 assert.throws(()=>assertFreshScenarioTreasurySeed({nationalTreasury:ledger},game.gameDate),/Treasury:.*opening assessment/i);
});

test("an explicitly malformed treasury field is not an unassessed opening",()=>{
 const world={...fixture(),nationalTreasury:undefined};
 assert.throws(()=>preview(world),/Treasury:/);
});
