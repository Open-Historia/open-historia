/*! Open Historia - strict ownership policy for pre-enrichment foundation review. */
import { assessPoliticalGenerationNeeds, mergeMissingPoliticalActor } from "../../../runtime/politicalWorldGeneration.js";
import { politicalLandscapeChannels, POLITICAL_SYSTEM_TYPES, POLITICAL_REPRESENTATIONS, POLITICAL_REGIME_CHARACTERS } from "../../../runtime/politicalActors.js";
import { PARTY_ROLES } from "../../../runtime/politics.js";
import { normalizeElectionSchedule } from "../../../runtime/electionSchedule.js";
import { generatedPathOwns } from "../politicalWorldV2/historicalCorrectionStaging.js";
import { nameKey } from "../../../../server/nameKey.js";

const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (v,k) => Object.hasOwn(v || {},k);
const text = v => typeof v === "string" && v.trim().length > 0 && v.length <= 240;
const count = v => Number.isSafeInteger(v) && v >= 0;
const office = v => allowed(v,["name","title"]) && text(v.name) && (!own(v,"title")||text(v.title));
const clone = structuredClone;
const collections = ["parties","powerBlocs"];
const structure = ["form","status","coalitionName","legislature","legislatureSeats","legislatureVacancies","legislatureIndependentSeats","nextElection"];
const refs = ["rulingPartyIds","coalitionPartyIds"];
const offices = ["headOfState","headOfGovernment"];
const system = ["type","representation","regimeCharacter","label","notes"];
const identity = ["id","name","shortName","nameNative","shortNameNative","aliases","role","seats","support","influence","kind","status","leader","founded"];
const optionalStructure = ["legislatureVacancies","legislatureIndependentSeats","nextElection"];
const allowed = (o, keys) => record(o) && Object.keys(o).every(k => keys.includes(k));
const metric = v => record(v) && Object.keys(v).every(k=>["percent","basis"].includes(k))
  && typeof v.percent === "number" && Number.isFinite(v.percent) && v.percent >= 0 && v.percent <= 100
  && v.basis === "generated-estimate";
const nameTokens = e => [e.name,e.shortName,e.nameNative,e.shortNameNative,...(Array.isArray(e.aliases)?e.aliases:[])].filter(text).map(nameKey).filter(Boolean);
const strictNeeds = {behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:true};

// Narrow wire contract; native validators own canonical actor integrity.
export function foundationPatchIssue(patch,{partial=false}={}) {
  if (!allowed(patch,["politicalSystem","government","leader",...collections])) return "Foundation patch contains fields outside acquisition";
  if (own(patch,"leader") && !office(patch.leader)) return "Invalid foundation decision maker";
  if (own(patch,"politicalSystem")) {
    if (!allowed(patch.politicalSystem,system)) return "Invalid foundation political system";
    const enums={type:POLITICAL_SYSTEM_TYPES,representation:Object.values(POLITICAL_REPRESENTATIONS),regimeCharacter:POLITICAL_REGIME_CHARACTERS};
    for (const [k,v] of Object.entries(patch.politicalSystem)) if(enums[k]?!enums[k].includes(v):!text(v))return "Invalid foundation system field: "+k;
  }
  if (own(patch,"government")) {
    if (!allowed(patch.government,[...structure,...offices,...refs])) return "Invalid foundation government fields";
    for (const f of ["form","status","coalitionName","legislature"]) if(own(patch.government,f)&&!text(patch.government[f]))return "Invalid foundation government text: "+f;
    for (const f of offices) if(own(patch.government,f)&&!office(patch.government[f]))return "Invalid foundation office: "+f;
    if(own(patch.government,"nextElection")&&(!record(patch.government.nextElection)||!normalizeElectionSchedule(patch.government.nextElection)))return "Foundation election requires explicit typed date precision";
    for (const f of ["legislatureSeats",...optionalStructure.slice(0,2)]) if (own(patch.government,f) && (!count(patch.government[f]) || (f==="legislatureSeats" && !patch.government[f]))) return "Invalid explicit chamber count: "+f;
    for (const f of refs) if (own(patch.government,f)) {
      const v=patch.government[f];
      if (!Array.isArray(v) || v.length>128 || !v.every(text) || new Set(v).size!==v.length) return "Invalid or duplicate governing reference: "+f;
    }
  }
  for (const k of collections) if (own(patch,k)) {
    const rows=patch[k];
    if (!Array.isArray(rows) || rows.length>128) return "Invalid foundation collection: "+k;
    const ids=new Set();
    for (const e of rows) {
      if (!allowed(e,identity) || !text(e.id) || e.id!==e.id.trim() || ids.has(e.id) || (!partial && !text(e.name))) return "Invalid or duplicate foundation entity: "+k;
      ids.add(e.id);
      if (own(e,"name") && (!text(e.name) || !nameKey(e.name))) return "Invalid foundation entity name";
      for(const f of ["shortName","nameNative","shortNameNative","kind","status","founded"])if(own(e,f)&&!text(e[f]))return "Invalid foundation entity text: "+f;
      if(own(e,"leader")&&!office(e.leader))return "Invalid foundation entity leader";
      if (own(e,"aliases") && (!Array.isArray(e.aliases)||e.aliases.length>24||!e.aliases.every(text))) return "Invalid foundation aliases";
      if (own(e,"seats") && !count(e.seats)) return "Invalid explicit party seats";
      if (own(e,"role") && !PARTY_ROLES.includes(e.role)) return "Invalid foundation party role";
      for (const f of ["support","influence"]) if (own(e,f)&&!metric(e[f])) return "Foundation metric must be an explicit generated-estimate: "+e.id+"."+f;
    }
  }
  return "";
}

export function foundationCompletenessIssues(actor,raw) {
  const issues=assessPoliticalGenerationNeeds(actor,"minimal",strictNeeds);
  for (const channel of politicalLandscapeChannels(actor)) {
    const tokens=new Map();
    for (const e of channel.entities) {
      const source=raw[channel.collection]?.find(row=>row.id===e.id);
      const m=source?.[channel.metric];
      if (!Number.isFinite(m?.percent)||m.percent<0||m.percent>100||m.basis==="native-fallback-estimate") issues.push("Explicit metric missing: "+e.id+"."+channel.metric);
      for (const token of nameTokens(e)) {
        if (tokens.has(token)&&tokens.get(token)!==e.id) issues.push("Ambiguous foundation entity name: "+token);
        tokens.set(token,e.id);
      }
    }
  }
  if (actor.politicalSystem?.representation==="electoral" && Number.isSafeInteger(actor.government?.legislatureSeats)) {
    for (const e of raw.parties??[]) if (!count(e.seats)) issues.push("Explicit seats missing: "+e.id);
  }
  return issues;
}

// Native appliedPaths establish ownership; a closed authored collection
// cannot be replaced. Missing optional accounting fields have a narrow
// explicit exception, never an exception to authored state protection.
export function foundationOwnershipIssue(patch,paths,{source=null,original=null,replace=false,scopes=null}={}) {
  const issue=foundationPatchIssue(patch,{partial:!replace});
  if(issue)return issue;
  const hasScope = name => !scopes || scopes.includes(name);
  if(replace){
    if(!hasScope("representation_roster"))return "Roster replacement requires representation_roster scope";
    for(const k of collections){
      if(own(original,k)||own(patch,k)){
        if(own(source,k)||!generatedPathOwns(paths,k))return "Historical correction cannot replace an authored or unowned "+k+" collection";
        if(!Array.isArray(patch[k]))return "Roster replacement must explicitly supply "+k;
        // A continuing entity keeps its stable ID. A new entity may not
        // silently steal a previous entity's known identity or ID.
        for(const row of patch[k]){
          const prior=(original?.[k]||[]).filter(e=>nameTokens(e).some(token=>nameTokens(row).includes(token)));
          const reused=(original?.[k]||[]).find(e=>e.id===row.id);
          if(prior.length>1||(prior.length===1&&prior[0].id!==row.id)||(reused&&!prior.includes(reused)))return "Roster replacement changes stable identity: "+row.id;
        }
      }
    }
    if(!collections.some(k=>Array.isArray(patch[k])))return "Roster replacement requires a complete collection";
  }
  for(const [root,v] of Object.entries(patch)){
    if(collections.includes(root)){
      if(!hasScope("representation_roster"))return "Foundation correction changed undeclared representation_roster scope";
      for(const row of v){
        const previous=original?.[root]?.find(e=>e.id===row.id);
        if(!replace && original && !previous)return "New foundation entity requires explicit roster replacement: "+row.id;
        for(const f of Object.keys(row).filter(k=>k!=="id")){
          if(!generatedPathOwns(paths,root)&&!generatedPathOwns(paths,root+"["+row.id+"]."+f))return "Historical correction does not own "+root+"["+row.id+"]."+f;
        }
      }
      continue;
    }
    if(root==="government"||root==="politicalSystem"){
      for(const f of Object.keys(v)){
        const scope=root==="politicalSystem"?"political_system":refs.includes(f)?"representation_roster":offices.includes(f)?"officeholders":"government_structure";
        if(!hasScope(scope))return "Foundation correction changed undeclared scope: "+scope;
        const newOptional=Boolean(original)&&root==="government"&&optionalStructure.includes(f)&&!own(source?.government,f)&&!own(original.government,f);
        if(!generatedPathOwns(paths,root+"."+f)&&!newOptional)return "Historical correction does not own "+root+"."+f;
      }
      continue;
    }
    if(!hasScope("officeholders")||!generatedPathOwns(paths,root))return "Historical correction does not own "+root;
  }
  return "";
}

export function mergeFoundationCorrection(original,correction,{replace=false}={}) {
  const out=clone(original);
  for(const [k,v] of Object.entries(correction)){
    if(collections.includes(k)){
      if(replace)out[k]=clone(v);
      else {
        const byId=new Map(v.map(row=>[row.id,row]));
        out[k]=(Array.isArray(out[k])?out[k]:[]).map(row=>byId.has(row.id)?{...row,...clone(byId.get(row.id))}:row);
      }
    }else if(k==="government"||k==="politicalSystem")out[k]={...out[k],...clone(v)};
    else out[k]=clone(v);
  }
  return out;
}

export function foundationRawActor(source,patch,allowEntityExpansion) {
  return mergeMissingPoliticalActor(source,patch,{allowEntityExpansion}).actor;
}
