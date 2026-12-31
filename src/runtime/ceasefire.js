/*! Open Historia — agreed pauses on the campaign calendar. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, diffGameDays, isCanonicalGameDate } from "./gameDates.js";

const key = value => String(value ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
const list = value => Array.isArray(value) ? value : [];
export const CEASEFIRE_PERIODS = Object.freeze([7, 30, 90]);

// One clause, one duration. There is deliberately no default border or
// payment. Losing the duration in transit must never settle the war.
export const asksForCeasefire = raw => raw != null && Object.hasOwn(raw, "ceasefireDays");
export const validCeasefire = raw => asksForCeasefire(raw) && Object.keys(raw).length === 1
  && Number.isInteger(raw.ceasefireDays) && raw.ceasefireDays >= 1 && raw.ceasefireDays <= 365;

export const readCeasefire = input => {
  const match = /^ceasefire\s*~\s*([1-9]\d{0,2})$/iu.exec(String(input ?? "").trim());
  const terms = match && { ceasefireDays: Number(match[1]) };
  return validCeasefire(terms) ? terms : null;
};

// A ceasefire covers the whole war. A separate peace can take a minor
// participant out of a war, but a minor cannot freeze another country's
// front, and neither leader can consent for another human player.
export function canPauseWar(war, first, second, players = []) {
  if (!war?.id || key(war.status || "active") !== "active") return false;
  const pair = new Set([key(first), key(second)]);
  const a = list(war.sideA).map(key), b = list(war.sideB).map(key);
  if (pair.size !== 2 || pair.has("") || a[0] === b[0] || !pair.has(a[0]) || !pair.has(b[0])) return false;
  const humans = new Set(list(players).map(key));
  return ![...a, ...b].some(name => humans.has(name) && !pair.has(name));
}

// Dates are boundaries. A week agreed on January 1 protects the seven
// shifts starting January 1 through 7. The shift starting January 8
// may fight again. A scenario's undated ceasefire stays indefinite.
export const ceasefireDaysLeft = (war, date) =>
  war?.status === "ceasefire" && isCanonicalGameDate(war.ceasefireUntil)
    ? diffGameDays(date, war.ceasefireUntil) : null;

export const holdingFire = (war, date) => {
  if (war?.status !== "ceasefire" || !war.ceasefireUntil) return false;
  const days = ceasefireDaysLeft(war, date);
  return days === null || days > 0;
};

export function pauseUntil(wars, paused, date, days, round) {
  const until = addGameDays(date, days);
  if (!until) return wars;
  return wars.map(war => paused.has(war.id) && (war.status ?? "active") === "active"
    ? { ...war, status: "ceasefire", ceasefireUntil: until, lastUpdatedDate: date, updatedRound: round } : war);
}

// This is the ordinary war status. Removing the date on expiry or on an
// early peace keeps a future, renewed war independent from the old clock.
export function resumeCeasefires(wars, date, round) {
  let next = wars;
  for (const [i, war] of list(wars).entries()) {
    const days = ceasefireDaysLeft(war, date);
    if (days === null || days > 0) continue;
    if (next === wars) next = wars.slice();
    const { ceasefireUntil, ...rest } = war;
    next[i] = { ...rest, status: "active", lastUpdatedDate: ceasefireUntil, updatedRound: round ?? war.updatedRound };
  }
  return next;
}

// For a skip crossing several expiries, each country rests only until
// its first active war. A second front can erase that respite entirely.
export function daysAtRest(wars, before, end, days) {
  if (!list(before).some(war => war?.ceasefireUntil)) return null;
  const prior = new Map(list(before).map(war => [war.id, war]));
  const rests = new Map();
  for (const war of list(wars)) {
    if (war.status !== "active") continue;
    const left = ceasefireDaysLeft(prior.get(war.id), end);
    const rest = left === null ? 0 : Math.max(0, Math.min(days, days + left));
    for (const member of [...list(war.sideA), ...list(war.sideB)]) {
      const country = key(member);
      rests.set(country, Math.min(rest, rests.get(country) ?? days));
    }
  }
  return rests;
}
