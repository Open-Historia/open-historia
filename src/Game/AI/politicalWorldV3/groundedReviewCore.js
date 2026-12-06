/*! Open Historia - opt-in grounded Political World V3 historical review boundary. */
import {
  assessPoliticalGenerationNeeds,
  mergeMissingPoliticalActor,
  validatePoliticalGenerationProposal,
} from "../../../runtime/politicalWorldGeneration.js";
import { politicalLandscapeChannels } from "../../../runtime/politicalActors.js";
import { isCanonicalGameDate } from "../../../runtime/gameDates.js";
import { reverifyPoliticalWorldProposalsCore } from "../politicalWorldGeneratorCore.js";
import { generatePoliticalGoverningAlignmentRepairCore } from "../politicalGoverningAlignmentRepairCore.js";

const clone = structuredClone;
const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const collections = ["parties", "powerBlocs"];
const strictNeeds = { behaviorallyCompleteStandard: true, requireRepresentationCoverage: true, reviewLegislativeCoverage: true };
const same = (a, b) => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  return record(a) && record(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => own(b, k) && same(a[k], b[k]));
};
const fail = message => { throw new Error(message); };
const assert = (ok, message) => { if (!ok) fail(message); };

function additions(base, complete, path) {
  assert(record(base) && record(complete), "Invalid grounded record " + path);
  for (const [k,v] of Object.entries(base)) {
    assert(own(complete,k) && same(v,complete[k]), "Protected grounded field changed: " + path + "." + k);
  }
  return Object.fromEntries(Object.entries(complete).filter(([k]) => !own(base,k)).map(([k,v]) => [k,clone(v)]));
}

// The seed is a validated, closed roster. Only record-level missing fields
// can belong to enrichment, not changes within an established fact.
export function groundedEnrichmentDelta(seed, complete) {
  assert(record(seed) && record(complete), "Grounded seed and complete proposal must be objects");
  const delta = {};
  const special = new Set([...collections,"government","politicalSystem"]);
  const other = o => Object.fromEntries(Object.entries(o).filter(([k]) => !special.has(k)));
  Object.assign(delta, additions(other(seed),other(complete),"actor"));
  for (const key of ["government","politicalSystem"]) {
    if (!own(seed,key) && !own(complete,key)) continue;
    const added = additions(seed[key] ?? {},complete[key] ?? {},key);
    if (Object.keys(added).length) delta[key] = added;
  }
  for (const key of collections) {
    const before = seed[key] ?? [], after = complete[key] ?? [];
    assert(Array.isArray(before) && Array.isArray(after) && before.length === after.length, "Protected grounded roster changed: " + key);
    const ids = new Set();
    const rows = before.flatMap(entity => {
      assert(record(entity) && typeof entity.id === "string" && entity.id && !ids.has(entity.id), "Invalid grounded entity id");
      ids.add(entity.id);
      const matches = after.filter(e => e?.id === entity.id);
      assert(matches.length === 1, "Protected grounded entity changed: " + entity.id);
      const added = additions(entity,matches[0],key+"["+entity.id+"]");
      return Object.keys(added).length ? [{id:entity.id,...added}] : [];
    });
    if (rows.length) delta[key] = rows;
  }
  return delta;
}

// Corrections may revise generated values, but may not enlarge their ownership
// surface or remove previously generated fields.
function ownershipShape(patch) {
  return Object.fromEntries(Object.keys(patch).sort().map(key => {
    const value = patch[key];
    if (collections.includes(key)) return [key,value.map(e => [e.id,Object.keys(e).sort()]).sort((a,b)=>a[0].localeCompare(b[0]))];
    if (key === "government" || key === "politicalSystem") return [key,Object.keys(value).sort()];
    return [key,true];
  }));
}

function completeNeeds(actor, raw, depth) {
  const needs = assessPoliticalGenerationNeeds(actor,depth,strictNeeds);
  for (const channel of politicalLandscapeChannels(actor)) {
    for (const entity of channel.entities) {
      const value = raw[channel.collection]?.find(row => row.id === entity.id)?.[channel.metric];
      if (!Number.isFinite(value?.percent) || value.basis === "native-fallback-estimate") needs.push("explicit metric missing: "+entity.id+"."+channel.metric);
    }
  }
  if (actor.politicalSystem?.representation === "electoral" && Number.isSafeInteger(actor.government?.legislatureSeats)) {
    for (const party of raw.parties ?? []) if (!Number.isSafeInteger(party.seats)) needs.push("explicit seats missing: "+party.id);
  }
  return needs;
}

// Detached review only. The caller supplies the currently authorized and
// validated seed and proposal. This does not acquire evidence, certify source
// authenticity, write world state, or authorize application to stale canon.
export async function reviewGroundedPoliticalDraftCore({
  proposal, protectedPatch, polityKey, scenarioDate, depth, historyAuthority,
  scenarioContext = "", contextByPolity = {}, callModel, maxCalls,
  generatedAt, signal, onBatch, onCall,
} = {}) {
  assert(typeof callModel === "function", "Grounded review requires an explicit provider");
  assert(Number.isSafeInteger(maxCalls) && maxCalls >= 1 && maxCalls <= 5, "Grounded review requires a 1..5 call budget");
  assert(historyAuthority?.referenceAllowed === true && isCanonicalGameDate(historyAuthority.cutoffDate)
    && historyAuthority.scenarioStartDate === scenarioDate
    && typeof historyAuthority.cutoffInclusive === "boolean", "Grounded review requires matching explicit historical authority");
  assert(record(proposal) && record(protectedPatch) && Array.isArray(proposal.referenceDates)
    && proposal.referenceDates.length <= 32 && proposal.referenceDates.every(date => typeof date === "string" && isCanonicalGameDate(date)),
  "Grounded proposal and canonical reference dates required");
  if (signal?.aborted) throw signal.reason || new DOMException("Grounded review cancelled", "AbortError");
  const full = clone(proposal), seed = clone(protectedPatch), authority = clone(historyAuthority);
  const scope = {polityKey,scenarioDate,depth,historyAuthority:authority};
  const validate = (actorPatch, existingActor = null) => validatePoliticalGenerationProposal({...full,actorPatch},{...scope,existingActor,allowEntityExpansion:false});
  const seedValidation = validate(seed);
  assert(seedValidation.ok, "Invalid protected seed: " + seedValidation.errors.join("; "));
  const seedNeeds = completeNeeds(seedValidation.actor,seed,"minimal");
  assert(!seedNeeds.length, "Grounded baseline incomplete: " + seedNeeds.join(", "));
  const initial = validate(full.actorPatch);
  assert(initial.ok, "Invalid grounded proposal: " + initial.errors.join("; "));
  const delta = groundedEnrichmentDelta(seed,full.actorPatch);
  const validation = validate(delta,seed);
  assert(validation.ok && same(validation.actor,initial.actor), "Grounded enrichment delta does not reproduce the candidate");
  const needs = completeNeeds(initial.actor,full.actorPatch,depth);
  assert(needs.length === 0, "Grounded actor incomplete: " + needs.join(", "));
  const requireAligned = async actor => {
    const alignment = await generatePoliticalGoverningAlignmentRepairCore({
      scenarioDate,historyAuthority:authority,polities:[polityKey],politicalActors:{byPolity:{[polityKey]:actor}},
      relevanceByPolity:{[polityKey]:{depth}},generatedAt,signal,maxAttempts:1,
      callModel:async()=>fail("Grounded actor requires governing alignment before historical review"),
    });
    assert(alignment.governingAlignmentRepair.requested === 0,
      "Grounded actor requires governing alignment before historical review");
  };
  await requireAligned(seedValidation.actor);
  await requireAligned(initial.actor);
  const initialNeeds = assessPoliticalGenerationNeeds(seedValidation.actor,depth,strictNeeds);
  const item = {polityKey,depth,needs:initialNeeds};
  const entry = {item,proposal:{...full,actorPatch:delta},validation};
  let calls = 0;
  let review;
  const blocked = (status,errors) => ({actorReady:true,ready:false,status,errors,calls,review,reviewedProposal:null});
  try {
    review = await reverifyPoliticalWorldProposalsCore({
      result:{schemaVersion:1,scenarioDate,proposals:[entry],failures:[],warnings:[]},
      scenarioDate,historyAuthority:authority,politicalActors:{byPolity:{[polityKey]:seed}},
      scenarioContext,contextByPolity,allowEntityExpansionByPolity:{[polityKey]:false},
      protectedGeneratedReview:true,generatedAt,signal,onBatch,
      callModel: async (system,history,options) => {
        if (signal?.aborted) throw signal.reason || new DOMException("Grounded review cancelled", "AbortError");
        if (calls >= maxCalls) fail("Grounded historical review call budget exhausted");
        calls++;
        await onCall?.({index:calls,status:"reserved",system,history,options});
        if (signal?.aborted) throw signal.reason || new DOMException("Grounded review cancelled", "AbortError");
        return callModel(system,history,options);
      },
    });
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    return blocked("review-failed",[error.message]);
  }
  const history = review.historicalVerification;
  if (history?.diagnostics?.some(batch => batch.polities?.some(row => row.protectedOwnershipConflict))) {
    return blocked("protected-evidence-conflict",["Historical review challenged a protected or unowned fact; acquire/review evidence separately."]);
  }
  const sentinelRows = history?.diagnostics?.filter(batch => batch.pass === "temporal-sentinel").flatMap(batch => batch.polities ?? []) ?? [];
  if (sentinelRows.length !== 1 || sentinelRows[0].errors?.length || sentinelRows[0].missingFactIds?.length
    || !sentinelRows[0].checkedFactIds?.length) {
    return blocked("review-incomplete",["Native temporal sentinel did not explicitly attest the candidate facts."]);
  }
  const reviewed = review.proposals?.[0];
  if (history?.enabled !== true || history.requested !== 1 || history.failed !== 0
    || review.failures?.length || review.proposals?.length !== 1
    || !["confirmed","corrected"].includes(reviewed?.historicalVerification?.verdict)) {
    return blocked("review-incomplete",["Native historical verification did not resolve the candidate."]);
  }
  try {
    const revised = reviewed.proposal.actorPatch;
    assert(same(ownershipShape(delta),ownershipShape(revised)), "Historical correction changed the generated ownership surface");
    const combined = mergeMissingPoliticalActor(seed,revised,{allowEntityExpansion:false}).actor;
    assert(same(groundedEnrichmentDelta(seed,combined),revised), "Historical correction conflicts with protected seed");
    const final = validate(combined);
    assert(final.ok, "Reviewed actor invalid: " + final.errors.join("; "));
    assert(same(final.actor,reviewed.validation.actor), "Reviewed actor differs from native verification");
    const remaining = completeNeeds(final.actor,combined,depth);
    assert(!remaining.length, "Reviewed actor incomplete: " + remaining.join(", "));
    await requireAligned(final.actor);
    return {actorReady:true,ready:true,status:"reviewed",errors:[],calls,review,reviewedProposal:{...full,actorPatch:combined},validation:final};
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    return blocked("review-conflict",[error.message]);
  }
}
