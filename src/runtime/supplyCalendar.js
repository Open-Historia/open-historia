/*! Open Historia — dated changes to imports and local supplies. AGPL-3.0-or-later. */
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { productionSchedule, validSupplyProject } from "./constructionBilling.js";
import { emergencyControl, expireCrisisControls, rebuilding, sectors } from "./modernDayTrade.js";
import { plantKinds } from "./factoryAtlas.js";
import { LIVE_WAR_STATUSES } from "./warRecord.js";

// Preview capacity after existing orders. Actual deliveries depend on
// conditions when each of the projects finishes.
export function expandCapacity(ledger, country, key) {
  const damage = key === "industry" ? rebuilding(ledger, country) : 0;
  if (damage) {
    const reconstruction = { ...ledger.reconstruction };
    if (damage === 10) delete reconstruction[country];
    else reconstruction[country] = damage - 10;
    return { ...ledger, reconstruction };
  }
  const previous = ledger?.capacity?.[country];
  return { ...ledger, version: 1, capacity: { ...ledger?.capacity, [country]: {
    ...previous, [key]: Math.min(100, (Number(previous?.[key]) || 0) + 10),
  } } };
}

// The line is continuous, including over a long skip. Dates belong to the
// job, not to the day a report is opened. Billing uses the opening schedule.
export function finishSupplyProjects(world, date, game, t, nameOf) {
  const trade = world.modernDayTrade;
  const reports = [];
  if (!trade?.projects || !isCanonicalGameDate(date)) return { world, reports };
  const projects = { ...trade.projects }, completed = { ...trade.completed }, queues = { ...trade.queues };
  let ledger = trade;
  let changed = false;
  for (const [country, project] of Object.entries(projects)) {
    if (!validSupplyProject(project) || compareGameDates(project.due, date) > 0) continue;
    changed = true;
    const schedule = productionSchedule(world, country);
    delete projects[country];
    delete queues[country];
    if (!world.countryStats[country] || (world.polityOverrides?.[country]?.status ?? "active") !== "active") continue;
    const history = Array.isArray(completed[country]) ? [...completed[country]] : [];
    for (const row of schedule) {
      if (compareGameDates(row.due, date) > 0) {
        if (!projects[country]) projects[country] = row;
        else (queues[country] ??= []).push(row);
        continue;
      }
      const repair = row.key === "industry" && rebuilding(ledger, country) > 0;
      ledger = expandCapacity(ledger, country, row.key);
      history.push(repair ? { ...row, repair: true } : row);
      reports.push({ id: "supply-" + row.due + "-" + country, date: row.due, round: game.round, kind: "world", notable: true,
        title: nameOf(country) + " · " + t(repair ? "Industrial capacity restored" : "Domestic production expanded"), concerns: [country], playerRelated: game.country === country,
        description: t(sectors[row.key]) + " +10 " + t("percentage points") });
    }
    completed[country] = history.slice(-40);
  }
  if (!changed) return { world, reports };
  reports.sort((a, b) => compareGameDates(a.date, b.date));
  return { world: { ...world, modernDayTrade: { ...ledger, projects, completed, queues } }, reports };
}

// A skip can pass several completions or the start and end of an embargo
// caused by a war. Only dated changes are projected back into the interval.
export function checkpoints(opening, closing, from, date) {
  const days = new Set([date]);
  const include = d => {
    if (isCanonicalGameDate(d) && compareGameDates(d, from) > 0 && compareGameDates(d, date) < 0) days.add(d);
  };
  if (diffGameDays(from, date) > 1) {
    for (const country of Object.keys(opening.modernDayTrade?.projects ?? {})) {
      for (const row of productionSchedule(opening, country)) include(row.due);
    }
    for (const asset of openings(closing)) include(asset.date);
    const postings = closing.modernDayTrade?.investments?.postingDays;
    if (Array.isArray(postings)) for (const day of postings) include(day);
    for (const state of Object.values(closing.modernDayTrade?.industry ?? {})) {
      if (Array.isArray(state?.bills)) for (const bill of state.bills) if (bill?.completed?.length) include(bill.date);
    }
    for (const war of closing.wars ?? []) {
      include(war.startedDate);
      include(war.endedDate);
      include(war.lastUpdatedDate);
    }
  }
  for (const row of opening.modernDayTrade?.sanctions ?? []) {
    if (emergencyControl(row)) include(row.until);
  }
  for (const stock of Object.values(opening.modernDayTrade?.reserves ?? {})) include(stock?.date);
  return [...days].sort(compareGameDates);
}

function openings(world) {
  const values = world.modernDayTrade?.investments?.openings;
  return Array.isArray(values) ? values.filter(r => r?.host && isCanonicalGameDate(r.date) &&
    (r.kind === "civil" || (Object.hasOwn(sectors, r.kind) && r.points > 0 && r.points <= 20))) : [];
}

// A plant commissioned at the close of a shift joins the next market.
// Reconstruct the count as of this morning, even when a skip has already
// posted its final state. The original order and the actual bills stay put.
function commissioned(world, closing, due) {
  let industry, ventures;
  const assets = openings(closing);
  for (const asset of assets) {
    if (asset.kind === "civil" || !due(asset.date)) continue;
    const { host, kind } = asset;
    const future = assets.filter(r => r.kind === kind && r.host === host && !due(r.date))
      .reduce((n, r) => n + r.points, 0);
    const total = closing.modernDayTrade?.ventures?.[host]?.[kind];
    if (!Number.isFinite(total)) continue;
    ventures ??= { ...world.modernDayTrade?.ventures };
    ventures[host] = { ...ventures[host], [kind]: Math.max(0, total - future) };
  }
  for (const [country, state] of Object.entries(closing.modernDayTrade?.industry ?? {})) {
    const jobs = Array.isArray(state?.bills) ? state.bills.filter(b => Array.isArray(b?.completed) && b.completed.length) : [];
    for (const row of assets) {
      if (row.host === country && row.kind === "civil") jobs.push({ date: row.date, completed: ["civil"], builtAt: [row.region] });
    }
    if (!jobs.some(b => due(b.date))) continue;
    const view = { ...world.modernDayTrade?.industry?.[country], locations: { ...state.locations } };
    for (const key of plantKinds) view[key] = state[key] ?? 0;
    for (const bill of jobs) {
      if (due(bill.date)) continue;
      for (const [i, key] of bill.completed.entries()) {
        if (!plantKinds.includes(key)) continue;
        view[key] = Math.max(0, view[key] - 1);
        const id = bill.builtAt?.[i];
        const area = view.locations[id];
        if (area?.[key] > 0) view.locations[id] = { ...area, [key]: area[key] - 1 };
      }
    }
    industry ??= { ...world.modernDayTrade?.industry };
    industry[country] = view;
  }
  return industry || ventures ? { ...world, modernDayTrade: {
    ...world.modernDayTrade, ...(industry && { industry }), ...(ventures && { ventures }),
  } } : world;
}

export function intervalWorld(world, closing, cursor) {
  const due = d => isCanonicalGameDate(d) && compareGameDates(d, cursor) <= 0;
  const wars = new Map((world.wars ?? []).filter(war => war.id).map(war => [war.id, war]));
  for (const war of closing.wars ?? []) {
    if (!war.id) continue;
    const old = wars.get(war.id);
    const live = LIVE_WAR_STATUSES.has(war.status);
    if (!live && due(war.endedDate ?? war.lastUpdatedDate)) wars.delete(war.id);
    else if ((!old && due(war.startedDate)) || (old && due(war.lastUpdatedDate))) {
      wars.set(war.id, live ? war : { ...war, status: "active" });
    }
  }
  const elapsed = finishSupplyProjects(world, cursor, {}, k => k, k => k);
  const current = { ...elapsed.world, wars: [...wars.values(), ...(world.wars ?? []).filter(w => !w.id)] };
  return expireCrisisControls(commissioned(current, closing, due), cursor).world;
}
