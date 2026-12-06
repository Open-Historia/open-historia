/*! Open Historia - discrete public political evidence carried by canonical turn events. */
import { POLITICAL_PRESSURE_AXES, canonicalPoliticalIssueKey } from "./politicalIssueRegistry.js";
import { resolvePolityIdentity } from "./polityIdentity.js";
import { canonicalTurnEventRound, duplicateEventIds } from "./eventIdentity.js";
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";

// The structural bridge already owns these other axes: do not let an event
// that reports inflation, a war or a territorial loss charge them a second time.
export const EVENT_PRESSURE_ISSUES = Object.freeze([
  "immigration", "social_order", "economic_intervention", "inequality", "corruption",
  "religion", "environment", "authoritarianism", "reform",
]);
export const EVENT_PRESSURE_DIRECTIONS = Object.freeze(["negative", "neutral", "positive"]);
export const EVENT_PRESSURE_INTENSITIES = Object.freeze(["minor", "moderate", "major"]);
export const MAX_EVENT_PRESSURE_ROWS = 4;
const MAX_ADDITION_PER_ISSUE = 24;
const MONTH_DAYS = 365.2425 / 12;
const clean = value => typeof value === "string" ? value.trim() : "";
const list = value => Array.isArray(value) ? value : [];
const own = (value, key) => Object.hasOwn(value || {}, key);
const fields = new Set(["polityKey", "issue", "direction", "intensity", "contentious"]);
const issueSet = new Set(EVENT_PRESSURE_ISSUES);
export const isEventPressureIssue = key => issueSet.has(canonicalPoliticalIssueKey(key));

// Shared shape authority for save normalization and the provider validator.
// Refuse the entire optional evidence family if any row is malformed or
// conflicting. A public event may report more than one distinct issue.
export const readEventPressureRows = value => {
  const fail = error => ({ rows: [], error });
  if (value === undefined) return { rows: [], error: "" };
  if (!Array.isArray(value) || value.length > MAX_EVENT_PRESSURE_ROWS) return fail("expected at most four political pressure evidence rows");
  const rows = [];
  const seen = new Set();
  for (const entry of value) {
    let raw = entry;
    if (typeof entry === "string") {
      const parts = entry.split("~");
      if (entry.length > 200 || parts.length !== 5 || !["true", "false"].includes(parts[4])) return fail("invalid packed political pressure evidence row");
      raw = { polityKey: parts[0], issue: parts[1], direction: parts[2], intensity: parts[3], contentious: parts[4] === "true" };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)
      || Object.keys(raw).some(key => !fields.has(key))) return fail("invalid political pressure evidence object");
    const polityKey = clean(raw.polityKey);
    if (!polityKey || polityKey.length > 120 || !issueSet.has(raw.issue)
      || !EVENT_PRESSURE_DIRECTIONS.includes(raw.direction)
      || !EVENT_PRESSURE_INTENSITIES.includes(raw.intensity)
      || typeof raw.contentious !== "boolean") return fail("invalid polity, issue, direction, intensity or contentious flag");
    const key = JSON.stringify([polityKey, raw.issue]);
    if (seen.has(key)) return fail("a polity and issue may appear only once in one event");
    seen.add(key);
    rows.push({ polityKey, issue: raw.issue, direction: raw.direction, intensity: raw.intensity, contentious: raw.contentious });
  }
  return { rows, error: "" };
};

export const publicDatedEvent = event => isCanonicalGameDate(event?.date)
  && (event?.audience === undefined || (Array.isArray(event.audience) && event.audience.length === 0));

// Exact Political Actor key, or a unique declared current identity/alias.
// Do not use the stock-map similarity fallback to attach a protest to the
// wrong regime or create a missing actor.
const activeActorKey = (world, token) => {
  const key = clean(token);
  const actors = world?.politicalActors?.byPolity || {};
  const active = name => own(actors, name) && clean(world?.polityOverrides?.[name]?.status).toLowerCase() !== "dissolved";
  if (active(key)) return key;
  if (!key || own(actors, key)) return "";
  const result = resolvePolityIdentity(key, world, {
    allowUnknown: false, requireActive: true, allowStockBase: false, allowMapRefs: false,
  });
  return result.resolved && active(result.resolved) ? result.resolved : "";
};

export const validateEventPressure = (event, world, { skipInactive = false } = {}) => {
  const parsed = readEventPressureRows(event?.impacts?.politicalPressureSignals);
  if (parsed.error || !parsed.rows.length) return parsed;
  const fail = error => ({ rows: [], error });
  if (!publicDatedEvent(event)) return fail("political pressure evidence requires a dated public event");
  const concerned = new Set(list(event.concerns).map(name => activeActorKey(world, name)).filter(Boolean));
  const dissolved = new Set(list(event.impacts?.polityChanges)
    .filter(change => clean(change?.operation).toLowerCase() === "dissolve")
    .map(change => activeActorKey(world, change.code)).filter(Boolean));
  const seen = new Set();
  const rows = [];
  for (const row of parsed.rows) {
    const polityKey = activeActorKey(world, row.polityKey);
    if (!polityKey && skipInactive) continue;
    if (!polityKey || dissolved.has(polityKey) || !concerned.has(polityKey)) {
      return fail("political pressure evidence must name an existing active Political Actor in the event's concerns");
    }
    const key = JSON.stringify([polityKey, row.issue]);
    if (seen.has(key)) return fail("duplicate political pressure issue after canonical polity resolution");
    seen.add(key);
    rows.push({ ...row, polityKey });
  }
  return { rows, error: "" };
};

export const eventPressurePrompt = () => EVENT_PRESSURE_ISSUES.map(issue => {
  const axis = POLITICAL_PRESSURE_AXES[issue];
  return `${issue}: negative=${axis.negative}; positive=${axis.positive}`;
}).join(" | ");

const magnitude = Object.freeze({
  minor: Object.freeze({ salience: 4, strain: 3, persistence: 0.72 }),
  moderate: Object.freeze({ salience: 8, strain: 7, persistence: 0.78 }),
  major: Object.freeze({ salience: 14, strain: 12, persistence: 0.85 }),
});

// The existing clock's committed round is the consumption cursor. Canonical
// event IDs carry the round that accepted them (including origin-date events).
// Read the persisted accepted log on catch-up; no parallel pending ledger.
export const collectPoliticalEventPulses = ({ world, events = [], clock = {}, toDate, round } = {}) => {
  const out = new Map();
  if (!isCanonicalGameDate(toDate) || !Number.isSafeInteger(round) || round < 0) return {};
  const after = Number.isSafeInteger(clock.lastProcessedRound) ? clock.lastProcessedRound : -1;
  const from = isCanonicalGameDate(clock.lastProcessedDate) ? clock.lastProcessedDate : "";
  const duplicates = new Set(duplicateEventIds(events));
  const eligible = list(events).filter(event => {
    if (!list(event?.impacts?.politicalPressureSignals).length || duplicates.has(event.id)) return false;
    const eventRound = canonicalTurnEventRound(event);
    return eventRound !== null && eventRound > after && eventRound <= round
      && publicDatedEvent(event) && compareGameDates(event.date, toDate) <= 0
      && (!from || compareGameDates(event.date, from) >= 0);
  }).sort((a, b) => compareGameDates(a.date, b.date) || a.id.localeCompare(b.id));
  for (const event of eligible) {
    const { rows } = validateEventPressure(event, world, { skipInactive: true });
    const ageMonths = diffGameDays(event.date, toDate) / MONTH_DAYS;
    for (const row of rows) {
      const spec = magnitude[row.intensity];
      const pulse = {
        issue: row.issue, salience: spec.salience,
        strain: row.contentious ? spec.strain : 0,
        lean: row.direction === "positive" ? 100 : row.direction === "negative" ? -100 : 0,
        persistence: spec.persistence, ageMonths,
        source: { kind: "event", id: event.id, date: event.date, note: clean(event.title).slice(0, 180) },
      };
      if (!out.has(row.polityKey)) out.set(row.polityKey, []);
      out.get(row.polityKey).push(pulse);
    }
  }
  return Object.fromEntries(out);
};

// The native worker evaluates at the actual end and each retained monthly
// response tick. A future event cannot affect an earlier tick. Older pulses
// decay from their own date, not from the beginning of the jump.
export const eventPressureSignalsAt = (pulses, monthsBeforeEnd = 0) => {
  const groups = new Map();
  for (const pulse of list(pulses)) {
    if (!isEventPressureIssue(pulse.issue) || !Number.isFinite(pulse.ageMonths)
      || pulse.ageMonths + 0.0001 < monthsBeforeEnd) continue;
    const { ageMonths, ...signal } = pulse;
    const age = Math.max(0, ageMonths - monthsBeforeEnd);
    const factor = Math.pow(signal.persistence, age);
    const scaled = { ...signal, salience: signal.salience * factor, strain: signal.strain * factor, lean: signal.lean * factor };
    if (scaled.salience < 0.15 && scaled.strain < 0.15) continue;
    if (!groups.has(signal.issue)) groups.set(signal.issue, []);
    groups.get(signal.issue).push(scaled);
  }
  const out = [];
  for (const signals of groups.values()) {
    const salience = signals.reduce((sum, item) => sum + item.salience, 0);
    const strain = signals.reduce((sum, item) => sum + item.strain, 0);
    const scale = Math.min(1, MAX_ADDITION_PER_ISSUE / Math.max(salience, strain));
    for (const signal of signals) out.push({ ...signal, salience: Math.floor(signal.salience * scale * 10 + 1e-8) / 10, strain: Math.floor(signal.strain * scale * 10 + 1e-8) / 10 });
  }
  return out;
};
