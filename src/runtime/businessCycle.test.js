/*! Open Historia — quarterly economic cycles. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { businessPhases, cycleOf, phaseOf, accumulateCycle, quarterCycle, joinCycles, joinIndicators } from "./businessCycle.js";
import { taxBase, worksCapacity } from "./domesticMarket.js";
import { outputFactor } from "./workforce.js";
import { advanceModernDayFinance, modernDayFinanceView } from "./modernDayFinance.js";
import { normalizeWorldState } from "./gameState.js";
import { addGameMonths } from "./gameDates.js";

const owner = "Portugal", start = "2016-01-01", date = "2016-04-01", middle = "2016-07-01";
const levels = { demand:100, investment:100 };
const economy = { gdp:240e9, gdpGrowth:2, inflation:2, unemployment:5, publicDebt:0, budgetBalance:3 };
const origin = growth => ({
  builtInMap:"modern-day-world-2026-10-v1",
  countryStats:{ [owner]:{ economy:{ ...economy, gdpGrowth:growth },
    stability:65, population:{ total:10e6 } } },
});
const post = (world, fromDate = start, toDate = date) => advanceModernDayFinance({
  world, game:{ country:owner, gameDate:fromDate }, fromDate, toDate,
});
const market = world => world.modernDayFinance.byPolity[owner].market;
const view = (world, day = start) => modernDayFinanceView(world, owner, day);
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
const period = (gdpGrowth, { inflation = 2, unemployment = 5, previous, days = 91, ...changes } = {}) => ({
  days:days + (previous?.days ?? 0),
  cycle:accumulateCycle(previous, {
    sheet:{ economy:{ gdpGrowth, inflation, unemployment } }, pool:{}, forces:{}, review:date, ...changes,
  }, days),
});
const phase = (growth, options) => quarterCycle(null, period(growth, options), levels, date);

test("six phases separate recovery from price pressure and respond to trade and employment", () => {
  const values = [-6, -2, .5, 2, 6, 6].map((n, i) => phase(n, { inflation:i === 5 ? 7 : 2 }).stage);
  assert.deepEqual(values, Object.keys(businessPhases));
  assert.equal(phase(2, { inflation:12 }).stage, "steady");
  assert.equal(phase(2, { forces:{ atWar:true }, defaulted:true, trade:{ industrialLoss:1 } }).stage, "recession");
  const cycle = phase(.2);
  const next = unemployment => quarterCycle({ cycle }, period(1.7, { unemployment }), levels, middle);
  assert.equal(next(3).stage, "steady");
  assert.equal(next(7).stage, "flat");
  assert.equal(quarterCycle(null, period(1.5), { demand:80, investment:70 }, date).stage, "recession");
});

test("phase rates affect only the intended tax lines, construction, productivity and household indicators", () => {
  for (const [growth,expected] of [[-7,"slump"], [-2,"recession"], [2,"steady"], [6,"expansion"]]) {
    const world = origin(growth);
    const book = view(world);
    const next = post(world);
    const actual = market(next);
    const effect = businessPhases[expected];
    assert.equal(book.market.cycle,null);
    assert.deepEqual(book.market.projectedCycle,actual.cycle);
    assert.equal(actual.cycle.stage,expected);
    assert.equal(phaseOf(actual),effect);
    assert.equal(worksCapacity(actual),1 + effect.projects / 100);
    assert.equal(outputFactor(actual,"industry"),1 + effect.industry / 100);
    for (const key of ["food","metals","energy"]) assert.equal(outputFactor(actual,key),1);
    for (const key of ["business","sales"]) assert.equal(taxBase(actual,key),1 + effect.sales / 100);
    for (const key of ["income","payroll","customs"]) assert.equal(taxBase(actual,key),1);
    assert.equal(actual.effects.inflation,effect.prices);
    assert.equal(actual.effects.unemployment,effect.jobs);
    assert.equal(actual.effects.stability,effect.stability);
    const country = next.countryStats[owner];
    assert.equal(country.stability,65 + effect.stability);
    assert.equal(book.bank.projection.unemployment, country.economy.unemployment);
  }
});

test("a one-day shock, a partial quarter and a stale or damaged entry do not replace a quarter of evidence", () => {
  const p = period(-8, { days:90 });
  const result = quarterCycle(null,period(12,{ previous:p, days:1 }),levels,date);
  assert.equal(result.stage,"slump");
  assert.equal(result.growth,-7.78);
  assert.equal(phase(-12,{ days:1 }).stage,"steady");
  assert.equal(quarterCycle({ cycle:result }, period(12), levels, date),result);
  for (const x of [{ stage:"constructor" }, { score:NaN }, { date:"2027-02-29" }, { disruption:"0" }]) {
    const market = { cycle:{ ...result, ...x } };
    assert.equal(cycleOf(market),null);
    assert.equal(phaseOf(market),businessPhases.steady);
  }
  assert.equal(quarterCycle(null,{ cycle:{ days:0 } },levels,date),null);
  const corrupt = { ...p, cycle:{ ...p.cycle, days:150 } };
  assert.deepEqual(period(4,{ previous:corrupt, days:1 }).cycle,period(4,{ days:1 }).cycle);
});

test("each change is posted once and follows saves, long skips and the last eight reviews", () => {
  const quarter = post(origin(-7));
  const later = post(quarter,date,middle);
  assert.equal(market(later).cycle.stage,"slump");
  assert.equal(market(later).effects.stability, -3);
  assert.equal(later.countryStats[owner].stability,62);
  const end = addGameMonths(start,30);
  const skip = post(origin(-7),start,end);
  let live = origin(-7);
  for (let month = 0; month < 30; month++) {
    live = reload(post(live,addGameMonths(start,month),addGameMonths(start,month+1)));
  }
  const cycle = market(live).cycle;
  assert.deepEqual(cycle,market(skip).cycle);
  assert.equal(cycle.history.length,7);
  assert.deepEqual(cycle.history.map(([d]) => d),Array.from({ length:7 },(_,i)=>addGameMonths(start,9+i*3)));
  assert.equal(cycle.date,end);
  const next = view(live,end).market.projectedCycle;
  assert.equal(next.history.length,7);
  assert.equal(cycle.history.at(-1)[0],addGameMonths(start,27));
});

test("a union combines current trends by output and joblessness by workforce", () => {
  const large = period(6,{ unemployment:2 }), small = period(-2,{ unemployment:10 });
  const mix = (x,y) => (3*x+y)/4, workers = (x,y) => (x+y)/2;
  const combined = { cycle:joinIndicators(large,small,mix,workers) };
  const expected = quarterCycle(null,combined,levels,date);
  assert.equal(expected.growth,4);
  assert.equal(expected.unemployment,6);
  assert.deepEqual(joinCycles({ cycle:phase(6,{ unemployment:2 }) },
    { cycle:phase(-2,{ unemployment:10 }) },mix,workers),expected);
  assert.equal(joinIndicators(large,null,mix,workers),large.cycle);
});
