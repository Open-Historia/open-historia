/*! Open Historia - native statistical benefit results, bounded per Project. */
import { normalizeGameDate, diffGameDays } from "./gameDates.js";
import { DAYS_PER_MONTH, EFFECTS_MOST, READINESS_PROJECT_STAT, YIELDS_MOST, statMeasure } from "./projectEngine.js";

export const PROJECT_YIELD_RESULTS_KEPT = 6;
const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);
const canonicalDate = value => typeof value === "string" && Boolean(value) && normalizeGameDate(value) === value;
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const fail = () => { throw new Error("Invalid Project benefit receipt."); };

// The actual accepted change is a read projection of the two recorded
// measurements, not another mutable national statistic.
export const actualProjectStatBenefitChange = row => {
  if (!finite(row?.before) || !finite(row?.after)) return null;
  const measure = statMeasure(row.stat);
  if (measure === "percentGdp" || measure === "percentPopulation") {
    return row.before > 0 ? (row.after - row.before) / row.before * 100 : 0;
  }
  return row.after - row.before;
};

const rowsOf = (rows, limit) => {
  if (!Array.isArray(rows) || !rows.length || rows.length > limit) fail();
  return rows.map(row => {
    if (!exact(row, ["stat", "country", "requestedChange", "before", "after", "pending"])
      || typeof row.stat !== "string" || !statMeasure(row.stat)
      || typeof row.country !== "string" || !row.country.trim() || row.country.length > 512
      || row.country.trim() !== row.country
      || !finite(row.requestedChange) || typeof row.pending !== "boolean"
      || !((row.before === null && row.after === null && !row.pending) || (finite(row.before) && finite(row.after)))
      || (row.stat === READINESS_PROJECT_STAT && row.before !== null && ![row.before, row.after].every(value => Number.isInteger(value) && value >= 0 && value <= 100))
      || (row.pending && row.before !== row.after)
      || (row.before !== null && !finite(actualProjectStatBenefitChange(row)))) fail();
    return { stat: row.stat, country: row.country, requestedChange: row.requestedChange,
      before: row.before, after: row.after, pending: row.pending };
  });
};

// Older saves without receipts remain unknown; nothing is backfilled. New
// records must agree with the existing exact-once completion/yield latches.
export const normalizeProjectBenefitReceipts = (value, { completionDate, yieldSettlement } = {}) => {
  const hasCompletion = Object.hasOwn(value ?? {}, "completion");
  const hasYields = Object.hasOwn(value ?? {}, "yields");
  if (!exact(value, ["version", ...(hasCompletion ? ["completion"] : []), ...(hasYields ? ["yields"] : [])])
    || value.version !== 1 || (!hasCompletion && !hasYields)) fail();
  const next = { version: 1 };
  if (hasCompletion) {
    const item = value.completion;
    if (!exact(item, ["date", "rows"]) || !canonicalDate(item.date) || item.date !== completionDate) fail();
    next.completion = { date: item.date, rows: rowsOf(item.rows, EFFECTS_MOST) };
  }
  if (hasYields) {
    if (!Array.isArray(value.yields) || !value.yields.length || value.yields.length > PROJECT_YIELD_RESULTS_KEPT) fail();
    let previous;
    next.yields = value.yields.map(item => {
      if (!exact(item, ["date", "sequence", "share", "rows"]) || !canonicalDate(item.date)
        || !Number.isSafeInteger(item.sequence) || item.sequence <= 0
        || !finite(item.share) || item.share <= 0 || item.share > 1
        || (previous && (item.sequence !== previous.sequence + 1 || diffGameDays(previous.date, item.date) < DAYS_PER_MONTH))) fail();
      previous = item;
      return { date: item.date, sequence: item.sequence, share: item.share, rows: rowsOf(item.rows, YIELDS_MOST) };
    });
    if (previous.sequence !== yieldSettlement?.settled || previous.date !== yieldSettlement?.through) fail();
  }
  return next;
};

// Called exclusively by native statistical settlement, not by proposal ops.
// Completion is kept; monthly history is bounded and never retroactively made up.
export const projectBenefitReceiptPatch = (project, outcome, rows, fallbackDate = "") => {
  const dated = outcome.date || fallbackDate;
  if (!canonicalDate(dated)) return {}; // older direct release had no canonical date
  const kept = rows.filter(row => row.country);
  if (!kept.length) return {};
  const prior = project.benefitReceipts ?? { version: 1 };
  if (outcome.type === "yield") {
    return { benefitReceipts: { ...prior, yields: [
      ...(prior.yields ?? []), { date: dated, sequence: outcome.sequence, share: outcome.share, rows: kept },
    ].slice(-PROJECT_YIELD_RESULTS_KEPT) } };
  }
  return { benefitReceipts: { ...prior, completion: { date: dated, rows: kept } } };
};
