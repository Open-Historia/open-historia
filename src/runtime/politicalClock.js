/*! Open Historia — native political background clock (Continuum) */

import { gameDateDayNumber, normalizeGameDate } from "./gameDates.js";

export const POLITICAL_SIMULATION_CLOCK_VERSION = 1;
export const MAX_POLITICAL_RESPONSE_TICKS_PER_ADVANCE = 24;
const AVERAGE_MONTH_DAYS = 365.2425 / 12;

const clean = (value) => String(value ?? "").trim();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round4 = (value) => Math.round(Number(value) * 10000) / 10000;

// A game date in any year, BC included (runtime/gameDates.js): its canonical
// text and its time in milliseconds, or null.
const parseDateParts = (value) => {
  const dayNumber = gameDateDayNumber(clean(value));
  if (dayNumber === null) return null;
  return { text: normalizeGameDate(clean(value)), time: dayNumber * 86400000 };
};

export const politicalDaysBetween = (fromDate, toDate) => {
  const from = parseDateParts(fromDate);
  const to = parseDateParts(toDate);
  if (!from || !to || to.time <= from.time) return 0;
  return Math.max(0, Math.round((to.time - from.time) / 86400000));
};

// Regions each Political Actor administered when the clock last advanced
// (politicalStructuralPressure.js heldRegionCounts), so the next advance can
// feel a net loss of ground.
const MAX_HELD_REGION_POLITIES = 512;
const normalizeHeldRegions = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const [rawKey, rawCount] of Object.entries(value).slice(0, MAX_HELD_REGION_POLITIES)) {
    const key = clean(rawKey);
    const count = Number(rawCount);
    if (key && Number.isInteger(count) && count > 0) out[key] = count;
  }
  return Object.keys(out).length ? out : null;
};

export const normalizePoliticalSimulationClock = (value) => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const lastProcessedDate = parseDateParts(source.lastProcessedDate)?.text || "";
  const lastProcessedRound = Number(source.lastProcessedRound);
  const remainder = Number(source.responseRemainderMonths);
  const heldRegions = normalizeHeldRegions(source.heldRegions);
  return {
    schemaVersion: POLITICAL_SIMULATION_CLOCK_VERSION,
    ...(lastProcessedDate ? { lastProcessedDate } : {}),
    ...(Number.isInteger(lastProcessedRound) && lastProcessedRound >= 0 ? { lastProcessedRound } : {}),
    responseRemainderMonths: Number.isFinite(remainder) ? round4(clamp(remainder, 0, 0.9999)) : 0,
    ...(heldRegions ? { heldRegions } : {}),
    ...(heldRegions && typeof source.heldRegionBasis === "string" && /^catalog:\d+:[0-9a-f]{1,8}$/.test(source.heldRegionBasis) ? { heldRegionBasis: source.heldRegionBasis } : {}),
  };
};

export const buildPoliticalClockPlan = ({ clock, fromDate = "", toDate = "", round = 0 } = {}) => {
  const current = normalizePoliticalSimulationClock(clock);
  const to = parseDateParts(toDate);
  const fallbackFrom = parseDateParts(fromDate);
  const clockFrom = parseDateParts(current.lastProcessedDate);

  let effectiveFrom = fallbackFrom;
  if (clockFrom && to && clockFrom.time <= to.time) effectiveFrom = clockFrom;

  if (!to || !effectiveFrom || to.time <= effectiveFrom.time) {
    return {
      elapsedDays: 0,
      elapsedMonths: 0,
      responseTicks: 0,
      droppedResponseTicks: 0,
      effectiveFromDate: effectiveFrom?.text || "",
      toDate: to?.text || clean(toDate),
      nextClock: current,
    };
  }

  const elapsedDays = Math.max(0, Math.round((to.time - effectiveFrom.time) / 86400000));
  const elapsedMonths = round4(elapsedDays / AVERAGE_MONTH_DAYS);
  const accumulated = Math.max(0, current.responseRemainderMonths + elapsedMonths);
  const wholeTicks = Math.max(0, Math.floor(accumulated + 1e-9));
  const responseTicks = Math.min(MAX_POLITICAL_RESPONSE_TICKS_PER_ADVANCE, wholeTicks);
  const droppedResponseTicks = Math.max(0, wholeTicks - responseTicks);
  const remainder = round4(accumulated - wholeTicks);

  return {
    elapsedDays,
    elapsedMonths,
    responseTicks,
    droppedResponseTicks,
    effectiveFromDate: effectiveFrom.text,
    toDate: to.text,
    nextClock: normalizePoliticalSimulationClock({
      lastProcessedDate: to.text,
      lastProcessedRound: Math.max(0, Math.trunc(Number(round) || 0)),
      responseRemainderMonths: remainder,
    }),
  };
};
