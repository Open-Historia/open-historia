/*! Open Historia — market policy and fiscal transmission. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { previewPolicy, policyFor, policyLines } from "./budgetPolicy.js";
import { marketKeys, advanceMarket, taxBase } from "./domesticMarket.js";
import { ownerMeans } from "./projectEngine.js";
import { advanceModernDayFinance, modernDayFinanceView, budgetBalanceFromRevenue } from "./modernDayFinance.js";
import { normalizeWorldState } from "./gameState.js";
import { addGameMonths } from "./gameDates.js";
import { previewBank } from "./monetaryPolicy.js";

const owner = "Portugal", start = "2016-01-01", end = "2016-04-01";
const game = {country:owner,gameDate:start};
const initial = {
  builtInMap:"modern-day-world-2026-10-v1",
  countryStats:{ [owner]:{
    economy:{ gdp:240e9, gdpGrowth:2, inflation:2, unemployment:5, publicDebt:0, budgetBalance:3 },
    stability:65, population:{total:10e6},
  } },
};
const sheet = w=>w.countryStats[owner];
const values = w=>w.modernDayFinance.byPolity[owner].market;
const policy = (w,change)=>previewPolicy(w,owner,{...policyFor(w,owner),...change});
const view = (w,date=start)=>modernDayFinanceView(w,owner,date);
const post = (world,fromDate=start,toDate=end)=>advanceModernDayFinance({world,game,fromDate,toDate});
const reload = w=>normalizeWorldState(JSON.parse(JSON.stringify(w)));

test("neutral conditions keep the original tax base, output and project capacity", () => {
  const prior = view(initial);
  const later = post(initial);
  for (const k of marketKeys) assert.equal(values(later).levels[k],100,k);
  assert.equal(view(later,end).revenueMinor,prior.revenueMinor);
  assert.equal(prior.market.monthlyImpactMinor,0);
  assert.equal(view(later,end).market.capacity,1);
  assert.deepEqual(initial.countryStats.Portugal.economy,{gdp:240e9,gdpGrowth:2,inflation:2,unemployment:5,publicDebt:0,budgetBalance:3});
});

test("each fiscal control moves the corresponding market and has a measurable in-game effect", () => {
  const normal = view(initial);
  const expected = {
    income:["demand",-1],sales:["demand",-1],business:["investment",-1],payroll:["labour",-1],
    customs:["investment",-1],health:["labour",1],schools:["technology",1],security:["collection",1],
    science:["technology",1],administration:["collection",1],works:["logistics",1],
    wages:["demand",1],defence:["technology",1],welfare:["demand",1],
  };
  assert.deepEqual(Object.keys(expected).sort(),Object.keys(policyLines).sort());
  for (const [k,[index,sign]] of Object.entries(expected)) {
    const next = policy(initial,{[k]:policyLines[k][2]});
    const forecast = view(next);
    const settled = post(next);
    const market = values(settled);
    assert.ok((market.levels[index]-normal.market.current[index])*sign>0,k);
    assert.deepEqual(market.levels,forecast.market.projection,k);
    assert.equal(view(settled,end).market.monthlyImpactMinor,forecast.market.nextImpactMinor,k);
    for (const field of ["inflation","gdpGrowth","unemployment"]) {
      assert.equal(sheet(settled).economy[field],forecast.bank.projection[field],k+" "+field);
    }
    assert.equal(sheet(settled).stability,forecast.market.stability,k);
    assert.notEqual(sheet(settled).economy.gdpGrowth,sheet(post(initial)).economy.gdpGrowth,k);
  }
  assert.ok(view(policy(initial,{wages:150})).bank.projection.unemployment>normal.bank.projection.unemployment);
  assert.ok(view(previewBank(initial,owner,{rate:18,automatic:false})).market.projection.investment < 100);
});

test("a one-day change earns one day of investment and quarterly inputs survive a save", () => {
  const works = {works:200}, date = "2016-03-31";
  const opening = policy(initial,works);
  const all = post(opening);
  const before = post(initial,start,date);
  const lastDay = policy(reload(before),works);
  const one = post(lastDay,date,end);
  assert.equal(values(lastDay).pending.days,90);
  assert.equal(values(one).pending,undefined);
  assert.ok(Math.abs((values(one).levels.logistics-100)*91 - (values(all).levels.logistics-100))<.0001);
  assert.deepEqual(values(one).levels,view(lastDay,date).market.projection);
  const parts = post(reload(post(opening,start,date)),date,end);
  assert.deepEqual(values(parts),values(all));
  assert.deepEqual(post(one),one);
  assert.ok(ownerMeans(all,owner).capacity>ownerMeans(one,owner).capacity);
});

test("the project and tax bases respond to shortages, mobilisation and changes in stability", () => {
  const war = {...initial,wars:[{id:"w",status:"active",sideA:[owner],sideB:["Spain"]}]};
  const trade = {...initial,modernDayTrade:{effects:{[owner]:{gdpGrowth:-7,customsLoss:.55}}}};
  const crisis = {...initial,countryStats:{[owner]:{...sheet(initial),stability:22}}};
  assert.ok(view(war).market.projection.logistics<100);
  assert.ok(view(trade).market.nextCapacity<1);
  assert.ok(view(crisis).market.projection.collection<100);
  const recovered = post(policy(initial,{payroll:140,works:160,science:160,sales:80}));
  const current = view(recovered,end);
  assert.notEqual(current.market.monthlyImpactMinor,0);
  const adjusted = structuredClone(recovered);
  sheet(adjusted).economy.budgetBalance=budgetBalanceFromRevenue(current,-5);
  assert.ok(Math.abs(view(adjusted,end).balancePercent+5)<.0001);
});

test("decades of extreme policy stay bounded and don't stack the same effect at every review", () => {
  const policy = Object.fromEntries(Object.entries(policyLines).map(([k,line])=>[k,line[2]]));
  let live = sheet(initial), state, date=start;
  for (let q=0;q<160;q++) {
    date = addGameMonths(date,3);
    const result = advanceMarket(state,{policy,sheet:live,forces:{atWar:true,personnel:5e6},
      rateChange:13,burden:80,defaulted:true,trade:{gdpGrowth:-12}},90,live.economy);
    state = result.market;
    live = {...live,economy:result.economy,stability:result.stability};
    assert.ok(marketKeys.every(k=>state.levels[k]>=60 && state.levels[k]<=140),date);
    for (const k of ["sales","income","customs","business"]) assert.ok(taxBase(state,k)>=.68 && taxBase(state,k)<=1.25);
    for (const [k,v] of Object.entries(state.effects)) {
      const field = x=>k==="stability" ? x.stability : x.economy[k];
      assert.ok(Math.abs(field(live)-field(sheet(initial))-v)<.00001,date+" "+k);
    }
  }
  assert.equal(Object.keys(state).length,2);
});
