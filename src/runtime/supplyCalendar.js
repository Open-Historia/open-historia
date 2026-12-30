/*! Open Historia — dated changes to imports and local supplies. AGPL-3.0-or-later. */
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { productionSchedule, validSupplyProject } from "./constructionBilling.js";
import { emergencyControl, expireCrisisControls, rebuilding, sectors } from "./modernDayTrade.js";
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
  return { ...expireCrisisControls(elapsed.world, cursor).world, wars: [...wars.values(), ...(world.wars ?? []).filter(w => !w.id)] };
}
