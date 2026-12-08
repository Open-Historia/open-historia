/*! Detached human review of accepted V3 facts. Never a scenario mutation. */
import { mergeMissingPoliticalActor, politicalPublicContextTargets, politicalGoverningContextTargets, politicalResponseProfileTargets } from "../../../runtime/politicalWorldGeneration.js";
import { reviewPoliticalActorQuality, samePoliticalAuthoringValue } from "../../../runtime/politicalAuthoringReview.js";
import { POLITICAL_SYSTEM_TYPES, POLITICAL_REPRESENTATIONS, POLITICAL_REGIME_CHARACTERS } from "../../../runtime/politicalActors.js";
import { IDEOLOGIES, PARTY_ROLES } from "../../../runtime/politics.js";
import { POLITICAL_TRAIT_KEYS } from "../../../runtime/politicalTraitRegistry.js";
import { POLITICAL_PERCEPTION_FIELDS, politicalDomainContract } from "./politicalDomainContract.js";
import { politicalGoverningAlignmentCandidate } from "../politicalGoverningAlignmentRepairCore.js";
import { normalizeElectionSchedule } from "../../../runtime/electionSchedule.js";
import { compareGameDates } from "../../../runtime/gameDates.js";
import { POLITICAL_PRESSURE_AXES, canonicalPoliticalIssueKey } from "../../../runtime/politicalIssueRegistry.js";
import { nameKey } from "../../../../server/nameKey.js";
import { nameId } from "../../../../server/nameId.js";
import { prepareFactActorTask, FACT_ACTOR_CONTRACT } from "./factActorTask.js";
import { createDraft, inspect, factFingerprint, validation, historicalClassificationError, inspectInvalidReview } from "./factCompiler.js";
import { MINIMAL_AUTHORING_PROTOTYPE, proposedClassification, minimalAuthoringSchema, decodeMinimalProposalWire } from "./minimalAuthoringProposal.js";

const clone=structuredClone, list=v=>Array.isArray(v)?v:[], own=(o,k)=>Object.hasOwn(o||{},k);
const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const check=(ok,message)=>{if(!ok)throw Error(message);};
const same=samePoliticalAuthoringValue;
const text=(label,max=5000)=>({label,kind:"text",max});
const prose=label=>({label,kind:"prose",max:5000});
const lines=(label,max=16)=>({label,kind:"list",max});
const integer=label=>({label,kind:"integer",max:10000000});
const percent=label=>({label,kind:"percent",max:100});
const enumeration=(label,values)=>({label,kind:"select",values});
const office=label=>({label,kind:"office",max:240});
const refs=label=>({label,kind:"references",max:128});
const common={name:text("Name",240),shortName:text("Short name",240),aliases:lines("Aliases",24),ideology:prose("Ideology"),leader:office("Leader"),publicDescription:prose("Public description"),publicPriorities:lines("Public priorities"),publicForeignPolicy:lines("Foreign-policy outlook"),goals:lines("Goals",16),internalStrategy:prose("Internal strategy"),internalPressure:prose("Internal pressure"),privateGoal:prose("Private goal")};
export const authorReviewFields=Object.freeze({
 government:{form:text("Government form",240),headOfState:office("Head of state"),headOfGovernment:office("Head of government"),ideology:prose("Government ideology"),status:text("Government status",240),coalitionName:text("Coalition / cabinet name",240),legislature:text("Legislature",240),legislatureSeats:integer("Legislature seats"),legislatureIndependentSeats:integer("Independent seats"),legislatureVacancies:integer("Vacant seats"),rulingPartyIds:refs("Ruling parties"),coalitionPartyIds:refs("Coalition parties"),approval:percent("Government approval"),stability:percent("Political stability"),nextElection:{label:"Next election",kind:"election"}},
 politicalSystem:{type:enumeration("Political system type",POLITICAL_SYSTEM_TYPES),representation:enumeration("Representation model",Object.values(POLITICAL_REPRESENTATIONS)),regimeCharacter:enumeration("Regime character",POLITICAL_REGIME_CHARACTERS),label:text("Public system label",240),notes:prose("Political-system notes")},
 actor:{leader:office("Operative political leader"),goals:lines("National goals",24),fears:lines("National fears",24),ambitions:lines("National ambitions",24),domesticPressures:lines("Domestic pressures",24)},
 parties:{...common,nameNative:text("Native name",240),shortNameNative:text("Native abbreviation",240),founded:text("Founded",240),color:text("Party colour (hex)",7),politicalPosition:text("Political position",240),ideologyFamily:enumeration("Ideology family",IDEOLOGIES.map(i=>i.id)),role:enumeration("Party role",PARTY_ROLES),seats:integer("Seats held"),support:{...percent("Electoral support"),metric:true},influence:{...percent("Political influence"),metric:true}},
 powerBlocs:{...common,kind:text("Kind",240),status:text("Status",240),influence:{...percent("Influence"),metric:true}},
 traits:Object.fromEntries(POLITICAL_TRAIT_KEYS.map(k=>[k,percent(k)])),
 perceptions:Object.fromEntries(POLITICAL_PERCEPTION_FIELDS.map(k=>[k,percent(k)])),
});
const entityCollections=["parties","powerBlocs"];
const rootSections=["government","politicalSystem","actor","traits"];
const rowAt=(a,collection,id)=>entityCollections.includes(collection)?list(a?.[collection]).find(e=>e.id===id):
 collection==="actor"?a:collection==="perceptions"?a?.perceptions?.[id]:a?.[collection];
const safeId=id=>typeof id==="string"&&id.length>0&&id.length<=240&&!["__proto__","prototype","constructor"].includes(id);
const readRaw=(input,draft)=>mergeMissingPoliticalActor(input.baseline,draft.patch,{allowEntityExpansion:input.mode!=="enrich"}).actor;
const identityNames=e=>[e.name,e.shortName,e.nameNative,e.shortNameNative,...list(e.aliases)].map(nameKey).filter(Boolean);
const stableEntityId=(collection,name)=>(collection==="parties"?"party-":"bloc-")+nameId(name);

// Review-only projection: the compiler's accepted patch stays untouched.
// Individually bounded proposed values may be edited even when their whole
// ledger or classification is invalid. No fallback classification or totals.
function projectMinimalReviewEvidence(input,draft){
 if(draft.authoringPrototype!==MINIMAL_AUTHORING_PROTOTYPE)return false;
 check(!input.baseline&&input.mode!=="enrich","Minimal authoring evidence requires a fresh detached actor");
 const evidence=draft.records[0]?.prototypeEvidence,rep=evidence?.representation;
 const wire=decodeMinimalProposalWire(evidence?.wire,minimalAuthoringSchema(input,rep),{allowMisplacedMetadata:true}).wire;
 check(record(wire)&&record(wire.government)&&Object.values(POLITICAL_REPRESENTATIONS).includes(rep),"Invalid retained minimal authoring evidence");
 const g=wire.government,sys=draft.patch.politicalSystem||={};
 const {system:proposedType,regime:proposedRegime}=proposedClassification(wire);
 if(!own(sys,"type")&&POLITICAL_SYSTEM_TYPES.includes(proposedType))sys.type=proposedType;
 if(!own(sys,"representation"))sys.representation=rep;
 if(!own(sys,"regimeCharacter")&&POLITICAL_REGIME_CHARACTERS.includes(proposedRegime))sys.regimeCharacter=proposedRegime;
 if(!own(sys,"notes")&&typeof g.overview==="string"&&g.overview.trim()&&g.overview.length<=5000)sys.notes=g.overview;
 for(const [collection,rows] of [["parties",wire.parties],["powerBlocs",wire.groups]]){
   if(!Array.isArray(rows)||rows.length>128)continue;
   for(const entity of list(draft.patch[collection])){
     // Exact retained name AND native ID; never assign by array index,
     // guessed alias, or an identity rejected by the compiler.
     const matches=rows.filter(row=>record(row)&&row.name===entity.name&&row.combined!==true);
     if(matches.length!==1||stableEntityId(collection,entity.name)!==entity.id)continue;
     const row=matches[0];
     if(collection==="parties"&&rep===POLITICAL_REPRESENTATIONS.ELECTORAL&&!own(entity,"seats")&&Number.isSafeInteger(row.seats)&&row.seats>=0&&row.seats<=10000000)entity.seats=row.seats;
     const metric=collection==="powerBlocs"||rep===POLITICAL_REPRESENTATIONS.PARTY_STATE?"influence":rep===POLITICAL_REPRESENTATIONS.ELECTORAL?"support":null;
     if(metric&&!own(entity,metric)&&typeof row[metric]==="number"&&Number.isFinite(row[metric])&&row[metric]>=0&&row[metric]<=100)
       entity[metric]={percent:Math.round(row[metric]*10)/10,basis:"generated-estimate"};
   }
 }
 return true;
}

export function openAuthorReviewSource(review,polityKey){
 const {prepared,checkpoint}=review||{};
 check(prepared?.generationContract===FACT_ACTOR_CONTRACT&&checkpoint?.actorReviewOnly===true&&prepared.keys.includes(polityKey)&&checkpoint.scenarioId===prepared.reviewId&&checkpoint.inputFingerprint===prepared.sourceFingerprint,"Detached V3 review source required");
 const retained=checkpoint.factDraftsByPolity?.[polityKey],proposal=checkpoint.generationEntriesByPolity?.[polityKey]?.proposal;
 if(!retained&&!proposal)return null;
 const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,stagedWorld:prepared.inputs.world},polityKey,allowEntityExpansion:prepared.expansion});
 const input=task.target,draft=retained?clone(task.draft):createDraft(input);
 if(!retained){
   check(proposal.polityKey===polityKey&&proposal.scenarioDate===input.date&&proposal.depth===input.depth,"Saved proposal no longer matches review source");
   draft.patch=clone(proposal.actorPatch);draft.referenceDates=clone(proposal.referenceDates||[]);
 }
 const projected=projectMinimalReviewEvidence(input,draft);
 const raw=readRaw(input,draft);
 const sourceFingerprint=factFingerprint({reviewId:prepared.reviewId,polityKey,input:input.sourceHash,patch:draft.patch,pendingRefs:draft.pendingRefs,referenceDates:draft.referenceDates});
 return {input,draft,raw,sourceFingerprint,polityKey,reviewId:prepared.reviewId,sourceKind:retained?"retained":"generated-proposal",projected};
}

export function authorFieldProtected(source,collection,id,field){
 return (collection==="government"&&own(source.input.scope,field))||(collection==="politicalSystem"&&own(source.draft.records[0]?.prototypeEvidence?.sourceClassification,field))||own(rowAt(source.input.baseline,collection,id),field);
}
function specFor(source,collection,id,field,raw){
 const spec=authorReviewFields[collection]?.[field];
 check(own(authorReviewFields,collection)&&own(authorReviewFields[collection],field)&&spec,"Unsupported author review field");
 check(!authorFieldProtected(source,collection,id,field),"Authored or scenario-owned field is protected");
 if(entityCollections.includes(collection)){
   check(safeId(id)&&list(raw[collection]).some(e=>e.id===id),"Unknown political entity");
   if(spec.metric||field==="seats")check(politicalDomainContract(raw,source.input.baseline).metricAllowed(collection,field),"Metric incompatible with political representation");
 }else if(collection==="perceptions")check(safeId(id)&&source.input.knownPolities.includes(id)&&id!==source.polityKey,"Unknown perception target");
 else check(rootSections.includes(collection)&&id==null,"Invalid root field scope");
 return spec;
}
function convertValue(spec,value,previous,raw,source){
 if(value===null)return undefined;
 if(spec.kind==="integer"||spec.kind==="percent"){
   check(typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=spec.max&&(spec.kind==="integer"?Number.isSafeInteger(value):Math.round(value*10)/10===value),"Invalid numeric reading");
   return spec.metric?(previous?.percent===value?clone(previous):{...(record(previous)?previous:{}),percent:value,basis:"authored"}):value;
 }
 if(spec.kind==="election"){
   const schedule=normalizeElectionSchedule(value);
   check(schedule&&typeof schedule==="object","Election schedule requires a valid window or reason");
   check(schedule.status!=="scheduled"||compareGameDates(schedule.latestDate,source.input.date)>=0,"Next election ends before the scenario date");
   return schedule;
 }
 if(spec.kind==="references"){
   check(Array.isArray(value)&&value.length<=spec.max&&new Set(value).size===value.length&&value.every(id=>safeId(id)&&list(raw.parties).some(e=>e.id===id)),"Governing references require distinct existing party IDs");
   return clone(value);
 }
 if(spec.kind==="list"){
   check(Array.isArray(value)&&value.length<=spec.max&&value.every(s=>typeof s==="string"&&s.trim()&&s.length<=5000),"Invalid bounded text list");
   return value.map(s=>s.trim());
 }
 check(typeof value==="string"&&value.trim()&&value.length<=(spec.max||240),"Invalid text field");
 if(spec.kind==="select")check(spec.values.includes(value),"Invalid selected value");
 if(spec.label==="Party colour (hex)")check(/^#[0-9a-f]{6}$/i.test(value),"Party colour must be a six-digit hex value");
 if(spec.kind==="office")return (record(previous)?previous.name:previous)===value.trim()?clone(previous):{name:value.trim()};
 return value.trim();
}
function rowForWrite(patch,collection,id,raw){
 if(collection==="actor")return patch;
 if(entityCollections.includes(collection)){
   const existing=list(patch[collection]).find(e=>e.id===id);
   if(existing)return existing;
   check(list(raw[collection]).some(e=>e.id===id),"Unknown political entity");
   const row={id};(patch[collection]||=[]).push(row);return row;
 }
 if(collection==="perceptions"){
   patch.perceptions||={};return patch.perceptions[id]||=( {});
 }
 return patch[collection]||={};
}
function assertIdentityIntegrity(raw){
 const all=new Set();
 for(const collection of entityCollections){
   const names=new Map();
   for(const e of list(raw[collection])){
     check(safeId(e.id)&&!all.has(e.id),"Duplicate political entity ID");all.add(e.id);
     check(typeof e.name==="string"&&nameKey(e.name),"Political entity name is required");
     for(const name of new Set(identityNames(e))){
       check(!names.has(name)||names.get(name)===e.id,"Duplicate or ambiguous political identity: "+e.name);
       names.set(name,e.id);
     }
   }
 }
}
export function evaluateAuthorReview(source,changes=[],{preview=false}={}){
 check(source&&Array.isArray(changes)&&changes.length<=2048,"Invalid detached author review changes");
 const draft=clone(source.draft),audit=[],errors=[];
 // Apply the complete edit transaction before validating the ledger, so
 // authors can move seats between rows without transient over-capacity.
 for(const change of changes){
   try{
   check(record(change)&&["set","add","remove","issue"].includes(change.op),"Unsupported author review operation");
   const {collection,id,field}=change,raw=readRaw(source.input,draft);
   if(change.op==="set"){
     const spec=specFor(source,collection,id,field,raw),previous=rowAt(raw,collection,id)?.[field];
     const next=convertValue(spec,change.value,previous,raw,source);
     const target=rowForWrite(draft.patch,collection,id,raw);
     if(next===undefined)delete target[field];else target[field]=next;
     if(collection==="government"&&["rulingPartyIds","coalitionPartyIds"].includes(field)&&next!==undefined)delete draft.pendingRefs[field];
     if(!same(previous,next))audit.push({collection,id:id??null,field,before:clone(previous),after:clone(next)});
   }else if(change.op==="issue"){
     check(entityCollections.includes(collection)&&safeId(id),"Invalid issue target");
     const entity=list(raw[collection]).find(e=>e.id===id);
     const key=canonicalPoliticalIssueKey(change.issue);
     check(entity&&key&&key===change.issue&&
       (own(POLITICAL_PRESSURE_AXES,key)||own(entity.politicalResponse?.issues,key)||own(source.input.sourceActor?.politicalPressures?.issues,key)),"Unknown political issue");
     check(["position","sensitivity","strainResponse"].includes(field),"Invalid issue metric");
     check(!own(list(source.input.baseline?.[collection]).find(e=>e.id===id)?.politicalResponse?.issues?.[key],field),"Authored issue metric is protected");
     const value=change.value,min=field==="sensitivity"?0:-100;
     check(value===null||typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=100&&Math.round(value*10)/10===value,"Invalid issue reading");
     const target=rowForWrite(draft.patch,collection,id,raw);
     target.politicalResponse||={};target.politicalResponse.issues||={};
     const previous=entity.politicalResponse?.issues?.[key]?.[field];
     const row=target.politicalResponse.issues[key]||={};
     if(value===null)delete row[field];else row[field]=value;
     if(!Object.keys(row).length)delete target.politicalResponse.issues[key];
     if(!same(previous,value))audit.push({collection,id,issue:key,field,before:clone(previous),after:value});
   }else{
     check(entityCollections.includes(collection)&&source.input.mode!=="enrich","Roster changes are not permitted in closed enrichment");
     if(change.op==="add"){
       check(typeof change.name==="string"&&change.name.trim()&&change.name.length<=240,"Political entity name is required");
       const key=stableEntityId(collection,change.name);
       check(safeId(key)&&id===key&&![...list(raw.parties),...list(raw.powerBlocs)].some(e=>e.id===key),"Duplicate or invalid new political entity ID");
       check(collection!=="parties"||politicalDomainContract(raw,source.input.baseline).allowNewParties,"Parties are not applicable to this political system");
       (draft.patch[collection]||=[]).push({id:key,name:change.name.trim()});
       audit.push({collection,id:key,added:true});
     }else{
       check(safeId(id)&&!list(source.input.baseline?.[collection]).some(e=>e.id===id),"Authored political identity is protected");
       const existing=list(draft.patch[collection]).find(e=>e.id===id);
       check(existing,"Unknown generated political entity");
       draft.patch[collection]=draft.patch[collection].filter(e=>e.id!==id);
       audit.push({collection,id,removed:clone(existing)});
     }
   }
   }catch(error){if(!preview)throw error;errors.push(error.message);}
 }
 const raw=readRaw(source.input,draft);
 try{
   assertIdentityIntegrity(raw);
   // Do not silently drop, reinterpret or repair governing references.
   const known=new Set(list(raw.parties).map(e=>e.id));
   for(const field of ["rulingPartyIds","coalitionPartyIds"])check(list(raw.government?.[field]).every(id=>known.has(id)),"Unknown governing party: update the governing references before saving");
 }catch(error){errors.push(error.message);}
 if(source.projected){
   const classificationError=historicalClassificationError(source.input,draft,{},{});
   if(classificationError)errors.push(classificationError);
 }
 const classificationFields=source.projected?[["type","politicalSystemType",POLITICAL_SYSTEM_TYPES],["representation","politicalRepresentation",Object.values(POLITICAL_REPRESENTATIONS)],["regimeCharacter","regimeCharacter",POLITICAL_REGIME_CHARACTERS]].filter(([field,,values])=>!values.includes(raw.politicalSystem?.[field])).map(([,editorField])=>editorField):[];
 const checked=validation(source.input,draft.patch,draft.referenceDates);
 errors.push(...checked.errors);
 if(errors.length){
   if(!preview)throw Error(errors.join("; "));
   const state=inspectInvalidReview(source.input,draft);
   const needs=[...new Set([...state.needs,...(classificationFields.length?["political_system"]:[]),...(state.chamber.status==="overallocated"?["quantitative_landscape"]:[])])];
   return {valid:false,raw,errors,nativeComplete:false,canonicalApplyReady:false,needs,classificationFields,missingMetrics:state.missingMetrics,missingSeats:state.missingSeats,chamber:state.chamber,representation:state.representation,pendingReferences:state.pendingReferences,publicContext:politicalPublicContextTargets(raw,source.input.depth),governingContext:politicalGoverningContextTargets(raw),responseProfiles:politicalResponseProfileTargets(raw,{requireIssueCoverage:true})};
 }
 const state=inspect(source.input,draft);
 const alignment=politicalGoverningAlignmentCandidate(source.polityKey,state.actor,source.input.depth);
 return {valid:true,alignmentRequired:Boolean(alignment),sourceFingerprint:source.sourceFingerprint,sourceKind:source.sourceKind,polityKey:source.polityKey,changes:clone(changes),audit,patch:draft.patch,pendingReferences:state.pendingReferences,referenceDates:clone(draft.referenceDates),raw,actor:state.actor,needs:state.needs,missingMetrics:state.missingMetrics,missingSeats:state.missingSeats,chamber:state.chamber,representation:state.representation,publicContext:politicalPublicContextTargets(state.actor,source.input.depth),governingContext:politicalGoverningContextTargets(state.actor),responseProfiles:politicalResponseProfileTargets(state.actor,{requireIssueCoverage:true}),quality:reviewPoliticalActorQuality(state.actor),nativeComplete:state.actorReady&&!alignment,canonicalApplyReady:false,warnings:checked.warnings};
}
export function authorReviewEntityId(collection,name){
 check(entityCollections.includes(collection)&&typeof name==="string"&&nameKey(name),"Invalid political entity name");
 return stableEntityId(collection,name);
}
