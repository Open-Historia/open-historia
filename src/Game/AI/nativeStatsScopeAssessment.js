/*! Open Historia - bounded, reviewed territorial repair suggestions. No state writes. */
import { normalizeNativeScopeReview } from "../../runtime/nativeStatsScopeReview.js";
import { extractJsonPayload, unwrapMimickedToolCall } from "./jsonSalvage.js";

const MAX_ROWS=24, MAX_CANDIDATES=160;
const record=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const requireExact=(value,keys)=>{
  if(!record(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))
    throw new Error("The assessment returned unexpected fields.");
};
const note=(value,max=500)=>{
  if(typeof value!=="string"||!value.trim()||value.length>max)
    throw new Error("The assessment did not explain its estimate.");
  return value.trim();
};
const bounded=(value,max)=>String(value??"").slice(0,max);
const regionDetails=region=>({id:region.id,name:region.name,baseOwner:region.baseOwner,sovereign:region.sovereign,
  ...(Number.isFinite(region.lat)&&Number.isFinite(region.lng)?{lat:region.lat,lng:region.lng}:{})});
const mappingSource="Current map: unique exact-name matches, reviewed as identity suggestions rather than historical proof.";
const estimateSource="Statistics AI estimate for previously unassessed territory; not a verified historical measurement.";
const toolFor=(legacy)=>({
  name:legacy?"suggest_territorial_identity":"estimate_unassessed_territory",
  description:legacy?"Suggest only the unresolved previous component identities. No economic changes.":"Estimate only the listed, eligible unassessed components. No economic changes to retained territory.",
  schema:{type:"object",additionalProperties:false,required:["status","reason","rows"],properties:{
    status:{type:"string",enum:["estimate","insufficient"]},
    reason:{type:"string",maxLength:500},
    rows:{type:"array",maxItems:MAX_ROWS,items:{type:"object",additionalProperties:false,
      required:legacy?["geography","regionIds"]:["geography","group","population","gdpPerCapita","basis"],
      properties:legacy?{geography:{type:"string"},regionIds:{type:"array",minItems:1,maxItems:MAX_CANDIDATES,items:{type:"string"}}}:
        {geography:{type:"string"},group:{type:"string",enum:["core","integrated","overseas/dependent"]},
          population:{type:"integer",minimum:0},gdpPerCapita:{type:"number",exclusiveMinimum:0},basis:{type:"string",maxLength:350}},
    }},
  }},
});

const decode=(response,tool)=>{
  const raw=typeof response==="string"?response:response?.rawText;
  const result=response?.toolInput??unwrapMimickedToolCall(extractJsonPayload(raw),tool.name);
  requireExact(result,["status","reason","rows"]);
  const reason=note(result.reason);
  if(!Array.isArray(result.rows)||result.rows.length>MAX_ROWS)throw new Error("The assessment did not return valid rows.");
  if(result.status==="insufficient"&&result.rows.length===0)throw new Error(reason);
  if(result.status!=="estimate")throw new Error("The assessment did not establish a usable proposal.");
  return {...result,reason};
};

const draftRequest=(draft,legacy,rows,candidates)=>{
  const tool=toolFor(legacy);
  const scope=draft.scopeDraft;
  const previous=draft.expectedPrevious;
  const regions=draft.basis.territory.scopeRegions??[];
  const byId=new Map(regions.map(region=>[region.id,region]));
  const mapped=draft.basis.scopeReview?.membership??previous.continuity?.territorialMembership??[];
  // A small number of established examples supplies the era/accounting scale.
  // Never send the entire economic ledger for rewriting.
  const reference=legacy?[]:previous.territorialComponents.filter(row=>mapped.some(m=>m.geography===row.geography))
    .filter(row=>scope.rows.some(r=>r.regionIds.some(id=>byId.get(id)?.baseOwner===byId.get(mapped.find(m=>m.geography===row.geography)?.regionIds[0])?.baseOwner)))
    .slice(0,12);
  return {tool,systemPrompt:[
    "Prepare a non-authoritative territorial reconciliation draft in a strategy simulation. The player will approve it. Do not write world state.",
    "Respect the supplied campaign canon and map. Do not silently substitute modern borders. Never infer identity merely from equal counts; if a defensible suggestion is not possible return status insufficient with a reason and rows [].",
    legacy?"Map only the listed unresolved old component names to exact supplied candidate region IDs. Use geographical identity and campaign evidence, not approximate economic size. Do not map any already-matched region, invent IDs, or return economic values. Multiple region IDs are permitted only when they genuinely represent that old component. Return exactly one row for each unresolved component.":
    "Estimate only the listed previously unassessed new territories as of the campaign date. Preserve every existing component. Population is an integer; GDP per capita is positive in nominal 2026 USD equivalent, consistent with the established campaign accounting scale. Core, integrated, or overseas/dependent describes its actual relationship to the polity. Do not value existing or donor territory, guess a zero population, or use modern figures inconsistent with canon. If genuinely uninhabited use population 0 and GDP per capita 1 as the native sentinel. Explain the assumptions and uncertainty in each basis; never claim an audited source. Return exactly one row per listed component.",
    "Return only the structured tool result. Use status estimate with reason and complete rows, or insufficient with reason and rows [].",
  ].join("\n"),userMessage:JSON.stringify({
    country:draft.basis.country,date:draft.basis.date,
    ...(legacy?{unresolved:rows.map(r=>r.geography),candidates:candidates.map(regionDetails)}:
      {unassessed:rows.map(r=>({geography:r.geography,regions:r.regionIds.map(id=>regionDetails(byId.get(id)??{id,name:r.geography}))})),
        establishedPopulation:previous.population?.total,establishedGdp:previous.economy?.gdp,
        establishedExamples:reference}),
    campaignCanon:bounded(draft.scopeContext,10000),
  })};
};

const legacyInput=async(draft,ask,signal)=>{
  const {membership,regions}=draft.scopeDraft;
  const missing=membership.filter(row=>!row.regionIds.length);
  const claimed=new Set(membership.flatMap(row=>row.regionIds));
  const candidates=regions.filter(region=>!claimed.has(region.id));
  const validIds=new Set(regions.map(r=>r.id));
  if(membership.some(row=>row.regionIds.some(id=>!validIds.has(id))))throw new Error("A suggested region is no longer on the map.");
  let source=mappingSource;
  let rows=membership;
  if(missing.length){
    if(missing.length>MAX_ROWS||!candidates.length||candidates.length>MAX_CANDIDATES)
      throw new Error("There are too many uncertain regions for a safe automatic match.");
    const request=draftRequest(draft,true,missing,candidates);
    const response=await ask(request,signal);signal?.throwIfAborted();
    const result=decode(response,request.tool);
    const unmatched=new Set(missing.map(r=>r.geography)),allowed=new Set(candidates.map(r=>r.id)),matches=new Map();
    for(const row of result.rows){
      requireExact(row,["geography","regionIds"]);
      if(!unmatched.has(row.geography)||matches.has(row.geography)||!Array.isArray(row.regionIds)||!row.regionIds.length
        ||row.regionIds.length>MAX_CANDIDATES)throw new Error("The assessment did not match each unresolved territory exactly once.");
      for(const id of row.regionIds){
        if(!allowed.has(id)||claimed.has(id))throw new Error("The assessment reused or invented a region.");
        claimed.add(id);
      }
      matches.set(row.geography,row.regionIds);
    }
    if(matches.size!==missing.length)throw new Error("Some previous territories could not be matched.");
    rows=membership.map(row=>({geography:row.geography,regionIds:matches.get(row.geography)??row.regionIds}));
    source=mappingSource+" AI-suggested matches for unresolved names: "+result.reason;
  }
  return normalizeNativeScopeReview(draft.expectedPrevious,{source,membership:rows,additions:[]});
};

const additionsInput=async(draft,ask,signal)=>{
  const rows=draft.scopeDraft.rows;
  if(!rows.length||rows.length>MAX_ROWS)throw new Error("There are too many unassessed territories for one safe estimate.");
  const request=draftRequest(draft,false,rows,[]);
  const response=await ask(request,signal);signal?.throwIfAborted();
  const result=decode(response,request.tool);
  const targets=new Map(rows.map(row=>[row.geography,row])),seen=new Set(),additions=[];
  for(const row of result.rows){
    requireExact(row,["geography","group","population","gdpPerCapita","basis"]);
    const target=targets.get(row.geography);
    if(!target||seen.has(row.geography))throw new Error("The estimate included a territory outside the requested new components.");
    seen.add(row.geography);
    additions.push({regionIds:target.regionIds,group:row.group,population:row.population,gdpPerCapita:row.gdpPerCapita,
      source:estimateSource+" "+note(row.basis,350)});
  }
  if(seen.size!==targets.size)throw new Error("Some new territories could not be estimated.");
  const previous=draft.basis.scopeReview;
  return normalizeNativeScopeReview(draft.expectedPrevious,{...previous,
    source:previous?.source??"Saved native territorial membership; "+estimateSource,
    additions:[...(previous?.additions??[]),...additions]});
};

// The initial native preview can already be complete, in which case there is
// no provider call. At most one explicit assessment per missing stage, never
// a full-ledger recalibration, no retries or background requests. Re-enter the
// existing native stale-basis/previous-sheet checks for every draft submission.
export const prepareNativeScopeAssessment=async({initial,ask,propose,signal}={})=>{
  let draft=initial;
  const stages=new Set();
  while(draft?.scopeDraft){
    signal?.throwIfAborted();
    const kind=draft.scopeDraft.kind;
    if(stages.has(kind)||!["legacy","additions"].includes(kind))
      return {...draft,scopeProblem:"The territories could not be reconciled safely."};
    stages.add(kind);
    let input;
    try{
      input=await (kind==="legacy"?legacyInput:additionsInput)(draft,ask,signal);
    }catch(error){
      signal?.throwIfAborted();
      return {...draft,scopeProblem:String(error?.message??"No usable territorial assessment was returned.")};
    }
    signal?.throwIfAborted();
    draft=await propose(input,draft);
  }
  return draft;
};
