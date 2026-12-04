/*! Open Historia - one bounded pre-admission consequence correction per turn. */
import { IDEOLOGY_CLASSIFICATION_REQUIRED, validIdeologyClassification, PARTY_SPLIT_SEATS_REQUIRED, HELD_LEGISLATIVE_RESULT_REQUIRED, POLITICAL_CLAIM_REPAIR_TOOL, collectPoliticalClaimRepairTargets, collectElectionResolutionGaps, completeGeneratedElectionReason, settleGeneratedPoliticalEvent, applyPoliticalClaimRepairWireResponse } from "./politicalClaimRepair.js";
import { politicalCompletenessRowsForEvent, politicalImpactCompletenessIssues, declaredPoliticalClaimRows } from "./politicalImpactCompleteness.js";
import { previewPoliticalRenames } from "../../runtime/politicalEventPreview.js";
import { getPoliticalProfile, politicalPartyMatches, politicalPowerBlocMatches } from "../../runtime/politicalActors.js";
import { POLITICAL_ACTOR_GENERATED_ARG_GUIDANCE, validatePoliticalActorOperationShape } from "../../runtime/politicalActorOps.js";
import { readPoliticalReferencePage, politicalReferenceKey } from "./politicalReferences.js";
import { ELECTION_RESOLUTION_REQUIRED, electionObligationOf, normalizeElectionSchedule } from "../../runtime/electionSchedule.js";
import { assessPoliticalLegislativeCoverage, hasExplicitLegislativeExtras, seatInteger } from "../../runtime/politicalLegislature.js";
import { compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import {applyScriptedSlotBindings} from "./scriptedEventSlots.js";
import {TIMELINE_CONSEQUENCE_TOOL_NAME,TIMELINE_CONSEQUENCE_LIMITS} from "./timelineConsequenceWire.js";
import {publicDatedEvent,validateEventPressure} from "../../runtime/politicalEventPressure.js";
import { sourceNamesEntity, PUBLIC_POLICY_FIELDS, allowsPoliticalContinuityOperation } from "./politicalContinuityReview.js";
import { IDEOLOGIES } from "../../runtime/politics.js";

const list = value => Array.isArray(value)?value:[];
const clean = value => typeof value==="string"?value.trim():"";
const record = value => value&&typeof value==="object"&&!Array.isArray(value);
const stable = value => Array.isArray(value)?value.map(stable):record(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const equal = (a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const argsOf = packed=>{try{const a=JSON.parse(packed.argsJson);return record(a)?a:null;}catch{return null;}};
const cloneEvent = event=>({...event,impacts:structuredClone(event.impacts??{})});
const withOps = (event,ops)=>({...event,impacts:{...event.impacts,politicalActorOps:ops}});
const opsOf = event=>list(event?.impacts?.politicalActorOps);

// Only native refusals from this acceptance attempt may set the persisted
// marker. An authored reference preflight can already have removed the refused
// operation before the main validator sees it.
export const resetPoliticalOutcomeAnnotations=(events,preflightRefusals)=>{
  for(const event of list(events)){
    if(!event)continue;
    if(preflightRefusals?.has(event.id))event.politicalOutcomeIncomplete=true;
    else delete event.politicalOutcomeIncomplete;
  }
};

// Recover missing concerns only from independent agreement between explicit
// claims and admitted exact actor writes. Pressure rows cannot authorize
// themselves, and an existing conflicting concern list is never rewritten.
export const recoverPoliticalEventConcerns=(event,world,claimContext,accepted)=>{
  if(!publicDatedEvent(event)||event?.concerns!==undefined&&
     (!Array.isArray(event.concerns)||event.concerns.length)||
     !list(event?.impacts?.politicalPressureSignals).length)return [];
  const claims=new Set(declaredPoliticalClaimRows(claimContext,event).map(row=>clean(row.polityKey)));
  const concerns=[...new Set(list(accepted).map(op=>clean(op.polityKey)).filter(key=>
    claims.has(key)&&Object.hasOwn(world?.politicalActors?.byPolity??{},key)&&politicalReferenceKey(world,key)===key))];
  if(!concerns.length||validateEventPressure({...event,concerns},world).error)return [];
  event.concerns=concerns;
  return concerns;
};

const repairRows = POLITICAL_CLAIM_REPAIR_TOOL.schema.properties;
const addressed = schema=>({...schema,items:{...schema.items,properties:{...schema.items.properties,eventId:{type:"string"}},required:[...schema.items.required,"eventId"]}});
export const TIMELINE_CONSEQUENCE_CORRECTION_TOOL = Object.freeze({
  name:TIMELINE_CONSEQUENCE_TOOL_NAME,
  description:"Complete only specified missing canonical political consequences or authored source bindings. Preserve all event prose and valid operations.",
  schema:{type:"object",properties:{
    eventRepairs:{...addressed(repairRows.eventRepairs),maxItems:TIMELINE_CONSEQUENCE_LIMITS.eventRepairs},
    electionRepairs:addressed(repairRows.electionRepairs),
    bindings:{type:"array",maxItems:8,items:{type:"object",properties:{
      beatId:{type:"string"},eventId:{type:"string"},beatEvidence:{type:"string"},eventEvidence:{type:"string"},reason:{type:"string"}
    },required:["beatId","eventId","beatEvidence","eventEvidence","reason"],additionalProperties:false}},
    summary:{type:"string"}
  },required:["eventRepairs","summary"],additionalProperties:false}
});

// A legacy untyped obligation and a refused explicit held result are not
// evidence of its actual kind. Offer a narrowly scoped completion only when
// the fixed event also identifies this actor's existing electoral chamber.
// The corrective simulator must classify the result and supply the seat
// readings; native code never allocates seats from prose or polling.
const legislativeResultContext=(actor,capacity,government=actor?.government)=>{
  const parties=list(actor?.parties),partyIds=parties.map(p=>p.id);
  const members=[...new Set([...list(government?.rulingPartyIds),...list(government?.coalitionPartyIds)])];
  return {partyIds,priorPartyRows:parties.map(p=>({id:p.id,name:p.name,shortName:p.shortName,priorSeats:p.seats??null})),
    majorityAtFullCapacity:Math.floor(capacity/2)+1,
    governingPartyIds:members.every(id=>partyIds.includes(id))?members:[],
    ...(clean(government?.coalitionName)?{governingCoalitionName:government.coalitionName}:{})};
};
const heldLegislativeTarget=(event,world,settled,claimContext)=>{
  if(settled.refused.length!==1)return null;
  const refusal=settled.refused[0],source=refusal.source,args=argsOf(source);
  const typed=refusal.reason===HELD_LEGISLATIVE_RESULT_REQUIRED;
  const normalized=typed?argsOf(refusal.normalized):null;
  // A legacy held result can be refused for its unspecified kind even
  // when the simulator has already supplied a valid successor. Preserve
  // that successor exactly; never ask the correction to choose a new date.
  const provided=refusal.reason==="A held election requires its actual election kind." &&
    record(args?.patch?.nextElection) ? normalizeElectionSchedule(args.patch.nextElection) : null;
  const providedSuccessor=record(provided)&&["scheduled","unknown"].includes(provided.status)&&
    equal(provided,args.patch.nextElection)?provided:null;
  if(source?.op!=="set-government"||!record(args?.patch)||
    args.electionResolution?.outcome!=="held"||!clean(args.electionResolution.reason))return null;
  if(typed){
    if(normalized?.electionResolution?.kind!=="legislative"||!normalizeElectionSchedule(normalized?.patch?.nextElection))return null;
  }else if(args.electionResolution.kind!=="unspecified"||
    (!providedSuccessor&&(refusal.reason!=="An election resolution must explicitly write its next typed schedule, including unknown when the next date is not established."||
      Object.hasOwn(args.patch,"nextElection"))))return null;
  const polityKey=source.polityKey;
  if(politicalReferenceKey(world,polityKey)!==polityKey)return null;
  const actor=getPoliticalProfile(world,polityKey),government=actor?.government;
  const obligation=electionObligationOf(government),chamber=clean(government?.legislature);
  const parties=list(actor?.parties),capacity=seatInteger(government?.legislatureSeats);
  if(!obligation||args.electionResolution.id!==obligation.id||
    !isCanonicalGameDate(event.date)||compareGameDates(event.date,obligation.earliestDate)<0||
    actor?.politicalSystem?.representation!=="electoral"||!capacity||!chamber||
    !parties.length||parties.length>32||
    (!typed&&(obligation.kind!=="unspecified"||hasExplicitLegislativeExtras(actor)||
      !sourceNamesEntity({description:event.description},[{name:chamber,id:"chamber"}],"chamber")))||
    Object.entries(args.patch).some(([key,value])=>!(typed&&["nextElection","legislatureVacancies","legislatureIndependentSeats"].includes(key))&&
      !(providedSuccessor&&key==="nextElection")&&!equal(government[key],value)))return null;
  // Do not turn an explicitly classified executive election into a
  // legislative one just because the legislature is mentioned in prose.
  if(declaredPoliticalClaimRows(claimContext,event).some(row=>row.polityKey===polityKey&&
    row.effects.some(effect=>effect==="head-of-state"||effect==="head-of-government")))return null;
  const acceptedActor=getPoliticalProfile(settled.world,polityKey);
  if(!equal(typed?list(acceptedActor?.parties).map(p=>[p.id,p.seats]):acceptedActor?.parties,
    typed?parties.map(p=>[p.id,p.seats]):parties)||acceptedActor?.government?.legislature!==chamber||
    seatInteger(acceptedActor?.government?.legislatureSeats)!==capacity||
    (!typed&&hasExplicitLegislativeExtras(acceptedActor)))return null;
  const original=opsOf(event),matches=original.flatMap((op,i)=>equal(op,source)?[i]:[]);
  if(matches.length!==1)return null;
  return {operationNumber:matches[0]+1,polityKey,obligation,chamber,capacity,
    ...legislativeResultContext(actor,capacity,acceptedActor.government),
    resolution:typed?normalized.electionResolution:args.electionResolution,
    ...(typed?{successor:normalized.patch.nextElection,normalized:refusal.normalized}:{}),
    ...(providedSuccessor?{providedSuccessor}:{}),
    source};
};

// Only expose an omitted held-result address during an already-required
// political repair. An overdue date or a generic leadership claim cannot
// itself close an obligation. A corrective result must explicitly assert held.
const omittedHeldTarget=(event,world,settled,issues,claimContext)=>{
  if(settled.refused.length||!isCanonicalGameDate(event.date))return null;
  const original=opsOf(event);
  if(!equal(original,settled.operations))return null;
  const targets=[];
  for(const claim of declaredPoliticalClaimRows(claimContext,event)){
    const polityKey=claim.polityKey,effects=claim.effects;
    if(politicalReferenceKey(world,polityKey)!==polityKey||effects.includes("election-schedule"))continue;
    const actor=getPoliticalProfile(world,polityKey),government=actor?.government;
    const acceptedActor=getPoliticalProfile(settled.world,polityKey);
    const obligation=electionObligationOf(government);
    if(!obligation||!equal(government.nextElection,acceptedActor?.government?.nextElection)||
      compareGameDates(event.date,obligation.earliestDate)<0||compareGameDates(event.date,obligation.latestDate)>0)continue;
    const relevant=original.filter(op=>op.polityKey===polityKey);
    if(relevant.some(op=>op.op==="set-government"&&(Object.hasOwn(argsOf(op)??{},"electionResolution")||
      Object.hasOwn(argsOf(op)?.patch??{},"nextElection"))))continue;
    const anchors=original.flatMap((op,i)=>op.polityKey===polityKey&&op.op==="set-government"?[i]:[]);
    if(anchors.length!==1)continue;
    const officeKinds=["head-of-state","head-of-government"].filter(kind=>effects.includes(kind));
    const legislative=effects.includes("election")&&!officeKinds.length&&
      ["unspecified","legislative"].includes(obligation.kind)&&issues.some(i=>i.kind==="election-result");
    const executive=!effects.includes("election")&&officeKinds.length===1&&officeKinds[0]===obligation.kind;
    if(!legislative&&!executive)continue;
    const base={polityKey,obligation,operationNumber:anchors[0]+1,kind:legislative?"legislative":obligation.kind};
    if(legislative){
      const chamber=clean(government.legislature),capacity=seatInteger(government.legislatureSeats),parties=list(actor.parties);
      if(actor.politicalSystem?.representation!=="electoral"||!chamber||!capacity||!parties.length||parties.length>32||
        !sourceNamesEntity({description:event.description},[{name:chamber,id:"chamber"}],"chamber")||
        !equal(acceptedActor?.parties,parties)||acceptedActor?.government?.legislature!==chamber||
        seatInteger(acceptedActor?.government?.legislatureSeats)!==capacity||
        !["legislatureVacancies","legislatureIndependentSeats"].every(key=>equal(government[key],acceptedActor?.government?.[key])))continue;
      targets.push({...base,chamber,capacity,...legislativeResultContext(actor,capacity,acceptedActor.government),
        explicitExtraSeats:(seatInteger(government.legislatureVacancies)??0)+(seatInteger(government.legislatureIndependentSeats)??0)});
    }else{
      const office=base.kind==="head-of-state"?"headOfState":"headOfGovernment";
      if(!issues.some(i=>list(i.expected).includes(office))||
        relevant.some(op=>op.op==="replace-leader"&&argsOf(op)?.office===office||
          op.op==="set-government"&&Object.hasOwn(argsOf(op)?.patch??{},office)))continue;
      targets.push({...base,office});
    }
  }
  return targets.length===1?targets[0]:null;
};

// Detached read of the native writer; correction is never a substitute for
// the actual validator. No extra inference on a complete event.
const inspect = (event,world,claimContext) => {
  const before=world;
  const renamed=previewPoliticalRenames(world,event);
  if(renamed===world&&!opsOf(event).length&&!politicalCompletenessRowsForEvent(claimContext,event,before).length)return {world,accepted:[],issues:[],refused:[],target:null};
  const wireEvent=withOps(cloneEvent(event),opsOf(event).map(completeGeneratedElectionReason));
  const settled=settleGeneratedPoliticalEvent(renamed,wireEvent);
  const staged=withOps(cloneEvent(event),settled.operations);
  const hasClaims=politicalCompletenessRowsForEvent(claimContext,event,before).length>0;
  let issues=[];
  if(hasClaims||settled.operations.length)issues=politicalImpactCompletenessIssues({events:[staged]},{world:before,claimContext});
  if(!issues.length&&!settled.refused.length)return {world:settled.world,accepted:settled.operations,issues,refused:settled.refused,target:null};
  // Keep the original schedule operation only for the precise native missing
  // resolution guard. All other invalid operations are independently refused.
  const gaps=settled.refused.length&&settled.refused.every(row=>row.reason===ELECTION_RESOLUTION_REQUIRED)
    ? collectElectionResolutionGaps({events:[wireEvent]},before):[];
  const basis=gaps.length===settled.refused.length&&gaps.length?wireEvent:staged;
  const targets=collectPoliticalClaimRepairTargets({events:[basis]},claimContext,{world:before,electionGaps:gaps});
  const heldLegislativeResult=heldLegislativeTarget(event,renamed,settled,claimContext);
  const omittedHeldResult=omittedHeldTarget(event,renamed,settled,issues,claimContext);
  const split=list(settled.partySplitGaps);
  const proposedSplit=split.length===1?split[0]:null;
  // A candidate can be offered for correction only with exact source names
  // for both ends of this transaction. No generic refusal bypass.
  const partySplit=proposedSplit&&settled.refused.length===proposedSplit.operationIndexes.length&&
    settled.refused.every(row=>row.reason===PARTY_SPLIT_SEATS_REQUIRED)&&
    equal(settled.operations,opsOf(event).filter((_,i)=>!proposedSplit.operationIndexes.includes(i)))&&
    sourceNamesEntity(event,[{id:proposedSplit.partyId,name:proposedSplit.partyName}],proposedSplit.partyId)&&
    sourceNamesEntity(event,[{id:proposedSplit.sourcePartyId,name:proposedSplit.sourcePartyName}],proposedSplit.sourcePartyId)?proposedSplit:null;
  const ideologyGaps=list(settled.ideologyGaps),proposedIdeology=ideologyGaps.length===1?ideologyGaps[0]:null;
  // Only additive completion of a single exact source update is recoverable
  // here. Invalid explicit values or multiple competing decisions stay held.
  const ideologyChange=proposedIdeology&&proposedIdeology.operationIndexes.length===1&&
    proposedIdeology.missing.length&&!proposedIdeology.invalid.length&&settled.refused.length===1&&
    settled.refused[0].reason===IDEOLOGY_CLASSIFICATION_REQUIRED&&
    equal(settled.operations,opsOf(event).filter((_,i)=>!proposedIdeology.operationIndexes.includes(i)))&&
    sourceNamesEntity(event,list(getPoliticalProfile(renamed,proposedIdeology.polityKey)?.parties),proposedIdeology.partyId)?proposedIdeology:null;
  if(ideologyGaps.length&&!ideologyChange)return {world:settled.world,accepted:settled.operations,issues,refused:settled.refused,target:null};
  const special=heldLegislativeResult||partySplit||ideologyChange;
  // If a withheld split is ambiguous, keep it withheld; ordinary claim
  // repair cannot replace its exact lifecycle and seat decisions.
  if(split.length&&!partySplit)return {world:settled.world,accepted:settled.operations,issues,refused:settled.refused,target:null};
  const target=targets[0]??(special?{claims:[],continuity:[],allowedPolities:[special.polityKey],allowedOpsByPolity:{}}:null);
  // Never authorize repair of an unknown actor merely because the model
  // included its name. Founding remains the ordinary native writer's job.
  if(!target||target.allowedPolities.some(key=>!politicalReferenceKey(renamed,key)))return {world:settled.world,accepted:settled.operations,issues,refused:settled.refused,target:null};
  return {world:settled.world,accepted:settled.operations,issues,refused:settled.refused,target:{basis,target,issues,refused:settled.refused,before,renamed,gaps,heldLegislativeResult,omittedHeldResult,partySplit,ideologyChange}};
};

const safeInspect = (event,world,claimContext)=>{try{return inspect(event,world,claimContext);}catch{return null;}};
const scan = (events,world,claimContext)=>{
  const rows=[];let next=world;
  for(const event of events){const row=safeInspect(event,next,claimContext);if(!row)return null;rows.push(row);next=row.world;}
  return rows;
};
const maxTargets=TIMELINE_CONSEQUENCE_LIMITS.eventRepairs,maxMessage=40000;
const legislativeResultInstruction="All legislative correction targets: priorPartyRows and actors are BEFORE the election. Supply new seat results consistent with fixed prose, not copied prior readings. Return majorityPartyIds in electionRepairs argsJson: exact IDs of the party or named group reported to have an outright full-chamber majority; [] only when the source establishes no named majority. If it explicitly refers to the existing governing coalition as a group, also return majorityBasis:governing-coalition and the entire exact governingPartyIds set. Evidence must name at least one unambiguous member or the exact governingCoalitionName. Otherwise omit majorityBasis and name each asserted party in resultEvidence. Use majorityAtFullCapacity as a minimum, not a result to copy; no invented parties or coalition changes. Preserve unaccounted seats as unknown.";
const typedHeldLegislativeInstruction="For heldLegislativeResult with a successor: return eventRepairs with one update-party {partyId,patch:{seats}} per listed party and electionRepairs at its operationNumber with argsJson {electionResolution,nextElection,resultEvidence,majorityPartyIds} (plus majorityBasis only for the existing coalition). Echo the exact original resolution and successor, never change them. resultEvidence is an exact contiguous excerpt establishing the asserted majority, including the chamber; if no majority is established, use majorityPartyIds:[] and resultEvidence may be empty. Preserve chamber capacity, explicit vacancies, independent seats and existing roster. The engine restores the original typed operation; no other writes.";
const heldLegislativeInstruction="For heldLegislativeResult without a successor: source explicitly reports a held election but its kind is unspecified. If the fixed description establishes a result for the named chamber, use electionRepairs at its original operationNumber with argsJson {electionResolution,nextElection,resultEvidence,majorityPartyIds} (plus majorityBasis only for the existing coalition). Preserve original id, outcome, reason; set kind legislative. If providedSuccessor exists, return that exact object as nextElection. Otherwise nextElection exactly {status:unknown,kind:unspecified,reason:Next election schedule was not established by this result.}. resultEvidence is an exact contiguous excerpt of the fixed description establishing the chamber result, including its name. Return only update-party {partyId,patch:{seats}} for each existing party. Omit both repairs if not a legislative result.";
const omittedHeldInstruction="For omittedHeldResult only: an existing admitted government operation is an address anchor, NOT permission to replace it. If the fixed event explicitly reports this election held, return electionRepairs with its exact operationNumber and argsJson {electionResolution,nextElection,resultEvidence}, plus majorityPartyIds for legislative results. Use the listed obligation.id and kind, outcome held, nonempty reason, and nextElection exactly {status:unknown,kind:unspecified,reason:Next election schedule was not established by this result.}. resultEvidence must be a contiguous exact excerpt of the fixed description reporting the result and naming the chamber (legislative) or the elected winner (executive). Do not repeat any existing government patch. For legislative, follow the shared majority assertion contract (including majorityBasis only for the existing governing coalition). Return eventRepairs containing only one update-party {partyId,patch:{seats}} for each listed party, with new integer results consistent with the fixed event, capacity and explicitExtraSeats. Unchanged results are allowed only when consistent with the fixed result. For executive return only replace-leader for the listed office, naming the winner established by the fixed event, no seat writes. If the event does not establish a held result, omit electionRepairs; do not infer a vote from a due date or a leadership change.";
const correctionInstruction=[
  "Repair only the listed fixed events, using their exact eventId and 1-based eventNumber. Do not rewrite event prose, dates, claims, ledgers or existing valid operations.",
  "Complete only the event's declared political outcomes and exact native linked-role obligations. Use exact canonical entity IDs, not invented parties. Preserve already accepted writes and unrelated strategy, support, ideology, roles and seats. Election scheduling is not a legislative result; never invent parliamentary seats from an executive election.",
  "For a refused party/bloc reference return the same operation and exactly the same non-reference arguments with its correct existing ID, only when the fixed event supports that identity. For a missing election resolution use electionRepairs only for the listed operationNumber and exact prior obligation, preserving the proposed schedule. Do not invent dates. For an explicit held resolution refused for a blank reason, repeat the exact original operation with only a nonempty reason; do not add a guessed successor date.",
  "Return only coherent independent repairs. Omit an event repair if it cannot be completed without guessing. For missing authored slots bind only an existing event that tells the selected outcome in its parent context, not setup or aftermath. Supply exact substantive contiguous excerpts from the selected beat text and that event title or description (beatEvidence and eventEvidence), plus reason. Never bind by date/order alone. Omit ambiguous or absent outcomes. A binding is not permission to change native impacts.",
  POLITICAL_ACTOR_GENERATED_ARG_GUIDANCE.split("\n").filter(line=>!line.startsWith("- transfer-party-seats ")).join("\n"),
  "Call submit_timeline_consequences once."
].join("\n");

export const buildTimelineConsequencePlan = (candidate,world,claimContext,{bindingPlan=null}={}) => {
  const events=list(candidate?.events),ids=events.map(event=>clean(event.id));
  const empty={candidate,world,claimContext,targets:[],bindingPlan:null,userMessage:"",systemPrompt:""};
  if(!ids.length||ids.some(id=>!id)||new Set(ids).size!==ids.length)return empty;
  const rows=scan(events,world,claimContext);
  if(!rows)return empty;
  const targets=[],blocks=[];
  for(const [index,row] of rows.entries()){
    if(!row.target||targets.length>=maxTargets)continue;
    const {basis,target,issues,refused,renamed,gaps,heldLegislativeResult,omittedHeldResult,partySplit,ideologyChange}=row.target;
    const event=events[index];
    const block={eventNumber:index+1,eventId:event.id,date:event.date,title:event.title,description:event.description,
      claims:target.claims,continuity:target.continuity,issues:issues.map(i=>i.message),
      existingOps:opsOf(basis),refused:refused.map(r=>({reason:r.reason,operation:r.source})),
      electionGaps:gaps.map(gap=>({...gap,eventNumber:index+1})),
      ...(heldLegislativeResult?{heldLegislativeResult:(({source,normalized,...rest})=>rest)(heldLegislativeResult)}:{}),
      ...(omittedHeldResult?{omittedHeldResult}:{}),
      ...(partySplit?{partySplit}:{}),
      ...(ideologyChange?{ideologyChange}:{}),
      actors:[...new Set([...target.allowedPolities,...(heldLegislativeResult?[heldLegislativeResult.polityKey]:[]),...(partySplit?[partySplit.polityKey]:[]),...(ideologyChange?[ideologyChange.polityKey]:[])])].map(polity=>readPoliticalReferencePage(renamed,polity,{maxChars:5000}))};
    if(JSON.stringify([...blocks,block]).length>maxMessage-1000)continue;
    targets.push({eventId:event.id,eventNumber:index+1});blocks.push(block);
  }
  const bindings=bindingPlan?.targets?.length?bindingPlan.blocks:[];
  let userMessage=JSON.stringify({politicalTargets:blocks,authoredBindingTargets:bindings});
  // Never truncate an identifier or an evidence excerpt to fit a request.
  if(userMessage.length>maxMessage){bindingPlan=null;userMessage=JSON.stringify({politicalTargets:blocks,authoredBindingTargets:[]});}
  return {...empty,targets,bindingPlan:bindingPlan?.targets?.length?bindingPlan:null,
    snapshots:events.map(event=>JSON.stringify(event)),eventRefs:[...events],rows,
    userMessage,systemPrompt:[correctionInstruction,
      ...(blocks.some(block=>block.heldLegislativeResult||block.omittedHeldResult?.kind==="legislative")?[legislativeResultInstruction]:[]),
      ...(blocks.some(block=>block.heldLegislativeResult?.successor)?[typedHeldLegislativeInstruction]:[]),
      ...(blocks.some(block=>block.heldLegislativeResult&&!block.heldLegislativeResult.successor)?[heldLegislativeInstruction]:[]),
      ...(blocks.some(block=>block.omittedHeldResult)?[omittedHeldInstruction]:[]),
      ...(blocks.some(block=>block.partySplit)?["For partySplit only: if the fixed event establishes deputies transferring from sourcePartyName to partyName, return exactly one update-party for partyId with patch {seats:expectedSeats}. The engine will restore the exact withheld formation, donor reduction and linked operations. If the event does not establish that transfer, omit the repair; never fill priorUnaccounted seats."]:[]),
      ...(blocks.some(block=>block.ideologyChange)?["For ideologyChange: return one update-party for the exact partyId with every missing classification field explicitly retained or replaced, or null if now unknown. Do not change the stated ideology or other established facts. If an explicit party-policy claim also needs completion, include only its missing public policy fields. Valid ideologyFamily IDs: "+IDEOLOGIES.map(row=>row.id).join(", ")+"."]:[])
    ].join("\n")};
};

const refFields={
  "update-party":["partyId","party"],"dissolve-party":["partyId","party"],"set-party-support":["partyId","party"],
  "set-party-influence":["partyId","party"],"set-party-leader":["partyId","party"],"leave-coalition":["partyId","party"],
  "update-power-bloc":["blocId","powerBlocId","bloc","powerBloc"],"set-power-bloc-influence":["blocId","powerBlocId","bloc","powerBloc"]
};
const entityToken=(args,fields)=>fields.map(key=>args[key]).find(Boolean);
// Exact display names, short names and aliases can identify a source entity.
// This is a conservative evidence fence, not a prose-to-state extractor.
// No substring, fuzzy match or model-supplied justification grants authority.
const referenceReplacement = (refusal,replacement,world,event) => {
  const old=refusal.source,a=argsOf(old),b=argsOf(replacement),fields=refFields[old?.op];
  if(!fields||!a||!b||old.op!==replacement.op||clean(old.polityKey)!==clean(replacement.polityKey))return false;
  const missing=fields.every(key=>a[key]==null||(typeof a[key]==="string"&&!a[key].trim())) &&
    refusal.reason===old.op+(fields[0]==="partyId"?" requires partyId/party.":" requires a bloc id/name.");
  if(!missing&&!/^(Unknown|Ambiguous) (party|power bloc):/.test(refusal.reason))return false;
  const actor=getPoliticalProfile(world,replacement.polityKey),token=entityToken(b,fields);
  const matches=fields[0]==="partyId"?politicalPartyMatches(actor,token):politicalPowerBlocMatches(actor,token);
  if(matches.length!==1||matches[0].id!==token)return false;
  const party=fields[0]==="partyId";
  const oldMatches=party?politicalPartyMatches(actor,entityToken(a,fields)):politicalPowerBlocMatches(actor,entityToken(a,fields));
  if(oldMatches.length&&!oldMatches.some(entity=>entity.id===token))return false;
  if(!sourceNamesEntity(event,party?actor?.parties:actor?.powerBlocs,token))return false;
  const omit=args=>Object.fromEntries(Object.entries(args).filter(([key])=>!fields.includes(key)));
  return equal(omit(a),omit(b));
};

// Protect already-admitted entity fields, even when two operation kinds write
// the same field. Wildcards are lifecycle operations. The older repair writer
// additionally enforces government, office and linked-role overlap rules.
const writes = (packed,world) => {
  const args=argsOf(packed),op=packed?.op,key=politicalReferenceKey(world,packed?.polityKey);
  if(!args||!key)return null;
  const fields=refFields[op];
  if(fields){
    const party=fields[0]==="partyId",actor=getPoliticalProfile(world,key);
    const matches=party?politicalPartyMatches(actor,entityToken(args,fields)):politicalPowerBlocMatches(actor,entityToken(args,fields));
    if(matches.length!==1)return null;
    const entity=key+"|"+(party?"party":"bloc")+"|"+matches[0].id+"|";
    const names=op==="dissolve-party"?["*"]:op==="leave-coalition"?[]:op.startsWith("update-")?Object.keys(args.patch??{}):
      [op.endsWith("-support")?"support":op.endsWith("-influence")?"influence":"leader"];
    return names.map(name=>entity+name);
  }
  if(op==="transfer-party-seats"){
    if(validatePoliticalActorOperationShape({...args,op,polityKey:key},{allowNativeDerived:false}))return null;
    const lifecycle=new Set([...list(args.newParties).map(p=>p.id),...list(args.dissolvePartyIds)]);
    const ids=[...new Set(args.transfers.flatMap(t=>[t.fromPartyId,t.toPartyId]))];
    const keys=ids.map(id=>key+"|party|"+id+"|"+(lifecycle.has(id)?"*":"seats"));
    if(args.governmentMembership)keys.push(key+"|government|membership");
    return keys;
  }
  if(op==="create-party"||op==="create-power-bloc"){
    const value=args.party??args.bloc??args.powerBloc;
    return value?.id?[key+"|"+(op==="create-party"?"party":"bloc")+"|"+value.id+"|*"]:[];
  }
  if(op==="set-strategy"||op==="set-traits")return Object.keys(args.patch??args.traits??{}).map(name=>key+"|"+op+"|"+name);
  return [];
};
const overlaps=(a,b)=>a===b||(a.endsWith("|*")&&b.startsWith(a.slice(0,-1)))||(b.endsWith("|*")&&a.startsWith(b.slice(0,-1)));

// An exact restatement is not a new decision. Remove only identical fields
// of an already admitted entity update, before the ordinary overlap and
// scoped native checks. Do not forgive conflicting values, other operation
// kinds, unknown references, or malformed arguments. A mixed correction may
// then supply only its genuinely missing fields.
const projectRepeatedEntityWrites = (existing,added,world) => added.flatMap(packed=>{
  const args=argsOf(packed);
  if(!["update-party","update-power-bloc"].includes(packed?.op)||!record(args?.patch)||
    Object.keys(args).length!==2||refFields[packed.op].filter(field=>Object.hasOwn(args,field)).length!==1||
    validatePoliticalActorOperationShape({...args,op:packed.op,polityKey:packed.polityKey},{allowNativeDerived:false}))return [packed];
  const keys=writes(packed,world);
  const fields=Object.keys(args.patch);
  if(!keys||keys.length!==fields.length)return [packed];
  const remaining=fields.filter((field,i)=>{
    const prior=existing.filter(op=>writes(op,world)?.some(key=>overlaps(key,keys[i])));
    return !prior.length||!prior.every(op=>op.op===packed.op&&
      Object.hasOwn(argsOf(op)?.patch??{},field)&&equal(argsOf(op).patch[field],args.patch[field]));
  });
  if(remaining.length===fields.length)return [packed];
  if(!remaining.length)return [];
  return [{...packed,argsJson:JSON.stringify({...args,patch:Object.fromEntries(remaining.map(field=>[field,args.patch[field]]))})}];
});

const safeAdditions = (existing,added,world) => {
  const prior=existing.map(row=>writes(row,world));
  if(prior.some(keys=>keys===null))return false;
  const used=prior.flat();
  for(const op of added){
    // Membership in an accepted atomic merger is already an exact decision.
    // Keep the older overlap behavior for events without this new operation.
    const key=politicalReferenceKey(world,op?.polityKey);
    if(used.includes(key+"|government|membership")&&
      (["form-coalition","leave-coalition"].includes(op?.op)||
       op?.op==="set-government"&&["rulingPartyIds","rulingParties","rulingParty","coalitionPartyIds","coalitionParties","coalition","coalitionName"].some(field=>Object.hasOwn(argsOf(op)?.patch??{},field))))return false;
    const args=argsOf(op);
    if(!args||validatePoliticalActorOperationShape({...args,op:op.op,polityKey:op.polityKey},{allowNativeDerived:false}))return false;
    const keys=writes(op,world);
    if(keys===null||keys.some(key=>used.some(old=>overlaps(key,old))))return false;
    used.push(...keys);
  }
  return true;
};

// A refused explicit held result is already a source decision, not a new
// government-formation repair. Only a blank reason and absent successor may
// be restored here. The reason is provenance of that structured assertion,
// not additional factual prose supplied by the corrective model.
const restoreHeldElectionReason=(event,current,added,election)=>{
  const {refused,renamed,target,gaps}=current.target;
  if(gaps.length||election.length||refused.length!==1||added.length!==1)return null;
  const refusal=refused[0],old=refusal.source,replacement=added[0];
  const a=argsOf(old),b=argsOf(replacement);
  if(old?.op!=="set-government"||replacement?.op!==old.op||
     old.polityKey!==replacement.polityKey||!target.allowedPolities.includes(old.polityKey)||
     refusal.reason!=="electionResolution requires obligation id, outcome, election kind and a nonempty reason (max 500 characters)."||
     !record(a?.patch)||!record(a?.electionResolution)||!record(b?.electionResolution)||
     a.electionResolution.outcome!=="held"||typeof a.electionResolution.reason!=="string"||
     clean(a.electionResolution.reason)||!clean(b.electionResolution.reason)||
     clean(b.electionResolution.reason).length>500||Object.hasOwn(a.patch,"nextElection")||
     !equal(a,{...b,electionResolution:{...b.electionResolution,reason:a.electionResolution.reason}}))return null;
  const government=getPoliticalProfile(renamed,old.polityKey)?.government;
  // Do not recover unrelated government changes under a leadership claim.
  // Restated current fields are harmless; every other decision must use the
  // ordinary scoped repair path.
  if(!government||Object.entries(a.patch).some(([key,value])=>!equal(government[key],value)))return null;
  const original=opsOf(event);
  const matches=original.flatMap((op,index)=>equal(op,old)?[index]:[]);
  if(matches.length!==1)return null;
  const index=matches[0];
  const restored={...old,argsJson:JSON.stringify({...a,electionResolution:{...a.electionResolution,
    reason:"Election explicitly reported held in the source event."}})};
  const proposed=original.map((op,i)=>i===index?restored:op);
  // Re-run the actual generated writer in original source order. It owns
  // current obligation identity, event date, kind, unknown successor, shape
  // and all native state guards. The original refused operation cannot
  // overwrite or displace any already admitted peer.
  const settled=settleGeneratedPoliticalEvent(renamed,withOps(cloneEvent(event),proposed));
  if(settled.refused.length||settled.operations.length!==original.length||
     !equal(settled.operations.filter((_,i)=>i!==index),current.accepted))return null;
  const admitted=argsOf(settled.operations[index]);
  if(!admitted||admitted.patch?.nextElection?.status!=="unknown"||
     admitted.patch.nextElection.kind!=="unspecified"||
     Object.hasOwn(admitted.patch.nextElection,"earliestDate")||
     Object.hasOwn(admitted.patch.nextElection,"latestDate"))return null;
  return withOps(cloneEvent(event),settled.operations);
};

// This is an addressed restoration of the refused operation, coupled to the
// simulator's explicit results for the existing roster. It cannot authorize
// a free-form political patch, alter the obligation or invent an election date.
const restoreHeldLegislativeResult=(event,current,added,election)=>{
  const {heldLegislativeResult:target,renamed,gaps}=current.target;
  const typed=Boolean(target?.normalized);
  if(!target||gaps.length||election.length!==1||added.length!==target.partyIds.length)return null;
  const reply=election[0],args=argsOf(reply),sourceArgs=argsOf(target.source);
  const evidence=omittedResultEvidence(event.description,args?.resultEvidence);
  const successor=target.successor??target.providedSuccessor??{status:"unknown",kind:"unspecified",
    reason:"Next election schedule was not established by this result."};
  if(reply.operationNumber!==target.operationNumber||!legislativeAttestationShape(args)||
    !equal(args.electionResolution,{...target.resolution,kind:"legislative"})||
    !equal(args.nextElection,successor)||
    typeof args.resultEvidence!=="string"||
    ((!typed||args.majorityPartyIds.length||clean(args.resultEvidence))&&
      (evidence.length<Math.max(24,target.chamber.length+8)||evidence.length>800||
       !sourceNamesEntity({description:evidence},[{name:target.chamber,id:"chamber"}],"chamber"))))return null;
  const remaining=new Set(target.partyIds);
  if(remaining.size!==target.partyIds.length)return null;
  let total=0;
  for(const packed of added){
    const row=argsOf(packed);
    if(packed.op!=="update-party"||packed.polityKey!==target.polityKey||
      !row||Object.keys(row).sort().join(",")!=="partyId,patch"||
      !record(row.patch)||Object.keys(row.patch).join(",")!=="seats"||
      !Number.isSafeInteger(row.patch.seats)||row.patch.seats<0||
      !remaining.delete(row.partyId))return null;
    total+=row.patch.seats;
  }
  if(remaining.size||total>target.capacity||!safeAdditions(current.accepted,added,renamed)||
    !legislativeMajorityValid(args,target,getPoliticalProfile(renamed,target.polityKey),evidence,added))return null;
  const original=opsOf(event),index=target.operationNumber-1;
  if(!equal(original[index],target.source))return null;
  const restored=typed?target.normalized:{...target.source,argsJson:JSON.stringify({...sourceArgs,
    electionResolution:args.electionResolution,patch:{...sourceArgs.patch,nextElection:successor}})};
  const proposed=[...original.map((op,i)=>i===index?restored:op),...added];
  const settled=settleGeneratedPoliticalEvent(renamed,withOps(cloneEvent(event),proposed));
  if(settled.refused.length||settled.operations.length!==proposed.length||
    !equal(settled.operations.slice(0,original.length).filter((_,i)=>i!==index),current.accepted))return null;
  const actor=getPoliticalProfile(settled.world,target.polityKey);
  const coverage=assessPoliticalLegislativeCoverage(actor);
  const extras=typed?(seatInteger(actor.government.legislatureVacancies)??0)+(seatInteger(actor.government.legislatureIndependentSeats)??0):0;
  if(coverage.capacity!==target.capacity||coverage.recorded!==total+extras||coverage.status==="overallocated"||
    coverage.unknownPartyIds.length||!equal(actor.parties.map(p=>p.id),target.partyIds))return null;
  return withOps(cloneEvent(event),settled.operations);
};

// Exact identity evidence is distinct from interpreting an election narrative.
// For an asserted named majority, each party needs at least one source token
// that identifies it uniquely among the existing roster. No inferred coalition.
const namedMajorityPartyIds=(ids,parties,evidence)=>{
  if(!Array.isArray(ids)||ids.length>parties.length||new Set(ids).size!==ids.length)return false;
  return ids.every(id=>{
    const party=parties.find(p=>p.id===id);
    return party&&[party.name,party.shortName,...list(party.aliases)].some(token=>
      clean(token)&&sourceNamesEntity({description:token},parties,id)&&
      sourceNamesEntity({description:evidence},[{id,name:token}],id));
  });
};

const legislativeAttestationShape=args=>record(args)&&Array.isArray(args.majorityPartyIds)&&
  Object.keys(args).sort().join(",")===(Object.hasOwn(args,"majorityBasis")?
    "electionResolution,majorityBasis,majorityPartyIds,nextElection,resultEvidence":"electionResolution,majorityPartyIds,nextElection,resultEvidence");
const legislativeMajorityValid=(args,target,actor,evidence,added)=>{
  const ids=args.majorityPartyIds,parties=list(actor?.parties);
  if(!Array.isArray(ids)||ids.length>parties.length||new Set(ids).size!==ids.length||
    ids.some(id=>!target.partyIds.includes(id)))return false;
  if(Object.hasOwn(args,"majorityBasis")){
    if(args.majorityBasis!=="governing-coalition"||target.governingPartyIds.length<2||
      !equal([...ids].sort(),[...target.governingPartyIds].sort())||
      !(ids.some(id=>namedMajorityPartyIds([id],parties,evidence))||
        (target.governingCoalitionName&&sourceNamesEntity({description:evidence},
          [{id:"coalition",name:target.governingCoalitionName}],"coalition"))))return false;
  }else if(!namedMajorityPartyIds(ids,parties,evidence))return false;
  const counts=new Map(added.map(p=>{const a=argsOf(p);return [a.partyId,a.patch.seats];}));
  return !ids.length||ids.reduce((sum,id)=>sum+(counts.get(id)??0),0)>=target.majorityAtFullCapacity;
};

// The corrective model may lower-case the opening letter of a copied
// sentence. Resolve that one redundant character to the original span only
// when the rest is exact and the span uniquely occurs at the source start.
// No fuzzy matching, internal case changes or source prose mutation.
const omittedResultEvidence=(source,value)=>{
  const quote=clean(value);
  if(typeof source!=="string"||!quote)return "";
  if(source.includes(quote))return quote;
  if(!/^[a-z]/.test(quote))return "";
  const exact=quote[0].toUpperCase()+quote.slice(1);
  return source.startsWith(exact)&&source.lastIndexOf(exact)===0?exact:"";
};

// An explicit model result closes the exact prior obligation. Preserve every
// admitted source operation verbatim; append a schedule-only write after the
// result. All native shape/state/completeness and suffix checks still run.
const restoreOmittedHeldResult=(event,current,added,election)=>{
  const {omittedHeldResult:t,renamed}=current.target;
  if(!t||election.length!==1||!safeAdditions(current.accepted,added,renamed))return null;
  const reply=election[0],args=argsOf(reply),r=args?.electionResolution;
  const evidence=omittedResultEvidence(event.description,args?.resultEvidence);
  const successor={status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."};
  if(reply.operationNumber!==t.operationNumber||!args||
    (t.kind==="legislative"?!legislativeAttestationShape(args):Object.keys(args).sort().join(",")!=="electionResolution,nextElection,resultEvidence")||
    !record(r)||Object.keys(r).sort().join(",")!=="id,kind,outcome,reason"||
    r.id!==t.obligation.id||r.kind!==t.kind||r.outcome!=="held"||!clean(r.reason)||clean(r.reason).length>500||
    !equal(args.nextElection,successor)||evidence.length<24||evidence.length>800||
    typeof event.description!=="string"||!event.description.includes(evidence))return null;
  let total=0;
  if(t.kind==="legislative"){
    if(added.length!==t.partyIds.length||
      !sourceNamesEntity({description:evidence},[{name:t.chamber,id:"chamber"}],"chamber"))return null;
    const remaining=new Set(t.partyIds);
    for(const packed of added){
      const a=argsOf(packed);
      if(packed.op!=="update-party"||packed.polityKey!==t.polityKey||
        !a||Object.keys(a).sort().join(",")!=="partyId,patch"||
        !record(a.patch)||Object.keys(a.patch).join(",")!=="seats"||
        !Number.isSafeInteger(a.patch.seats)||a.patch.seats<0||!remaining.delete(a.partyId))return null;
      total+=a.patch.seats;
    }
    if(remaining.size||total+t.explicitExtraSeats>t.capacity||
      !legislativeMajorityValid(args,t,getPoliticalProfile(renamed,t.polityKey),evidence,added))return null;
  }else{
    if(added.length!==1)return null;
    const packed=added[0],a=argsOf(packed);
    const winner=typeof a?.leader==="string"?clean(a.leader):clean(a?.leader?.name);
    if(packed.op!=="replace-leader"||packed.polityKey!==t.polityKey||
      !a||Object.keys(a).sort().join(",")!=="leader,office"||a.office!==t.office||
      !winner||!sourceNamesEntity({description:evidence},[{name:winner,id:"winner"}],"winner"))return null;
  }
  const closure={op:"set-government",polityKey:t.polityKey,argsJson:JSON.stringify({patch:{nextElection:successor},electionResolution:r})};
  const proposed=[...current.accepted,...added,closure];
  const settled=settleGeneratedPoliticalEvent(renamed,withOps(cloneEvent(event),proposed));
  if(settled.refused.length||!equal(settled.operations,proposed))return null;
  const actor=getPoliticalProfile(settled.world,t.polityKey);
  if(!equal(actor?.government?.nextElection,successor))return null;
  if(t.kind==="legislative"){
    const coverage=assessPoliticalLegislativeCoverage(actor);
    if(coverage.capacity!==t.capacity||coverage.recorded!==total+t.explicitExtraSeats||
      coverage.status==="overallocated"||coverage.unknownPartyIds.length||
      !equal(actor.parties.map(p=>p.id),t.partyIds))return null;
  }
  return withOps(cloneEvent(event),settled.operations);
};

// This is an additive field completion of the exact source creation, not a
// second creation or a mutation of the donor's already specified result.
const restorePartySplit=(event,current,added,election)=>{
  const gap=current.target.partySplit;
  if(!gap||election.length||added.length!==1)return null;
  const op=added[0],args=argsOf(op);
  if(op?.op!=="update-party"||op.polityKey!==gap.polityKey||!record(args)||
    Object.keys(args).sort().join(",")!=="partyId,patch"||args.partyId!==gap.partyId||
    !record(args.patch)||Object.keys(args.patch).join(",")!=="seats"||
    !Number.isSafeInteger(args.patch.seats)||args.patch.seats!==gap.expectedSeats||
    validatePoliticalActorOperationShape({...args,op:op.op,polityKey:op.polityKey},{allowNativeDerived:false}))return null;
  const source=opsOf(event),creation=source[gap.creationIndex],original=argsOf(creation);
  if(creation?.op!=="create-party"||original?.party?.id!==gap.partyId||Object.hasOwn(original.party,"seats"))return null;
  return withOps(cloneEvent(event),source.map((packed,index)=>index===gap.creationIndex?
    {...packed,argsJson:JSON.stringify({...original,party:{...original.party,seats:args.patch.seats}})}:packed));
};

const restoreIdeologyChange=(event,current,added,election,claimContext)=>{
  const gap=current.target.ideologyChange;
  if(!gap||election.length||added.length!==1)return null;
  const op=added[0],args=argsOf(op),source=opsOf(event),index=gap.operationIndexes[0],original=argsOf(source[index]);
  if(op?.op!=="update-party"||op.polityKey!==gap.polityKey||!record(args)||
    Object.keys(args).sort().join(",")!=="partyId,patch"||args.partyId!==gap.partyId||
    !record(args.patch)||source[index]?.op!=="update-party"||source[index].polityKey!==gap.polityKey||
    !record(original?.patch)||original.partyId!==gap.partyId||Object.keys(original).sort().join(",")!=="partyId,patch")return null;
  const patch={...args.patch};
  // Harmless exact restatements are not additional mutation authority.
  for(const field of Object.keys(patch))if(Object.hasOwn(original.patch,field)){
    if(!equal(original.patch[field],patch[field]))return null;
    delete patch[field];
  }
  if(!gap.missing.every(field=>Object.hasOwn(patch,field)&&validIdeologyClassification(field,patch[field])))return null;
  const policy=Object.fromEntries(Object.entries(patch).filter(([field])=>!gap.missing.includes(field)));
  if(Object.keys(policy).length){
    const claim=declaredPoliticalClaimRows(claimContext,event).find(row=>row.polityKey===gap.polityKey);
    if(!claim?.effects.includes("party-policy")||!Object.keys(policy).every(field=>PUBLIC_POLICY_FIELDS.includes(field))||
      !allowsPoliticalContinuityOperation({reviewRows:[{polityKey:gap.polityKey,allowPolicy:true}]},
        {op:"update-party",polityKey:gap.polityKey,partyId:gap.partyId,patch:policy},source,current.target.renamed))return null;
  }
  return withOps(cloneEvent(event),source.map((packed,i)=>i===index?
    {...packed,argsJson:JSON.stringify({...original,patch:{...original.patch,...patch}})}:packed));
};

export const applyTimelineConsequenceResponse = (candidate,plan,payload) => {
  const rejected=[],result={applied:0,rejected};
  const events=list(candidate?.events);
  if(record(payload)&&Object.keys(payload).length===1&&typeof payload.transportError==="string")return {...result,error:clean(payload.transportError).slice(0,240)||"Malformed consequence submission."};
  if(!plan||plan.candidate!==candidate||!record(payload)||!Array.isArray(payload.eventRepairs)||
     payload.eventRepairs.length>maxTargets||typeof payload.summary!=="string"||
     (payload.electionRepairs!==undefined&&!Array.isArray(payload.electionRepairs))||list(payload.electionRepairs).length>TIMELINE_CONSEQUENCE_LIMITS.electionRepairs||
     (payload.bindings!==undefined&&!Array.isArray(payload.bindings))||list(payload.bindings).length>TIMELINE_CONSEQUENCE_LIMITS.bindings||
     Object.keys(payload).some(key=>!["eventRepairs","electionRepairs","bindings","summary"].includes(key))||
     events.length!==plan.eventRefs?.length||events.some((event,i)=>event!==plan.eventRefs[i]||JSON.stringify(event)!==plan.snapshots[i]))return {...result,error:"Stale or malformed consequence correction."};
  const targetMap=new Map(plan.targets.map(t=>[t.eventId,t]));
  const replies=payload.eventRepairs, electionReplies=list(payload.electionRepairs);
  const duplicates=new Set(replies.filter((row,i)=>replies.some((other,j)=>j!==i&&row?.eventId===other?.eventId)).map(row=>row?.eventId));
  let next=plan.world;
  for(const [index,event] of events.entries()){
    const current=safeInspect(event,next,plan.claimContext);
    if(!current)return {...result,error:"Political preflight became invalid."};
    const row=replies.find(r=>r?.eventId===event.id);
    const election=electionReplies.filter(r=>r?.eventId===event.id);
    const selected=targetMap.get(event.id);
    if(!row&&!election.length){next=current.world;continue;}
    const reject=reason=>{rejected.push({eventId:event.id,reason});next=current.world;};
    if(!selected||!current.target||duplicates.has(event.id)||row&&(!Number.isSafeInteger(row.eventNumber)||row.eventNumber!==index+1||
      Object.keys(row).sort().join(",")!=="eventId,eventNumber,politicalActorOps,reason"||!clean(row.reason)||
      !Array.isArray(row.politicalActorOps)||row.politicalActorOps.length>32)||election.some(r=>r.eventNumber!==index+1||
      Object.keys(r).sort().join(",")!=="argsJson,eventId,eventNumber,operationNumber"||
      !Number.isSafeInteger(r.operationNumber)||r.operationNumber<1||typeof r.argsJson!=="string")){
      reject("Wrong, duplicate or stale event address.");continue;
    }
    const {basis,target,refused,gaps,renamed}=current.target;
    const added=list(row?.politicalActorOps);
    // Scheduling is not evidence that a legislative election was held.
    const scheduleOnly=opsOf(basis).some(p=>p.op==="set-government"&&
      argsOf(p)?.patch?.nextElection!==undefined&&argsOf(p)?.electionResolution?.outcome!=="held");
    if(scheduleOnly&&current.issues.some(i=>i.kind==="election-result")&&added.length){
      reject("Cannot infer election results from an election schedule.");continue;
    }
    let corrected;
    if(current.target.ideologyChange){
      corrected=restoreIdeologyChange(event,current,added,election,plan.claimContext);
      if(!corrected){reject("Ideology repair did not explicitly dispose of the exact missing classification fields.");continue;}
    }else if(current.target.partySplit){
      corrected=restorePartySplit(event,current,added,election);
      if(!corrected){reject("Party split repair did not establish the exact missing receiving seat allocation.");continue;}
    }else if(current.target.omittedHeldResult&&election.length){
      corrected=restoreOmittedHeldResult(event,current,added,election);
      if(!corrected){reject("Omitted held election repair did not preserve the exact obligation, source evidence or admitted result.");continue;}
    }else if(current.target.heldLegislativeResult){
      corrected=restoreHeldLegislativeResult(event,current,added,election);
      if(!corrected){reject("Held legislative result repair did not establish its exact resolution, roster or majority assertion.");continue;}
    }else corrected=restoreHeldElectionReason(event,current,added,election);
    if(!corrected){
      const additions=projectRepeatedEntityWrites(opsOf(basis),added,renamed);
      if(!safeAdditions(opsOf(basis),additions,renamed)){reject("Correction overlaps an accepted political field or has invalid arguments.");continue;}
      if(!gaps.length&&refused.length){
        const available=[...additions];
        const covered=refused.every(refusal=>{
          const i=available.findIndex(op=>referenceReplacement(refusal,op,renamed,event));
          if(i<0)return false;available.splice(i,1);return true;
        });
        if(!covered){reject("Refused operations were not recovered with exact, uniquely source-supported reference-only replacements.");continue;}
      }
      const local={events:[cloneEvent(basis)]};
      const localPayload={eventRepairs:row?[{eventNumber:1,politicalActorOps:additions,reason:row.reason}]:[],summary:clean(payload.summary),
        ...(election.length?{electionRepairs:election.map(({eventId,eventNumber,...rest})=>({...rest,eventNumber:1}))}:{})};
      let outcome;
      try{outcome=applyPoliticalClaimRepairWireResponse({candidate:local,world:next,claimContext:plan.claimContext,
        targets:[{...target,eventNumber:1,event:local.events[0]}],payload:localPayload});}catch(error){reject(error.message);continue;}
      if(!outcome.applied){reject(outcome.error);continue;}
      corrected=local.events[0];
    }
    const verified=safeInspect(corrected,next,plan.claimContext);
    if(!verified||verified.issues.length||verified.refused.length||!equal(verified.accepted,opsOf(corrected))){reject("Corrected event did not pass the native political preflight.");continue;}
    // A repair cannot make an already-admitted later event lose its operation.
    // Re-evaluate the suffix using the same sequential native settlement.
    const beforeSuffix=scan(events.slice(index+1),current.world,plan.claimContext);
    const afterSuffix=scan(events.slice(index+1),verified.world,plan.claimContext);
    if(!beforeSuffix||!afterSuffix||beforeSuffix.some((old,i)=>!equal(old.accepted,afterSuffix[i].accepted)||afterSuffix[i].issues.length>old.issues.length)){
      reject("Correction would invalidate an independently admitted later operation.");continue;
    }
    event.impacts={...event.impacts,politicalActorOps:opsOf(corrected)};
    next=verified.world;result.applied++;
  }
  for(const row of [...replies,...electionReplies])if(!targetMap.has(row?.eventId))rejected.push({eventId:clean(row?.eventId),reason:"Unrequested event address."});
  if(plan.bindingPlan){
    const bound=applyScriptedSlotBindings(events,plan.bindingPlan,list(payload.bindings));
    result.bindings=bound.notes;rejected.push(...bound.rejected);
  }
  return result;
};

export const runTimelineConsequenceCorrection = async ({state,candidate,plan,budget,execute,signal}={}) => {
  if(!state||state.timelineConsequenceCorrectionAttempted||!budget||(!plan?.targets?.length&&!plan?.bindingPlan?.targets?.length)||
    typeof execute!=="function"||signal?.aborted||!budget.take("jumpRetry"))return {attempted:false,applied:0,rejected:[]};
  // The flag lives on the entire jump state, including held segment retries.
  state.timelineConsequenceCorrectionAttempted=true;
  try{
    const response=await execute(plan);
    if(signal?.aborted)throw signal.reason??Object.assign(new Error("Cancelled"),{name:"AbortError"});
    return {attempted:true,...applyTimelineConsequenceResponse(candidate,plan,response)};
  }catch(error){
    if(signal?.aborted)throw error;
    return {attempted:true,applied:0,rejected:[],error:clean(error?.message)||"Correction unavailable."};
  }
};
