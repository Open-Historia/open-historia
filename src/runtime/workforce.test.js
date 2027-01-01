/*! Open Historia — Modern Day employment continuity. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openingWorkforce } from "../../server/modernDayWorkforceData.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { renamedGovernment } from "./modernDayNames.js";
import { settleReserves, settleSupplyPeriod } from "./strategicReserves.js";
import { governmentFinanceAdvisorContext } from "./governmentFinanceView.js";
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
import { priceTrade, previewSanctions, tradeMarkets } from "./modernDayTrade.js";
import { advanceModernDayFinance, modernDayFinanceView } from "./modernDayFinance.js";
import { supplyDecision } from "./supplyDecisions.js";
import { economyStamp, policyFor, previewEconomySettings } from "./budgetPolicy.js";
import { budgetOutlook } from "./budgetOutlook.js";
import { bankFor, previewBank } from "./monetaryPolicy.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { projectLimit } from "./projectAllowance.js";
import { defenceIndex } from "./defenceBudget.js";
import { hiringFor, jobChange, jobSectors, labourPool, employment, previewHiring } from "./workforce.js";

const owner = "Portugal", start = "2016-01-01", end = "2016-04-01", finalDay = "2016-03-31";
const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), gameDate: start, country: owner };
const seeded = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seeded, seeded, null, game, "default"));
const initial = {
  builtInMap: origin.builtInMap, countryStats: { [owner]: {
    economy: { gdp:240e9, gdpGrowth:2, inflation:2, unemployment:5, publicDebt:0, budgetBalance:3 },
    stability:65, population:{ total:10e6 },
  } },
};
const view = (world, date = start) => modernDayFinanceView(world, owner, date);
const post = (world, fromDate = start, toDate = end) => advanceModernDayFinance({ world, game, fromDate, toDate });
const after = w => view(w, end).workforce.current;
const market = w => w.modernDayFinance.byPolity[owner].market;
const reload = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const accounts = jobs => {
  assert.equal(jobs.working, jobs.farm + jobs.industry + jobs.services);
  assert.equal(jobs.people, jobs.working + jobs.seeking + jobs.serving + jobs.unavailable);
  assert.ok([jobs.people,jobs.working,jobs.seeking,jobs.serving,jobs.unavailable,jobs.farm,jobs.industry,jobs.services]
    .every(value => Number.isSafeInteger(value) && value >= 0));
};

test("all starting countries balance workers exactly and distinguish missing observations", () => {
  assert.deepEqual(Object.keys(openingWorkforce).sort(), Object.keys(openingFigures).sort());
  assert.equal(Object.values(openingWorkforce).filter(row => row.estimated).length, 23);
  assert.equal(openingWorkforce.Germany.people, 43118037);
  const index = defenceIndex(origin);
  for (const [country, data] of Object.entries(openingWorkforce)) {
    assert.equal(data.farm + data.industry + data.services, 100000);
    const jobs = modernDayFinanceView(origin, country, start, index).workforce;
    assert.equal(jobs.current.people, data.people, country);
    assert.equal(jobs.current.estimated, Boolean(data.estimated));
    assert.equal(jobs.current.industrialOutput, 1);
    accounts(jobs.current);
    accounts(jobs.projection);
  }
  assert.equal(modernDayFinanceView({ ...origin, startingStatBaselines: {} }, owner, start), null);
});

test("serving troops and service losses leave civilian jobs only once, a queued call-up still works", () => {
  const full = { ...initial, forces: { formations: Array.from({length:50}, () => ({ owner, strength:100 })) } };
  const raised = view(full);
  const waiting = view({ ...initial, forces:{ callups:[{ owner, want:50, raised:0 }] } });
  assert.equal(raised.workforce.current.serving, 500000);
  assert.equal(raised.workforce.current.working, waiting.workforce.current.working - 500000);
  assert.deepEqual(waiting.workforce, view(initial).workforce);
  assert.ok(raised.workforce.projection.industrialOutput < waiting.workforce.projection.industrialOutput);
  assert.ok(raised.market.nextCapacity < waiting.market.nextCapacity);
  const weakened = { ...full, forces:{ formations:full.forces.formations.slice(10) }, serviceRoll:[{ owner, lost:100000 }] };
  const affected = view(weakened).workforce.current;
  accounts(affected);
  assert.equal(affected.serving, 400000);
  assert.equal(affected.unavailable, 100000);
  assert.equal(affected.working + affected.seeking, raised.workforce.current.working + raised.workforce.current.seeking);
  assert.ok(after(post(weakened)).industrialOutput < 1);
  assert.equal(view(initial).workforce.current.serving, 0);
});

test("an employment priority moves workers between real outputs and the tax and project ledgers", () => {
  const regular = post(initial), standard = after(regular);
  for (const k of jobSectors) {
    const next = previewHiring(initial, owner, k);
    const later = post(next);
    const forecast = view(next);
    const lines = after(later);
    assert.deepEqual(forecast.workforce.projection, lines, k);
    assert.equal(forecast.workforce.current.working, view(initial).workforce.current.working);
    assert.equal(lines.working, standard.working);
    accounts(lines);
    assert.ok(lines[k] > standard[k], k);
    for (const other of jobSectors.filter(x => x !== k)) assert.ok(lines[other] < standard[other], other);
    const delivered = tradeMarkets(later).get(owner).rows;
    const baseline = tradeMarkets(regular).get(owner).rows;
    for (const [sector, factor] of Object.entries({ food:"foodOutput", industry:"industrialOutput", metals:"extraction", energy:"extraction" })) {
      // Measure potential output separately from mills idled for lack of
      // fuel and metal in this one-country market.
      assert.ok(Math.abs(delivered[sector].capacity - baseline[sector].capacity * lines[factor]) < 1e-6);
      if (sector === "industry") {
        const operating = 1 - (.35 * delivered.energy.shortage + .20 * delivered.metals.shortage) / 100;
        assert.ok(Math.abs(delivered.industry.domestic - delivered.industry.capacity * operating) < 1e-6);
      } else assert.equal(delivered[sector].capacity, delivered[sector].domestic);
    }
    assert.equal(view(later, end).market.monthlyImpactMinor, forecast.market.nextImpactMinor);
    assert.equal(forecast.market.nextCapacity > 1, k === "industry");
    assert.equal(lines.foodOutput > 1, k === "farm");
    assert.equal(lines.industrialOutput > 1, k === "industry");
    assert.equal(Number(view(later,end).allocation.income.sales) > Number(view(regular,end).allocation.income.sales), k === "services");
  }
});

test("continuous entries, a single quarter and saved partial quarters conserve the same labour allocation", () => {
  const industrial = previewHiring(initial, owner, "industry");
  const whole = post(industrial);
  let live = industrial, from = start;
  while (from < end) {
    const until = addGameDays(from,1);
    live = post(live,from,until);
    if (from === "2016-02-29") live = reload(live);
    from = until;
  }
  assert.deepEqual(market(live), market(whole));
  assert.deepEqual(after(live), after(whole));
  const split = post(initial,start,finalDay);
  const last = previewHiring(reload(split),owner,"industry");
  const one = post(last,finalDay,end);
  assert.ok(jobChange(market(one),"industry") > 0);
  assert.ok(jobChange(market(one),"industry") < jobChange(market(whole),"industry") * .02);
  assert.deepEqual(view(last,finalDay).workforce.projection, after(one));
  assert.deepEqual(post(one), one);
  const reversal = previewHiring(reload(whole), owner, "balanced");
  assert.ok(view(reversal,end).workforce.projection.industry < after(whole).industry);
  assert.equal(hiringFor(renamedGovernment(whole,owner,"West"),"West"),"industry");
});

test("only a reviewed domestic budget can change hiring and the decision remains private", () => {
  const budget = policyFor(origin,owner), bank = bankFor(origin,owner), limit = projectLimit(origin,owner);
  const sector = { budget, bank, limit, hiring:"farm" };
  const stamp = economyStamp(origin,owner,start,budget,bank,view(origin),limit,"farm");
  const request = { type:"economy", actor:owner, target:owner, revision:0, sector, review:stamp };
  const apply = (world, values = request) => supplyDecision({ world, game, events:[] }, values, "default", k=>k, k=>k);
  const posted = apply(origin);
  assert.equal(hiringFor(posted.world,owner),"farm");
  assert.equal(hiringFor(origin,owner),"balanced");
  assert.deepEqual(posted.event.audience,[owner]);
  assert.match(posted.event.description,/Agriculture/);
  assert.equal(posted.world.countryStats,origin.countryStats);
  assert.equal(posted.world.nationalTreasury,origin.nationalTreasury);
  assert.equal(apply(posted.world),null);
  for (const hiring of ["industry", [], 1, "toString", "north", null]) {
    assert.equal(apply(origin,{ ...request, sector:{...sector,hiring} }),null);
  }
  assert.equal(apply(origin,{ ...request, target:"Spain" }),null);
  assert.equal(apply(origin,{ ...request, sector:{ ...sector, extra:true } }),null);
  assert.equal(previewEconomySettings(origin,owner,budget,bank,limit,"foreign"),null);
  assert.equal(apply(previewHiring(origin,owner,"services")),null);
});

test("scarce labour and tiny states never produce negative headcounts or double book a job", () => {
  for (const people of [1, 200, 2000000000]) {
    for (const rate of [100, 0, 41.5]) {
      const pool = labourPool(initial,owner,{ population:{ total:people } },{ personnel:people/3, unavailable:people/2 });
      accounts(employment(pool,{unemployment:rate},{shifts:{farm:300000,industry:-4000}}));
    }
  }
});

test("food surpluses begin after the labour review in a long skip, with no second settlement", () => {
  const close = "2016-04-15";
  const opening = previewHiring({ ...initial, countryStats:{ [owner]:{
    ...initial.countryStats[owner], indices:{foodAutonomy:100,energyAutonomy:100},
  } } },owner,"farm");
  const period = (world,fromDate,toDate) => settleSupplyPeriod({
    world,before:world,fromDate,toDate,game:{ ...game,gameDate:toDate },
  }, x=>x,x=>x).world;
  const stock = w => w.modernDayTrade?.reserves?.[owner]?.units?.food || 0;
  const reviewed = period(opening,start,end);
  assert.equal(stock(reviewed),0);
  const production = tradeMarkets(reviewed).get(owner).rows.food.domestic;
  assert.ok(production>100);
  const one = period(opening,start,close);
  const two = period(reload(reviewed),end,close);
  assert.equal(stock(one),14*Math.floor((production-100)*1e4+1e-8));
  assert.equal(stock(two),stock(one));
  assert.equal(stock(period(one,start,close)),stock(one));
  assert.deepEqual(one.nationalTreasury,two.nationalTreasury);
  assert.deepEqual(one.countryStats,priceTrade(one).countryStats);
  assert.deepEqual(market(one),market(two));
});

test("the advisor distinguishes posted cash from forecasts, shows the active hiring policy and keeps accounts private", () => {
  const current = { ...game, gameDate:"2016-01-02", economicDisplayCurrency:"EUR" };
  const world = post(previewHiring(origin,owner,"industry"),start,current.gameDate);
  const before = structuredClone(world);
  const text = governmentFinanceAdvisorContext(world,current);
  const payload = JSON.parse(text.split("\n").at(-1));
  const book = view(world,current.gameDate);
  const money = n => formatEconomicDisplayMinor(n,"EUR");
  assert.equal(payload.displayed.revenuePer30Days,money(book.revenueMinor));
  assert.equal(payload.displayed.totalSpendingPer30Days,money(book.expenditureMinor));
  assert.equal(payload.lastPosting.netBeforeFinancing,money(book.posting.balanceMinor));
  assert.equal(payload.lastPosting.changeInCash,money(book.posting.cashChangeMinor));
  assert.equal(payload.forecastNextDay.borrowing,money(book.dailyBorrowingMinor));
  assert.equal(payload.forecastNextDay.changeInCash,money(book.dailyCashChangeMinor));
  assert.equal(payload.forecastNextDay.date,"2016-01-03");
  const tomorrow = post(world,current.gameDate,payload.forecastNextDay.date);
  assert.equal(payload.forecastNextDay.closingCash,money(view(tomorrow,payload.forecastNextDay.date).cashMinor));
  assert.equal(payload.displayed.balancePercentOfRevenue,Number(book.forecastBalancePercent.toFixed(3)));
  const concise = currency => JSON.parse(governmentFinanceAdvisorContext(world,{ ...current,
    economicDisplayCurrency:currency },{ compactAmounts:true }).split("\n").at(-1));
  assert.match(concise("EUR").displayed.publicDebt,/ billion EUR$/);
  const usd = concise("USD");
  assert.match(usd.displayed.publicDebt,/ billion USD$/);
  assert.match(usd.displayed.balancePer30Days,/^-\d+([.]\d+)? (million|billion) USD$/);
  assert.equal(usd.forecastNextDay.closingCash,"$0.00");
  assert.equal(usd.forecastNextDay.changeInCash,"$0.00");
  assert.equal(usd.displayed.balancePercentOfRevenue,payload.displayed.balancePercentOfRevenue);
  assert.equal(payload.workforce.industry,book.workforce.current.industry);
  assert.equal(payload.workforce.hiring,"Industry");
  assert.ok(!text.includes("France"));
  for (const options of [{ target:"Spain" }, { unseen:true }, { shared:true }]) {
    assert.equal(governmentFinanceAdvisorContext(world,current,options),"");
  }
  assert.deepEqual(world,before);
});

test("a blockade lasting two quarters affects hiring, the treasury and inflation on the first uncovered day", () => {
  const opening = reload(priceTrade(previewHiring({ ...initial, blockades:[{ country:owner, pressure:1 }],
    modernDayTrade: { version:1, reserves:{[owner]:{ date:start,
      units:{ energy:7000000, metals:7000000, food:7000000, industry:7000000 } }} },
  },owner,"industry")));
  const at = n => addGameDays(start,n);
  const t = x => x;
  const before = structuredClone(opening);
  const outlook = budgetOutlook(opening, owner, start, view(opening));
  assert.deepEqual(opening, before);
  assert.equal(outlook.supplies.current.coverage, 1);
  assert.ok(outlook.supplies.projection.coverage < 1);
  assert.ok(outlook.supplies.runsOut);
  const skip = settleSupplyPeriod({ world:opening, before:opening, fromDate:start, toDate:at(182), game },t,t);
  let clock = opening;
  const events = [];
  for (let day = 1; day <= 182; day++) {
    const next = advanceModernDayFinance({ world:clock, before:clock, fromDate:at(day-1), toDate:at(day), game });
    const stock = settleReserves(next,clock,at(day-1),at(day),game,t,t);
    events.push(...stock.reports);
    clock = priceTrade(stock.world);
    if (day === 30) clock = reload(clock);
    if (at(day) === outlook.nextReviewDate) {
      const realized = view(clock, at(day));
      assert.equal(outlook.supplies.runsOut, events[0].date);
      assert.equal(outlook.supplies.projection.coverage, (100-tradeMarkets(clock).get(owner).shortage)/100);
      assert.deepEqual(outlook.workforce.projection, realized.workforce.current);
      assert.deepEqual(outlook.market.projection, realized.market.current);
      assert.deepEqual(outlook.market.projectedCycle, realized.market.cycle);
      assert.equal(outlook.market.nextImpactMinor, realized.market.monthlyImpactMinor);
      assert.equal(outlook.bank.projection.inflation, clock.countryStats[owner].economy.inflation);
    }
  }
  assert.ok(events.length >= 3);
  assert.deepEqual(skip.reports,events);
  assert.deepEqual(skip.world.nationalTreasury,clock.nationalTreasury);
  assert.deepEqual(skip.world.modernDayTrade,clock.modernDayTrade);
  assert.deepEqual(skip.world.countryStats,clock.countryStats);
  assert.deepEqual(market(skip.world),market(clock));
});

test("under sanctions the advisor and the Workforce forecast share delivery rates, readiness and actual stock dates", () => {
  const active = { ...game, gameDate:"2016-01-02" };
  const date = active.gameDate;
  const economy = post(previewHiring(origin,owner,"industry"),start,date);
  const controlled = previewSanctions(economy,"United States",owner,"energy",date).world;
  const world = priceTrade({ ...controlled, blockades:[{ country:owner,pressure:.65 }], modernDayTrade:{
    ...controlled.modernDayTrade, reserves:{[owner]:{ date, units:{ energy:3800000,metals:7700000,food:7200000,industry:1100000 } }},
  } });
  const read = w => JSON.parse(governmentFinanceAdvisorContext(w,active).split("\n").at(-1));
  const { quarterlyForecast:q, supplyToday } = read(world);
  const preview = budgetOutlook(world,owner,date,view(world,date));
  const next = preview.supplies.projection;
  assert.equal(q.firstReserveExhaustion.date,preview.supplies.runsOut);
  assert.deepEqual(q.firstReserveExhaustion.goods,["Energy"]);
  assert.equal(q.readinessPercent,Number((next.readiness*100).toFixed(3)));
  assert.equal(q.competitivenessPercent,Number((next.competitiveness*100).toFixed(3)));
  assert.equal(q.demandCoveredPercent + q.unmetDemandPercent,100);
  assert.ok(q.unmetDemandPercent > supplyToday.unmetDemandPercent);
  assert.ok(q.readinessPercent < supplyToday.readinessPercent);
  // A recession can outweigh even a successful hiring policy.
  const neutral = read(previewHiring(world,owner,"balanced"));
  assert.ok(q.productivityIndexBase100.industry > neutral.quarterlyForecast.productivityIndexBase100.industry);
  assert.equal(q.productivityIndexBase100.industry,Number((preview.workforce.projection.industrialOutput * 100).toFixed(3)));
  assert.equal(q.economicCycle,"Deep recession");
  assert.ok(q.demandCoveredBySectorPercent.industry < 100);
  for (const [k,v] of Object.entries(next.bySector)) {
    assert.equal(q.demandCoveredBySectorPercent[k],Number((v*100).toFixed(3)));
  }
  const holding = structuredClone(world);
  holding.modernDayTrade.reserves[owner].hold = true;
  const held = read(priceTrade(holding));
  assert.equal(held.quarterlyForecast.firstReserveExhaustion,undefined);
  assert.ok(held.supplyToday.unmetDemandPercent > supplyToday.unmetDemandPercent);
  assert.equal(governmentFinanceAdvisorContext(world,active,{ target:"Spain" }),"");
});

test("the clock projection includes daily inflation, jobs, the bank and a dated loss of reserves", () => {
  const beginning = "2016-03-16";
  const active = { ...game,gameDate:beginning };
  const initial = post(origin,start,beginning);
  const controlled = previewBank(initial,owner,{ rate:1.75,automatic:true });
  let world = priceTrade({ ...controlled, blockades:[{ country:owner,pressure:.8 }], modernDayTrade:{
    ...controlled.modernDayTrade, reserves:{[owner]:{ date:beginning,units:{ energy:1400000,metals:6000000,food:7200000 } }},
  } });
  const held = structuredClone(world);
  const book = view(world,beginning);
  const preview = budgetOutlook(world,owner,beginning,book,{ continuous:true });
  const skip = budgetOutlook(world,owner,beginning,book);
  const message = governmentFinanceAdvisorContext(world,active,{ continuous:true });
  const { quarterlyForecast:q } = JSON.parse(message.split("\n").at(-1));
  assert.deepEqual(world,held);
  assert.equal(q.policyRatePercent,preview.bank.automaticRate);
  assert.equal(q.inflationPercent,preview.bank.projection.inflation);
  assert.equal(q.seeking,preview.workforce.projection.seeking);
  const reports = [];
  for (let i=0; i<16; i++) {
    const from = addGameDays(beginning,i), to = addGameDays(from,1);
    const next = advanceDailyEconomy({ world,baseWorld:world,game:{ ...active,gameDate:from },
      scenarioId:"default",fromDate:from,toDate:to });
    const closing = settleReserves(next,world,from,to,active,x=>x,x=>x);
    reports.push(...closing.reports);
    world = priceTrade(closing.world);
  }
  const actual = view(world,end);
  assert.ok(reports.length);
  assert.equal(q.firstReserveExhaustion.date,reports[0].date);
  assert.equal(q.policyRatePercent,actual.bank.rate);
  assert.equal(actual.market.cycle.stage,preview.market.projectedCycle.stage);
  const { inflation, unemployment } = world.countryStats[owner].economy;
  assert.ok(Math.abs(inflation-q.inflationPercent)<.003);
  assert.ok(Math.abs(unemployment-q.unemploymentPercent)<.003);
  assert.ok(Math.abs(inflation-skip.bank.projection.inflation)>.1);
});
