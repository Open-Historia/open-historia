/*! Open Historia - bounded native elapsed-time progression of authored custom Stats. */
import { diffGameDays, isGameDate } from "./gameDates.js";

export { normalizeFrozenCustomGrowthRules } from "../../server/customStatGrowthRules.js";

const MAX_RULES = 60;
const LIMIT = 1e18;
const YEAR_DAYS = 365.2425;
const own = (o,k) => Object.hasOwn(o ?? {},k);
const finite = n => typeof n === "number" && Number.isFinite(n);
const object = n => n !== null && typeof n === "object" && !Array.isArray(n);
const fail = reason => { throw new Error("Custom Stats growth: " + reason); };
const rounded = (n,digits) => Number(n.toFixed(digits));
const validKey = key => typeof key === "string" && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key);
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));

export const normalizeCustomGrowthAnchors = raw => {
  if (!object(raw) || Object.keys(raw).length > MAX_RULES) fail("invalid growth cursor map.");
  const out = {};
  for (const [key,entry] of Object.entries(raw)) {
    if (!validKey(key) || !object(entry) || !isGameDate(entry.lastDate)) fail("invalid growth cursor.");
    if (Object.keys(entry).length === 1) {out[key] = {lastDate:entry.lastDate};continue;}
    if (Object.keys(entry).length !== 5 || Object.keys(entry).some(k=>!["lastDate","anchorDate","anchorValue","rate","lastValue"].includes(k))
        || !isGameDate(entry.anchorDate) || diffGameDays(entry.anchorDate,entry.lastDate) < 0
        || !finite(entry.anchorValue) || entry.anchorValue < 0 || entry.anchorValue > LIMIT
        || !finite(entry.lastValue) || entry.lastValue < 0 || entry.lastValue > LIMIT
        || !finite(entry.rate) || entry.rate <= -100 || entry.rate > 100) fail("invalid growth anchor.");
    out[key] = {lastDate:entry.lastDate,anchorDate:entry.anchorDate,anchorValue:entry.anchorValue,rate:entry.rate,lastValue:entry.lastValue};
  }
  return out;
};

// Preserve the elapsed-time cursor when an accepted absolute stock change
// replaces its numeric baseline. Rate-only edits keep the old exact anchor.
export const resetChangedCustomGrowthAnchors = (continuity,before,patch) => {
  if (!continuity?.customGrowthAnchors) return continuity;
  const anchors = {...continuity.customGrowthAnchors};
  let changed = false;
  for (const [key,entry] of Object.entries(anchors)) {
    if (own(patch,key) && before?.[key] !== patch[key]) {
      anchors[key] = {lastDate:entry.lastDate};
      changed = true;
    }
  }
  return changed ? {...continuity,customGrowthAnchors:anchors} : continuity;
};

const exactAt = (anchor,rule,date) => {
  const days = diffGameDays(anchor.anchorDate,date);
  if (days === null || days < 0) return null;
  const periodDays = rule.period === "month" ? YEAR_DAYS / 12 : YEAR_DAYS;
  const value = anchor.anchorValue === 0 ? 0 : anchor.anchorValue * Math.pow(1 + anchor.rate / 100,days / periodDays);
  return Number.isNaN(value) ? null : clamp(value,rule.minimum,rule.maximum);
};

// Constant-rate segments retain a fixed unrounded anchor, not a sequence
// of rounded multiplications. Equivalent dates and dated changes therefore
// yield the same displayed result and persisted anchor across partitions.
export const advanceCustomGrowthSheet = (sheet,rules,{fromDate,toDate}) => {
  if (!sheet?.customStats || !rules.length) return null;
  const prior = sheet.continuity?.customGrowthAnchors ?? {};
  let values = sheet.customStats, anchors = prior;
  for (const rule of rules) {
    const {targetKey,rateKey,decimals,minimum,maximum,rateMinimum,rateMaximum} = rule;
    const current = sheet.customStats[targetKey], rate = sheet.customStats[rateKey];
    // Absence is not zero. Out-of-contract legacy/GM values remain recorded
    // but do not drive the clock, and no skipped interval is later backfilled.
    if (!finite(current) || current < minimum || current > maximum
        || !finite(rate) || rate < rateMinimum || rate > rateMaximum) continue;
    const old = prior[targetKey];
    const from = old && diffGameDays(fromDate,old.lastDate) > 0 ? old.lastDate : fromDate;
    if (!(diffGameDays(from,toDate) > 0)) continue;
    const priorExact = old?.lastDate === from && old.lastValue === current && old.anchorDate
      ? exactAt(old,rule,from) : null;
    const anchor = priorExact !== null && old.rate === rate
      ? {anchorDate:old.anchorDate,anchorValue:old.anchorValue,rate}
      : {anchorDate:from,anchorValue:priorExact ?? current,rate};
    const exact = exactAt(anchor,rule,toDate);
    if (!finite(exact)) continue;
    const lastValue = clamp(rounded(exact,decimals),minimum,maximum);
    if (anchors === prior) anchors = {...prior};
    anchors[targetKey] = {lastDate:toDate,...anchor,lastValue};
    if (lastValue !== current) {
      if (values === sheet.customStats) values = {...values};
      values[targetKey] = lastValue;
    }
  }
  return anchors === prior ? null : {...sheet,customStats:values,continuity:{...sheet.continuity,customGrowthAnchors:anchors}};
};
