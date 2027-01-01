/*! Open Historia — retooling existing districts. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { renamedGovernment } from "./modernDayNames.js";
import { allFactoryAreas, availableSlots, factoryAreas, occupiedSlots, plantKinds } from "./factoryAtlas.js";
import { factoryRegions } from "./factoryRegions.js";
import { plantGain, refitsLeft, upgrades, upgradeRate } from "./factoryUpgrades.js";
import { constructionAt, factoryReport, productionOrder } from "./industryOrders.js";
import { capacityOf, factoryDay, plantWork, priceOf } from "./factoryLine.js";
import { industryDesk, forecastProduction, industryInputs } from "./industryForecast.js";
import { previewStaffing } from "./factoryEmployment.js";
import { productionCalendar, industryProduct } from "./industryProduct.js";
import { emptyDemand, postedIndustry, productionBill } from "./industry.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { nameKey } from "./forces/parties.js";
import { deliverStores, openFactories, productionResult } from "./forces/production.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const home = "Portugal", payer = "Spain";
const game = { ...read("game"), country:home };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed,seed,null,game,"default"));
const day = n => addGameDays(game.gameDate,n);
const access = { enabled:true, air:true, port:true, navy:true, hostPorts:[home] };
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
const region = kind => factoryAreas(home).find(row => row[kind] > 0);
const at = (world, id) => factoryRegions(world).areas.get(id);
const desk = (world, owner = home, date = day(0)) => industryDesk(world,owner,date,access);
const order = (world, command, owner = home) => productionOrder(world,owner,day(0),command,access);
const ask = (row, kind, count = 1) => ({ op:"build", kind, count, region:row.id });
const tie = { id:"p1", puppet:home, overlord:payer, kind:"satellite", loyalty:65, secrecy:"open", knownTo:[],
  status:"active", startedDate:day(0) };
const linked = { ...origin, puppets:[tie] };
const t = s => s;

test("retooling reserves an existing line of the right kind, even when the district is full", () => {
  for (const kind of plantKinds) {
    const row = region(kind), job = upgrades[kind];
    const full = order(origin,ask(row,"civil",availableSlots(row))).world;
    const before = at(full,row.id);
    assert.equal(availableSlots(before),0);
    const command = constructionAt(before,job,{ control:true,port:true,fill:true }).order;
    assert.equal(command.count,row[kind]);
    const frozen = reload(full);
    const placed = order(full,command);
    assert.deepEqual(full,frozen);
    const after = at(placed.world,row.id);
    assert.equal(occupiedSlots(after),occupiedSlots(before));
    assert.equal(refitsLeft(after,kind),0);
    assert.equal(order(placed.world,command),null);
    assert.equal(order(origin, { ...command,region:undefined }), null);
    assert.equal(order(origin,ask(row,job,command.count + 1)),null);
    assert.equal(order(origin,command,payer),null);
    assert.equal(order(origin,ask(factoryAreas(home).find(x => !x[kind]),job)),null);
    const pause = { op:"pause", group:"civil", at:placed.index, line:true };
    const paused = order(reload(placed.world),pause).world;
    assert.equal(refitsLeft(at(paused,row.id),kind),0);
    const cleared = order(paused,{ ...pause,op:"cancel" }).world;
    assert.equal(refitsLeft(at(cleared,row.id),kind),row[kind]);
  }
});

test("finished upgrades raise output at unchanged staffing and cost actual labour, money and inputs", () => {
  for (const kind of plantKinds) {
    const row = region(kind), job = upgrades[kind];
    const draft = order(origin,ask(row,job));
    assert.equal(draft.cost,priceOf("civil",plantWork(job)));
    assert.equal(plantWork(job)/plantWork(kind),.4);
    const first = forecastProduction(desk(draft.world),1);
    assert.ok(first.total > 0n && first.total < draft.cost);
    const saved = reload(postedIndustry(draft.world,[first.site]));
    const work = at(saved,row.id);
    assert.equal(refitsLeft(work,kind),row[kind]-1);
    assert.equal(work.upgrades,undefined);
    const rest = forecastProduction(desk(saved,home,day(1)),120);
    const done = reload(postedIndustry(saved,[rest.site]));
    assert.equal(rest.total + first.total,BigInt(draft.cost));
    assert.equal(at(done,row.id).upgrades[kind],1);
    assert.equal(at(done,row.id)[kind],row[kind]);
    assert.equal(availableSlots(at(done,row.id)),availableSlots(row));
    assert.ok(rest.site.bills.every(b => b.used.energy > 0 && b.used.industry > 0 && b.used.metals > 0));
    const active = desk(done).site;
    assert.deepEqual(capacityOf(active),capacityOf(desk(origin).site));
    const before = modernDayFinanceView(origin,home,day(0));
    const after = modernDayFinanceView(done,home,day(121));
    assert.deepEqual(after.workforce.staffing,before.workforce.staffing);
    assert.equal(active.access.upgraded[kind],1);
    const a = industryProduct(origin,home), b = industryProduct(done,home);
    assert.ok(Math.abs((b.value-a.value)-a.expansion(row,job))<=1);
    assert.ok(Math.abs((b.area(at(done,row.id))-a.area(row))-a.expansion(row,job))<=1);
    assert.equal(b.modernisation,Math.round(plantGain(row,job)));
    const moved = renamedGovernment(done,home,"New operator");
    assert.equal(at(moved,row.id).upgrades[kind],1);
  }
});

test("equipment accelerates the intended shift only while the line can operate", () => {
  assert.equal(upgradeRate(4,1),1.05);
  assert.equal(upgradeRate(0,1),1);
  for (const kind of plantKinds) {
    const simulate = (fitted, workers = true) => {
      const site = desk(origin).site;
      site.state.pace = 50;
      if (fitted) site.access.upgraded = { [kind]:capacityOf(site)[kind] };
      if (!workers) site.labour = { ...site.labour, available:0 };
      site.state.builds = [ask(region("civil"),"civil")].map(job => ({ ...job,work:0 }));
      const wings = [{ days:100,work:0 }], ships = [{ days:100,work:0 }];
      const bill = factoryDay(site,emptyDemand(),wings,ships);
      return { civil:bill.work.civil, military:wings[0].work, docks:ships[0].work };
    };
    const regular = simulate(false), fitted = simulate(true);
    for (const key of plantKinds) {
      assert.ok(regular[key]>0);
      if (key === kind) assert.ok(fitted[key] > regular[key]);
      else assert.equal(regular[key],fitted[key]);
    }
    assert.ok(!simulate(true,false)[kind]);
  }
});

test("a sponsored upgrade uses the host's line once and pays from the sponsor only", () => {
  for (const kind of plantKinds) {
    const row = region(kind), job = upgrades[kind], command = ask(row,job,row[kind]);
    const draft = order(linked,command,payer);
    const blocked = { ...draft.world, puppets:[] };
    assert.equal(refitsLeft(at(blocked,row.id),kind),row[kind]);
    assert.equal(forecastProduction(desk(blocked,payer),2).total,0n);
    assert.equal(order(draft.world,command),null);
    const run = forecastProduction(desk(draft.world,payer),200);
    const end = reload(postedIndustry(draft.world,[run.site]));
    assert.equal(at(end,row.id).upgrades[kind],row[kind]);
    assert.equal(productionBill(end.modernDayTrade,payer,day(0),day(200)),BigInt(draft.cost));
    assert.equal(productionBill(end.modernDayTrade,home,day(0),day(200)),0n);
    assert.equal(industryProduct(end,payer).modernisation,0);
    assert.ok(industryProduct(end,home).modernisation>0);
    const report = factoryReport(end,{ ...game,country:payer },day(0),day(200),t,t,[{ id:row.id, name:"Coast" }]);
    assert.ok(report.description.includes("Coast"));
    const independent = { ...end, puppets:[] };
    assert.equal(at(independent,row.id).upgrades[kind],row[kind]);
    assert.equal(order(independent,command),null);
  }
});

const regions = [...allFactoryAreas()];
const atlas = { regions, indexOf:new Map(regions.map(({ id },i) => [id,i])) };
const pair = w => industryInputs(w,game,[payer],true,false).filter(site => [payer,home].includes(site.owner));
const ownerOf = i => regions[i].home;
function simulate(inputs, target, controllers) {
  const factories = openFactories(inputs,0);
  const index = atlas.indexOf.get(target);
  const records = [];
  let date = 0;
  for (const controller of controllers) {
    const divided = Array.isArray(controller);
    deliverStores({ factories, atlas, day:date++, dateOf:day, troops:[], callups:[], hangars:[], yards:[],
      relations:{ atWar:()=>true },
      holders:{ holder:i => i===index && !divided ? controller : ownerOf(i), sovereign:ownerOf },
      ground:{ regions:() => divided ? [index] : [], presentIn:() => controller } });
    records.push([home,payer].map(owner=>factories.get(nameKey(owner))?.access.upgraded?.civil ?? 0));
  }
  return { records, receipt:productionResult(factories,day(date)).production };
}

test("territorial control on the morning of each shift also governs refits", () => {
  const row = region("civil");
  const orderBook = order(linked,ask(row,upgrades.civil),payer).world;
  const inputs = pair(orderBook);
  const sponsor = inputs.find(i => i.owner === payer);
  sponsor.state.builds[0].work = plantWork(upgrades.civil) - 1;
  const interrupted = simulate(inputs,row.id,[payer]);
  assert.deepEqual(interrupted.records,[[0,0]]);
  const run = simulate(inputs,row.id,[payer,home,payer,[{ owner:home,share:.8 },{ owner:payer,share:.2 }],home]);
  const reversed = simulate([...inputs].reverse(),row.id,[payer,home]);
  assert.deepEqual(run.records[1],[1,0]);
  assert.deepEqual(reversed.records[1],[1,0]);
  const conquered = run.records[2][1];
  assert.ok(conquered>0 && conquered<1);
  assert.equal(run.records[2][0],0);
  assert.equal(run.records[3][0],.8);
  assert.ok(Math.abs(run.records[3][1]-.2*conquered)<1e-10);
  assert.deepEqual(run.records[4],[1,0]);
  const result = postedIndustry(orderBook,run.receipt);
  assert.equal(at(result,row.id).upgrades.civil,1);
  assert.equal(result.modernDayTrade.industry[payer].bills[0].date,day(2));
  assert.equal(result.modernDayTrade.industry[home].productionDates.at(-1)[2],Math.round(plantGain(row,upgrades.civil)));
  const again = simulate(pair(reload(result)),row.id,[home]);
  assert.deepEqual(again.records,[[1,0]]);
  assert.equal(sponsor.state.builds.length,1);
});

test("resuming a foreign mandate cannot fit a factory that has since been modernised", () => {
  const row = region("civil");
  const command = ask(row,upgrades.civil,row.civil);
  const suspended = { ...order(linked,command,payer).world, puppets:[] };
  const national = order(suspended,command).world;
  const finished = postedIndustry(national,[forecastProduction(desk(national),200).site]);
  const restored = { ...finished, puppets:[tie] };
  assert.equal(refitsLeft(at(restored,row.id),"civil"),0);
  const result = forecastProduction(desk(restored,payer),100);
  assert.equal(result.total,0n);
  assert.equal(result.site.state.builds.length,row.civil);
  assert.equal(result.first.building.lines[0].reason,"slots");
});

test("each of the 202 starting estates is affordable at its own scale and keeps the original price on transfer", () => {
  const regions = new Set([...allFactoryAreas()].map(row => row.home));
  assert.equal(regions.size,202);
  for (const country of regions) {
    const total = factoryAreas(country).reduce((amount,row) => {
      for (const kind of plantKinds) {
        const work = plantWork(upgrades[kind],row.id);
        assert.ok(work > 0 && work <= plantWork(upgrades[kind]));
        amount += row[kind] * priceOf("civil",work);
      }
      return amount;
    },0);
    assert.ok(total > 0 && total <= origin.countryStats[country].economy.gdp * 4,country);
  }
  const country = "Nauru";
  const single = factoryAreas(country).find(x => x.civil);
  const sector = ask(single,upgrades.civil);
  const command = order(origin,sector,country);
  assert.ok(command.cost < priceOf("civil",plantWork(upgrades.civil)) / 10);
  const forecast = forecastProduction(desk(command.world,country),91);
  assert.equal(forecast.total,BigInt(command.cost));
  assert.equal(forecast.lines[0].total,plantWork(upgrades.civil,single.id));
  const amended = structuredClone(origin);
  amended.countryStats[country].economy.gdp *= 5;
  assert.equal(order(amended,sector,country).cost,command.cost);
});

test("opening an unstaffed workshop cannot dilute operating upgrades or reduce national output", () => {
  const local = region("civil");
  const upgrade = order(origin,ask(local,upgrades.civil));
  const finished = postedIndustry(upgrade.world,[forecastProduction(desk(upgrade.world),100).site]);
  const short = reload(finished);
  short.countryStats[home].economy.unemployment = 46;
  const product = industryProduct(short,home);
  const added = factoryAreas(home).find(row => availableSlots(at(short,row.id)) > 0);
  assert.ok(product.idle > 0);
  assert.equal(product.expansion(added,"civil"),0);
  assert.equal(product.modernisation,Math.round(plantGain(local,upgrades.civil)));
  const areaSum = factoryAreas(home).reduce((sum,row) => sum + product.area(at(short,row.id)),0);
  assert.ok(Math.abs(areaSum-product.value) <= factoryAreas(home).length / 2);
  const draft = order(short,ask(added,"civil"));
  const closed = reload(postedIndustry(draft.world,[forecastProduction(desk(draft.world),365).site]));
  assert.equal(at(closed,added.id).civil,at(short,added.id).civil + 1);
  assert.equal(industryProduct(closed,home).value,product.value);
  const stopped = reload(closed);
  stopped.countryStats[home].economy.unemployment = 100;
  const shut = industryProduct(stopped,home);
  assert.equal(shut.modernisation,0);
  assert.equal(shut.value,0);
});

test("a dockyard refit needs shipyard workers to contribute to GDP, including inside a skip", () => {
  const local = region("docks");
  const ready = order(origin,ask(local,upgrades.docks)).world;
  const forecast = forecastProduction(desk(ready),140);
  const completed = reload(postedIndustry(ready,[forecast.site]));
  const short = reload(completed);
  short.countryStats[home].economy.unemployment = 70;
  const priority = { civil:10, military:10, docks:1 };
  const navy = previewStaffing(short,home,priority);
  const ledger = modernDayFinanceView(navy,home,day(140)).workforce.staffing;
  const active = desk(navy).site;
  const gain = plantGain(local,upgrades.docks);
  const effective = Math.min(1,ledger.lines.docks.ratio * capacityOf(active).docks);
  assert.ok(effective > 0 && effective < .5);
  const estimate = industryProduct(navy,home);
  assert.equal(estimate.modernisation,Math.round(gain * effective));
  const sum = factoryAreas(home).reduce((s,row) => s + estimate.area(at(navy,row.id)),0);
  assert.ok(Math.abs(sum - estimate.value) <= factoryAreas(home).length / 2);
  const earlier = previewStaffing(reload(ready),home,priority);
  earlier.countryStats[home].economy.unemployment = 70;
  const original = industryProduct(earlier,home);
  assert.equal(original.expansion(local,upgrades.docks),estimate.modernisation);
  const plan = productionCalendar(navy,earlier,game,day(0),day(140))(home,navy.countryStats[home]);
  const due = forecast.site.productionDates.at(-1)[0];
  const initial = plan.output(day(0),ledger.available);
  assert.equal(Math.round(plan.output(due,ledger.available)-initial),estimate.modernisation);
  assert.equal(Math.round(plan.output(day(140),ledger.available)-initial),estimate.modernisation);
  const staffed = previewStaffing(navy,home,{civil:1,military:1,docks:10});
  assert.equal(industryProduct(staffed,home).modernisation,Math.round(gain));
});

test("opening lines draw workers in proportion to the new jobs, not an entire starting district", () => {
  const town = factoryAreas(home).find(r=>r.id==="PRT.12_1");
  const short = reload(origin);
  short.countryStats[home].economy.unemployment = 50;
  const upgrades = Object.fromEntries(factoryAreas(home).filter(r=>r.civil).map(r=>[r.id,{civil:r.civil}]));
  short.modernDayTrade = { ...short.modernDayTrade, version:1, industry:{ [home]:{ upgrades } } };
  const base = industryProduct(short,home);
  const old = modernDayFinanceView(short,home,day(0)).workforce.staffing;
  assert.ok(old.vacant > 0);
  for (const kind of plantKinds) {
    for (const count of [1,availableSlots(town)]) {
      const offer = base.placement(town,kind,count);
      assert.ok(offer.jobs>0);
      assert.equal(offer.vacancies,offer.jobs);
      assert.ok(offer.transferred>0 && offer.transferred<=offer.jobs+1,JSON.stringify({kind,count,offer}));
      if (kind!=="civil") assert.ok(offer.change<0);
      const constructed = reload(short);
      Object.assign(constructed.modernDayTrade.industry[home],{[kind]:count,locations:{[town.id]:{[kind]:count}}});
      const staffing = modernDayFinanceView(constructed,home,day(0)).workforce.staffing;
      const after = industryProduct(constructed,home);
      assert.equal(staffing.required-old.required,offer.jobs);
      assert.ok(Math.abs((after.value-base.value)-offer.change)<=1);
      assert.deepEqual(factoryDay(desk(constructed).site,emptyDemand(),[],[]).staffing,staffing);
      assert.equal(staffing.filled,old.filled);
    }
  }
  const priority = {civil:10,military:5,docks:2};
  assert.equal(base.upgradedValue(priority),industryProduct(previewStaffing(short,home,priority),home).modernisation);
});
