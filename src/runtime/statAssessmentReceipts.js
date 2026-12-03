/*! Open Historia - bounded provenance of accepted national Stats assessments. */
import { isCanonicalGameDate } from "./gameDates.js";
import { isCanonicalTurnEventId } from "./eventIdentity.js";
import { sha256HexPure } from "./sha256.js";
import { MAX_CUSTOM_STATS, MAX_STAT_INDICES, STAT_INDEX_KEY_PATTERN, NATIONAL_NATIVE_METRICS } from "./statIndexDefinitions.js";
import { readCompositionValue, sameCustomStatValue } from "./statIndexDefinitions.js";
import { resolveNationalStatReading } from "./statsMetricBindings.js";

export const MAX_STAT_ASSESSMENT_RECEIPTS = 16;
const MAX_RECEIPT_CHARS = 32768;
const MAX_EVENT_REFS = 12;
const MAX_EVENT_ID_LENGTH = 512;
const KINDS = new Set(["manual-custom", "manual-standard", "manual-native-calibration", "manual-native-reconciliation", "manual-native-revaluation", "background-custom", "background-standard"]);
const DATED_EVENT = "dated-event";
const NATIVE_PATHS = [
  "stability", "population.total", "population.annualGrowthRate",
  "economy.gdp", "economy.gdpGrowth", "economy.inflation", "economy.unemployment",
  "economy.publicDebt", "economy.budgetBalance",
  "gdpBreakdown.agriculture", "gdpBreakdown.industry", "gdpBreakdown.services",
];
const NATIVE = new Set(NATIVE_PATHS);
export const MAX_STAT_METRIC_EVIDENCE = NATIVE.size + MAX_CUSTOM_STATS + MAX_STAT_INDICES;
const MAX_CHANGES = MAX_STAT_METRIC_EVIDENCE;
const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const finite = value => typeof value === "number" && Number.isFinite(value);
const reading=(metric,value)=>finite(value)?value:metric.startsWith("customStats.")?readCompositionValue(value):null;
const validReading=(metric,value)=>reading(metric,value)!==null;
const sameReading=(a,b)=>sameCustomStatValue(a,b);
const eventId = value => typeof value === "string" && value.length > 0 && value.length <= MAX_EVENT_ID_LENGTH && value.trim() === value;
// Bind references to the canonical event text, not just a reusable ID.
// Digest is content integrity, not proof of independent historical truth.
export const statAssessmentEventDigest = event => sha256HexPure(JSON.stringify([event?.id, event?.date ?? "", event?.title ?? "", event?.description ?? ""]));
// Dated effects additionally bind the explicit polity patch payload, while
// retaining the original text-only digest contract for assessment evidence.
// Stable object key order permits a JSON round trip, not content substitution.
const datedEventDigest = event => sha256HexPure(JSON.stringify([
  statAssessmentEventDigest(event), event?.impacts?.polityChanges ?? [],
], (_key, value) => record(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
const evidenceRef = value => exactKeys(value, ["id", "digest"]) && eventId(value.id) && typeof value.digest === "string" && /^[0-9a-f]{64}$/.test(value.digest);
const metricId = value => {
  if (typeof value !== "string") return false;
  if (NATIVE.has(value)) return true;
  const [root, key, ...rest] = value.split(".");
  return !rest.length && ["indices", "customStats"].includes(root) && STAT_INDEX_KEY_PATTERN.test(key ?? "");
};
const fail = () => { throw new Error("Malformed national Stats assessment receipt; refusing to discard provenance."); };
const ordinalOf = value => {
  const match = typeof value === "string" && /^stat-assessment-v1:([1-9]\d*)$/.exec(value);
  const ordinal = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(ordinal) ? ordinal : null;
};
const validIndexes = (indexes, count) => Array.isArray(indexes) && indexes.length > 0
  && indexes.length <= count && indexes.every((index, i) => Number.isInteger(index) && index >= 0
    && index < count && (!i || indexes[i - 1] < index));
const validMetricContext = (rows, count) => Array.isArray(rows) && rows.length <= MAX_CHANGES
  && new Set(rows.map(row => row?.metric)).size === rows.length
  && rows.every(row => exactKeys(row, ["metric", "value", "evidenceIndexes"])
    && metricId(row.metric) && validReading(row.metric,row.value) && validIndexes(row.evidenceIndexes, count));
const validContext = value => exactKeys(value, ["kind", "shownCount", "evidenceRefs", ...(Object.hasOwn(value ?? {}, "metricEvidence") ? ["metricEvidence"] : [])])
  && (KINDS.has(value.kind) || value.kind === DATED_EVENT)
  && Number.isInteger(value.shownCount) && value.shownCount >= 0 && value.shownCount <= MAX_EVENT_REFS
  && Array.isArray(value.evidenceRefs) && value.evidenceRefs.length <= value.shownCount
  && value.evidenceRefs.every(evidenceRef) && new Set(value.evidenceRefs.map(ref => ref.id)).size === value.evidenceRefs.length
  && (value.kind !== DATED_EVENT || (value.shownCount === 1 && value.evidenceRefs.length === 1))
  && (!Object.hasOwn(value, "metricEvidence") || (KINDS.has(value.kind) && validMetricContext(value.metricEvidence, value.evidenceRefs.length)));

// Selected events are already bounded by the native request builder. Only an
// exact unique ID in the accepted event collection can be linked. Legacy
// ambiguous or oversized IDs stay unlinked rather than guessed or truncated.
export const statAssessmentContext = (kind, shown, events, citations) => {
  if (!Array.isArray(shown) || shown.length > MAX_EVENT_REFS || !Array.isArray(events) || !KINDS.has(kind)) fail();
  const wanted = new Set(shown.map(event => event?.id).filter(eventId));
  const unique = new Map();
  for (const event of events) {
    if (wanted.has(event?.id)) unique.set(event.id, unique.has(event.id) ? null : event);
  }
  const evidenceRefs = [...wanted].filter(id => unique.get(id)).map(id => ({ id, digest: statAssessmentEventDigest(unique.get(id)) }));
  const context = { kind, shownCount: shown.length, evidenceRefs };
  if (citations !== undefined) {
    if (!Array.isArray(citations) || citations.length > MAX_CHANGES) fail();
    const metricEvidence = citations.map(row => {
      if (!exactKeys(row, ["metric", "value", "events"]) || !metricId(row.metric) || !validReading(row.metric,row.value)
          || !Array.isArray(row.events) || !row.events.length || row.events.length > MAX_EVENT_REFS) fail();
      const indexes = row.events.map(ordinal => {
        const source = Number.isInteger(ordinal) && ordinal >= 1 ? shown[ordinal - 1] : null;
        const index = source ? evidenceRefs.findIndex(ref => ref.id === source.id) : -1;
        // An ordinal must resolve to the same unique canonical source, never
        // an edited or ambiguous event that happened to reuse its ID.
        if (index < 0 || shown.filter(e => e?.id === source.id).length !== 1
            || evidenceRefs[index].digest !== statAssessmentEventDigest(source)) fail();
        return index;
      }).sort((a, b) => a - b);
      return { metric: row.metric, value: reading(row.metric,row.value), evidenceIndexes: indexes };
    });
    if (metricEvidence.length) context.metricEvidence = metricEvidence;
  }
  if (!validContext(context)) fail();
  return context;
};

// The accepted-turn caller supplies a normalized, unique public event. This
// does not authorize any effect: it only labels the existing canonical writer.
export const datedStatEffectContext = (event, round) => {
  if (!eventId(event?.id) || !isCanonicalGameDate(event.date)
      || !isCanonicalTurnEventId(event.id, event.date, round) || event.audience?.length
      || !Array.isArray(event.impacts?.polityChanges)
      || !event.impacts.polityChanges.some(change => record(change?.stats))) return undefined;
  return { kind: DATED_EVENT, shownCount: 1, evidenceRefs: [{ id: event.id, digest: datedEventDigest(event) }] };
};

// Runtime-only metadata, never a provider-authored patch or a chart sample.
// The IDs are scoped to this country's retained history, not global events.
// A bounded tail may evict only complete older accepted batches.
export const normalizeStatAssessmentReceipts = value => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_STAT_ASSESSMENT_RECEIPTS) fail();
  let previousOrdinal = null;
  const out = [];
  for (const row of value) {
    if (!exactKeys(row, ["version", "id", "date", "round", "kind", "shownCount", "evidenceRefs", "changes"])) fail();
    const ordinal = ordinalOf(row.id);
    if (row.version !== 1 || ordinal === null || (previousOrdinal !== null && ordinal !== previousOrdinal + 1)
        || typeof row.date !== "string" || row.date.trim() !== row.date || !isCanonicalGameDate(row.date)
        || !Number.isSafeInteger(row.round) || row.round < 0
        || !validContext({ kind: row.kind, shownCount: row.shownCount, evidenceRefs: row.evidenceRefs })
        || (row.kind === DATED_EVENT && !isCanonicalTurnEventId(row.evidenceRefs[0].id, row.date, row.round))
        || !Array.isArray(row.changes) || row.changes.length < 1 || row.changes.length > MAX_CHANGES) fail();
    const seen = new Set();
    const changes = row.changes.map(change => {
      const cited = Object.hasOwn(change ?? {}, "evidenceIndexes");
      if (!exactKeys(change, ["metric", "before", "after", ...(cited ? ["evidenceIndexes"] : [])]) || !metricId(change.metric) || seen.has(change.metric)
          || (cited && (!KINDS.has(row.kind) || change.before === null || !validIndexes(change.evidenceIndexes, row.evidenceRefs.length)))
          || !(change.before === null || validReading(change.metric,change.before)) || !validReading(change.metric,change.after) || sameReading(change.before,change.after)) fail();
      seen.add(change.metric);
      return { metric: change.metric, before: reading(change.metric,change.before), after: reading(change.metric,change.after), ...(cited ? { evidenceIndexes: [...change.evidenceIndexes] } : {}) };
    });
    out.push({
      version: 1, id: row.id, date: row.date, round: row.round, kind: row.kind,
      shownCount: row.shownCount, evidenceRefs: row.evidenceRefs.map(ref => ({ ...ref })), changes,
    });
    previousOrdinal = ordinal;
  }
  if (JSON.stringify(out).length > MAX_RECEIPT_CHARS) fail();
  return out.length ? out : undefined;
};
const at = (sheet, path) => path.split(".").reduce((value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined, sheet);
// Provider metadata is accepted only for an explicitly authorized numeric
// patch of an established reading. It is not a mutation or a new evidence query.
export const readStatMetricEvidence = (raw, patch, previous, shown = [], resolveMetric = metric => metric) => {
  if (raw === undefined) return { error: "", metricEvidence: undefined };
  const invalid = reason => ({ error: "Invalid metricEvidence: "+reason, metricEvidence: undefined });
  if (!Array.isArray(raw) || raw.length > MAX_CHANGES || !Array.isArray(shown) || shown.length > MAX_EVENT_REFS) return invalid("expected a bounded citation array and shown event list.");
  const seen = new Set();
  const metricEvidence = [];
  for (const [index,row] of raw.entries()) {
    const label = "row "+(index+1);
    if (!exactKeys(row, ["metric", "events"]) || typeof row.metric !== "string") return invalid(label+" must contain a metric string and events array.");
    const metric = resolveMetric(row.metric);
    if (!metricId(metric)) return invalid(label+" has an unknown or ambiguous metric "+JSON.stringify(row.metric.slice(0,160))+". Use a listed assessment identifier.");
    if (seen.has(metric)) return invalid(label+" repeats "+metric+" (including aliases).");
    if (!Array.isArray(row.events) || !row.events.length || row.events.length > MAX_EVENT_REFS
        || new Set(row.events).size !== row.events.length) return invalid(label+" must cite distinct numbered shown events.");
    const value = at(patch, metric), before = at(previous, metric);
    if (!validReading(metric,before)) return invalid(label+" ("+metric+") has no established reading; omit its citation.");
    if (!validReading(metric,value) || sameReading(before,value)) return invalid(label+" ("+metric+") is not a changed authorized reading; omit its citation.");
    for (const ordinal of row.events) {
      const source = Number.isInteger(ordinal) && ordinal >= 1 ? shown[ordinal - 1] : null;
      if (!eventId(source?.id) || shown.filter(e => e?.id === source.id).length !== 1) return invalid(label+" cites an unavailable or ambiguous shown event.");
    }
    seen.add(metric);
    metricEvidence.push({ metric, value:reading(metric,value), events: [...row.events] });
  }
  return { error: "", metricEvidence };
};
const numericPaths = sheet => [
  ...NATIVE_PATHS,
  ...["indices", "customStats"].flatMap(root => Object.keys(sheet?.[root] ?? {}).sort().filter(key => STAT_INDEX_KEY_PATTERN.test(key)).map(key => root + "." + key)),
];

// Both persistence seams call this AFTER the native/finance-aware merge.
// Actual values, not proposed numbers, are recorded. GDP/capita is derived
// and has no independent receipt; this is not a universal mutation journal.
// An empty numeric patch or equal reading creates no synthetic causal entry.
export const appendStatAssessmentReceipt = (before, after, context, { date, round } = {}) => {
  if (context === undefined || context === null) return after;
  if (!record(after) || !validContext(context)) fail();
  const prior = normalizeStatAssessmentReceipts(before?.statAssessmentReceipts) ?? [];
  const changes = [];
  for (const metric of numericPaths(after)) {
    const next = at(after, metric);
    const old = at(before, metric);
    if (!validReading(metric,next) || sameReading(old,next)) continue;
    const citation = context.metricEvidence?.find(row => row.metric === metric && sameReading(row.value,next));
    changes.push({ metric, before: reading(metric,old), after: reading(metric,next),
      ...(citation && validReading(metric,old) ? { evidenceIndexes: citation.evidenceIndexes } : {}) });
  }
  if (!changes.length) return after;
  const ordinal = prior.length ? ordinalOf(prior.at(-1).id) + 1 : 1;
  const row = { version: 1, id: "stat-assessment-v1:" + ordinal, date, round,
    kind: context.kind, shownCount: context.shownCount, evidenceRefs: context.evidenceRefs, changes };
  const checked = normalizeStatAssessmentReceipts([row])[0];
  const kept = [...prior, checked].slice(-MAX_STAT_ASSESSMENT_RECEIPTS);
  while (JSON.stringify(kept).length > MAX_RECEIPT_CHARS) kept.shift();
  return { ...after, statAssessmentReceipts: normalizeStatAssessmentReceipts(kept) };
};


// Presentation must not expose a custom scenario's unbound backend or an
// unresolved legacy/native conflict. This filters a view, never the archive.
export const visibleStatAssessmentReceipts = (sheet, definition, hiddenKeys = []) => {
  const receipts = sheet?.statAssessmentReceipts ?? [];
  if (!definition?.custom) return receipts;
  const visible = new Set();
  for (const row of definition.sections.flatMap(section => section.stats)) {
    if (hiddenKeys.includes(row.key)) continue;
    if (!row.nativeMetric) visible.add("customStats." + row.key);
    else if (resolveNationalStatReading(row, sheet).status === "ready") visible.add(NATIONAL_NATIVE_METRICS[row.nativeMetric].path.join("."));
  }
  return receipts.map(receipt => ({ ...receipt, changes: receipt.changes.filter(change => visible.has(change.metric)) })).filter(receipt => receipt.changes.length);
};

// Read-only source resolution. A compacted, edited, duplicate or hidden event
// is not a clickable historical explanation. No text is stored in receipts.
export const resolveStatAssessmentEvidence = (receipt, events, hiddenIds = new Set()) => {
  const wanted = new Map((receipt?.evidenceRefs ?? []).map(ref => [ref.id, ref.digest]));
  const found = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (wanted.has(event?.id)) found.set(event.id, found.has(event.id) ? null : event);
  }
  return [...wanted].flatMap(([id, digest]) => {
    const event = found.get(id);
    if (!event || hiddenIds.has(id)) return [];
    const direct = receipt.kind === DATED_EVENT;
    const currentDigest = direct ? datedStatEffectContext(event, receipt.round)?.evidenceRefs[0].digest : statAssessmentEventDigest(event);
    return currentDigest === digest
      ? [{ id, title: event.title, date: event.date }] : [];
  });
};
