/*! Open Historia - optional, narrator-only Political World reference and preview tools. */
import { isSimulationAudience } from "./audience.js";
import { readPoliticalReferencePage, politicalReferenceKey } from "./politicalReferences.js";
import { POLITICAL_ACTOR_GENERATED_ARG_GUIDANCE, POLITICAL_ACTOR_GENERATED_OP_EXAMPLES } from "../../runtime/politicalActorOps.js";
import { isCanonicalGameDate, compareGameDates } from "../../runtime/gameDates.js";
import { validateEventPressure } from "../../runtime/politicalEventPressure.js";
import { reshelveJumpAnswer } from "./jumpAnswerShelves.js";
import { preparePoliticalClaimContext, politicalImpactCompletenessIssues } from "./politicalImpactCompleteness.js";
import { settleGeneratedPoliticalEvent } from "./politicalClaimRepair.js";

const list = value => Array.isArray(value) ? value : [];
const record = value => value && typeof value === "object" && !Array.isArray(value);
const error = message => ({error:message});
const text = value => typeof value === "string" ? value : "";
const offset = value => value === undefined || (Number.isSafeInteger(value) && value >= 0);
const parameters = (properties,required) => ({type:"object",properties,required,additionalProperties:false});
const tool = (name,description,properties,required) => ({name,description,schema:parameters(properties,required)});

export const POLITICAL_WORLD_LOOKUP_TOOLS = Object.freeze([
  tool("political_references","Read exact canonical party/bloc IDs, government offices, election obligation and current support/influence/seats for up to three polities. Page omitted rows by next offsets.",{
    requests:{type:"array",items:parameters({polity:{type:"string"},partyOffset:{type:"integer"},blocOffset:{type:"integer"}},["polity"])}
  },["requests"]),
  tool("political_operation_contract","Read native argument examples and dependency rules for up to six generated political operations. Native-derived pressure/disposition setters are not generated operations.",{
    ops:{type:"array",items:{type:"string"}}
  },["ops"]),
  tool("preview_political_outcomes","Read-only technical preview of up to six dated proposed events against this segment's starting Political World. Return a JSON string containing events with date/title/description/concerns/politicalClaims and impacts.politicalActorOps/politicalPressureSignals. Reports refusals and missing consequences; not final approval.",{
    proposalJson:{type:"string"}
  },["proposalJson"])
]);
export const POLITICAL_WORLD_LOOKUP_NAMES = Object.freeze(POLITICAL_WORLD_LOOKUP_TOOLS.map(entry=>entry.name));

export const previewPoliticalOutcomes = (world, proposalJson, {originDate,targetDate}={}) => {
  if(typeof proposalJson!=="string"||proposalJson.length>32000)return error("Provide a proposal JSON string of at most 32000 characters.");
  let proposal;
  try { proposal=JSON.parse(proposalJson); } catch { return error("Invalid proposal JSON."); }
  if(!record(proposal)||!Array.isArray(proposal.events)||!proposal.events.length||proposal.events.length>6)return error("Provide one to six proposed events.");
  let total=0;
  for(const event of proposal.events){
    if(!record(event)||!isCanonicalGameDate(event.date)||
       (isCanonicalGameDate(originDate)&&compareGameDates(event.date,originDate)<0)||
       (isCanonicalGameDate(targetDate)&&compareGameDates(event.date,targetDate)>0))return error("Every proposal event must have a date inside this segment.");
    if(event.impacts!==undefined&&!record(event.impacts))return error("Event impacts must be an object.");
    const ops=event.impacts?.politicalActorOps;
    if(ops!==undefined&&(!Array.isArray(ops)||ops.length>24||ops.some(op=>!record(op))))return error("Provide at most 24 packed political operations per event.");
    total+=list(ops).length;
  }
  if(total>48)return error("Provide at most 48 political operations per preview.");
  // Use the same event-local claim decoder as a real jump. No prose inference.
  const candidate=reshelveJumpAnswer(proposal).payload;
  if(candidate.events.some(event=>list(event.impacts?.politicalActorOps).length>24)||candidate.events.reduce((sum,event)=>sum+list(event.impacts?.politicalActorOps).length,0)>48)return error("Too many political operations after decoding event-local impacts.");
  const claimContext=preparePoliticalClaimContext(candidate);
  if(claimContext.error)return error(claimContext.error);
  const eventNumbers=new Map(candidate.events.map((event,index)=>[event,index+1]));
  candidate.events.sort((a,b)=>compareGameDates(a.date,b.date)||eventNumbers.get(a)-eventNumbers.get(b));
  const baseline=structuredClone(world);
  let next=baseline;
  const events=[];
  for(const event of candidate.events){
    const ops=list(event.impacts?.politicalActorOps);
    const unknown=ops.filter(op=>!politicalReferenceKey(next,op.polityKey));
    event.impacts={...(event.impacts??{}),politicalActorOps:ops.filter(op=>!unknown.includes(op))};
    const settled=settleGeneratedPoliticalEvent(next,event);
    next=settled.world;
    event.impacts.politicalActorOps=settled.operations;
    const pressure=validateEventPressure(event,next);
    events.push({eventNumber:eventNumbers.get(event),acceptedOps:settled.operations.length,
      refused:[...unknown.map(op=>({op:op.op,polityKey:op.polityKey,reason:"No unambiguous active Political Actor in this preview."})),...settled.refused],
      adjusted:settled.adjusted,pressure:{accepted:pressure.rows.length,error:pressure.error||""}});
  }
  const issues=politicalImpactCompletenessIssues(candidate,{world:baseline,claimContext})
    .map(issue=>({...issue,eventNumber:eventNumbers.get(candidate.events[issue.index])??null}));
  return {events,issues,authority:"Technical Political World preview only; not authorization or final transaction approval. Other world impacts, player authority and authored requirements are checked at acceptance."};
};

export const withPoliticalWorldLookups = (base,{world,audience,originDate,targetDate,enabled=true}={}) => {
  if(!enabled||!base||!isSimulationAudience(audience)||!Object.keys(world?.politicalActors?.byPolity??{}).length)return base;
  return {...base,tools:[...list(base.tools),...POLITICAL_WORLD_LOOKUP_TOOLS],execute:async(name,args)=>{
    if(name==="political_references"){
      const requests=args?.requests;
      if(!Array.isArray(requests)||!requests.length||requests.length>3||requests.some(row=>!record(row)||!text(row.polity).trim()||!offset(row.partyOffset)||!offset(row.blocOffset)))return error("Request one to three exact polity names with optional nonnegative page offsets.");
      return {actors:requests.map(row=>readPoliticalReferencePage(world,row.polity,{partyOffset:row.partyOffset,blocOffset:row.blocOffset,maxChars:4000})),authority:"Read-only canonical evidence."};
    }
    if(name==="political_operation_contract"){
      const ops=args?.ops;
      if(!Array.isArray(ops)||!ops.length||ops.length>6||ops.some(op=>typeof op!=="string"||!Object.hasOwn(POLITICAL_ACTOR_GENERATED_OP_EXAMPLES,op)))return error("Request one to six generated operations from: "+Object.keys(POLITICAL_ACTOR_GENERATED_OP_EXAMPLES).join(", "));
      return {guidance:POLITICAL_ACTOR_GENERATED_ARG_GUIDANCE.split("\n").filter(line=>!line.startsWith("- ")||ops.some(op=>line.startsWith("- "+op+" argsJson="))).join("\n")};
    }
    if(name==="preview_political_outcomes"){
      try { return previewPoliticalOutcomes(world,args?.proposalJson,{originDate,targetDate}); }
      catch { return error("Preview could not be completed; check the proposal's event and operation shapes."); }
    }
    return base.execute(name,args);
  }};
};

// Optional declarations must not crowd out previously selected folded riders.
export const selectPoliticalLookupSet = (base,rich,{ceiling,measure}={}) =>
  rich!==base&&typeof measure==="function"&&Number.isFinite(ceiling)&&measure(list(rich?.tools))<=ceiling ? rich : base;

export const politicalLookupInstruction = lookups => list(lookups?.tools).some(entry=>entry.name==="political_references")
  ? "Political World tools: reuse inline exact IDs where sufficient. Otherwise batch political_references for affected actors; political_operation_contract supplies exact argument shapes; preview_political_outcomes checks proposed consequences before submitting. Use only as needed within your lookup budget; previews are not authority. If tools are unavailable, use known references and do not invent IDs."
  : "";
