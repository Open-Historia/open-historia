/*! Pure review planner for migrating authored diplomatic facts into native scenario ledgers.
 * No persistence, AI requests, campaign mutation, or implicit conflict resolution.
 */
import { compilePregameBootstrapCandidate, PREGAME_BOOTSTRAP_CONTRACT_VERSION } from "../Game/AI/pregameBootstrapCompiler.js";
import { relationPairKey } from "../Game/AI/nativeDiplomaticDirector.js";
import { normalizeEvents, normalizeWorldState } from "./gameState.js";
import { compareGameDates, parseGameDate } from "./gameDates.js";
import { PREHISTORY_UPDATE_FAMILIES } from "./scenarioPrehistory.js";
import { planLegacyScenarioDiplomacy } from "./scenarioDiplomacyLifecycle.js";

const list = value => Array.isArray(value) ? value : [];
const clean = value => String(value ?? "").trim().replace(/\s+/gu, " ");
const isDiplomacy = fact => ["relation", "agreement"].includes(fact?.kind);
const refused = reason => ({ ok: false, reason, patch: null });
const compile = (world, facts, eventIdsByRef, startDate) => compilePregameBootstrapCandidate({
  candidate: { contractVersion: PREGAME_BOOTSTRAP_CONTRACT_VERSION, facts },
  world, eventIdsByRef, startDate, round: 1,
});
const ordered = rows => [...rows].sort((a,b) => a.id.localeCompare(b.id));

export function planScenarioDiplomacyReconciliation({ world = {}, startDate = "" } = {}) {
  const history = world.prehistory;
  const updates = history?.updates;
  const all = list(updates?.canonicalUpdates);
  const facts = all.filter(isDiplomacy);
  if (list(updates?.relationUpdates).length || list(updates?.agreementUpdates).length) {
    return planLegacyScenarioDiplomacy({world,startDate,planSemantic:planScenarioDiplomacyReconciliation,compileSemantic:compile});
  }
  if (PREHISTORY_UPDATE_FAMILIES.some(family => family !== "canonicalUpdates" && list(updates?.[family]).length)) {
    return refused("Legacy lifecycle updates require explicit compatibility review before reconciliation.");
  }
  if (!facts.length) return { ok: true, patch: null, receipt: [] };
  if (!parseGameDate(startDate)) return refused("A valid saved scenario start date is required.");

  // Preserve the actual event IDs that the existing stored-history path uses.
  // Do not silently strip ambiguous or stale references while moving ownership.
  const eventIdsByRef = new Map();
  const eventIds = new Set();
  for (const entry of list(history?.events)) {
    if (!parseGameDate(entry?.date) || compareGameDates(entry.date, startDate) >= 0) continue;
    const { ref, ...stored } = entry;
    const event = normalizeEvents([{...stored, source: "pregame"}])[0];
    if (!event || !entry.id || event.id !== entry.id || eventIds.has(event.id)) {
      return refused("Starting history contains missing or duplicate stable event IDs.");
    }
    eventIds.add(event.id);
    if (ref) {
      if (eventIdsByRef.has(ref)) return refused("Starting history contains duplicate event references.");
      eventIdsByRef.set(ref, event.id);
    }
  }
  for (const fact of facts) {
    if (list(fact.sourceEventRefs).some(ref => !eventIdsByRef.has(ref))) {
      return refused("Historical event reference must be reviewed for fact " + fact.ref + ".");
    }
  }

  const base = normalizeWorldState(world);
  const relations = list(world.relations).slice();
  const agreements = list(world.agreements).slice();
  // The normalizer can deduplicate or bound a ledger. Refuse migration if it
  // would mask existing malformed/duplicate records or exceed native capacity.
  if (base.relations.length !== relations.length || base.agreements.length !== agreements.length) {
    return refused("Existing diplomatic ledgers need identity or capacity review.");
  }
  if (new Set(base.relations.map(row=>row.id)).size !== relations.length ||
      new Set(base.agreements.map(row=>row.id)).size !== agreements.length) {
    return refused("Existing diplomatic ledgers contain ambiguous canonical IDs.");
  }
  const result = compile(world, facts, eventIdsByRef, startDate);
  if (!result.ok) return refused(result.error);
  const receipt = result.receipt.facts;
  if (receipt.length !== facts.length || receipt.some(row=>!["applied","merged"].includes(row.outcome))) {
    return refused("Not every diplomatic fact compiled into a native record.");
  }
  for (const item of receipt) {
    const fact = facts.find(row=>row.ref===item.ref);
    const relation = item.kind === "relation";
    const target = relation ? relations : agreements;
    const projected = relation ? result.projectedWorld.relations : result.projectedWorld.agreements;
    const record = projected.find(row=>row.id===item.canonicalId);
    if (!fact || !record) return refused("Compiler receipt does not identify a native record.");
    // Restatement may intentionally keep existing canon's wording at runtime.
    // A permanent migration must not silently destroy the author's other text.
    if (relation ? (clean(fact.summary) && clean(fact.summary)!==clean(record.summary)) :
      (clean(fact.title)!==clean(record.title) || (clean(fact.terms) && clean(fact.terms)!==clean(record.terms)))) {
      return refused("Conflicting authored wording requires review for fact " + fact.ref + ".");
    }
    const sources = list(fact.sourceEventRefs).map(ref=>eventIdsByRef.get(ref));
    if (sources.some(id=>!list(record.sourceEventIds).includes(id))) {
      return refused("Historical provenance could not be preserved for fact " + fact.ref + ".");
    }
    if (item.outcome === "applied") target.push(record);
    else {
      const matches = target.flatMap((row,index) => {
        const match = relation
          ? relationPairKey(row.a,row.b,base) === relationPairKey(record.a,record.b,base)
          : (row.id || "agreement-"+index) === record.id;
        return match ? [index] : [];
      });
      if (matches.length !== 1) return refused("Native record identity is ambiguous for fact " + fact.ref + ".");
      if (list(target[matches[0]].sourceEventIds).some(id=>!list(record.sourceEventIds).includes(id))) {
        return refused("Existing historical provenance would be lost for fact " + fact.ref + ".");
      }
      // Preserve unknown authoring extensions on an existing record.
      target[matches[0]] = {...target[matches[0]], ...record};
    }
  }
  const remaining = all.filter(fact=>!isDiplomacy(fact));
  const patch = { relations, agreements, prehistory: {...history, materializedDiplomacy:"semantic", updates:{...updates,canonicalUpdates:remaining}} };
  const migrated = {...world,...patch};
  const normalized = normalizeWorldState(migrated);
  if (normalized.relations.length !== relations.length || normalized.agreements.length !== agreements.length) {
    return refused("Reconciled diplomatic ledgers exceed native bounds or contain duplicate identities.");
  }
  // Verify the native projection, not just cardinality. Existing rows which
  // lack stored IDs retain their original positions; unrelated raw rows remain
  // byte-equivalent. Compiler sorting must not change their inferred IDs.
  if (JSON.stringify(ordered(normalized.relations)) !== JSON.stringify(ordered(result.projectedWorld.relations)) ||
      JSON.stringify(ordered(normalized.agreements)) !== JSON.stringify(ordered(result.projectedWorld.agreements))) {
    return refused("Reconciled diplomatic ledgers do not preserve the native starting projection.");
  }
  // Check the complete semantic bootstrap, including the non-diplomatic
  // facts we did not migrate. Their generated IDs and cross-domain state must
  // remain identical, not just the two ledgers that we moved.
  const originalStart = compile(world, all, eventIdsByRef, startDate);
  const migratedStart = remaining.length ? compile(migrated, remaining, eventIdsByRef, startDate) :
    {ok:true,projectedWorld:normalized};
  if (!originalStart.ok || !migratedStart.ok) {
    return refused(originalStart.error || migratedStart.error || "Complete starting-state verification failed.");
  }
  for (const family of ["relations","agreements","wars","puppets","storylines"]) {
    if (JSON.stringify(ordered(originalStart.projectedWorld[family])) !==
        JSON.stringify(ordered(migratedStart.projectedWorld[family]))) {
      return refused("Reconciliation would change the starting " + family + " ledger.");
    }
  }
  return { ok: true, patch, receipt };
}
