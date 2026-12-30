/*! Open Historia — the calendar and write fence of continuous time. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, diffGameDays } from "./gameDates.js";
import { clockReasons } from "./continuousClock.js";
import { warSideOf } from "./warRecord.js";

export const PERIOD_DAYS = 30;
const warIds = world => (world?.wars ?? []).filter(row => row.status === "active").map(row => row.id).sort();
const addressedTo = (row, country) => String(row ?? "").trim().toLowerCase() === String(country ?? "").trim().toLowerCase();
const ownWars = (world, country) => (world?.wars ?? []).filter(war =>
  war.status === "active" && warSideOf(war, country)).map(war => war.id).sort();
const callsTo = (world, country) => (world?.callsToArms ?? []).filter(row =>
  row.status === "open" && addressedTo(row.ally, country) && row.messageId).map(row => row.id);
const offersTo = (world, country) => (world?.peaceOffers ?? []).filter(o => o.status === "open" && addressedTo(o.to, country)).map(o => o.id);
export const sameValue = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
export const clockInterruption = (before, after, country) => {
  if (!sameValue(warIds(before), warIds(after)) || (country && !sameValue(ownWars(before, country), ownWars(after, country)))) return clockReasons.war;
  const seen = new Set(offersTo(before, country));
  if (offersTo(after, country).some(id => !seen.has(id))) return clockReasons.peace;
  const answered = new Set(callsTo(before, country));
  if (callsTo(after, country).some(id => !answered.has(id))) return clockReasons.ally;
  const airborne = wing => wing.mission?.clearance?.actor === country && wing.owner === country && wing.mission?.state === "standing";
  const waiting = country && before?.forces?.wings?.find(airborne);
  if (waiting && !after?.forces?.wings?.some(wing => wing.id === waiting.id && airborne(wing))) return clockReasons.flight;
  return "";
};

// A round groups at most thirty calendar days. Deadlines, lapsed offers,
// rollback and the history panel use rounds, not animation frames or hours.
export const dayPlan = (game, world) => {
  const head = world.simulationHistory?.[0];
  const from = game.gameDate;
  const to = addGameDays(from, 1);
  if (!to || to === from) throw new RangeError("Cannot advance campaign date");
  const elapsed = head?.mode === "clock" && head.round === game.round && head.toDate === from
    ? diffGameDays(head.fromDate, from) : 0;
  const first = !(elapsed > 0 && elapsed < PERIOD_DAYS);
  return { from, to, first, round: game.round + Number(first), day: first ? 1 : elapsed + 1 };
};

// The same period boundary as the clock, including after reload or a
// time skip. Do not promise a date at the end of the calendar.
export const clockPeriodEnd = (game, world) => {
  if (!game?.gameDate || !world) return "";
  try {
    const plan = dayPlan(game, world);
    return addGameDays(plan.to, PERIOD_DAYS - plan.day);
  } catch { return ""; }
};

const inputs = [
  "forces", "serviceRoll", "nuclearPolicy", "forcesWarLog", "units", "unitTypes", "wars", "warResources", "warWeariness", "warSettings", "fortifications",
  "battlefields", "regionOwnershipOverrides", "regionSovereigntyOverrides", "regionClaimants",
  "pendingUnitOrders", "blockades", "projects", "nationalTreasury", "modernDayFinance", "modernDayTrade", "projectFinanceDebt", "projectFinance", "agreements", "reparations",
  "spies", "spySeal", "seatSeals", "intelligence", "internationalReputation", "puppets", "chargedRefusals",
  "peaceTreaties", "borderWatch", "incursions", "groups", "groupAreas", "powerStatus", "politicalWorld", "storylines",
  "polityOverrides", "relations", "institutions", "politicalActors", "simulationHistory", "countryStats", "peaceOffers", "callsToArms",
];
export const changesBetween = (base, next) => [...new Set([...Object.keys(base), ...Object.keys(next)])]
  .filter(key => !sameValue(base[key], next[key]));

// A report being marked as handled is not an order. Keep the latest
// marker from the save, but replan on a change of adviser instructions.
const gameInputs = game => {
  const { advisorAutopilot: auto, ...other } = game;
  if (!auto) return game;
  const { round: _reported, ...instructions } = auto;
  return { ...other, advisorAutopilot: instructions };
};

// Always use current chat, events, orders, and unrelated world documents.
// A modified input invalidates the forecast instead of erasing the edit.
export const clockPatch = (current, prepared) => {
  const { base, plan, world, colors, events, changes } = prepared;
  if (current.game.gameDate !== plan.from || current.game.round !== base.game.round ||
      current.game.country !== base.game.country) return { reason: clockReasons.changed };
  const interrupt = clockInterruption(base.world, current.world, current.game.country);
  if (interrupt) return { reason: interrupt };
  if (!sameValue(gameInputs(current.game), gameInputs(base.game))
    || [...new Set([...inputs, ...changes])].some(k => !sameValue(current.world[k], base.world[k]))
    || (!sameValue(colors, base.colors) && !sameValue(base.colors, current.colors))) return { retry: true };
  const next = { ...current.world };
  for (const k of changes) {
    if (Object.hasOwn(world, k)) next[k] = world[k];
    else delete next[k];
  }
  const history = next.simulationHistory ?? [];
  const previous = plan.first ? null : history[0];
  const entry = {
    ...previous, round: plan.round, mode: "clock", source: "native",
    fromDate: previous?.fromDate || plan.from, date: plan.to, toDate: plan.to,
    eventIds: [...(previous?.eventIds ?? []), ...events.map(e => e.id)],
  };
  next.simulationHistory = [entry, ...history.slice(plan.first ? 0 : 1)];
  return {
    patch: {
      game: { ...current.game, gameDate: plan.to, round: plan.round },
      world: next,
      events: [...current.events, ...events],
      colors: sameValue(colors, base.colors) ? current.colors : colors,
    },
    reason: clockInterruption(current.world, next, current.game.country),
  };
};
