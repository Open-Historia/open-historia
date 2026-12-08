/*! Open Historia - PW-F1 detached structural acquisition laboratory.
 * No scheduler, persistence or canonical writes. A3 remains the control.
 */
import { POLITICAL_SYSTEM_TYPES, POLITICAL_REPRESENTATIONS, POLITICAL_REGIME_CHARACTERS, POLITICAL_LEADER_OFFICES } from "../../../runtime/politicalActors.js";
import { PARTY_ROLES } from "../../../runtime/politics.js";
import { nameKey } from "../../../../server/nameKey.js";
import { ELECTION_KINDS } from "../../../runtime/electionSchedule.js";
import { POLITICAL_GENERATION_NEEDS as N, assessPoliticalGenerationNeeds } from "../../../runtime/politicalWorldGeneration.js";
import { createDraft, applyFacts, inspect, factFingerprint, projectPoliticalRequestState } from "./factCompiler.js";
import { politicalEvidenceInstruction } from "./evidencePolicy.js";
import { toGeminiSchema } from "../geminiSchema.js";

const clone=structuredClone;
const own=(v,k)=>Object.hasOwn(v||{},k);
const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const object=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
const array=(items,maxItems=128)=>({type:"array",items,maxItems});
const str={type:"string",minLength:1,maxLength:240};
const en=values=>({type:"string",enum:[...values]});
const num=(minimum,maximum,type="number")=>({type,minimum,maximum});
const percent=num(0,100), seats=num(0,10000000,"integer");
const office=object({name:str,title:str},["name"]);
const identity={name:str,shortName:str,aliases:array(str,24)};
const party={...identity,nativeName:str,shortNameNative:str,entityKind:en(["distinct","aggregate"]),role:en(PARTY_ROLES)};
const partyRow=metric=>object({...party,[metric]:percent,seats},["name","entityKind","role"]);
const R=POLITICAL_REPRESENTATIONS;
const partyLane=rep=>rep===R.ELECTORAL?"electoralParties":rep===R.PARTY_STATE?"stateParties":null;

// Separate typed lanes work with ordinary provider object/array schemas without
// a union/discriminator feature. Unknown quantities are omitted, never zeroed.
export function foundationCandidateSchema(input){
  const rep=input.baseline?.politicalSystem?.representation;
  const known=POLITICAL_SYSTEM_TYPES.includes(input.baseline?.politicalSystem?.type)&&Object.values(R).includes(rep);
  const fields={
    government:object({
      system:en(POLITICAL_SYSTEM_TYPES),representation:en(Object.values(R)),regime:en(POLITICAL_REGIME_CHARACTERS),
      form:str,headOfState:office,headOfGovernment:office,
      decisionMaker:object({...office.properties,office:en(POLITICAL_LEADER_OFFICES)},["name"]),
      legislature:str,capacity:num(1,10000000,"integer"),
      election:object({status:en(["scheduled","suspended","none","unknown"]),kind:en(ELECTION_KINDS),date:str,reason:str},["status","kind"]),
    },known?[]:["system","representation","regime"]),
    ...(!known||rep===R.ELECTORAL?{electoralParties:array(partyRow("support"))}:{}),
    ...(!known||rep===R.PARTY_STATE?{stateParties:array(partyRow("influence"))}:{}),
    blocs:array(object({...identity,entityKind:en(["distinct","aggregate"]),kind:str,status:str,influence:percent},["name","entityKind"])),
    ...(!known||rep===R.ELECTORAL?{accounting:object({vacancies:seats,independentSeats:seats})}:{}),
    governmentAffiliation:en(["party_led","nonpartisan"]),
    unknownReason:{type:"string",minLength:1,maxLength:5000}
  };
  return object(fields,["government"]);
}

// Validate the exact advertised compact wire before projecting into the
// existing compiler. Native compiler still owns all canonical field checks.
function assertShape(value,schema,path="candidate"){
  if(schema.type==="object"){
    if(!record(value))throw Error(path+" must be an object");
    for(const k of schema.required||[])if(!own(value,k))throw Error(path+"."+k+" required");
    for(const [k,v] of Object.entries(value)){
      if(!own(schema.properties,k))throw Error(path+"."+k+" unexpected");
      assertShape(v,schema.properties[k],path+"."+k);
    }
  }else if(schema.type==="array"){
    if(!Array.isArray(value)||value.length>schema.maxItems)throw Error(path+" must be a bounded array");
    value.forEach((v,i)=>assertShape(v,schema.items,path+"["+i+"]"));
  }else if(schema.type==="string"){
    if(typeof value!=="string"||!value.trim()||value.length>(schema.maxLength||240)||(schema.enum&&!schema.enum.includes(value)))throw Error(path+" invalid string");
  }else if(typeof value!=="number"||!Number.isFinite(value)||value<schema.minimum||value>schema.maximum||(schema.type==="integer"&&!Number.isSafeInteger(value)))throw Error(path+" invalid number");
}

function foundationInput(input){
  if(!input||!input.key||!input.date||!input.sourceHash||!record(input.scope))throw Error("Prepared Political World input required");
  return {...clone(input),depth:"minimal",acquisitionOnly:true};
}

export function buildFoundationCandidateRequest(input,{feedback=[]}={}){
  const base=foundationInput(input);
  const schema=foundationCandidateSchema(base);
  const state=projectPoliticalRequestState(base.baseline,{entities:{allowNew:base.mode!=="enrich",targets:[]}}); 
  return {
    system:[
      politicalEvidenceInstruction(base.evidencePolicy,base.date),
      "Return one compact structural snapshot, not profiles or repair patches. Include every materially relevant distinct political entity; do not limit the roster to the largest parties.",
      "Use only electoralParties for electoral support, only stateParties for party-state influence, and blocs for independent political power. Declare each party's formal role once: governing is the leading party, coalition is another formal partner. Do not equate sympathetic opposition with membership.",
      "Only distinct entities may become political actors. Mark aggregate/overlapping/residual entries as aggregate; preferably omit them. Never invent filler, vacancies or independent seats to close a ledger. Seats are not vote shares.",
      "For party-based systems, use governmentAffiliation nonpartisan only for an explicitly nonpartisan executive; otherwise identify the actual leading governing party. Do not invent a party to fill that role.",
      "Preserve established facts. Omit already established numerical readings and unknown readings; explain meaningful gaps in unknownReason. Include known governing offices and election timing when applicable. Return no political profiles or issue scores."
    ].join("\n"),
    user:JSON.stringify({polity:base.key,date:base.date,scenario:base.scenarioContext,localContext:base.localContext,knownChamber:base.scope,authored:state,
      evidence:base.evidenceActor?projectPoliticalRequestState(base.evidenceActor,{entities:{allowNew:true,targets:[]}}):undefined,
      previousCandidateDiagnostics:feedback.slice(0,8).map(x=>String(x).slice(0,500))}),
    tool:{name:"submit_political_facts",description:"One compact political foundation candidate, without substantive profiles.",schema},
    geminiSchema:toGeminiSchema(schema)
  };
}

// A foundation may have an honest legislative remainder; this screen never
// marks it native-ready. Recompute other native needs WITHOUT ledger closure
// rather than ignoring all representation/quantitative needs.
export function assessFoundationEligibility(input,draft,{affiliation=null}={}){
  const base=foundationInput(input);
  const state=inspect(base,draft);
  const needs=assessPoliticalGenerationNeeds(state.actor,"minimal",{behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:false});
  const blockers=[];
  for(const n of [N.POLITICAL_SYSTEM,N.GOVERNING_STRUCTURE,N.REPRESENTATION_ENTITIES,N.QUANTITATIVE_LANDSCAPE])if(needs.includes(n))blockers.push(n);
  if(state.missingMetrics.length)blockers.push("missing applicable metrics");
  if(state.missingSeats.length)blockers.push("missing party seat values");
  if(Object.keys(state.pendingReferences).length)blockers.push("unresolved governing references");
  if(!state.representation.complete)blockers.push(state.representation.reason||"incomplete representation");
  if(state.chamber.status==="overallocated")blockers.push("legislative over-allocation");
  const rep=state.actor.politicalSystem?.representation;
  if(partyLane(rep)){
    const ruling=new Set(state.actor.government?.rulingPartyIds||[]), coalition=new Set(state.actor.government?.coalitionPartyIds||[]);
    if([...ruling].some(id=>coalition.has(id)))blockers.push("overlapping governing references");
    for(const party of state.actor.parties||[]){
      if(party.residual===true)continue;
      if(party.role==="governing"&&!ruling.has(party.id)||party.role==="coalition"&&!coalition.has(party.id)||
         ruling.has(party.id)&&party.role&&party.role!=="governing"||coalition.has(party.id)&&party.role&&party.role!=="coalition")blockers.push("party role contradicts governing affiliation");
    }
    if(!ruling.size&&(affiliation==="party_led"||(state.actor.parties||[]).length&&affiliation!=="nonpartisan"&&!base.baseline))blockers.push("missing explicit governing affiliation");
    if(affiliation==="nonpartisan"&&(ruling.size||coalition.size))blockers.push("nonpartisan executive conflicts with governing party references");
  }
  if(state.actor.politicalSystem?.representation===R.ELECTORAL&&state.actor.parties?.some(p=>p.role==="extraParliamentary"&&p.seats>0))blockers.push("outside-parliament role with positive seats");
  if(draft.rejected.length)blockers.push("rejected structural facts");
  return {eligible:!blockers.length,blockers:[...new Set(blockers)],nativeReady:state.actorReady,needs:state.needs,
    missingMetrics:state.missingMetrics,missingSeats:state.missingSeats,pendingReferences:state.pendingReferences,
    chamber:state.chamber,representation:state.representation};
}

function projectCandidate(base,wire){
  assertShape(wire,foundationCandidateSchema(base));
  const government=clone(wire.government);
  const rep=government.representation??base.baseline?.politicalSystem?.representation;
  const lane=partyLane(rep);
  for(const k of ["electoralParties","stateParties"])if(k!==lane&&wire[k]?.length)throw Error("Party lane incompatible with representation");
  if(rep!==R.ELECTORAL&&Object.keys(wire.accounting||{}).length)throw Error("Electoral accounting incompatible with representation");
  const rows=lane?wire[lane]||[]:[];
  const all=[...rows,...(wire.blocs||[])];
  if(all.some(r=>r.entityKind!=="distinct"))throw Error("Aggregate or overlapping entity is not a playable political identity");
  const partyNames=new Set(rows.map(r=>nameKey(r.name)));
  if((wire.blocs||[]).some(r=>partyNames.has(nameKey(r.name))))throw Error("Duplicate proposed identity across party and bloc collections");
  // Derive references only for fields not already owned by the source.
  // Existing lists are preserved exactly, and the post-compile role screen
  // catches any proposed affiliation inconsistent with those protected lists.
  if(lane){
    for(const [role,key,field] of [["governing","ruling","rulingPartyIds"],["coalition","coalition","coalitionPartyIds"]]){
      if(!own(base.baseline?.government,field))government[key]=rows.filter(r=>r.role===role).map(r=>r.name);
    }
  }
  if(wire.governmentAffiliation==="party_led"&&!lane)throw Error("Party-led government requires applicable party representation");
  const clean=({entityKind:_kind,...row})=>row;
  return {government,entities:{...(lane?{parties:rows.map(clean)}:{}),...(wire.blocs?{blocs:wire.blocs.map(clean)}:{}),...wire.accounting}};
}

export function compileFoundationCandidate(input,wire){
  const base=foundationInput(input);
  const draft=createDraft(base);
  draft.calls=1;
  try{
    const reply=projectCandidate(base,wire);
    applyFacts(base,draft,reply,["government","entities"]);
    return {wire:clone(wire),draft,assessment:assessFoundationEligibility(base,draft,{affiliation:wire.governmentAffiliation??null})};
  }catch(error){
    return {wire:clone(wire),draft,assessment:{eligible:false,nativeReady:false,blockers:[String(error.message||error)]}};
  }
}

// Explicit independent attempts. No automatic provider calls, no partial
// merging, no retry budget changes. Return both candidates for the review lab.
export function createFoundationLab(input){
  const base=foundationInput(input);
  return {version:"pw-f1",sourceFingerprint:factFingerprint(base),candidates:[],selected:null};
}
export function submitFoundationCandidate(input,lab,wire){
  const base=foundationInput(input);
  if(lab.version!=="pw-f1"||lab.sourceFingerprint!==factFingerprint(base))throw Error("Foundation source changed");
  if(lab.selected!==null||lab.candidates.length>=2)throw Error("Foundation candidate budget closed");
  const candidate=compileFoundationCandidate(base,wire);
  const candidates=[...clone(lab.candidates),candidate];
  return {...clone(lab),candidates,selected:candidate.assessment.eligible?candidates.length-1:null};
}

