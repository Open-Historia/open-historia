/*! Open Historia — current orders under today's factory conditions. AGPL-3.0-or-later. */
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { FULL_STRENGTH } from "./forces/constants.js";
import { formationRecord, reportedStrength } from "./forces/state.js";
import { nameKey } from "./forces/parties.js";
import { troopTypesOf } from "./forces/troopTypes.js";
import { militaryLookup } from "./militaryStats.js";
import { mixOf, readMilitary } from "./fronts/military.js";
import { armsOf } from "./unitTypeSets.js";
import { eraSettingOf, warSettingsOf } from "./warSettings.js";
import { eraOf } from "./unitMotion.js";
import { nextQuarter } from "./operatingBudget.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { settleWarResponses } from "./warReactions.js";
import { intervalWorld } from "./supplyCalendar.js";
import { inputMarkets, tradeMarkets } from "./modernDayTrade.js";
import { factoryRegions } from "./factoryRegions.js";
import { planMarkets } from "./factoryMarkets.js";
import { constructionLines } from "./construction.js";
import { upgradeKind } from "./factoryUpgrades.js";
import { factoryDay, lots, openShift, plantWork, priceOf, productionTargets, unitWork, workDone } from "./factoryLine.js";
import { copySite, callupNeeds, demandFor, emptyDemand, industrialCampaign, openPlants, pendingForces, postedIndustry, productionSite, recordOutput, startWork } from "./industry.js";

// One snapshot per opening market, shared by every theatre. A run never
// receives a live treasury or a reference to the save's stores.
export function industryInputs(world, game, players, air, navies, period = null) {
  if (players?.length > 1 || !industrialCampaign(world, game)) return null;
  const ledger = world.nationalTreasury?.accounts;
  const accounts = new Map(Array.isArray(ledger) ? ledger.map(row => [row.owner, row]) : []);
  const sites = [];
  const from = period?.fromDate ?? game?.gameDate;
  const until = period?.toDate || (period?.requestedDays ? addGameDays(from, period.requestedDays) : null);
  const closing = Array.isArray(period?.warsAfter) ? { wars: period.warsAfter } : world;
  // A dated declaration can interrupt production halfway through a
  // skip. Compute one schedule for the entire workforce, using the same
  // public evidence as the end-of-turn settlement. Never publish or
  // persist a rehearsal. Daily play already has today's decisions.
  const projected = until && diffGameDays(from, until) > 1;
  let responseDays;
  if (projected && (closing !== world || world.modernDayTrade?.responses?.length)) {
    const end = closing === world ? world : { ...world, wars: closing.wars };
    const plan = settleWarResponses(world, end, game, from, until, period.events, identity, identity);
    if (plan.timeline.length) responseDays = plan.timeline;
  }
  const opening = closing !== world && projected ? intervalWorld(world, closing, from, responseDays) : world;
  for (const [owner, market] of tradeMarkets(opening)) {
    const site = productionSite(opening, owner, market, { air, port: navies, account: accounts.get(owner) });
    if (site) sites.push(site);
  }
  // A theatre may lack the founder of a plant it now operates. Share a
  // single sparse register, never a copy of the map per country.
  const book = sites.length && factoryRegions(opening);
  if (book) {
    const locations = [...book.states].flatMap(([owner, state]) => state.locations ? [[nameKey(owner), state.locations]] : []);
    const upgrades = [...book.states].flatMap(([owner, state]) => state.upgrades ? [[nameKey(owner), state.upgrades]] : []);
    if (locations.length || upgrades.length || Object.keys(book.settled).length) {
      const territory = { locations, upgrades, settled: book.settled };
      for (const site of sites) site.territory = territory;
    }
  }
  if (sites.length && projected) {
    const calendar = marketPlan(sites, opening, from, until, closing, game, responseDays);
    while (calendar.next) calendar.advance();
  }
  return sites.length ? sites : null;
}

const damaged = new WeakMap();

// Collection of outstanding requirements, in the same units as muster
// and replacements. The finance ranking often asks for all countries.
function repairsFor(forces, owner) {
  const formations = forces?.formations;
  if (!Array.isArray(formations) || !formations.length) return null;
  let needs = damaged.get(formations);
  if (!needs) {
    needs = new Map();
    for (const raw of formations) {
      const row = Array.isArray(raw) ? formationRecord(raw) : raw;
      if (!row || row.gone || !(row.strength > 0) || row.strength >= FULL_STRENGTH) continue;
      const key = nameKey(row.owner);
      if (!needs.has(key)) needs.set(key, emptyDemand());
      demandFor(needs.get(key), row.kind, 1 - reportedStrength(row.strength) / FULL_STRENGTH);
    }
    damaged.set(formations, needs);
  }
  return needs.get(nameKey(owner));
}

export function productionDemand(world, owner, date, batches) {
  const demand = { ...(repairsFor(world.forces, owner) ?? emptyDemand()) };
  if (batches.length) {
    const era = eraOf(date, eraSettingOf(world));
    const mix = warSettingsOf(world).mechanics.military ? mixOf(readMilitary(militaryLookup(world)(owner))) : null;
    const types = troopTypesOf(armsOf(world, { era, date }).unitTypes);
    for (const batch of batches) callupNeeds(demand, batch, era, mix, types);
  }
  return demand;
}

function hasOrders(world, owner, pending = pendingForces(world.forces, owner)) {
  const contract = world.modernDayTrade?.industry?.[owner];
  return contract?.builds?.length || contract?.spareGear || contract?.spareVehicles ||
    pending.air.length || pending.sea.length || pending.land.length || repairsFor(world.forces, owner);
}

export function industryDesk(world, owner, date, options = {}) {
  const contract = world.modernDayTrade?.industry?.[owner];
  const pending = pendingForces(world.forces, owner);
  if (options.activeOnly && !hasOrders(world, owner, pending)) return null;
  const site = productionSite(world, owner, options.market ?? inputMarkets(world, [owner]).get(owner),
    { port: options.port ?? contract?.port ?? true, navy: options.navy ?? options.port ?? true, hostPorts: options.hostPorts,
      air: options.air ?? (contract?.air !== false),
      account: world.nationalTreasury?.accounts?.find(row => row.owner === owner) });
  if (!site || !isCanonicalGameDate(date)) return null;
  const copy = row => {
    const project = { ...row };
    startWork(project, date);
    return project;
  };
  // A standalone preview already passed the Modern Day site checks.
  // Keep the district ledger active at quarter boundaries just as the
  // worker does, even when the caller supplied only the local desk.
  const game = options.game ?? { country: owner, gameDate: date, startDate: "2016-01-01" };
  return { site, date, schedule: (target, days) => marketPlan([target], world, date, addGameDays(date, days), options.closing, game, options.responseDays),
    demand: productionDemand(world, owner, date, pending.land),
    wings: pending.air.map(copy), ships: pending.sea.map(copy), batches: pending.land };
}

export const forecastLimit = desk => desk.site.state.builds.length ? 3650 : 1095;

// Tooltips show the queue at current supply, tax and production rates.
// Simulating a decade of other countries' budgets on each click would
// block the map. All actual bills and skips still use the full calendar.
export const estimateProduction = (desk, days) => shifts(desk, days, true);

// Ignore new orders, further casualties and changes of trade access. An
// issue to the army reduces inventory and outstanding needs equally. Its
// training date is therefore irrelevant to this estimate of factory time.
export const forecastProduction = (desk, days = 30) => shifts(desk, days, false);

// Use the very same work paid for by the monthly budget. A half-built
// ship has a cost but cannot count as a new ship. Inventory changes use
// the same lot sizes as the equipment register.
function deliveries(desk, site, tasks) {
  const plan = {};
  const add = (kind, key, work, delivered) => {
    const row = plan[kind] ??= { costMinor:0, delivered:0 };
    row.costMinor += priceOf(key, work);
    row.delivered += delivered;
  };
  const builds = desk.site.state.builds.length;
  for (const [i, task] of tasks.entries()) {
    if (task.initial >= task.total) continue;
    const { row, initial, total } = task;
    const group = i < builds ? "civil" : i < builds + desk.wings.length ? "air" : "sea";
    const kind = group === "civil" ? (upgradeKind(row.kind) ? "upgrades" : row.kind) : group;
    add(kind, group, row.work - initial, row.work >= total ? 1 : 0);
  }
  const requested = productionTargets(desk.site.state, desk.demand);
  for (const kind of Object.keys(lots)) {
    if (!requested[kind]) continue;
    const opening = desk.site.state[kind];
    const closing = site.state[kind];
    // Partial lots remain in stores. Count only crossings of a whole
    // unit, including a lot started and partly paid for last month.
    add(kind, kind, closing - opening, Math.floor(closing / lots[kind]) - Math.floor(opening / lots[kind]));
  }
  return Object.keys(plan).length ? plan : undefined;
}

function shifts(desk, days, estimate, monthly = false) {
  if (!desk) return null;
  const { date, demand } = desk;
  const site = copySite(desk.site);
  const calendar = !estimate && site.state.pace && days > 1 ? desk.schedule?.(site, days) : null;
  const wings = desk.wings.map(row => ({ ...row })), ships = desk.ships.map(row => ({ ...row }));
  const queue = [...site.state.builds, ...wings, ...ships];
  const tasks = queue.map(row => ({ row, initial: row.work, total: row.unitType || row.days != null ? unitWork(row) : plantWork(row.kind, row.region) }));
  const lines = tasks.map(({ initial, total }) => ({ initial, total, next: initial, finish: initial >= total ? 0 : null }));
  const costs = new Map();
  let total = 0n, first, stocked = null;
  let equipped = site.state.gear >= demand.gear && site.state.vehicles >= demand.vehicles ? 0 : null;
  let lastCount, layout;
  for (let day = 1; day <= days; day++) {
    const today = addGameDays(date, day - 1);
    if (calendar?.next && calendar.next === today) calendar.advance();
    openShift(site, today);
    // Within a private copy only completion removes or reorders jobs.
    if (site.state.builds.length !== lastCount) {
      lastCount = site.state.builds.length;
      layout = constructionLines(site.state.builds);
    }
    const receipt = factoryDay(site, demand, wings, ships, layout);
    if (!first) first = receipt;
    const due = addGameDays(date, day);
    if (!due) break;
    if (!estimate) recordOutput(site, due, receipt);
    else openPlants(site, receipt);
    // Standalone projections don't own the receiving country's desk.
    // The full simulation delivers directly after all shifts instead.
    if (!estimate && receipt.recipients) {
      (site.handoffs ??= []).push(site.bills.at(-1));
      site.productionThrough = addGameDays(date, days) ?? due;
    }
    if (!estimate && receipt.cost) {
      costs.set(due, BigInt(receipt.cost));
      total += BigInt(receipt.cost);
    }
    for (const [i, task] of tasks.entries()) {
      if (day === 1) lines[i].next = task.row.work;
      if (lines[i].finish === null && task.row.work >= task.total) lines[i].finish = day;
    }
    const target = productionTargets(site.state, demand);
    if (equipped === null && site.state.gear >= demand.gear && site.state.vehicles >= demand.vehicles) equipped = day;
    if (!target.gear && !target.vehicles && stocked === null) stocked = day;
    const changesAhead = calendar?.next || (site.checkpoint ?? 0) < (site.changes?.length ?? 0);
    // Fiscal changes can ease shortages but cannot reopen a closed port,
    // undo an explicit pause or change an aircraft allocation.
    if (!receipt.cost && (!changesAhead || (site.speed && !receipt.limited.length && !receipt.delays &&
        !receipt.staffing?.vacant))) break;
    if (stocked != null && site.state.builds.every(row => row.paused) &&
      wings.every(row => row.paused || workDone(row)) && ships.every(row => row.paused || workDone(row))) break;
  }
  if (estimate) return { first, lines, equipped, stocked };
  return { first, total, lines, costs, equipped, stocked, site, wings, ships,
    ...(monthly && { plan:deliveries(desk,site,tasks) }) };
}

// All countries on a ranking share the same dated market. Reading each
// account separately used to replay the other countries' work N times.
const quotes = new WeakMap();
export function factoryEstimate(world, country, from, days = 30) {
  const old = quotes.get(world);
  if (old?.from === from && old.days === days) return old.estimates.get(country);
  const until = addGameDays(from, days);
  if (!until || !hasOrders(world, country)) return;
  const markets = tradeMarkets(world);
  const desks = activeDesks(world, from, markets);
  const game = { country, gameDate: from, startDate: "2016-01-01" };
  const calendar = marketPlan(desks.map(desk => desk.site), world, from, until, undefined, game, undefined, markets);
  while (calendar.next) calendar.advance();
  const estimates = new Map();
  for (const desk of desks) {
    const { costs, plan } = shifts({ ...desk, schedule: null }, days, false, days === 30);
    estimates.set(desk.site.owner, { costs, plan });
  }
  quotes.set(world, { from, days, estimates });
  return estimates.get(country);
}

// Current shifts have already been posted by the military calculation
// when projects are funded. Between turns the same calendar estimates
// committed costs for project limits, contracts and debt repayment.
export function expenseCalendar(world, country, from, posted) {
  const actual = (posted ?? world).modernDayTrade?.industry?.[country]?.bills;
  if (actual?.length && compareGameDates(actual.at(-1).end, from) > 0) {
    let at = 0;
    return date => {
      while (at < actual.length && compareGameDates(date, actual[at].end) > 0) at++;
      const bill = actual[at];
      return bill && compareGameDates(date, bill.date) >= 0 ? BigInt(bill.cost) : 0n;
    };
  }
  // A settled interval without any recorded work is free. Do not start a
  // new factory forecast while paying its own projected obligations.
  if (posted) return () => 0n;
  const costs = factoryEstimate(world, country, from, 92)?.costs;
  return date => costs?.get(date) ?? 0n;
}

// Advance only as far as a queue actually runs. At a fiscal boundary
// project the shared economy once for all buyers of the same snapshot.
// Daily shifts and individual battles never run a fiscal projection.
function marketPlan(sites, world, from, until, closing, game, responseDays, markets) {
  if (!until) return null;
  let frame = world, cursor = from;
  const calendar = { next: null, advance() {
    frame = nextMarket(frame, cursor, calendar.next, closing, game, responseDays);
    cursor = calendar.next;
    plan();
  } };
  function plan() {
    const quarter = nextQuarter(cursor);
    calendar.next = quarter && compareGameDates(quarter, until) < 0 ? quarter : null;
    planMarkets(sites, frame, cursor, calendar.next ?? until, closing, cursor !== from, responseDays, industryDesk,
      cursor === from ? markets : undefined);
  }
  plan();
  return calendar;
}

const future = new WeakMap();
const identity = key => key;
function nextMarket(world, from, date, closing, game = {}, responseDays) {
  const prior = future.get(world);
  if (prior?.from === from && prior.closing === closing && prior.country === game.country && prior.responseDays === responseDays) return prior.next;

  // This forecast ends exactly on the review date, so no inner forecast
  // can cross a second review. Pay for the known jobs, carry their work
  // and consume the same materials the ordinary operating budget sees.
  const closed = intervalWorld(world, closing ?? world, date, responseDays);
  const end = projectIndustry(world, closed, from, date, { closing, responseDays });
  const { world: next } = settleSupplyPeriod({ world: end, before: world, game, fromDate: from, toDate: date, responseDays }, identity, identity);
  future.set(world, { from, closing, country: game.country, next, responseDays });
  return next;
}

function activeDesks(world, from, markets) {
  const desks = [];
  for (const [owner, market] of markets) {
    const desk = industryDesk(world, owner, from, { market, activeOnly: true });
    if (desk) desks.push(desk);
  }
  return desks;
}

// Project every buyer against the same market. A sponsored plant can
// change the host's employment even when it ordered nothing itself.
export function projectIndustry(world, closed, from, date, { markets = tradeMarkets(world), closing, responseDays } = {}) {
  const days = diffGameDays(from, date);
  const completed = [], progress = new Map(), desks = activeDesks(world, from, markets);
  // This interval ends on the review itself. Share one calendar for
  // every operator rather than repricing all buyers for each queue.
  planMarkets(desks.map(desk => desk.site), world, from, date, closing, false, responseDays, industryDesk, markets);
  for (const { site, demand, wings, ships } of desks) {
    const { owner } = site;
    const run = forecastProduction({ site, demand, wings, ships, date: from }, days);
    completed.push(run.site);
    if (!run.ships.length && !run.wings.length) continue;
    const pending = pendingForces(world.forces, owner);
    pending.sea.forEach((row, i) => progress.set(row, run.ships[i]));
    pending.air.forEach((row, i) => progress.set(row, run.wings[i]));
  }
  let end = postedIndustry(closed, completed);
  if (progress.size) {
    const forces = { ...world.forces };
    for (const field of ["yards", "hangars"]) {
      if (forces[field]) forces[field] = forces[field].map(row => progress.get(row) ?? row);
    }
    end = { ...end, forces };
  }
  return end;
}
