/*! Open Historia - one-call adapter for the durable Political World workbench.
 * Drafts are checkpoint work, never canonical actors. Native Apply owns publication.
 */
import {
  assessPoliticalGenerationNeeds, classifyPoliticalGenerationDepth, POLITICAL_GENERATION_NEEDS,
  validatePoliticalGenerationProposal,
} from "../../../runtime/politicalWorldGeneration.js";
import { normalizePoliticalActors } from "../../../runtime/politicalActors.js";
import { collectScenarioPoliticalPolities } from "../../../runtime/scenarioPolities.js";
import { samePoliticalAuthoringValue } from "../../../runtime/politicalAuthoringReview.js";
import { toolResponsePayload } from "../toolResponsePayload.js";
import { structuredAnswerKind } from "../transportDiagnostics.js";
import { politicalEvidencePolicy, isHistoricalExperiment, historicalExperimentAllowed } from "./evidencePolicy.js";
import { version, factFingerprint, createDraft, inspect, buildRequest, applyFacts, planWork, authoringRequiredContext, discardInapplicablePartyReferences } from "./factCompiler.js";

export const FACT_ACTOR_CONTRACT=version;
const clone=structuredClone;
const list=v=>Array.isArray(v)?v:[];
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const own=(v,k)=>Object.hasOwn(v||{},k);
const check=(ok,message)=>{if(!ok)throw Error(message);};
const same=samePoliticalAuthoringValue;
const noAnswerError=message=>message==="Provider returned reasoning without usable structured political facts"||
  message==="Provider returned no usable structured political facts";
const depths=["minimal","standard","rich","full"];
const options={behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:true};
const keyOf=p=>typeof p==="string"?p:p?.polityKey;

// Exactly the sparse placeholder exception already recognized by the native
// planner. Project those placeholders out for missing-only compilation; the
// final proposal must still pass native validation against the original actor.
function compilationBaseline(actor,sparse){
  if(!actor||!sparse)return clone(actor);
  const a=clone(actor);
  delete a.politicalSystem.type;
  delete a.politicalSystem.representation;
  for(const k of ["parties","powerBlocs"])if(Array.isArray(a[k])&&!a[k].length)delete a[k];
  for(const k of ["rulingPartyIds","coalitionPartyIds"])if(Array.isArray(a.government?.[k])&&!a.government[k].length)delete a.government[k];
  return a;
}
export function prepareFactActorTask({inputs,checkpoint,polityKey,allowEntityExpansion=false}){
  const polity=list(inputs.polities).find(p=>keyOf(p)===polityKey&&(typeof p==="string"||p.active!==false));
  check(polity,"Unknown active Political World task target");
  const original=normalizePoliticalActors(checkpoint?.stagedWorld?.politicalActors||inputs.politicalActors).byPolity[polityKey]??null;
  const relevance={sovereign:typeof polity==="string"||polity.sovereign!==false,...inputs.relevanceByPolity?.[polityKey]};
  const depth=depths.includes(relevance.depth)?relevance.depth:classifyPoliticalGenerationDepth(relevance);
  const sparse=original?.politicalSystem?.type==="unspecified"&&original?.politicalSystem?.representation==="none";
  const expand=allowEntityExpansion===true||!original;
  const hydrate=sparse===true;
  // Normalization drops empty public lists. Recover only explicitly authored
  // empties from the unchanged scenario source, by exact stable entity ID.
  // Never recover generated placeholders from the staged actor.
  const baseline=compilationBaseline(original,hydrate);
  const authored=inputs.world?.politicalActors?.byPolity?.[polityKey];
  for(const collection of ["parties","powerBlocs"])for(const entity of list(baseline?.[collection])){
    const matches=list(authored?.[collection]).filter(row=>row.id===entity.id);
    if(matches.length!==1)continue;
    for(const field of ["publicPriorities","publicForeignPolicy"])if(Array.isArray(matches[0][field])&&matches[0][field].length===0&&!own(entity,field)){
      entity[field]=[];
      list(original?.[collection]).find(row=>row.id===entity.id)[field]=[];
    }
  }
  const g=inputs.actorLegislatureScopeByPolity?.[polityKey]||original?.government;
  const scope=g?.legislature&&Number.isSafeInteger(g.legislatureSeats)&&g.legislatureSeats>0?{legislature:g.legislature,legislatureSeats:g.legislatureSeats}:{};
  const knownPolities=[...new Set([...list(inputs.polities),...collectScenarioPoliticalPolities(inputs.world||{})].filter(p=>typeof p==="string"||p.active!==false).map(keyOf).filter(Boolean))].sort();
  const authority=clone(inputs.historyAuthority||null);
  const date=inputs.scenarioDate;
  const mode=expand||hydrate?"evidence":"enrich";
  const evidencePolicy=politicalEvidencePolicy(checkpoint?.actorEvidencePolicy??inputs.actorEvidencePolicy);
  const experiment=isHistoricalExperiment(evidencePolicy);
  if(experiment)check(checkpoint?.actorReviewOnly===true&&inputs.actorEvidencePolicy===evidencePolicy&&!original&&expand&&historicalExperimentAllowed(inputs.world,authority,date),"Historical experiment requires a fresh detached historical baseline without divergence");
  const comprehensive=evidencePolicy==="historical-comprehensive";
  const evidenceActor=evidencePolicy==="saved-actor"?inputs.actorEvidenceByPolity?.[polityKey]??null:null;
  // This is a task invalidation digest, not a signature or source attestation.
  // Whole-world source custody is checked by the existing checkpoint owner.
  const sourceHash=factFingerprint({polityKey,date,depth,authority,original,scope,expand,hydrate,knownPolities,...(evidencePolicy!=="strict"?{evidencePolicy,evidenceActor}:{})});
  const target={version,key:polityKey,mode,depth,date,authority,baseline,scope,sourceActor:baseline,evidencePolicy,evidenceActor,evaluationActor:inputs.actorEvaluationByPolity?.[polityKey]||null,
    scenarioContext:inputs.scenarioContext||"",localContext:inputs.contextByPolity?.[polityKey]||"",knownPolities,sourceHash,maxEntityTargets:12};
  const saved=checkpoint?.factDraftsByPolity?.[polityKey];
  let input,draft;
  const foundation={...target,depth:"minimal",acquisitionOnly:true};
  if(saved){
    check(obj(saved)&&saved.version===version&&["acquisition","enrichment",...(comprehensive?["profile"]:[])].includes(saved.phase)
      &&Number.isSafeInteger(saved.calls)&&saved.calls>=0&&obj(saved.patch)&&obj(saved.pendingRefs)
      &&Array.isArray(saved.referenceDates)&&Array.isArray(saved.accepted)&&Array.isArray(saved.rejected)&&Array.isArray(saved.records),
      "Invalid saved Political World fact draft");
    input=saved.phase==="acquisition"?foundation:target;
    check(saved.inputHash===createDraft(input).inputHash,"Political World fact draft no longer matches scenario actor or authority");
    draft=clone(saved);
    if(draft.overlapCorrections!==undefined){
      const rows=draft.overlapCorrections;
      check(comprehensive&&Array.isArray(rows)&&rows.length<=128&&rows.every(r=>obj(r)&&
        Number.isSafeInteger(r.call)&&r.call>0&&r.call<=draft.calls&&obj(r.discardedEntity)&&
        typeof r.discardedEntity.id==="string"&&r.discardedEntity.id&&typeof r.discardedEntity.name==="string"&&
        Array.isArray(r.constituentIds)&&r.constituentIds.length>=2&&r.constituentIds.length<=128&&
        r.constituentIds.every(id=>typeof id==="string"&&id&&id!==r.discardedEntity.id)&&
        new Set(r.constituentIds).size===r.constituentIds.length&&typeof r.reason==="string"&&r.reason.trim()&&r.reason.length<=5000&&
        !list(draft.patch.parties).some(e=>e.id===r.discardedEntity.id)&&!list(baseline?.parties).some(e=>e.id===r.discardedEntity.id))&&
        new Set(rows.map(r=>r.discardedEntity.id)).size===rows.length,"Invalid saved generated overlap corrections");
    }
    if(draft.authoringAttempted!==undefined||draft.authorReviewPending!==undefined){
      check(evidencePolicy==="historical-authoring"&&Array.isArray(draft.authoringAttempted)&&draft.authoringAttempted.length<=258&&
        draft.authoringAttempted.every(v=>typeof v==="string"&&v.length>0&&v.length<=500)&&new Set(draft.authoringAttempted).size===draft.authoringAttempted.length&&
        (draft.authorReviewPending===undefined||draft.authorReviewPending===true),"Invalid saved authoring pass state");
    }
    if(draft.authoringFirstPass!==undefined)check(evidencePolicy==="historical-authoring"&&Array.isArray(draft.authoringFirstPass)&&draft.authoringFirstPass.length<=258&&
      draft.authoringFirstPass.every(v=>typeof v==="string"&&v.length>0&&v.length<=500)&&new Set(draft.authoringFirstPass).size===draft.authoringFirstPass.length,"Invalid saved authoring recovery state");
    if(draft.preferJsonSchema!==undefined)check(draft.preferJsonSchema===true,"Invalid saved fact transport preference");
    // Older checkpoints retain no-answer diagnostics, even if a later malformed
    // text response replaced the last call record. Migrate only this actor.
    if(draft.records.some(r=>noAnswerError(r?.error))||draft.rejected.some(r=>r?.section==="envelope"&&noAnswerError(r.error)))draft.preferJsonSchema=true;
    if(comprehensive&&draft.entityRepairLimit!==undefined)check(Number.isSafeInteger(draft.entityRepairLimit)&&draft.entityRepairLimit>=1&&draft.entityRepairLimit<=target.maxEntityTargets,"Invalid saved entity repair batch limit");
    if(comprehensive&&draft.entityRepairFormat!==undefined)check(draft.entityRepairLimit!==undefined&&["flat","grouped"].includes(draft.entityRepairFormat),"Invalid saved entity repair format");
    inspect(input,draft);
    discardInapplicablePartyReferences(input,draft);
  }else if(comprehensive){
    // Same compiler, full target depth on the first request. No mandatory
    // foundation-only pass, no change to the native completion gate.
    input=target;draft=createDraft(input);draft.phase="profile";
  }else{
    const initial=createDraft(foundation);
    if(inspect(foundation,initial).actorReady&&depth!=="minimal"){
      input=target;draft=createDraft(input);draft.phase="enrichment";
    }else{
      input=foundation;draft=initial;draft.phase="acquisition";
    }
  }
  if(evidencePolicy==="historical-authoring"){
    draft.authoringAttempted ||= [];
    draft.authoringFirstPass ||= [];
  }
  // The checkpoint worklist owns retry accounting; no second hidden retry
  // ceiling inside the compiler. Explicit user retry can reopen stalled work.
  draft.attempts={};
  return {input,target,draft,original,expand,hydrate,depth};
}
function promote(task){
  if(task.draft.phase!=="acquisition"||task.depth==="minimal")return;
  const state=inspect(task.input,task.draft);
  const authoring=task.input.evidencePolicy==="historical-authoring";
  const usable=authoring&&task.draft.calls>0&&!state.needs.includes(POLITICAL_GENERATION_NEEDS.POLITICAL_SYSTEM)&&state.representation.reason!=="missing-representation-entities";
  if(!state.actorReady&&!usable)return;
  if(authoring)delete task.draft.evidenceGap;
  task.input=task.target;
  task.draft.phase="enrichment";
  task.draft.inputHash=createDraft(task.input).inputHash;
  task.draft.attempts={};
  // Production scheduler performs alignment once, after a complete actor.
}
function finish(task,generatedAt){
  const {input,target,draft,original,expand,hydrate,depth}=task;
  const state=inspect(input,draft);
  if(!state.actorReady||(draft.phase==="acquisition"&&depth!=="minimal"))return {state,entry:null};
  const proposal={schemaVersion:1,polityKey:input.key,scenarioDate:input.date,depth,
    provenance:{source:"generated",confidence:"unknown",generatedAt},referenceDates:clone(draft.referenceDates),actorPatch:clone(draft.patch)};
  const validation=validatePoliticalGenerationProposal(proposal,{polityKey:input.key,scenarioDate:input.date,depth,
    existingActor:original,allowEntityExpansion:expand,fillSparseActorPlaceholders:hydrate,historyAuthority:input.authority});
  check(validation.ok,"Final native validation rejected fact draft: "+validation.errors.join("; "));
  check(same(validation.actor,state.actor),"Final native actor differs from detached fact compiler");
  const needs=assessPoliticalGenerationNeeds(original,depth,options);
  const item={polityKey:input.key,depth,needs,hasExistingActor:!!original,sparsePlaceholderHydration:hydrate};
  return {state,entry:{item,proposal,validation}};
}
const errorsFor=(state,draft,blocked=[])=>[
  ...(draft.evidenceGap?["Evidence unavailable: "+draft.evidenceGap.reason]:[]),...blocked,...state.needs.map(n=>"Missing native need: "+n),
  ...state.missingMetrics.map(m=>"Missing "+m.metric+": "+m.name),
  ...state.missingSeats.map(n=>"Missing explicit seats: "+n),
  ...Object.keys(state.pendingReferences).map(n=>"Unresolved governing references: "+n),
  ...draft.rejected.slice(-8).map(e=>[e.path,e.error].filter(Boolean).join(": ")),
].filter(Boolean).slice(0,8);

// Normalize representation, never political meaning. Walk only the requested
// schema, keep unknown fields for compiler rejection, and never parse prose
// strings as containers. A complete JSON container may have one observed
// surplus terminal delimiter or backtick, or a misplaced parent envelope
// with complete sibling objects and at most one absent or premature root brace.
// Never extract partial records or repair internal delimiters.
function parseUnambiguousContainer(source){
  const value=JSON.parse(source);
  // JSON.parse alone silently chooses the last duplicate object key.
  // Inspect the already validated token stream, including escaped keys,
  // before treating an encoded container as a lossless representation.
  const scopes=[];
  for(const token of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}[\]:,]/g)){
    const text=token[0];
    if(text==="{"||text==="[")scopes.push(text==="{"?new Set():null);
    else if(text==="}"||text==="]")scopes.pop();
    else if(text.startsWith('"')&&scopes.at(-1)&&/^\s*:/.test(source.slice(token.index+text.length))){
      const key=JSON.parse(text),scope=scopes.at(-1);
      if(scope.has(key))throw Error("Duplicate encoded fact key");
      scope.add(key);
    }
  }
  return value;
}
// Inspect only the first balanced synthetic root. Its closing brace may
// precede a comma and additional complete requested siblings. Require the
// prefix AND the entire joined document to parse strictly; never accept
// extracted fragments, repair nested delimiters, or search for a candidate.
function joinPrematureFactRoot(source){
  const stack=[];
  for(const token of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}[\]]/g)){
    const c=token[0];
    if(c==="{"||c==="["){stack.push(c);continue;}
    if(c!=="}"&&c!=="]")continue;
    if(stack.pop()!==(c==="}"?"{":"["))throw Error("Mismatched fact delimiter");
    if(stack.length)continue;
    if(c!=="}"||!/^\s*,/.test(source.slice(token.index+1)))throw Error("No premature root closure");
    const prefix=parseUnambiguousContainer(source.slice(0,token.index+1));
    if(!obj(prefix.entities)||Object.keys(prefix).length<2)throw Error("Incomplete fact root");
    return parseUnambiguousContainer(source.slice(0,token.index)+source.slice(token.index+1));
  }
  throw Error("No complete fact root");
}
function normalizeFactTransport(payload,request){
  if(!obj(payload))return {payload};
  const notes=[],malformedContainers=[];
  // A tool provider can serialize an entire remainder of the root envelope
  // as the entities string. Recover only the complete exact parent encoding:
  // {"entities": <string contents>, other requested siblings ...}
  // No searching, truncation, duplicate keys, overlapping sibling values or
  // unknown root fields. Nested facts still pass the ordinary compiler.
  const schema=request.tool.schema,entitySchema=schema.properties?.entities;
  if(entitySchema?.type==="object"&&!request.plan.entities?.boundEntity&&
    typeof payload.entities==="string"&&payload.entities.length<=262144){
    try{
      const source='{"entities":'+payload.entities.trim();
      let wrapped,repair="";
      try{wrapped=parseUnambiguousContainer(source);}
      catch{
        try{
          // Only the enclosing synthetic root may be incomplete. All original
          // entity and sibling objects must already be entirely present.
          if(!source.endsWith("}"))throw Error("Incomplete parent envelope");
          wrapped=parseUnambiguousContainer(source+"}");repair="-missing-outer-brace";
        }catch{
          wrapped=joinPrematureFactRoot(source);repair="-premature-root-brace";
        }
      }
      const siblings=Object.keys(wrapped).filter(k=>k!=="entities");
      if(obj(wrapped.entities)&&siblings.length&&siblings.every(k=>
        own(schema.properties,k)&&!own(payload,k)&&["government","national","behavior"].includes(k)&&obj(wrapped[k]))){
        payload={...payload,...wrapped};notes.push("entities:serialized-parent-envelope"+repair);
      }
    }catch{/* Not a complete unambiguous parent. Ordinary decoder handles it. */}
  }
  function visit(value,schema,path,depth=0){
    if(!schema||depth>12)return value;
    const container=schema.type==="object"||schema.type==="array";
    const matches=v=>schema.type==="object"?obj(v):Array.isArray(v)&&v.length<=(schema.maxItems??128);
    if(container&&typeof value==="string"){
      const malformed=()=>{malformedContainers.push(path);return value;};
      if(value.length>262144)return malformed();
      const source=value.trim();
      let parsed,suffix="";
      try{parsed=parseUnambiguousContainer(source);}
      catch{
        if(source.endsWith("}}")||source.endsWith("]}"))suffix="surplus-brace";
        else if(schema.type==="object"&&source.endsWith("}]"))suffix="surplus-bracket";
        else if(source.endsWith("}`")||source.endsWith("]`"))suffix="surplus-backtick";
        else return malformed();
        try{parsed=parseUnambiguousContainer(source.slice(0,-1));}catch{return malformed();}
      }
      if(!matches(parsed))return malformed();
      // Preserve the prior flat repair bound and audit vocabulary.
      if(path==="entities"&&request.plan.entities?.flatRecords&&!parsed.length)return value;
      notes.push(path==="entities"&&request.plan.entities?.flatRecords?
        "serialized-flat-array"+(suffix?"-"+suffix:""):
        path+":serialized-"+schema.type+(suffix?"-"+suffix:""));
      value=parsed;
    }
    if(schema.type==="integer"&&typeof value==="string"&&/^-?(0|[1-9][0-9]*)$/.test(value)){
      const n=Number(value);
      if(Number.isSafeInteger(n)&&String(n)===value&&n>=schema.minimum&&n<=schema.maximum){
        notes.push(path+":integer-string");return n;
      }
    }
    if(schema.pattern==="^#[0-9a-fA-F]{6}$"&&typeof value==="string"&&/^[0-9a-fA-F]{6}$/.test(value)){
      notes.push(path+":hex-prefix");return "#"+value;
    }
    // Compact issue records have four exact wire keys. Expand only in the
    // requested issue-row schema; the existing compiler checks every axis,
    // type, range, uniqueness, authority and coverage as before. Legacy verbose
    // rows remain valid. Mixed or incomplete rows are not guessed.
    if(schema.type==="object"&&obj(value)&&path.endsWith("]")&&schema.properties?.i&&schema.properties?.p&&schema.properties?.s&&schema.properties?.r&&
      Object.keys(value).length===4&&["i","p","s","r"].every(k=>own(value,k))){
      notes.push(path+":compact-issue");
      return {issue:value.i,position:value.p,sensitivity:value.s,strainResponse:value.r};
    }
    if(schema.type==="object"&&obj(value))return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,visit(v,own(schema.properties,k)?schema.properties[k]:null,path?path+"."+k:k,depth+1)]));
    if(schema.type==="array"&&Array.isArray(value)&&value.length<=(schema.maxItems??128))return value.map((v,i)=>visit(v,schema.items,path+"["+i+"]",depth+1));
    return value;
  }
  let decoded=visit(payload,request.tool.schema,"");
  // A separate accounting wrapper is unambiguous only for requested
  // grouped entity accounting, with no overlapping or unknown fields.
  // Leave ambiguous envelopes untouched for normal fail-closed rejection.
  const accounting=decoded.accounting,plan=request.plan.entities;
  const accountingKeys=["vacancies","independentSeats","reconcileReason"];
  const looseKeys=accountingKeys.filter(k=>own(decoded,k));
  // A wrapper OR direct root accounting fields may be routed, but not both.
  // Never pick a winner when the model gives two representations of a fact.
  const relocated=looseKeys.length&&!own(decoded,"accounting")?
    Object.fromEntries(looseKeys.map(k=>[k,decoded[k]])):
    !looseKeys.length&&obj(accounting)?accounting:null;
  if(obj(relocated)&&obj(decoded.entities)&&plan&&!plan.flatRecords&&!plan.boundEntity&&
    Object.keys(relocated).length&&Object.keys(relocated).every(k=>
      accountingKeys.includes(k)&&plan.accounting.includes(k)&&!own(decoded.entities,k))){
    const rest={...decoded};
    if(looseKeys.length)for(const k of looseKeys)delete rest[k];
    else delete rest.accounting;
    const fields=Object.fromEntries(Object.entries(relocated).map(([k,v])=>[k,visit(v,entitySchema.properties[k],"entities."+k,1)]));
    decoded={...rest,entities:{...decoded.entities,...fields}};
    notes.push(looseKeys.length?"entities:root-accounting-fields":"entities:accounting-wrapper");
  }
  return {payload:decoded,malformedContainers:malformedContainers.slice(0,128),
    normalization:notes.length?notes.slice(0,128).join("; ")+(notes.length>128?"; "+(notes.length-128)+" additional normalizations":""):undefined};
}

// One invocation may spend at most one logical provider request. The caller
// reserves and persists its global request budget before actual transport.
export async function executeFactActorTask({inputs,checkpoint,polityKey,allowEntityExpansion,callModel,getCallMetrics,signal,generatedAt=new Date().toISOString()}){
  check(typeof callModel==="function","Explicit fact task provider required");
  const abort=()=>{if(signal?.aborted)throw signal.reason||new DOMException("Political World generation cancelled","AbortError");};
  abort();
  const task=prepareFactActorTask({inputs,checkpoint,polityKey,allowEntityExpansion});
  const {draft}=task;
  const before=clone(draft.patch),pendingBefore=clone(draft.pendingRefs),phaseBefore=draft.phase;
  promote(task);
  let request=null,requestError="",outcomes=[],transportNormalization,transportMalformedContainers;
  if(!draft.authorReviewPending&&!inspect(task.input,draft).actorReady){
    request=buildRequest(task.input,draft,"combined");
    if(request){
      abort();
      const requiredBefore=task.input.evidencePolicy==="historical-authoring"&&!task.input.acquisitionOnly
        ?authoringRequiredContext(task.input,draft):null;
      const response=await callModel(request.system,[{role:"user",parts:[{text:request.user}]}],{
        signal,taskKey:"politicalWorldGeneration",logLabel:"political world V3 "+draft.phase,
        politicalFactPreferJsonSchema: draft.preferJsonSchema===true,
        maxTokens:16384,tool:request.tool,
      });
      abort();
      const callMetrics=getCallMetrics?.();
      const outputExhausted=callMetrics?.stoppedAtOutputLimit===true;
      const preferredBefore=draft.preferJsonSchema===true;
      draft.calls++;
      const payload=toolResponsePayload(response,request.tool.name);
      const working=clone(draft);
      try{
        // The generic parser also supports direct payload test seams. When
        // an actual answer envelope falls through unparsed, distinguish empty
        // or reasoning-only transport from malformed structured content.
        const envelope=obj(response)&&["toolInput","rawText","chatText","reasoningText"].some(k=>own(response,k));
        if(envelope&&payload===response){
          const kind=structuredAnswerKind(response);
          throw Error(kind==="reasoning-only"?"Provider returned reasoning without usable structured political facts":
            kind==="empty"?"Provider returned no usable structured political facts":
            "Provider returned text without a complete JSON political fact object");
        }
        const decoded=normalizeFactTransport(payload,request);
        transportNormalization=decoded.normalization;
        transportMalformedContainers=decoded.malformedContainers;
        // A syntactically corrupt encoded container is a transport-shape
        // failure, not a missing political fact. Reuse the existing sticky
        // automatic JSON-schema recovery on compatible providers.
        if(transportMalformedContainers?.length)draft.preferJsonSchema=working.preferJsonSchema=true;
        outcomes=applyFacts(task.input,working,decoded.payload,request.groups,request.plan);
        if(requiredBefore&&request.plan.entities&&!request.plan.entities.boundEntity&&
            ["parties","blocs"].some(k=>Array.isArray(decoded.payload?.entities?.[k])))working.preferJsonSchema=true;
        Object.assign(draft,working);
      }catch(error){
        requestError=String(error?.message||error);
        // Keep transport recovery knowledge for the lifetime of this detached
        // actor draft. Receiving text (even valid text) is not evidence that
        // the earlier tool channel became healthy. Fresh runs start normally.
        // This preference never counts as political progress.
        if(noAnswerError(requestError))draft.preferJsonSchema=true;
        draft.rejected.push({section:"envelope",call:draft.calls,error:requestError});
      }
      // The observed provider limit is not a malformed JSON heuristic. Keep
      // any accepted complete facts, then narrow the next native request.
      if(outputExhausted&&!outcomes.some(o=>o.progress))draft.preferJsonSchema=true;
      // N025: if a closed multi-entity context reply makes no entity progress,
      // shrink the next context batch. Never divide a competitive numeric
      // ledger, infer anonymous identities, or grant extra retry attempts.
      if(task.input.evidencePolicy==="historical-comprehensive"&&request.plan.entities&&!request.plan.entities.allowNew){
        const targets=request.plan.entities.targets;
        const context=targets.filter(t=>!t.fields.some(f=>["seats","support","influence"].includes(f)));
        // Preserve cheap homogeneous work across the first automatic
        // serialization-format transition, not across repeated failures.
        const cheapFormatTransition=!preferredBefore&&draft.preferJsonSchema===true&&!outputExhausted&&
          transportMalformedContainers?.length>0&&list(callMetrics?.transportEvents).some(e=>e.stage==="answer"&&e.structuredMode==="tool")&&
          context.length===targets.length&&context.every(t=>t.fields.length===1&&t.fields[0]!=="issues"&&t.fields[0]===context[0].fields[0]&&t.collection===context[0].collection);
        if(context.length>1&&!cheapFormatTransition&&(outputExhausted||requestError||!outcomes.some(o=>o.section==="entities"&&o.progress))){
          draft.entityRepairLimit=Math.max(1,Math.floor(context.length/2));
          draft.entityRepairFormat=request.plan.entities.flatRecords||draft.entityRepairFormat==="flat"?"flat":"grouped";
        }
      }
      if(task.input.evidencePolicy==="historical-authoring"&&!task.input.acquisitionOnly){
        const remaining=authoringRequiredContext(task.input,draft);
        const work=planWork(task.input,draft).work;
        const firstPass=new Set(draft.authoringFirstPass),finished=new Set(draft.authoringAttempted);
        const keys=[...request.groups.filter(g=>g==="national"||g==="behavior"),...list(request.plan.entities?.targets).map(t=>t.collection+":"+t.id)];
        for(const key of keys){
          const national=key==="national"||key==="behavior";
          const missing=national?Boolean(work[key]?.tasks.length):remaining.has(key);
          // Optional facts do not buy further retries. A successful partial
          // repair must not exhaust a still-missing required field.
          const improved=!national&&(requiredBefore?.get(key)?.size||0)>(remaining.get(key)?.size||0);
          if(!missing||firstPass.has(key)&&!improved)finished.add(key);
          firstPass.add(key);
        }
        draft.authoringAttempted=[...finished];
        draft.authoringFirstPass=[...firstPass];
        // Identity/transport errors are not evidence of unavailable politics.
        // The existing automatic schema fallback is still provider-scoped.
        if(draft.rejected.some(r=>r.call===draft.calls&&r.error==="Unknown or missing repair entity ID"))draft.preferJsonSchema=true;
      }
      draft.records=[{index:draft.calls,groups:request.groups,status:requestError?"failed":"answered",
        requestFingerprint:factFingerprint(request.plan),
        outcomes:outcomes.slice(-128),...(transportNormalization?{transportNormalization}:{}),
        ...(transportMalformedContainers?.length?{transportMalformedContainers}:{}),
        ...(outputExhausted?{outputExhausted:true}:{}),...(requestError?{error:requestError}:{})}];
      // The materialized accepted facts live in patch. Keep recent diagnostic
      // outcomes bounded, rather than duplicating raw prompts in every save.
      draft.accepted=draft.accepted.slice(-512);
      const recentRejections=draft.rejected.slice(-128);
      const classificationFailure=isHistoricalExperiment(task.input.evidencePolicy)&&!draft.patch.politicalSystem?.type?
        draft.rejected.findLast(e=>e.code==="political-classification"):null;
      // Preserve the causal classification failure even when many dependent
      // numeric facts are rejected; the bounded audit and feedback stay bounded.
      draft.rejected=classificationFailure&&!recentRejections.includes(classificationFailure)?
        [classificationFailure,...recentRejections.slice(-127)]:recentRejections;
      if(draft.phase==="profile"){
        // A failed full-profile response may still contain useful national or
        // behavioral facts. If identity/system discovery failed, fall back
        // to the existing narrow foundation planner rather than repeat the
        // comprehensive open schema. Keep every accepted fact.
        const state=inspect(task.input,draft);
        if(state.needs.includes(POLITICAL_GENERATION_NEEDS.POLITICAL_SYSTEM)||state.representation.reason==="missing-representation-entities"){
          task.input={...task.target,depth:"minimal",acquisitionOnly:true};
          draft.phase="acquisition";
          draft.inputHash=createDraft(task.input).inputHash;
        }else draft.phase="enrichment";
      }
      promote(task);
    }
  }
  if(task.input.evidencePolicy==="historical-authoring"&&!inspect(task.input,draft).actorReady&&
      (draft.phase==="acquisition"&&draft.calls>0||draft.phase==="enrichment"&&!buildRequest(task.input,draft,"combined"))){
    draft.authorReviewPending=true;
  }
  const {state,entry}=finish(task,generatedAt);
  const progress=!same(before,draft.patch)||(phaseBefore!==draft.phase&&phaseBefore!=="profile")||
    Object.keys(pendingBefore).some(k=>!own(draft.pendingRefs,k));
  const errors=entry?[]:errorsFor(state,draft,planWork(task.input,draft).blocked);
  const failure={polityKey,depth:task.depth,needs:state.needs,errors:errors.length?errors:["Political World facts did not satisfy the native completeness gate"]};
  return {
    kind:"political-actor",generation:{schemaVersion:1,scenarioDate:inputs.scenarioDate,
      proposals:entry?[entry]:[],partialProposals:[],failures:entry?[]:[failure],warnings:[],
      diagnostics:request?[{phase:"fact-compiler",polities:[{polityKey,status:entry?"accepted":"retained",errors,outcomes:outcomes.slice(-128)}]}]:[]},
    acceptedPolities:entry?[polityKey]:[],unresolvedPolities:entry?[]:[polityKey],warnings:[],
    factDraft:{polityKey,draft,progress,complete:!!entry,phase:draft.phase,requestedGroups:request?.groups||[]},
  };
}
