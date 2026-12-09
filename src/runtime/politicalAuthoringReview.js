/*! Political authoring: native field ownership and read-only review. */
import { electionObligationOf, normalizeElectionSchedule } from "./electionSchedule.js";
import { assessPoliticalLegislativeCoverage } from "./politicalLegislature.js";
import { assessPoliticalRepresentationCoverage, assessPoliticalGenerationNeeds, politicalPublicContextTargets, politicalResponseProfileTargets } from "./politicalWorldGeneration.js";
export const MODERN_DAY_REVIEW_SAMPLE = Object.freeze(["Republic of Latvia", "Federal Republic of Germany", "Argentine Republic", "United States of America", "People's Republic of China", "Russian Federation", "Kingdom of Saudi Arabia", "Swiss Confederation"]);
export const MODERN_DAY_CONCURRENT_REVIEW_SAMPLE=Object.freeze([...MODERN_DAY_REVIEW_SAMPLE,"Republic of India","Republic of Djibouti"]);
const record = v => v && typeof v === "object" && !Array.isArray(v);
const stable = v => Array.isArray(v) ? v.map(stable) : record(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])) : v;
export const samePoliticalAuthoringValue = (a,b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const valueAt = (actor,path) => {
  const match = /^([^.\[]+)(?:\[([^\]]+)\])?(?:\.(.+))?$/.exec(path);
  if (!match) return undefined;
  let value = actor?.[match[1]];
  if (match[2]) value = Array.isArray(value) ? value.find(row=>row?.id===match[2]) : undefined;
  if (match[3]) for (const key of match[3].split(".")) value = record(value) ? value[key] : undefined;
  return value;
};
// A coarse generated provenance entry cannot still claim a manually changed
// parent. Keep untouched exact entries; retire changed/deleted ones. Never
// reconstruct ownership for hidden sibling fields from an old broad stamp.
export const reconcilePoliticalAuthoringProvenance = (before,after) => {
  const provenance = before?.generationProvenance;
  if (!record(provenance?.byPath) || !after) return after;
  const byPath = Object.fromEntries(Object.entries(provenance.byPath).filter(([path])=>{
    const value = valueAt(after,path);
    return value !== undefined && samePoliticalAuthoringValue(valueAt(before,path),value);
  }));
  return {...after,generationProvenance:{...provenance,byPath}};
};

export const reviewPoliticalAuthoring = (actor, depth="full") => {
  const legislative=assessPoliticalLegislativeCoverage(actor);
  const representation=assessPoliticalRepresentationCoverage(actor,{requireGeneratedCoverage:true});
  const election=normalizeElectionSchedule(actor?.government?.nextElection);
  const obligation=electionObligationOf(actor?.government);
  const electionReview=typeof election==="string"&&!obligation ? "legacy-unresolved" : obligation?.kind==="unspecified" ? "unspecified-kind" : "";
  const needs=assessPoliticalGenerationNeeds(actor,depth,{behaviorallyCompleteStandard:true,requireRepresentationCoverage:true});
  const publicContext=politicalPublicContextTargets(actor,depth);
  const responseProfiles=politicalResponseProfileTargets(actor,{requireIssueCoverage:true});
  return {legislative,representation,electionReview,needs,publicContext,responseProfiles};
};

// Review evidence, not a second acceptance gate. Equal seat and support shares
// can be legitimate; flag suspicious copying without overriding authored canon.
export const reviewPoliticalActorQuality = actor => {
  const parties = Array.isArray(actor?.parties) ? actor.parties : [];
  const blocs = Array.isArray(actor?.powerBlocs) ? actor.powerBlocs : [];
  const chamber = assessPoliticalLegislativeCoverage(actor);
  const seatShareMirroring = actor?.politicalSystem?.representation === "electoral"
    && chamber.status === "accounted" && parties.length >= 4
    && parties.filter(p=>Number(p.seats)>0).length >= 3
    && parties.every(p=>p.support?.basis==="generated-estimate"
      && typeof p.support.percent==="number" && p.seats!=null
      && Math.abs(p.support.percent-100*Number(p.seats)/chamber.capacity)<=0.01);
  const rows = [...parties,...blocs];
  const chars = value => Array.isArray(value)?value.reduce((sum,v)=>sum+chars(v),0):typeof value==="string"?value.trim().length:0;
  return {parties:parties.length,powerBlocs:blocs.length,seatShareMirroring,
    publicContextCharacters:rows.reduce((sum,p)=>sum+chars(p.publicDescription)+chars(p.publicPriorities)+chars(p.publicForeignPolicy),0)};
};
