// Native continuity gate for scenario-defined National Stats. An AI may judge
// values when there is new target-country canon, but elapsed time alone does
// not authorize rewriting an established sheet.
import { compareGameDates, isGameDate } from "../../runtime/gameDates.js";

const clean = (value) => String(value ?? "").trim();
const array = (value) => Array.isArray(value) ? value : [];
const MAX_EVIDENCE_IDS = 96;
const MAX_NEW_EVIDENCE = 12;

// Retain every accepted ID still in the bounded live window before evicting
// compacted or older IDs. Preserve the v1 order for ordinary chronological
// history so existing fingerprints remain compatible.
const retainEvidenceIds = (ids, trackedIds) => {
  const unique = [...new Set(ids)];
  if (unique.length <= MAX_EVIDENCE_IDS) return unique;
  const tracked = new Set(trackedIds);
  let remove = unique.length - MAX_EVIDENCE_IDS;
  return unique.filter(id => {
    if (remove > 0 && !tracked.has(id)) { remove--; return false; }
    return true;
  }).slice(-MAX_EVIDENCE_IDS);
};

const hash = (value) => {
  let n = 2166136261;
  for (const ch of String(value)) {
    n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  }
  return (n >>> 0).toString(36);
};

// What a sheet with no fingerprint has already taken in, when it says what day it
// was assessed: everything up to that day, and what it names as accounted. A
// scenario's own starting figures are such a sheet, assessed on the first day.
// Without this nothing was ever new to one, and its figures stood still for the
// whole campaign (issue #1077: the same GDP, population and indices after four
// years). One that does not say its day keeps the older rule (legacy-baseline).
const datedBaseline = (prior) => !clean(prior?.customStatFingerprint) && isGameDate(clean(prior?.assessedDate));

// `concernsTarget(event)`: whether the event is about the country, by its
// structure (statsEventEvidence.js eventConcernsTarget): the parties its
// operations name, its combatants, its places, the player's own events. Never
// its words.
export const buildCustomStatContinuity = ({
  events = [], prior = null, currentState = {}, concernsTarget = () => false,
} = {}) => {
  const eligible = [];
  for (const event of array(events)) {
    const id = clean(event?.id);
    if (!id) continue;
    if (!concernsTarget(event)) continue;
    eligible.push(event);
  }
  const tracked = [...new Map(eligible.map(event => [clean(event.id), event])).values()].slice(-MAX_EVIDENCE_IDS);
  const trackedIds = tracked.map(event => clean(event.id));
  const dated = datedBaseline(prior);
  const accounted = new Set(array(prior?.accountedEventIds).map(clean));
  const priorIds = dated
    ? tracked.filter((event) => accounted.has(clean(event.id)) || !isGameDate(clean(event.date))
      || compareGameDates(clean(event.date), clean(prior.assessedDate)) <= 0).map((event) => clean(event.id))
    : array(prior?.customStatEvidenceIds).map(clean).filter(Boolean);
  const before = new Set(priorIds);
  const newEvents = tracked.filter((event) => !before.has(clean(event.id)));
  // Consolidation removes old individual events from the live events list.
  // Never mistake that compaction for a reversal of country conditions.
  const ids = retainEvidenceIds([...priorIds, ...trackedIds], trackedIds);
  const fingerprint = `custom-stats-v1-${hash(JSON.stringify({ ids, state: currentState }))}`;
  return {
    fingerprint,
    evidenceIds: ids,
    // Drain bounded pending evidence oldest first, rather than starving an earlier event.
    freshEvents: newEvents.slice(0, MAX_NEW_EVIDENCE),
    priorEvidenceIds: priorIds,
    trackedIds,
    currentState,
    newEventCount: newEvents.length,
    sinceBaseline: dated,
  };
};

// An accepted incremental assessment consumes only the native-selected events
// actually sent. Its fingerprint still uses the old v1 hash shape; untouched
// prior saves need no migration. First baseline establishment is different:
// the current canon is its anchor, not a historical sequence to replay.
export const acceptedCustomStatContinuity = (evidence, shown, { prior = null, reason = "" } = {}) => {
  if (!clean(prior?.customStatFingerprint) && !(evidence.sinceBaseline && array(shown).length)) return {
    customStatFingerprint: evidence.fingerprint,
    customStatEvidenceIds: evidence.evidenceIds,
  };
  // Repairing missing independent readings is not a reassessment of already
  // established values. Keep pending evidence available for a later assessment.
  if (reason === "incomplete-baseline" && clean(prior?.customStatFingerprint)) return {
    customStatFingerprint: prior.customStatFingerprint,
    customStatEvidenceIds: array(prior.customStatEvidenceIds),
  };
  const allowed = new Set(array(evidence.freshEvents).map(event => clean(event.id)));
  const accepted = array(shown).map(event => clean(event?.id)).filter(id => allowed.has(id));
  const ids = retainEvidenceIds([...evidence.priorEvidenceIds, ...accepted], evidence.trackedIds);
  return {
    customStatFingerprint: "custom-stats-v1-" + hash(JSON.stringify({ ids, state: evidence.currentState })),
    customStatEvidenceIds: ids,
  };
};

// The old baseline wins on the first observation of this new native contract.
// Importing every 2026 event into a July 2029 rating would replay old news,
// whereas preserving the assessed values and sealing their current evidence is
// a lossless continuity migration. The explicit hard-audit switch remains.
export const customStatRefreshDecision = ({
  previousValues = {}, requiredKeys = [], prior = null, current = null, hardAudit = false,
} = {}) => {
  if (hardAudit) return { regenerate: true, reason: "authorized-hard-audit" };
  // Native-only presentation cards have no AI-authored custom values. Their
  // country's backend is initialized separately; no empty-key reroll loop.
  if (requiredKeys.length && requiredKeys.some((key) => !Object.hasOwn(previousValues, key))) {
    return { regenerate: true, reason: "incomplete-baseline" };
  }
  if (current?.sinceBaseline && current.newEventCount) return { regenerate: true, reason: "changed-canonical-evidence" };
  if (!clean(prior?.customStatFingerprint)) return { regenerate: false, migrate: true, reason: "legacy-baseline" };
  if (!current?.newEventCount && prior.customStatFingerprint === current?.fingerprint) {
    return { regenerate: false, migrate: false, reason: "unchanged-canonical-evidence" };
  }
  return { regenerate: true, reason: "changed-canonical-evidence" };
};

// Even a very long title must not starve all later pending events. An
// individual line always fits the minimum supported 500-character budget.
const evidenceLine = (event, index) => ("- [" + (index + 1) + "] [" + clean(event?.id) + "] " + clean(event?.date) + ": " + clean(event?.title).slice(0, 160) + " — " + clean(event?.description).slice(0, 360)).slice(0, 499);
export const selectFreshCustomStatEvidence = (events, { maxChars = 4400, most = MAX_NEW_EVIDENCE } = {}) => {
  let remaining = Math.max(500, maxChars);
  const out = [];
  for (const event of array(events).slice(0, most)) {
    const text = evidenceLine(event, out.length);
    if (text.length + 1 > remaining) break;
    out.push(event);
    remaining -= text.length + 1;
  }
  return out;
};

export const describeFreshCustomStatEvidence = (events, options = {}) =>
  selectFreshCustomStatEvidence(events, options).map(evidenceLine).join("\n") || "No new event text in this bounded window; evaluate only the newly changed canonical state.";
