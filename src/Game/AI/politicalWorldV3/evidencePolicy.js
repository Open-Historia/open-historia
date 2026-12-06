/*! Open Historia - explicit per-run political evidence policy. */
import { readScenarioCanon } from "../../../runtime/scenarioCanon.js";
import { isGameDate } from "../../../runtime/gameDates.js";

// N025 comparison arms. Both authorize the same historical-model priors
// and provisional estimates; only the initial request shape differs.
export const HISTORICAL_EXPERIMENT_POLICIES=Object.freeze(["historical-staged","historical-comprehensive","historical-authoring"]);
export const isHistoricalExperiment=policy=>HISTORICAL_EXPERIMENT_POLICIES.includes(policy);
export const POLITICAL_EVIDENCE_POLICIES=Object.freeze(["strict","saved-actor","simulation",...HISTORICAL_EXPERIMENT_POLICIES]);

// Explicit author opt-in on a detached fresh historical reconstruction.
// Custom/legacy scenarios require that opt-in; a declared alternate or
// fictional universe, or ANY recorded divergence, is out of this experiment.
// Do not modify reference authority, canon configuration, or temporal gates.
export function historicalExperimentAllowed(world,authority,date){
  const canon=readScenarioCanon(world||{}).canonContext;
  return isGameDate(date)&&["historical","custom"].includes(authority?.universeType)
    &&["historical","custom"].includes(canon?.universe?.type)
    &&!authority?.divergenceDate&&!canon?.divergence
    &&authority?.referenceAuthority!=="pre-divergence-only";
}
export function politicalEvidencePolicy(value){
  const policy=value??"strict";
  if(!POLITICAL_EVIDENCE_POLICIES.includes(policy))throw new Error("Unsupported political evidence policy");
  return policy;
}
export function politicalEvidenceInstruction(policy,date){
  switch(politicalEvidencePolicy(policy)){
    case "historical-authoring":
    case "historical-staged":
    case "historical-comprehensive":
      return "The author explicitly selected a historically informed simulation baseline for "+date+". Scenario canon and supplied anchors override your pretrained recollections. The external-reference authority boundary remains unchanged; permission to propose historically informed simulation facts is not permission to introduce reference canon. Use your general historical knowledge of this polity through the scenario date to fill gaps; model recollection is not independently verified evidence. Do not import later events or claim to have retrieved sources. Where exact support, seats, leadership traits, issue positions, organizational attributes or perceptions are unavailable, propose plausible provisional estimates consistent with the political system and known chamber totals. All new facts are unverified generated simulation proposals, not certified historical observations. Do not convert polls into seats, invent filler parties, fabricate citations, overwrite established facts or populate inapplicable fields. Use an explicit unknown reason where no defensible estimate is possible.";
    case "saved-actor":return "The saved political actor is supplied as scenario evidence, not independent historical verification. Use its known offices, roster, chamber and numeric readings in scope. Do not treat unknown or fallback values as facts. Preserve scenario authority; report unsupported gaps.";
    case "simulation":return "The scenario author explicitly authorizes provisional simulation estimates for missing starting political facts, including plausible office/roster and chamber allocations, when scenario evidence does not establish them. These are fictional simulation baselines, not verified historical claims. Respect known canon and chamber totals; do not convert polling into seats, invent source dates, or replace established facts.";
    default:return "Use supplied scenario evidence and only authorized reference history; if a required fact is unavailable, report the evidence gap rather than repeating an empty answer.";
  }
}
