/*! Open Historia - detached Political World V3 fact compiler.
 * Port of N024 acquisition-routing 3.1. Canonical mutation validation remains native.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import * as native from "../../../runtime/politicalWorldGeneration.js";
import * as actors from "../../../runtime/politicalActors.js";
import * as elections from "../../../runtime/electionSchedule.js";
import { compareGameDates } from "../../../runtime/gameDates.js";
import * as traits from "../../../runtime/politicalTraitRegistry.js";
import * as politics from "../../../runtime/politics.js";
import * as issues from "../../../runtime/politicalIssueRegistry.js";
import { nameKey } from "../../../../server/nameKey.js";
import { nameId } from "../../../../server/nameId.js";
import { reviewPoliticalActorQuality, samePoliticalAuthoringValue as isDeepStrictEqual } from "../../../runtime/politicalAuthoringReview.js";
import { toGeminiSchema } from "../geminiSchema.js";
import { politicalEvidenceInstruction, isHistoricalExperiment } from "./evidencePolicy.js";
import {
  politicalDomainContract, POLITICAL_RESPONSE_ATTRIBUTES, POLITICAL_PERCEPTION_FIELDS, canonicalPerceptionField,
  politicalEntityIdentityFields as identityFields, politicalEntityNumericalFields as numericalFields,
  POLITICAL_ENTITY_CONTEXT_FIELDS as contextFields, canonicalEntityField, wireEntityField as wireField,
  politicalEntityFieldValue, politicalEntityFieldPresent, politicalEntityOptionalFields,
  politicalEntityAcquisitionFields as acquisitionFields,
} from "./politicalDomainContract.js";

export const version="facts-v3";
const clone=structuredClone, own=(v,k)=>Object.hasOwn(v||{},k), rec=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export const factFingerprint=v=>Array.from(sha256(new TextEncoder().encode(JSON.stringify(v))),b=>b.toString(16).padStart(2,"0")).join("");
const clean=v=>typeof v==="string"?v.trim():"";
const list=v=>Array.isArray(v)?v:[];
const S={type:"string",minLength:1,maxLength:5000}, short={...S,maxLength:240};
const enumS=v=>({type:"string",enum:[...v]});
const num=(minimum,maximum,type="number")=>({type,minimum,maximum});
const percent=num(0,100), seats=num(0,10000000,"integer");
const obj=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
const arr=(items,maxItems=128)=>({type:"array",items,maxItems});
const texts=arr(S,24);
const office=obj({name:short,title:short},["name"]);
const decisionOffice=obj({...office.properties,office:enumS(actors.POLITICAL_LEADER_OFFICES)},["name"]);
const election=obj({status:enumS(["scheduled","suspended","none","unknown"]),kind:enumS(elections.ELECTION_KINDS),date:short,reason:short},["status","kind"]);
const identity=obj({name:short,shortName:short,nativeName:short,shortNameNative:short,aliases:arr(short,24),ideology:S,leader:office,role:short,kind:short,status:short,founded:short,
  ideologyFamily:enumS(politics.IDEOLOGIES.map(i=>i.id)),subideology:short,politicalPosition:short,color:{...short,pattern:"^#[0-9a-fA-F]{6}$"}},["name"]);
const numeric=obj({name:short,seats,support:percent,influence:percent},["name"]);
const publicFields={ideology:S,description:S,priorities:{...arr(S,16),description:"Concrete public domestic policy priorities; separate from description, foreignPolicy and issue scores."},foreignPolicy:arr(S,16),goals:arr(S,16),internalStrategy:S,internalPressure:S,privateGoal:S};
const responseAttributes=Object.fromEntries(POLITICAL_RESPONSE_ATTRIBUTES.map(k=>[k,percent]));
const publicRow=obj({name:short,...publicFields},["name"]);
const issueRow=obj({issue:short,position:num(-100,100),sensitivity:percent,strainResponse:num(-100,100)},["issue","position","sensitivity","strainResponse"]);
const behaviorRow=obj({name:short,issues:arr(issueRow,24),...responseAttributes},["name"]);
// Generation-only short keys, not a tuple grammar: all supported providers
// can express an ordinary homogeneous array of objects. Canonical issueRow
// and all native validation/storage remain unchanged.
const compactIssueRows=keys=>arr(obj({
  i:{...enumS(keys),description:"Registered issue key"},
  p:{...issueRow.properties.position,description:"Position"},
  s:{...issueRow.properties.sensitivity,description:"Sensitivity"},
  r:{...issueRow.properties.strainResponse,description:"Strain response"},
},["i","p","s","r"]),24);
const sections={
  government:obj({system:enumS(actors.POLITICAL_SYSTEM_TYPES),representation:enumS(Object.values(actors.POLITICAL_REPRESENTATIONS)),regime:enumS(actors.POLITICAL_REGIME_CHARACTERS),form:short,headOfState:office,headOfGovernment:office,decisionMaker:decisionOffice,legislature:short,capacity:num(1,10000000,"integer"),election,ruling:arr(short,128),coalition:arr(short,128),status:short,coalitionName:short,systemLabel:short,systemNotes:S},[]),
  roster:obj({parties:arr(identity),blocs:arr(identity)},[]),
  landscape:obj({parties:arr(numeric),blocs:arr(numeric),vacancies:seats,independentSeats:seats,reconcileReason:S},[]),
  national:obj({ideology:S,goals:texts,fears:texts,ambitions:texts,domesticPressures:texts,approval:percent,stability:percent,name:short,tags:arr(short,24)},[]),
  public:obj({parties:arr(publicRow),blocs:arr(publicRow)},[]),
  behavior:obj({parties:arr(behaviorRow),blocs:arr(behaviorRow),traits:obj(Object.fromEntries(traits.POLITICAL_TRAIT_KEYS.map(k=>[k,percent]))),perceptions:arr(obj({target:short,...Object.fromEntries(POLITICAL_PERCEPTION_FIELDS.map(k=>[k,percent]))},["target"]),actors.POLITICAL_METRIC_RECORD_MAX_KEYS)},[])
};

const unsafe=new Set(["__proto__","constructor","prototype"]);
function check(v,s,p="response"){
  if(s.type==="object"){
    if(!rec(v))throw Error(p+" must be an object");
    for(const k of s.required||[])if(!own(v,k))throw Error(p+"."+k+" required");
    for(const [k,x] of Object.entries(v)){
      if(unsafe.has(k)||!own(s.properties,k))throw Error(p+"."+k+" unexpected");
      check(x,s.properties[k],p+"."+k);
    }
  }else if(s.type==="array"){
    if(!Array.isArray(v)||v.length>s.maxItems)throw Error(p+" must be a bounded array");
    v.forEach((x,i)=>check(x,s.items,p+"["+i+"]"));
  }else if(s.type==="string"){
    if(typeof v!=="string"||!v.trim()||v.length>(s.maxLength||5000)||(s.enum&&!s.enum.includes(v))||(s.pattern&&!new RegExp(s.pattern).test(v)))throw Error(p+" invalid string");
  }else if(typeof v!=="number"||!Number.isFinite(v)||v<s.minimum||v>s.maximum||(s.type==="integer"&&!Number.isSafeInteger(v)))throw Error(p+" invalid number");
}
const options={behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:true};
const N=native.POLITICAL_GENERATION_NEEDS;
const project=(obj,keys)=>Object.fromEntries(keys.filter(k=>own(obj,k)).map(k=>[k,clone(obj[k])]));
const equivalent=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const metric=(e,k)=>typeof e?.[k]?.percent==="number"&&e[k].basis!=="native-fallback-estimate";
const entityId=(collection,name)=>{const id=nameId(name);if(!id||!nameKey(name)||unsafe.has(id))throw Error("Invalid entity name "+name);return (collection==="parties"?"party-":"bloc-")+id;};
const empty=v=>v===undefined||v===null||v===""||(Array.isArray(v)&&!v.length)||(rec(v)&&!Object.keys(v).length);
const refs=(actor,collection,name)=>{
  const token=nameKey(name);
  if(!token)throw Error("Blank entity name");
  const exactId=list(actor?.[collection]).find(e=>e.id===name);
  if(exactId)return exactId.id;
  const find=t=>list(actor?.[collection]).filter(e=>entityNames(e).includes(t));
  const matches=find(token);
  if(matches.length===1)return matches[0].id;
  // A composed display label can be resolved only if BOTH complete
  // components independently resolve to the SAME unique existing entity.
  // Never strip unknown suffixes, fuzzy-match names, or guess through ambiguity.
  if(matches.length===0&&typeof name==="string"){
    const parts=name.match(/^([^()]+)\s*\(([^()]+)\)\s*$/u);
    if(parts){
      const left=nameKey(parts[1]),right=nameKey(parts[2]);
      if(left&&right){
        const a=find(left),b=find(right);
        if(a.length===1&&b.length===1&&a[0]===b[0])return a[0].id;
      }
    }
  }
  throw Error("Unknown or ambiguous "+collection+" name: "+name);
};
const collectionFor=k=>k==="blocs"?"powerBlocs":"parties";
function electionPatch(s,date){
  const out=project(s,["status","kind","reason"]);
  if(s.status==="scheduled"){
    const w=elections.electionDateWindow(s.date);
    if(!w)throw Error("Scheduled election requires explicit date precision");
    if(compareGameDates(w.latestDate,date)<0)throw Error("Scheduled next election window ends before the scenario start date");
    Object.assign(out,project(w,["earliestDate","latestDate"]));
  }else if(own(s,"date"))throw Error("Non-scheduled election cannot have a date");
  const n=elections.normalizeElectionSchedule(out);
  if(!n)throw Error("Invalid election schedule");
  return n;
}
// Compare only the generated roster/classification/ledger lane. Context
// enrichment can progress independently without making a stalled ledger new.
export function structuralFactFingerprint(draft){
  const p=draft.patch||{},g=p.government||{};
  return factFingerprint({
    system:project(p.politicalSystem,["type","representation","regimeCharacter"]),
    government:project(g,["legislature","legislatureSeats","legislatureVacancies","legislatureIndependentSeats","rulingPartyIds","coalitionPartyIds"]),
    parties:list(p.parties).map(e=>project(e,["id","name","role","seats","support","influence"])),
    blocs:list(p.powerBlocs).map(e=>project(e,["id","name","kind","influence"])),
    pendingRefs:draft.pendingRefs
  });
}
export function createDraft(input){
  // Known chamber scope is task-owned, not a model-generated claim.
  const patch=input.mode!=="enrich"&&Object.keys(input.scope).length?{government:clone(input.scope)}:{};
  return {version,inputHash:factFingerprint({key:input.key,mode:input.mode,depth:input.depth,date:input.date,sourceHash:input.sourceHash,...(input.acquisitionOnly?{phase:"acquisition"}:{})}),patch,pendingRefs:{},referenceDates:[],accepted:[],rejected:[],attempts:{},calls:0,records:[],aligned:false,alignment:null};
}
export function validation(input,patch,dates=[]){
  return native.validatePoliticalGenerationProposal({schemaVersion:1,polityKey:input.key,scenarioDate:input.date,depth:input.depth,provenance:{source:"generated",confidence:"unknown"},referenceDates:dates,actorPatch:patch},{polityKey:input.key,scenarioDate:input.date,depth:input.depth,existingActor:input.baseline,allowEntityExpansion:input.mode!=="enrich",historyAuthority:input.authority});
}
function rawActor(input,draft){
  return native.mergeMissingPoliticalActor(input.baseline,draft.patch,{allowEntityExpansion:input.mode!=="enrich"}).actor;
}
function candidate(input,draft){
  const result=validation(input,draft.patch,draft.referenceDates);
  if(!result.ok)throw Error("Draft invariant: "+result.errors.join("; "));
  return result.actor;
}
// Compile a group from explicit facts. No fallback estimates or implicit
// redistribution. Identity and numerical proposals are different transactions.
function sectionPatch(input,draft,section,value){
  check(value,sections[section],section);
  const a=rawActor(input,draft), out={};
  if(section==="government"){
    const g=project(value,["form","headOfState","headOfGovernment","legislature","status","coalitionName"]);
    if(own(value,"capacity"))g.legislatureSeats=value.capacity;
    for(const [k,v] of Object.entries(input.scope)){
      if(own(g,k)&&g[k]!==v)throw Error("Contradicts authored legislature "+k);
      if(!own(a.government,k))g[k]=v;
    }
    if(own(value,"election"))g.nextElection=electionPatch(value.election,input.date);
    if(Object.keys(g).length)out.government=g;
    if(own(value,"decisionMaker"))out.leader=value.decisionMaker;
    const sys={};
    for(const [k,t] of [["system","type"],["representation","representation"],["regime","regimeCharacter"],["systemLabel","label"],["systemNotes","notes"]])if(own(value,k))sys[t]=value[k];
    if(Object.keys(sys).length)out.politicalSystem=sys;
    return out;
  }
  if(section==="national"){
    out.government=project(value,["ideology","approval","stability"]);
    Object.assign(out,project(value,["goals","fears","ambitions","domesticPressures","name","tags"]));
    return out;
  }
  if(section==="behavior"){
    if(own(value,"traits"))out.traits=clone(value.traits);
    if(own(value,"perceptions")){
      const seen=new Set(),entries=[];
      for(const row of value.perceptions){
        if(!perceptionTargets(input).includes(row.target)||unsafe.has(row.target)||seen.has(row.target)||row.target===input.key||Object.keys(row).length===1)throw Error("Invalid perception target "+row.target);
        seen.add(row.target);entries.push([row.target,project(row,POLITICAL_PERCEPTION_FIELDS)]);
      }
      out.perceptions=Object.fromEntries(entries);
    }
  }
  if(section==="landscape"){
    out.government={};
    if(own(value,"vacancies"))out.government.legislatureVacancies=value.vacancies;
    if(own(value,"independentSeats"))out.government.legislatureIndependentSeats=value.independentSeats;
  }
  const seen=new Set();
  for(const key of ["parties","blocs"]){
    if(!own(value,key))continue;
    const collection=collectionFor(key);
    out[collection]=[];
    for(const row of value[key]){
      let id;
      if(section==="roster"){
        const matches=list(a[collection]).filter(e=>nameKey(e.name)===nameKey(row.name));
        if(matches.length>1)throw Error("Ambiguous roster identity "+row.name);
        if(matches.length)id=matches[0].id;
        else{
          if(input.mode==="enrich")throw Error("Closed enrichment roster: "+row.name);
          id=entityId(collection,row.name);
          if(!nameKey(row.name)||id.endsWith("-")||[...list(a.parties),...list(a.powerBlocs)].some(e=>e.id===id))throw Error("Identity collision "+row.name);
        }
      }else id=refs(a,collection,row.name);
      if(seen.has(id))throw Error("Duplicate entity "+row.name);
      seen.add(id);
      let entity={id};
      if(section==="roster"){
        const fields=["name",...identityFields(key)];
        if(Object.keys(row).some(f=>!fields.includes(f)))throw Error("Entity fields conflict with collection "+row.name);
        for(const f of fields)if(own(row,f))entity[canonicalEntityField(f)]=clone(row[f]);
      }else if(section==="landscape"){
        const domain=politicalDomainContract(a,input.baseline);
        for(const field of ["support","influence","seats"])if(own(row,field)&&!domain.metricAllowed(collection,field))throw Error("Metric incompatible with political representation");
        if(own(row,"seats"))entity.seats=row.seats;
        for(const m of ["support","influence"])if(own(row,m)){
          if(Math.round(row[m]*10)/10!==row[m])throw Error("Percentage requires at most one decimal place");
          entity[m]={percent:row[m],basis:"generated-estimate"};
        }
      }else if(section==="public"){
        for(const f of contextFields)if(own(row,f))entity[canonicalEntityField(f)]=clone(row[f]);
      }else if(section==="behavior"){
        const entries=[],axisSet=new Set(),custom=new Set(canonicalIssueKeys(input));
        for(const r of row.issues||[]){
          const k=issues.canonicalPoliticalIssueKey(r.issue);
          if(!k||unsafe.has(k)||axisSet.has(k)||!custom.has(k))throw Error("Unsupported/duplicate issue "+r.issue);
          axisSet.add(k);entries.push([k,project(r,["position","sensitivity","strainResponse"])]);
        }
        entity.politicalResponse=project(row,POLITICAL_RESPONSE_ATTRIBUTES);
        if(entries.length)entity.politicalResponse.issues=Object.fromEntries(entries);
      }
      out[collection].push(entity);
    }
  }
  return out;
}
// Full-depth public context requires substance, not merely property presence.
 // A generated empty list can be filled in the detached draft; an authored
 // empty list is protected exactly like any other authored value.
function generatedEmptyPublicList(input,draft,collection,id,field){
  if(!["publicPriorities","publicForeignPolicy"].includes(field))return false;
  const generated=list(draft.patch[collection]).find(e=>e.id===id);
  const original=list(input.baseline?.[collection]).find(e=>e.id===id);
  return !own(original,field)&&Array.isArray(generated?.[field])&&generated[field].length===0;
}
function transaction(input,draft,patch,section,revisionReason=null){
  // Validate patch against the current raw draft too: native merge is
  // missing-only, so previously accepted fields cannot be overwritten.
  const before=rawActor(input,draft);
  const proposedBase=clone(draft.patch);
  const revisions=[];
  // A correction may revise only explicitly named draft-generated numeric
  // facts, never an authored fact, identity, or a completed actor.
  if(revisionReason&&(section!=="landscape"||inspect(input,draft).actorReady))throw Error("Only unresolved draft landscape may be reconciled");
  if(section==="landscape"){
    for(const collection of ["parties","powerBlocs"])for(const row of list(patch[collection])){
      const generated=list(proposedBase[collection]).find(e=>e.id===row.id);
      const original=list(input.baseline?.[collection]).find(e=>e.id===row.id);
      for(const field of ["seats","support","influence"])if(own(row,field)&&own(generated,field)&&!own(original,field)&&!equivalent(generated[field],row[field])){
        if(!revisionReason)throw Error("Conflicting established value patch."+collection+"["+row.id+"]."+field+"; draft-generated numeric revision requires entities.reconcileReason");
        revisions.push({collection,id:row.id,field,before:clone(generated[field]),after:clone(row[field])});
        delete generated[field];
      }
    }
    for(const field of ["legislatureVacancies","legislatureIndependentSeats"])if(own(patch.government,field)&&own(proposedBase.government,field)&&!own(input.baseline?.government,field)&&!equivalent(proposedBase.government[field],patch.government[field])){
      if(!revisionReason)throw Error("Conflicting established value patch.government."+field+"; draft-generated numeric revision requires entities.reconcileReason");
      revisions.push({collection:"government",field,before:proposedBase.government[field],after:patch.government[field]});
      delete proposedBase.government[field];
    }
  }
  let filledGeneratedEmpty=false;
  if(section==="public")for(const collection of ["parties","powerBlocs"])for(const row of list(patch[collection])){
    for(const field of ["publicPriorities","publicForeignPolicy"])if(Array.isArray(row[field])&&row[field].some(v=>typeof v==="string"&&v.trim())&&generatedEmptyPublicList(input,draft,collection,row.id,field)){
      delete list(proposedBase[collection]).find(e=>e.id===row.id)[field];
      filledGeneratedEmpty=true;
    }
  }
  const conflictBase=revisions.length||filledGeneratedEmpty?native.mergeMissingPoliticalActor(input.baseline,proposedBase,{allowEntityExpansion:input.mode!=="enrich"}).actor:before;
  // Detect explicit contradictions rather than relying on missing-only merge
  // to quietly ignore them. Existing enriched state is never re-authored.
  function conflicts(old,next,p){
    if(old===undefined||old===null)return;
    if(/\.(support|influence)$/.test(p)&&old?.basis==="native-fallback-estimate"&&next?.basis==="generated-estimate")return;
    if(rec(old)&&rec(next)){for(const [k,v] of Object.entries(next))conflicts(old[k],v,p+"."+k);return;}
    if(Array.isArray(old)&&Array.isArray(next)&&["patch.parties","patch.powerBlocs"].includes(p)){
      for(const e of next)conflicts(old.find(x=>x.id===e.id),e,p+"["+e.id+"]");return;
    }
    if(!empty(old)&&!equivalent(old,next))throw Error("Conflicting established value "+p);
    if(Array.isArray(old)&&old.length===0&&next.length)throw Error("Explicit empty authored field "+p+" cannot be overwritten");
  }
  conflicts(conflictBase,patch,"patch");
  const merged=native.mergeMissingPoliticalActor(proposedBase,patch,{allowEntityExpansion:true}).actor;
  const checked=validation(input,merged,draft.referenceDates);
  if(!checked.ok)throw Error(checked.errors.join("; "));
  // A copy of an authored value in the detached patch is not new actor work.
  const effective=native.mergeMissingPoliticalActor(input.baseline,merged,{allowEntityExpansion:input.mode!=="enrich"}).actor;
  const changed=!isDeepStrictEqual(before,effective);
  if(changed){draft.patch=merged;draft.aligned=false;draft.alignment=null;
    if(revisions.length)(draft.revisions||=[]).push({call:draft.calls,reason:revisionReason,changes:revisions});
  }
  return changed;
}
// Wire groups are presentation only. The compiler retains independent facts
// in a detached draft, and only the unchanged native validator can accept a
// candidate. Competitive party ledger reconciliation is atomic; independent bloc influence is isolated.
const wireGroups=["government","entities","national","behavior"];
const wireAliases=Object.freeze({publicDescription:"description",publicPriorities:"priorities",publicForeignPolicy:"foreignPolicy",nameNative:"nativeName",supportPercent:"support",influencePercent:"influence",supportEstimate:"support",influenceEstimate:"influence"});
const fieldAlias=k=>own(wireAliases,k)?wireAliases[k]:k;

const entityProperties=k=>({
  name:short,...project(identity.properties,identityFields(k)),
  ...project(numeric.properties,numericalFields(k)),
  ...publicFields,issues:arr(issueRow,24),...responseAttributes
});
const canonicalIssueKeys=input=>[...new Set([...Object.keys(issues.POLITICAL_PRESSURE_AXES),...Object.keys(input.sourceActor?.politicalPressures?.issues||{}).map(issues.canonicalPoliticalIssueKey),...["parties","powerBlocs"].flatMap(k=>list(input.sourceActor?.[k]).flatMap(e=>Object.keys(e.politicalResponse?.issues||{}).map(issues.canonicalPoliticalIssueKey)))])].filter(k=>k&&!unsafe.has(k));
// Match the unchanged native behavioral floor: registered axes or active
// pressure keys. Legacy custom profile keys alone do not satisfy that floor.
const coverageIssueKeys=actor=>[...new Set([...Object.keys(issues.POLITICAL_PRESSURE_AXES),...issues.politicalIssueEntries(actor?.politicalPressures?.issues).map(([k])=>k)])].filter(k=>k&&!unsafe.has(k));
const perceptionTargets=input=>[...new Set([...input.knownPolities,...Object.keys(input.sourceActor?.perceptions||{})])].filter(k=>k!==input.key&&!unsafe.has(k));
const entityNames=e=>[e.name,e.shortName,e.nameNative,e.nativeName,e.shortNameNative,...list(e.aliases)].filter(n=>typeof n==="string"&&n.trim()).map(nameKey).filter(Boolean);

const ownMetadata=new Set(["sourceAsOf","provenance","referenceAuthority","externalSources","sourceDates","citations"]);
function authorityCheck(input,draft,reply){
  // Source metadata is never interpreted as an entity or a political fact.
  // Reject the envelope before any mutation if authority is contradicted.
  function visit(o,root=false){
    if(Array.isArray(o)){for(const v of o)visit(v);return;}
    if(!rec(o))return;
    for(const [k,v] of Object.entries(o)){
      if(unsafe.has(k))throw Error("Unsafe response key "+k);
      if(ownMetadata.has(k)||k==="referenceDates"&&!root)throw Error("Unexpected external provenance field "+k);
      if(k!=="referenceDates")visit(v);
    }
  }
  visit(reply,true);
  if(!own(reply,"referenceDates"))return;
  if(!Array.isArray(reply.referenceDates)||reply.referenceDates.length>16||reply.referenceDates.some(d=>typeof d!=="string"))throw Error("Invalid reference dates");
  if(!input.authority?.referenceAllowed&&reply.referenceDates.length)throw Error("External reference prohibited");
  const dates=[...new Set([...draft.referenceDates,...reply.referenceDates])];
  if(dates.length>32)throw Error("Too many reference dates");
  const v=validation(input,draft.patch,dates);
  if(!v.ok)throw Error(v.errors.join("; "));
  draft.referenceDates=dates;
}
function audit(draft,outcomes,section,path,error=null,progress=false,extra={}){
  const row={section,path,accepted:!error,progress:!error&&progress,...(error?{error}:{}),...extra};
  outcomes.push(row);
  (error?draft.rejected:draft.accepted).push({call:draft.calls,...row});
}
function attempt(input,draft,outcomes,group,path,part,value,reason=null){
  try{
    const patch=sectionPatch(input,draft,part,value);
    const changed=transaction(input,draft,patch,part,reason);
    audit(draft,outcomes,group,path,null,changed);
    return true;
  }catch(e){audit(draft,outcomes,group,path,e.message);return false;}
}
// Party-reference obligations exist only where parties are represented or
// actually recorded. Unknown systems must retain pending references until
// their representation and roster can be established.
function partyReferencesApplicable(actor){
  return politicalDomainContract(actor).partyReferences;
}
// A newly acquired "none" representation cannot create a party roster out
// of absence prose. Existing source parties (including mixed legacy actors)
// remain authoritative. Faction representations may still have mixed rosters.
function prohibitsNewParties(input,actor){
  return !politicalDomainContract(actor,input.baseline).allowNewParties;
}
export function discardInapplicablePartyReferences(input,draft,outcomes=[]){
  // Recover earlier detached drafts, including identities accepted before
  // the representation was known. Never remove source/authored entities.
  if(prohibitsNewParties(input,rawActor(input,draft))&&list(draft.patch.parties).length){
    const patch=clone(draft.patch),discarded=patch.parties;
    const ids=new Set(discarded.map(e=>e.id));
    delete patch.parties;
    const removedRefs=[];
    for(const field of ["rulingPartyIds","coalitionPartyIds"]){
      if(list(patch.government?.[field]).some(id=>ids.has(id))){
        removedRefs.push({field,values:clone(patch.government[field])});
        delete patch.government[field];
      }
    }
    const checked=validation(input,patch,draft.referenceDates);
    if(!checked.ok)throw Error("Non-party draft repair rejected: "+checked.errors.join("; "));
    draft.patch=patch;draft.aligned=false;draft.alignment=null;
    for(const row of discarded)audit(draft,outcomes,"entities","parties["+row.id+"]","Generated party roster contradicts explicit none representation",false,{discardedEntity:row});
    for(const {field,values} of removedRefs)audit(draft,outcomes,"government","references."+field,"Reference to rejected generated party roster",false,{discardedValues:values});
  }
  if(partyReferencesApplicable(rawActor(input,draft)))return;
  for(const field of ["rulingPartyIds","coalitionPartyIds"]){
    if(!own(draft.pendingRefs,field))continue;
    const values=draft.pendingRefs[field];
    // This is a rejected provisional claim, not a canonical empty-list
    // mutation. Keep the audit and all actual offices/blocs untouched.
    delete draft.pendingRefs[field];
    if(Array.isArray(values)&&!values.length){
      audit(draft,outcomes,"government","references."+field,null,false,{inapplicableEmpty:true});
    }else{
      audit(draft,outcomes,"government","references."+field,
        "Party reference inapplicable to a known non-party representation with no party roster",false,{discardedValues:clone(values)});
    }
  }
}
// Newly generated historical baselines must make a coherent explicit
// classification before their representation-specific numeric channels run.
// Do not constrain authored or legacy custom classifications.
export function historicalClassificationError(input,draft,part,entities){
  const old=rawActor(input,draft).politicalSystem||{};
  const type=part.system??old.type,representation=part.representation??old.representation,regime=part.regime??old.regimeCharacter;
  if(!actors.POLITICAL_SYSTEM_TYPES.includes(type)||!Object.values(actors.POLITICAL_REPRESENTATIONS).includes(representation)||!actors.POLITICAL_REGIME_CHARACTERS.includes(regime)){
    return "Supply a complete explicit system, representation and regime classification together";
  }
  if(regime==="democratic"&&representation==="party_state"){
    return "Democratic political competition cannot use party_state (ruling-party influence); distinguish a dominant electoral party from a party-state";
  }
  const implied=actors.representationForSystem({type});
  const factionRepresentation=["court_factions","elite_factions","military_factions","revolutionary_factions","colonial"].includes(implied);
  const hasBlocs=list(rawActor(input,draft).powerBlocs).length>0||list(entities?.blocs).some(row=>rec(row)&&typeof row.name==="string"&&nameKey(row.name));
  if(representation==="none"&&factionRepresentation&&hasBlocs){
    return "Representation none conflicts with the proposed material factions for this system; consider "+implied+" or another justified faction representation";
  }
  return "";
}
function applyGovernment(input,draft,value,outcomes,scope,entities){
  if(!rec(value)){audit(draft,outcomes,"government","government","Expected object");return;}
  const allowed=sections.government.properties;
  // System/representation/regime are one coherent domain decision, and the
  // known chamber is one unit. Independent offices/election can survive.
  const historicalClassification=isHistoricalExperiment(input.evidencePolicy)&&!input.baseline;
  const classification=historicalClassification?[["system","representation","regime"]]:[["system","representation"],["regime"]];
  const chunks=[...classification,["legislature","capacity"],["form"],["headOfState"],["headOfGovernment"],["decisionMaker"],["election"],["systemLabel"],["systemNotes"],["status"],["coalitionName"]];
  let coherentClassification=true;
  for(const k of Object.keys(value)){
    if(!own(allowed,k)||scope&&!scope.includes(k))audit(draft,outcomes,"government","government."+k,"Unrequested or unknown government field");
  }
  for(const keys of chunks){
    const part=project(value,keys.filter(k=>!scope||scope.includes(k)));
    if(!Object.keys(part).length)continue;
    const path="government."+Object.keys(part).join("+");
    if(historicalClassification&&keys[0]==="system"){
      const error=historicalClassificationError(input,draft,part,entities);
      if(error){
        coherentClassification=false;
        audit(draft,outcomes,"government",path,error,false,{code:"political-classification"});
      }else coherentClassification=attempt(input,draft,outcomes,"government",path,"government",part);
      continue;
    }
    if(historicalClassification&&["systemLabel","systemNotes"].includes(keys[0])&&
      (!coherentClassification||historicalClassificationError(input,draft,{},entities))){
      audit(draft,outcomes,"government",path,"System description awaits coherent political classification");
      continue;
    }
    attempt(input,draft,outcomes,"government",path,"government",part);
  }
  for(const [k,f] of [["ruling","rulingPartyIds"],["coalition","coalitionPartyIds"]]){
    if(!own(value,k)||scope&&!scope.includes(k))continue;
    try{
      check(value[k],allowed[k],"government."+k);
      const old=rawActor(input,draft).government?.[f];
      if(own(rawActor(input,draft).government,f)&&Array.isArray(old)){
        // A known list, including explicit empty, cannot be overwritten.
        const ids=value[k].map(n=>refs(rawActor(input,draft),"parties",n));
        if(!equivalent(old,ids))throw Error("Conflicting established governing reference "+f);
        audit(draft,outcomes,"government","government."+k);continue;
      }
      const next=clone(value[k]),changed=!equivalent(draft.pendingRefs[f],next);
      draft.pendingRefs[f]=next;
      audit(draft,outcomes,"government","government."+k,null,changed);
    }catch(e){audit(draft,outcomes,"government","government."+k,e.message);}
  }
}
function normalizeEntityRow(input,draft,row,k,path,outcomes){
  if(!rec(row)){audit(draft,outcomes,"entities",path,"Expected entity object");return null;}
  try{check(row.name,short,path+".name");if(!nameKey(row.name))throw Error("Invalid entity name");}
  catch(e){audit(draft,outcomes,"entities",path,e.message);return null;}
  const props=entityProperties(k), result={name:row.name},bad=new Set();
  for(const [raw,v] of Object.entries(row)){
    if(raw==="name")continue;
    const field=fieldAlias(raw);
    if(!own(props,field)){audit(draft,outcomes,"entities",path+"."+raw,"Unsupported entity field");continue;}
    if(bad.has(field))continue;
    if(own(result,field)&&!equivalent(result[field],v)){
      delete result[field];bad.add(field);audit(draft,outcomes,"entities",path+"."+field,"Conflicting explicit values for one fact");continue;
    }
    try{
      // Issue rows have their own acceptance boundaries. All other fields
      // retain their actual type/range constraints.
      if(field==="issues"){
        if(!Array.isArray(v)||v.length>24)throw Error("Expected at most 24 issue rows");
      }else if(field==="role"){check(v,enumS(politics.PARTY_ROLES),path+".role");}
      else check(v,props[field],path+"."+field);
      if(["priorities","foreignPolicy"].includes(field)&&Array.isArray(v)&&v.length===0)continue;
      result[field]=clone(v);
      if(raw!==field)audit(draft,outcomes,"entities",path+"."+raw,null,false,{routedTo:field});
    }catch(e){delete result[field];bad.add(field);audit(draft,outcomes,"entities",path+"."+raw,e.message);}
  }
  return result;
}
function applyIssues(input,draft,outcomes,k,row,path,target){
  const keys=new Set(canonicalIssueKeys(input)), counts=new Map();
  for(const r of row.issues){
    const key=issues.canonicalPoliticalIssueKey(r?.issue);counts.set(key,(counts.get(key)||0)+1);
  }
  for(const r of row.issues){
    const key=issues.canonicalPoliticalIssueKey(r?.issue);
    try{
      check(r,issueRow,path+".issues");
      if(!key||!keys.has(key)||counts.get(key)!==1)throw Error("Unsupported or duplicate issue "+String(r.issue));
      const current=list(rawActor(input,draft)[collectionFor(k)]).find(e=>e.name===row.name)?.politicalResponse?.issues||{};
      const existingKeys=Object.keys(current);
      const existing=issues.politicalIssueValue(current,key);
      if(existing!==undefined){
        const supplied=project(r,["position","sensitivity","strainResponse"]);
        if(!isDeepStrictEqual(existing,supplied))throw Error("Conflicting established issue "+key);
        audit(draft,outcomes,"entities",path+".issues."+key,null,false,{unchanged:true});
        continue;
      }
      if(target?.issueKeys&&!target.issueKeys.includes(key))throw Error("Issue does not satisfy requested missing native coverage: "+key);
      if(existingKeys.length>=24)throw Error("Native 24-issue profile limit reached");
      attempt(input,draft,outcomes,"entities",path+".issues."+key,"behavior",{[k]:[{name:row.name,issues:[{...r,issue:key}]}]});
    }catch(e){audit(draft,outcomes,"entities",path+".issues."+String(key||r?.issue||"?"),e.message);}
  }
}
// An electoral alliance that merely repeats the representation of existing
// constituent parties is not another additive party or an independent bloc.
// Correct only an explicitly identified, unreferenced generated draft row.
// Keep its original facts in the audit; never synthesize transfers or merge
// political profiles into its constituents.
function partyReferenced(actor,draft,party){
  for(const field of ["rulingPartyIds","coalitionPartyIds"]){
    if(list(actor.government?.[field]).includes(party.id))return true;
    if(list(draft.pendingRefs[field]).some(n=>{
      if(n===party.id||entityNames(party).includes(nameKey(n)))return true;
      try{return refs(actor,"parties",n)===party.id;}catch{return false;}
    }))return true;
  }
  return false;
}
function overlapSchema(plan){
  return obj({aggregateId:enumS(plan.aggregateIds),constituentIds:arr(enumS(plan.constituentIds),128),reason:S},["aggregateId","constituentIds","reason"]);
}
function applyOverlapCorrection(input,draft,value,outcomes,plan){
  const path="entities.overlapCorrection";
  try{
    if(!plan?.overlapRepair||input.evidencePolicy!=="historical-comprehensive"||input.mode==="enrich"||inspect(input,draft).actorReady)throw Error("Unrequested generated overlap correction");
    const proposal=value.overlapCorrection;
    check(proposal,overlapSchema(plan.overlapRepair),path);
    const raw=rawActor(input,draft),id=proposal.aggregateId,ids=proposal.constituentIds;
    const aggregate=list(draft.patch.parties).find(e=>e.id===id);
    if(raw.politicalSystem?.representation!=="electoral"||!aggregate||list(input.baseline?.parties).some(e=>e.id===id)||partyReferenced(raw,draft,aggregate))throw Error("Overlap correction cannot remove authored or referenced party");
    if(ids.length<2||new Set(ids).size!==ids.length||ids.includes(id)||ids.some(k=>!list(raw.parties).some(e=>e.id===k)))throw Error("Overlap correction requires distinct existing constituent IDs");
    const patch=clone(draft.patch);patch.parties=patch.parties.filter(e=>e.id!==id);
    const checked=validation(input,patch,draft.referenceDates);
    if(!checked.ok)throw Error("Overlap correction rejected: "+checked.errors.join("; "));
    const corrections=list(draft.overlapCorrections);
    if(corrections.length>=128||corrections.some(r=>r.discardedEntity.id===id))throw Error("Generated overlap correction audit limit or duplicate");
    const correction={call:draft.calls,discardedEntity:clone(aggregate),constituentIds:clone(ids),reason:proposal.reason};
    draft.patch=patch;draft.aligned=false;draft.alignment=null;
    draft.overlapCorrections=[...corrections,correction];
    audit(draft,outcomes,"entities",path,null,true,correction);
  }catch(e){audit(draft,outcomes,"entities",path,e.message);}
}
function applyEntities(input,draft,value,outcomes,plan){
  // Mixed closed context work needs only one record array. Resolve collection
  // through the existing exact-ID target, never through model-provided type,
  // position, display name or prefix. The ordinary compiler owns all writes.
  if(plan?.flatRecords){
    const valid=input.evidencePolicy==="historical-comprehensive"&&!plan.allowNew&&plan.recordIds&&
      !plan.boundEntity&&!plan.accounting.length&&plan.targets.length>1&&
      new Set(plan.targets.map(t=>t.collection)).size>1&&
      new Set(plan.targets.map(t=>t.id)).size===plan.targets.length&&
      plan.targets.every(t=>["parties","powerBlocs"].includes(t.collection)&&typeof t.id==="string"&&
        t.fields.length&&!t.fields.some(f=>["id","name","seats","support","influence"].includes(f))&&
        list(rawActor(input,draft)[t.collection]).some(e=>e.id===t.id));
    if(!valid){audit(draft,outcomes,"entities","entities","Invalid flat entity repair scope");return;}
    if(!Array.isArray(value)||value.length>plan.targets.length){
      audit(draft,outcomes,"entities","entities","Expected a bounded flat array of exact-ID entity records");return;
    }
    const grouped={};
    for(const [index,row] of value.entries()){
      const target=rec(row)&&plan.targets.find(t=>t.id===row.id);
      if(!target){audit(draft,outcomes,"entities","entities["+index+"]","Unknown or missing repair entity ID");continue;}
      const k=target.collection==="parties"?"parties":"blocs";
      (grouped[k]||=[]).push(row);
    }
    value=grouped;
  }
  if(!rec(value)){audit(draft,outcomes,"entities","entities","Expected object");return;}
  // A single closed context task is already addressed by the engine.
  // Never bind an anonymous batch, numeric transaction or discovery reply.
  if(plan?.boundEntity){
    const t=plan.targets?.[0];
    const valid=["historical-comprehensive","historical-authoring"].includes(input.evidencePolicy)&&!plan.allowNew&&plan.targets.length===1&&t&&
      ["parties","powerBlocs"].includes(t.collection)&&typeof t.id==="string"&&
      !plan.accounting.length&&t.fields.length&&!t.fields.some(f=>["id","name","seats","support","influence"].includes(f))&&
      list(rawActor(input,draft)[t.collection]).some(e=>e.id===t.id);
    if(!valid){audit(draft,outcomes,"entities","entities","Invalid bound entity repair scope");return;}
    if(Object.keys(value).some(f=>!t.fields.includes(f))){audit(draft,outcomes,"entities","entities","Unexpected field in bound entity repair");return;}
    const k=t.collection==="parties"?"parties":"blocs";
    value={[k]:[{...value,id:t.id}]};
    plan={...plan,recordIds:true};
  }
  const rootFields=["parties","blocs","vacancies","independentSeats","reconcileReason","overlapCorrection"];
  for(const k of Object.keys(value))if(!rootFields.includes(k))audit(draft,outcomes,"entities","entities."+k,"Unknown entity group field");
  if(own(value,"overlapCorrection"))applyOverlapCorrection(input,draft,value,outcomes,plan);
  const candidates=[],before=rawActor(input,draft);
  // Detect collisions across all proposed identities before creating any
  // entity. A duplicate/ambiguous row never wins by arrival order.
  for(const k of ["parties","blocs"]){
    if(!own(value,k))continue;
    const collection=collectionFor(k),existing=list(before[collection]);
    const rows=value[k];
    // Closed work is keyed by engine-supplied stable IDs. Legacy named
    // arrays remain replayable, but anonymous array rows are never assigned
    // to an entity by position, aliases, or generated prose.
    let entries;
    if(plan?.recordIds||plan&&!plan.allowNew&&Array.isArray(rows)&&rows.some(row=>rec(row)&&own(row,"id"))){
      // A closed repair uses plain ID-bearing records, never dynamic property
      // names, positional assignment, or a guessed identity from prose.
      if(!Array.isArray(rows)||rows.length>128){audit(draft,outcomes,"entities","entities."+k,"Expected bounded ID-bearing entity array");continue;}
      entries=[];
      for(const [index,body] of rows.entries()){
        const path="entities."+k+"["+index+"]";
        const id=body?.id;
        const t=plan.targets.find(t=>t.collection===collection&&t.id===id);
        const e=existing.find(e=>e.id===id);
        if(!rec(body)||typeof id!=="string"||!t||!e){audit(draft,outcomes,"entities",path,"Unknown or missing repair entity ID");continue;}
        if(own(body,"name")&&body.name!==e.name&&body.name!==id){audit(draft,outcomes,"entities",path,"Conflicting repair entity identity");continue;}
        const {id:_id,...fields}=body;
        entries.push([index,{...fields,name:id}]);
      }
    }else if(Array.isArray(rows)&&rows.length<=128){
      entries=[];
      for(const [index,body] of rows.entries()){
        // Open repairs accept new named rows alongside exact previously
        // requested IDs, even when the provider omits the redundant name.
        // A supplied ID is authoritative only
        // as a locator for an existing target; never create from a model ID.
        if((plan?.referenceRepair||plan?.foundationRepair||plan?.allowNew&&plan.targets.length>0)&&rec(body)&&own(body,"id")){
          const path="entities."+k+"["+index+"]";
          const e=existing.find(e=>e.id===body.id),t=plan.targets.find(t=>t.collection===collection&&t.id===body.id);
          // Discovery is name-based. A redundant, unknown model ID is not a
          // canonical identity, but must never disguise a known entity.
          if(!e&&!t&&typeof body.id==="string"&&body.id.trim()&&typeof body.name==="string"&&
            nameKey(body.name)&&plan.allowNew&&!plan.referenceRepair&&!plan.foundationRepair&&(!plan.newCollections||plan.newCollections.includes(collection))&&
            ![...list(before.parties),...list(before.powerBlocs)].some(x=>x.id===body.id||x.id===body.name||entityNames(x).includes(nameKey(body.name)))&&
            !list(draft.overlapCorrections).some(x=>x.discardedEntity?.id===body.id)){
            const {id:_id,...fields}=body;
            entries.push([index,fields]);continue;
          }
          if(!e||!t||typeof body.id!=="string"){audit(draft,outcomes,"entities",path,"Unknown or missing repair entity ID");continue;}
          if(own(body,"name")&&body.name!==e.name&&body.name!==e.id){audit(draft,outcomes,"entities",path,"Conflicting repair entity identity");continue;}
          const {id:_id,...fields}=body;
          entries.push([index,{...fields,name:e.id}]);
        }else entries.push([index,body]);
      }
    }
    else if(rec(rows)&&plan&&!plan.allowNew&&Object.keys(rows).length<=128){
      entries=[];
      for(const [id,body] of Object.entries(rows)){
        const path="entities."+k+"."+id;
        const t=plan.targets.find(t=>t.collection===collection&&t.id===id);
        const e=existing.find(e=>e.id===id);
        if(!t||!e||!rec(body)){audit(draft,outcomes,"entities",path,"Unknown or invalid keyed entity target");continue;}
        if(own(body,"name")&&body.name!==e.name&&body.name!==id||own(body,"id")&&body.id!==id){audit(draft,outcomes,"entities",path,"Conflicting keyed entity identity");continue;}
        const {id:_id,...fields}=body;
        entries.push([id,{...fields,name:id}]);
      }
    }else{audit(draft,outcomes,"entities","entities."+k,"Expected bounded entity records");continue;}
    for(const [index,raw] of entries){
      const path="entities."+k+"["+index+"]";
      const row=normalizeEntityRow(input,draft,raw,k,path,outcomes);
      if(!row)continue;
      if(input.acquisitionOnly||plan?.foundationRepair)for(const field of Object.keys(row))if(!acquisitionFields(k).has(field)){
        audit(draft,outcomes,"entities",path+"."+field,"Field outside acquisition phase");delete row[field];
      }
      const key=nameKey(row.name), exact=existing.find(e=>e.id===row.name), matches=exact?[exact]:existing.filter(e=>entityNames(e).includes(key));
      if(matches.length>1){audit(draft,outcomes,"entities",path,"Ambiguous existing entity "+row.name);continue;}
      const old=matches[0];
      if(k==="parties"&&!old&&prohibitsNewParties(input,before)){
        audit(draft,outcomes,"entities",path,"Generated party roster contradicts explicit none representation",false,{discardedEntity:{name:row.name}});continue;
      }
      if(!old&&plan?.referenceRepair&&
        (collection!=="parties"||!entityNames(row).some(n=>plan.referenceRepair.missingNames.some(name=>nameKey(name)===n)))){
        audit(draft,outcomes,"entities",path,"New entity is outside unresolved governing reference scope");continue;
      }
      if(old)row.name=old.name;
      let id;
      try{id=old?.id||entityId(collection,row.name);}
      catch(e){audit(draft,outcomes,"entities",path,e.message);continue;}
      const target=plan?.targets?.find(t=>t.collection===collection&&t.id===id);
      if(!old&&k==="parties"&&list(draft.overlapCorrections).some(r=>r.discardedEntity?.id===id)){
        audit(draft,outcomes,"entities",path,"Previously corrected overlapping party cannot be reintroduced");continue;
      }
      if(!old&&(input.mode==="enrich"||plan&&(!plan.allowNew||plan.newCollections&&!plan.newCollections.includes(collection)))||old&&plan&&!target&&(!plan.allowNew||plan.newCollections&&!plan.newCollections.includes(collection))){
        audit(draft,outcomes,"entities",path,"Entity outside requested work: "+row.name);continue;
      }
      if(old&&(plan?.referenceRepair||plan?.foundationRepair)&&!target){audit(draft,outcomes,"entities",path,"Entity outside requested governing reference work: "+row.name);continue;}
      if(old&&plan&&!target&&plan.allowNew){
        // Discovery may repeat a known identity after partial acquisition.
        // Only genuinely absent facts on that identity can be accepted.
        for(const field of Object.keys(row))if(field!=="name"&&politicalEntityFieldPresent(old,field))delete row[field];
      }
      if(old&&target){
        for(const field of Object.keys(row))if(field!=="name"&&!target.fields.includes(field)){
          audit(draft,outcomes,"entities",path+"."+field,"Unrequested established field");delete row[field];
        }
      }
      candidates.push({k,collection,row,id,old,path,target,names:entityNames(row),invalid:false});
    }
  }
  for(const c of candidates){
    const all=[...list(before.parties),...list(before.powerBlocs)];
    if(all.some(e=>e.id===c.id&&e!==c.old&&(!c.old||e.id!==c.old.id)))c.invalid=true;
    if(list(before[c.collection]).some(e=>e.id!==c.id&&entityNames(e).some(n=>c.names.includes(n))))c.invalid=true;
    if(candidates.some(d=>d!==c&&(d.id===c.id||d.collection===c.collection&&d.names.some(n=>c.names.includes(n)))))c.invalid=true;
    if(c.invalid)audit(draft,outcomes,"entities",c.path,"Duplicate or colliding entity identity "+c.row.name);
  }
  const retained=[];
  for(const c of candidates.filter(c=>!c.invalid)){
    const {row,k,path,old}=c;
    if(!old&&!attempt(input,draft,outcomes,"entities",path+".name","roster",{[k]:[{name:row.name}]}))continue;
    retained.push(c);
    // Name is stable. An optional bad identity field cannot discard the
    // other fields, but a collision is rejected above before any writes.
    for(const field of identityFields(k))if(own(row,field)){
      attempt(input,draft,outcomes,"entities",path+"."+field,"roster",{[k]:[{name:row.name,[field]:row[field]}]});
    }
  }
  // Collect compatible facts. Competitive party accounting is one native
  // transaction; independent influence has no pooled capacity.
  // Never accept the first 80 seats and reject the later 30 to hide 110/100.
  const landscape={},raw=rawActor(input,draft),domain=politicalDomainContract(raw,input.baseline);
  const systemKnown=!native.assessPoliticalGenerationNeeds(candidate(input,draft),input.depth,options).includes(N.POLITICAL_SYSTEM);
  for(const {row,k,path} of retained){
    const n={name:row.name};
    for(const field of numericalFields(k))if(own(row,field)){
      const permitted=domain.metricAllowed(collectionFor(k),field);
      if(!systemKnown){audit(draft,outcomes,"entities",path+"."+field,"Numerical fact awaits established political representation");continue;}
      if(!permitted){audit(draft,outcomes,"entities",path+"."+field,"Metric incompatible with political representation");continue;}
      if(field!=="seats"&&Math.round(row[field]*10)/10!==row[field]){audit(draft,outcomes,"entities",path+"."+field,"Percentage requires at most one decimal place");continue;}
      n[field]=row[field];
    }
    if(Object.keys(n).length>1)(landscape[k]||=[]).push(n);
  }
  for(const k of ["vacancies","independentSeats","reconcileReason"])if(own(value,k)){
    if(plan&&!plan.accounting.includes(k)){audit(draft,outcomes,"entities","entities."+k,"Unrequested accounting field");continue;}
    try{
      check(value[k],sections.landscape.properties[k],"entities."+k);
      // Do not close an electoral deficit by increasing vacancy/independent
      // buckets while the draft still has unresolved named governing parties.
      // An actual positive count can be supplied once those identities resolve.
      if(plan?.referenceRepair&&k!=="reconcileReason"&&raw.politicalSystem?.representation==="electoral"){
        const canonical=k==="vacancies"?"legislatureVacancies":"legislatureIndependentSeats";
        if(value[k]>(raw.government?.[canonical]??0)&&Object.values(draft.pendingRefs).some(names=>names.some(n=>{
          try{refs(raw,"parties",n);return false;}catch{return true;}
        })))throw Error("Resolve named governing parties before increasing vacancy or independent accounting");
      }
      landscape[k]=value[k];
    }
    catch(e){audit(draft,outcomes,"entities","entities."+k,e.message);}
  }
  // Each native quantitative constraint has its own atomic transaction.
  // Never keep only a subset of proposed seats or a subset of party shares
  // to make an invalid ledger balance. Valid independent lanes may survive.
  const blocMetrics=landscape.blocs||[];
  delete landscape.blocs;
  const reason=landscape.reconcileReason||null;
  const rows=list(landscape.parties);
  const seatRows=rows.filter(r=>own(r,"seats")).map(r=>project(r,["name","seats"]));
  const shareRows=rows.filter(r=>own(r,"support")||own(r,"influence")).map(r=>project(r,["name","support","influence"]));
  const seatLedger={...project(landscape,["vacancies","independentSeats"]),...(seatRows.length?{parties:seatRows}:{})};
  // A correction may finish one lane while another is still unresolved.
  // Apply the original combined transaction first when both are supplied;
  // if it fails, independently validate each complete lane against the same
  // native rules. This preserves existing successful combined revisions.
  if(Object.keys(landscape).some(k=>k!=="reconcileReason")){
    const accepted=attempt(input,draft,outcomes,"entities","entities.landscape","landscape",landscape,reason);
    if(!accepted&&shareRows.length&&Object.keys(seatLedger).length){
      attempt(input,draft,outcomes,"entities","entities.landscape.seats","landscape",seatLedger,reason);
      attempt(input,draft,outcomes,"entities","entities.landscape.partyMetric","landscape",{parties:shareRows},reason);
    }
  }
  for(const row of blocMetrics)attempt(input,draft,outcomes,"entities","entities.landscape.blocs."+row.name,"landscape",{blocs:[row]});
  for(const {row,k,path,target} of retained){
    for(const field of contextFields)if(own(row,field)&&!(field==="ideology"&&identityFields(k).includes(field))){
      attempt(input,draft,outcomes,"entities",path+"."+field,"public",{[k]:[{name:row.name,[field]:row[field]}]});
    }
    for(const field of POLITICAL_RESPONSE_ATTRIBUTES)if(own(row,field))attempt(input,draft,outcomes,"entities",path+"."+field,"behavior",{[k]:[{name:row.name,[field]:row[field]}]});
    if(own(row,"issues"))applyIssues(input,draft,outcomes,k,row,path,target);
  }
}
function applyRoot(input,draft,value,outcomes,group,scope){
  if(!rec(value)){audit(draft,outcomes,group,group,"Expected object");return;}
  const props=sections[group].properties;
  for(const [k,v] of Object.entries(value)){
    if(!own(props,k)||["parties","blocs"].includes(k)||scope&&!scope.includes(k)){
      audit(draft,outcomes,group,group+"."+k,"Unrequested or unknown field");continue;
    }
    if(group==="behavior"&&k==="perceptions"){
      if(!Array.isArray(v)||v.length>32){audit(draft,outcomes,group,group+".perceptions","Expected bounded perception array");continue;}
      const counts=new Map();for(const r of v)counts.set(r?.target,(counts.get(r?.target)||0)+1);
      for(const row of v){
        const p=group+".perceptions."+String(row?.target);
        if(!rec(row)||counts.get(row.target)!==1||!perceptionTargets(input).includes(row.target)){
          audit(draft,outcomes,group,p,"Unknown or duplicate perception target");continue;
        }
        const current=rawActor(input,draft).perceptions||{};
        if(!own(current,row.target)&&Object.keys(current).length>=actors.POLITICAL_METRIC_RECORD_MAX_KEYS){audit(draft,outcomes,group,p,"Native perception target limit reached");continue;}
        // Independent metric checks; do not throw away other valid metrics
        // due to one prose value or a conflicting already accepted metric.
        const proposed=new Map(),conflicts=new Set();
        for(const [rawField,val] of Object.entries(row)){
          if(rawField==="target")continue;
          const field=canonicalPerceptionField(rawField);
          if(!field){audit(draft,outcomes,group,p+"."+rawField,"Unknown perception metric");continue;}
          if(proposed.has(field)&&!equivalent(proposed.get(field),val)){conflicts.add(field);continue;}
          proposed.set(field,val);
        }
        for(const [field,val] of proposed){
          if(conflicts.has(field)){audit(draft,outcomes,group,p+"."+field,"Conflicting perception aliases");continue;}
          try{check(val,percent,p+"."+field);}catch(e){audit(draft,outcomes,group,p+"."+field,e.message);continue;}
          const established=Object.entries(current[row.target]||{}).filter(([k])=>canonicalPerceptionField(k)===field);
          if(established.length){
            if(established.some(([,v])=>!equivalent(v,val)))audit(draft,outcomes,group,p+"."+field,"Conflicting established perception metric");
            else audit(draft,outcomes,group,p+"."+field,null,false,{unchanged:true});
            continue;
          }
          attempt(input,draft,outcomes,group,p+"."+field,group,{perceptions:[{target:row.target,[field]:val}]});
        }
      }
    }else if(group==="behavior"&&k==="traits"&&rec(v)){
      const proposed=new Map(),conflicts=new Set();
      for(const [rawTrait,n] of Object.entries(v)){
        const trait=traits.canonicalPoliticalTraitKey(rawTrait);
        if(!trait){audit(draft,outcomes,group,group+".traits."+rawTrait,"Unknown leadership trait");continue;}
        if(proposed.has(trait)&&!equivalent(proposed.get(trait),n)){conflicts.add(trait);continue;}
        proposed.set(trait,n);
      }
      for(const [trait,n] of proposed){
        const p=group+".traits."+trait;
        if(conflicts.has(trait)){audit(draft,outcomes,group,p,"Conflicting trait aliases");continue;}
        try{check(n,percent,p);}catch(e){audit(draft,outcomes,group,p,e.message);continue;}
        const established=Object.entries(rawActor(input,draft).traits||{}).filter(([k])=>traits.canonicalPoliticalTraitKey(k)===trait);
        if(established.length){
          if(established.some(([,v])=>!equivalent(v,n)))audit(draft,outcomes,group,p,"Conflicting established leadership trait");
          else audit(draft,outcomes,group,p,null,false,{unchanged:true});
          continue;
        }
        attempt(input,draft,outcomes,group,p,group,{traits:{[trait]:n}});
      }
    }else attempt(input,draft,outcomes,group,group+"."+k,group,{[k]:v});
  }
}
export function applyFacts(input,draft,reply,allowed=wireGroups,plan=null){
  if(!rec(reply))throw Error("Expected fact object");
  if(Object.keys(reply).some(k=>!wireGroups.includes(k)&&k!=="referenceDates"&&k!=="unavailable"))throw Error("Unexpected top-level fact group");
  authorityCheck(input,draft,reply);
  const outcomes=[];
  for(const group of wireGroups){
    if(!own(reply,group))continue;
    if(!allowed.includes(group)){audit(draft,outcomes,group,group,"Unrequested fact group");continue;}
    if(group==="government")applyGovernment(input,draft,reply[group],outcomes,plan?.government?.fields,allowed.includes("entities")?reply.entities:undefined);
    else if(group==="entities")applyEntities(input,draft,reply[group],outcomes,plan?.entities);
    else applyRoot(input,draft,reply[group],outcomes,group,plan?.[group]?.fields);
  }
  // Resolve each independently, with exact entity names/IDs only. Do not
  // repeatedly request an office just because a party is not yet known.
  discardInapplicablePartyReferences(input,draft,outcomes);
  for(const [field,values] of Object.entries(draft.pendingRefs)){
    try{
      const ids=values.map(n=>refs(rawActor(input,draft),"parties",n));
      if(new Set(ids).size!==ids.length)throw Error("Duplicate governing reference");
      const changed=transaction(input,draft,{government:{[field]:ids}},"governing references");
      delete draft.pendingRefs[field];audit(draft,outcomes,"government","references."+field,null,true,{changed});
    }catch(e){audit(draft,outcomes,"government","references."+field,e.message);}
  }
  // A declared evidence gap is not a successful mutation. Defer only
  // when the response supplied no usable required work and the named
  // unresolved tasks are exactly within the request.
  if(plan&&input.acquisitionOnly&&!outcomes.some(o=>o.progress||!o.accepted)){
    const requested=Object.values(plan).flatMap(g=>g.tasks||[]);
    const remaining=Object.values(planWork(input,draft).work).flatMap(g=>g.tasks||[]);
    const missing=remaining.filter(t=>requested.includes(t));
    const gap=reply.unavailable;
    const valid=rec(gap)&&typeof gap.reason==="string"&&gap.reason.trim()&&gap.reason.length<=5000&&
      Array.isArray(gap.tasks)&&gap.tasks.length<=128&&gap.tasks.every(t=>requested.includes(t))&&
      remaining.length>0&&remaining.every(t=>gap.tasks.includes(t));
    // Legacy V3 numeric-only replies used reconcileReason to state why
    // all quantities were omitted. No semantic guessing or text matching.
    const numericOnly=missing.length&&remaining.length===missing.length&&requested.every(t=>/:(seats|support|influence)$/.test(t)||t.startsWith("accounting:"));
    const entities=reply.entities;
    const reason=typeof entities?.reconcileReason==="string"?entities.reconcileReason.trim():"";
    if(valid||numericOnly&&reason&&reason.length<=5000){
      draft.evidenceGap={tasks:remaining,reason:valid?gap.reason.trim():reason,call:draft.calls};
      audit(draft,outcomes,"evidence","unavailable",null,false,{evidenceGap:clone(draft.evidenceGap)});
    }
  }
  return outcomes;
}
function inspectActor(input,draft,actor,valid){
  const raw=rawActor(input,draft);
  const needs=native.assessPoliticalGenerationNeeds(actor,input.depth,options);
  const chamber=native.assessPoliticalLegislativeCoverage(actor);
  const representation=native.assessPoliticalRepresentationCoverage(actor,{requireGeneratedCoverage:true});
  // Native normalization may create defaults; raw presence is mandatory for
  // quantitative evidence. The draft must never rely on a fallback estimate.
  const missingMetrics=actors.politicalLandscapeChannels(actor).flatMap(c=>c.entities.filter(e=>!metric(list(raw[c.collection]).find(x=>x.id===e.id),c.metric)).map(e=>({collection:c.collection,name:e.name,metric:c.metric})));
  const missingSeats=actor.politicalSystem?.representation==="electoral"&&Number.isSafeInteger(actor.government?.legislatureSeats)?list(raw.parties).filter(e=>!Number.isSafeInteger(e.seats)).map(e=>e.name):[];
  const pending=Object.keys(draft.pendingRefs);
  const complete=needs.length===0&&missingMetrics.length===0&&pending.length===0&&missingSeats.length===0;
  // Historical verification deliberately not executed in this experiment.
  const actorReady=valid&&complete, ready=actorReady&&draft.aligned&&!input.authority?.referenceAllowed;
  return {actorReady,ready,needs,missingMetrics,missingSeats,pendingReferences:clone(draft.pendingRefs),chamber,representation,quality:reviewPoliticalActorQuality(actor),sourceComparison:sourceComparison(input,actor),actor,patch:clone(draft.patch),alignment:draft.alignment,historicalVerification:input.authority?.referenceAllowed?"not-run":"not-authorized"};
}
export function inspect(input,draft){return inspectActor(input,draft,candidate(input,draft),true);}
// Diagnostics only: never normalize invalid drafts into a usable candidate.
export function inspectInvalidReview(input,draft){return inspectActor(input,draft,rawActor(input,draft),false);}
// Derive outstanding work from native completeness, actual raw presence,
// and immutable authoring scope. A blocked source gap is not a request to
// invent an entity or silently change an authored allocation.
export function authoringRequiredContext(input,draft){
  const state=inspect(input,draft),a=state.actor;
  const targets=[...native.politicalPublicContextTargets(a,input.depth),...native.politicalGoverningContextTargets(a),...native.politicalResponseProfileTargets(a,{requireIssueCoverage:true})];
  const missing=new Map();
  for(const t of targets){
    const key=t.collection+":"+t.id;
    if(!missing.has(key))missing.set(key,new Set());
    for(const field of t.fields||["issues"])missing.get(key).add(wireField(field));
  }
  return missing;
}
export function planWork(input,draft){
  const i=inspect(input,draft),a=i.actor,raw=rawActor(input,draft),n=i.needs;
  const work={},blocked=[],entityTargets=new Map(),gFields=new Set(),gTasks=[];
  // The comprehensive comparison arm spends its optional-substance budget
  // on the initial profile. Subsequent requests repair native needs only.
  const includeOptional=!input.acquisitionOnly&&input.depth==="full"&&!(input.evidencePolicy==="historical-comprehensive"&&draft.calls>0);
  const need=k=>n.includes(k),writable=(o,k)=>!own(o,k);
  const target=(collection,id,field,{revision=false}={})=>{
    const e=list(raw[collection]).find(x=>x.id===id);
    if(!e)return;
    const current=politicalEntityFieldValue(e,field),fallback=(field==="support"||field==="influence")&&current?.basis==="native-fallback-estimate";
    // Existing issue maps may be extended, but no existing issue is rewritten.
    if(politicalEntityFieldPresent(e,field)&&field!=="issues"&&!fallback&&!revision&&!generatedEmptyPublicList(input,draft,collection,id,canonicalEntityField(field))){
      blocked.push(collection+"."+e.name+"."+field+" is already established");return;
    }
    const key=collection+"\\u0000"+id;
    if(!entityTargets.has(key))entityTargets.set(key,{collection,id:e.id,name:e.name,fields:new Set()});
    const entry=entityTargets.get(key);
    if(field==="issues"){
      const existingKeys=Object.keys(e.politicalResponse?.issues||{});
      const existingCanonical=new Set(existingKeys.map(issues.canonicalPoliticalIssueKey));
      const available=coverageIssueKeys(a).filter(k=>!existingCanonical.has(k));
      if(existingKeys.length>=24||!available.length){
        blocked.push(collection+"."+e.name+".issues: no available missing native coverage within established profile and 24-issue limit");
        if(!entry.fields.size)entityTargets.delete(key);
        return;
      }
      entry.issueKeys=available;
    }
    entry.fields.add(field);
  };
  if(need(N.POLITICAL_SYSTEM)){
    for(const [field,k] of [["system","type"],["representation","representation"],["regime","regimeCharacter"]])if(writable(raw.politicalSystem,k))gFields.add(field);
    gTasks.push("system");
  }
  if(need(N.GOVERNING_STRUCTURE)){
    for(const field of ["form","headOfState","headOfGovernment","legislature","capacity","election","decisionMaker","ruling","coalition"]){
      if(["ruling","coalition"].includes(field)&&!partyReferencesApplicable(raw))continue;
      const k={capacity:"legislatureSeats",election:"nextElection",ruling:"rulingPartyIds",coalition:"coalitionPartyIds"}[field]||field;
      if(field==="decisionMaker"?writable(raw,"leader"):writable(raw.government,k))gFields.add(field);
    }
    gTasks.push("structure");
  }
  // The actual primary representation, not an empty secondary collection,
  // determines whether discovery is needed.
  const systemKnown=!need(N.POLITICAL_SYSTEM);
  const primaryMissing=i.representation.reason==="missing-representation-entities";
  const rosterMissing=!systemKnown||primaryMissing;
  const landscapeNeeds=need(N.QUANTITATIVE_LANDSCAPE)||need(N.REPRESENTATION_ENTITIES)||i.missingMetrics.length>0||i.missingSeats.length>0;
  const missingAccounting=i.chamber.status==="unaccounted"&&a.politicalSystem?.representation==="electoral";
  const insufficient=i.representation.reason==="insufficient-generated-electoral-coverage";
  const unresolvedNames=systemKnown&&!primaryMissing&&partyReferencesApplicable(raw)?
    [...new Set(Object.values(draft.pendingRefs).flatMap(values=>values.filter(name=>{
      try{refs(raw,"parties",name);return false;}catch{return true;}
    })))]:[];
  // A balanced legislature and adequate support do not prove that every
  // governing reference has a corresponding entity. Historical fresh drafts
  // may explicitly resolve a mistaken reference OR add its genuinely missing
  // party. Never reopen authored/closed enrichment rosters.
  // Missing numeric facts must not lock a known incomplete electoral roster.
  // Allow the same narrowly named reference repair before ledger closure.
  const earlyReferenceRepair=a.politicalSystem?.representation==="electoral"&&Number.isSafeInteger(i.chamber.capacity)&&
    (missingAccounting||insufficient||i.missingMetrics.some(m=>m.collection==="parties")||i.missingSeats.length>0);
  // A named governing-reference gap determines discovery scope, not the
  // completeness of the unrelated competitive ledger. Resolve those names
  // before requesting general coverage; never expand a reference repair into
  // an unrestricted search simply because seats are also missing.
  const referenceRepair=input.evidencePolicy==="historical-comprehensive"&&input.mode!=="enrich"&&
    !rosterMissing&&unresolvedNames.length>0&&politicalDomainContract(raw,input.baseline).allowNewParties;
  const expand=input.mode!=="enrich"&&(rosterMissing||referenceRepair||((missingAccounting||insufficient)&&!i.missingMetrics.length&&!i.missingSeats.length));
  const allowNew=expand;
  const coverageRepair=allowNew&&insufficient;
  // A complete named roster with a known chamber deficit needs explicit
  // accounting reconciliation, not mandatory repetition of established seats.
  const chamberRepair=input.evidencePolicy==="historical-comprehensive"&&allowNew&&(missingAccounting||referenceRepair)&&!insufficient&&!rosterMissing&&a.politicalSystem?.representation==="electoral";
  const openElectoralRepair=input.evidencePolicy==="historical-comprehensive"&&allowNew&&!rosterMissing&&a.politicalSystem?.representation==="electoral";
  const closedSeatRepair=input.evidencePolicy==="historical-comprehensive"&&input.mode!=="enrich"&&
    !rosterMissing&&a.politicalSystem?.representation==="electoral"&&Number.isSafeInteger(i.chamber.capacity)&&
    (i.missingSeats.length>0||missingAccounting&&i.missingMetrics.some(m=>m.collection==="parties"));
  const partyMetric=politicalDomainContract(raw,input.baseline).partyMetric;
  const closedMetricRepair=input.evidencePolicy==="historical-comprehensive"&&input.mode!=="enrich"&&
    !rosterMissing&&partyMetric&&i.missingMetrics.some(m=>m.collection==="parties"&&m.metric===partyMetric);
  const revisionRepair=coverageRepair||chamberRepair||closedSeatRepair||closedMetricRepair||referenceRepair;
  const generatedPartyField=(id,field)=>own(list(draft.patch.parties).find(e=>e.id===id),field)&&
    !own(list(input.baseline?.parties).find(e=>e.id===id),field);
  const generatedAccounting=field=>own(draft.patch.government,field)&&!own(input.baseline?.government,field);
  if(systemKnown){
    for(const m of i.missingMetrics){
      const e=list(raw[m.collection]).find(x=>x.name===m.name);
      if(e)target(m.collection,e.id,m.metric);
    }
    for(const e of list(raw.parties))if(i.missingSeats.includes(e.name))target("parties",e.id,"seats");
    if(closedSeatRepair)for(const e of list(raw.parties))if(generatedPartyField(e.id,"seats"))target("parties",e.id,"seats",{revision:true});
    if(closedMetricRepair)for(const e of list(raw.parties))if(generatedPartyField(e.id,partyMetric))target("parties",e.id,partyMetric,{revision:true});
    if(referenceRepair)for(const e of list(raw.parties)){
      if(partyMetric&&generatedPartyField(e.id,partyMetric))target("parties",e.id,partyMetric,{revision:true});
      if(a.politicalSystem?.representation==="electoral"&&Number.isSafeInteger(i.chamber.capacity)&&generatedPartyField(e.id,"seats"))target("parties",e.id,"seats",{revision:true});
    }
    // A numeric correction is explicit and limited to the generated draft.
    // Ask only when the present numbers cannot satisfy native coverage.
    if(input.mode!=="enrich"&&landscapeNeeds&&!rosterMissing&&!i.missingMetrics.length&&!i.missingSeats.length){
      if(missingAccounting)for(const e of list(raw.parties))if(generatedPartyField(e.id,"seats"))target("parties",e.id,"seats",{revision:true});
      if(insufficient)for(const e of list(raw.parties)){
        if(generatedPartyField(e.id,"support"))target("parties",e.id,"support",{revision:true});
        // A newly discovered parliamentary party may require a justified
        // redistribution of previously generated seats, not authored seats.
        if(Number.isSafeInteger(i.chamber.capacity)&&generatedPartyField(e.id,"seats"))target("parties",e.id,"seats",{revision:true});
      }
    }
  }
  if(!input.acquisitionOnly)for(const t of native.politicalPublicContextTargets(a,input.depth))for(const f of t.fields)target(t.collection,t.id,wireField(f));
  if(need(N.GOVERNING_ENTITY_CONTEXT))for(const t of native.politicalGoverningContextTargets(a))for(const f of t.fields)target(t.collection,t.id,wireField(f));
  if(need(N.RESPONSE_PROFILES))for(const t of native.politicalResponseProfileTargets(a,{requireIssueCoverage:true}))target(t.collection,t.id,"issues");
  // Full enrichments may fill genuinely absent optional facts on the same
  // requested entities. Unknown optional facts do not become new native needs.
  if(includeOptional)for(const entry of entityTargets.values()){
    const k=entry.collection==="parties"?"parties":"blocs";
    const e=list(raw[entry.collection]).find(x=>x.name===entry.name);
    for(const field of politicalEntityOptionalFields(k))if(!politicalEntityFieldPresent(e,field))entry.fields.add(field);
  }
  const targets=[...entityTargets.values()].map(t=>{
    const fields=[...t.fields].sort();
    const revisionFields=revisionRepair&&t.collection==="parties"?fields.filter(f=>["seats","support","influence"].includes(f)&&generatedPartyField(t.id,f)):[];
    return {...t,fields,...(revisionFields.length?{revisionFields}: {})};
  });
  const accounting=[];
  if(missingAccounting){
    // For closed enrichment, an unexplained gap is not evidence that seats
    // are vacant or independent. Request these only when the author grants
    // reference authority; an actual known allocation is already preserved.
    if(input.mode!=="enrich"||input.authority?.referenceAllowed){
      if(writable(raw.government,"legislatureVacancies"))accounting.push("vacancies");
      if(writable(raw.government,"legislatureIndependentSeats"))accounting.push("independentSeats");
    }else if(!i.missingSeats.length){
      blocked.push("Authored legislature has "+i.chamber.unaccounted+" unaccounted seats; no authority to infer vacancies or independent seats");
    }
  }
  // A balanced chamber is not immutable while the generated roster is still
  // incomplete. Newly discovered parties may need seats previously assigned
  // to generated independent/vacancy buckets. Keep the existing atomic ledger
  // and explicit revision reason; never authorize revisions of authored facts.
  const revisableAccounting=input.mode!=="enrich"&&a.politicalSystem?.representation==="electoral"&&
    Number.isSafeInteger(i.chamber.capacity)&&(missingAccounting||insufficient||referenceRepair||i.missingSeats.length>0)
    ?[["vacancies","legislatureVacancies"],["independentSeats","legislatureIndependentSeats"]]
      .filter(([,field])=>generatedAccounting(field)).map(([wire])=>wire):[];
  for(const field of revisableAccounting)if(!accounting.includes(field))accounting.push(field);
  if(input.mode!=="enrich"&&(missingAccounting||insufficient||closedSeatRepair||closedMetricRepair||referenceRepair||revisableAccounting.length))accounting.push("reconcileReason");
  if(allowNew||targets.length||accounting.some(k=>k!=="reconcileReason")){
    work.entities={allowNew,targets,accounting,...(openElectoralRepair||referenceRepair?{newCollections:["parties"]}:{}),...(referenceRepair?{referenceRepair:{missingNames:unresolvedNames,...(earlyReferenceRepair?{beforeLedgerClosure:true}:{})}}:{}),tasks:[...(allowNew?[rosterMissing?"discover-primary-roster":referenceRepair?"resolve-governing-roster":"reconcile-roster"]:[]),...targets.flatMap(t=>t.fields.filter(f=>!t.revisionFields?.includes(f)).map(f=>t.collection+":"+t.name+":"+f)),...accounting.filter(k=>k!=="reconcileReason"&&(!revisionRepair||!revisableAccounting.includes(k))).map(k=>"accounting:"+k)]};
    // Offer a narrow, explicit correction only after a failed quantitative
    // transaction. No name heuristics, automatic merges or authored deletion.
    if(input.evidencePolicy==="historical-comprehensive"&&input.mode!=="enrich"&&
      a.politicalSystem?.representation==="electoral"&&landscapeNeeds&&
      draft.rejected.some(r=>r.call===draft.calls&&["entities.landscape","entities.landscape.seats","entities.landscape.partyMetric"].includes(r.path))){
      const eligible=list(draft.patch.parties).filter(e=>!list(input.baseline?.parties).some(b=>b.id===e.id)&&!partyReferenced(raw,draft,e));
      if(list(raw.parties).length>=3&&eligible.length)work.entities.overlapRepair={aggregateIds:eligible.map(e=>e.id),constituentIds:list(raw.parties).map(e=>e.id)};
    }
    if(allowNew&&list(draft.overlapCorrections).length)work.entities.excludedOverlaps=list(draft.overlapCorrections).map(r=>({id:r.discardedEntity.id,name:r.discardedEntity.name,constituentIds:r.constituentIds}));
    if(chamberRepair||closedSeatRepair)work.entities.chamberRepair={
      chamber:project(i.chamber,["capacity","partySeats","independentSeats","vacantSeats","unaccounted"]),
      revisableAccounting
    };
    if(coverageRepair){
      const minimum=native.POLITICAL_GENERATED_ELECTORAL_NAMED_COVERAGE_MIN;
      work.entities.coverageRepair={
        reliableNamedSupport:i.representation.reliableNamedCoverage,
        minimumNamedSupport:minimum,
        additionalNamedSupportRequired:Math.round((minimum-i.representation.reliableNamedCoverage)*10)/10,
        residualSupport:i.representation.residual,
        revisableAccounting,
        ...(Number.isSafeInteger(i.chamber.capacity)?{chamber:project(i.chamber,["capacity","partySeats","independentSeats","vacantSeats","unaccounted"])}:{})
      };
    }
  }
  // A known governing name can be resolved as soon as the roster arrives.
  // Don't re-request government merely because discovery is outstanding.
  if(Object.keys(draft.pendingRefs).length&&systemKnown&&!primaryMissing&&partyReferencesApplicable(raw)){
    for(const [field,values] of Object.entries(draft.pendingRefs)){
            const resolved=values.map(name=>{try{return refs(raw,"parties",name);}catch{return null;}});
      if(resolved.some(id=>!id)||new Set(resolved).size!==resolved.length){
        if(!work.entities?.allowNew||referenceRepair||input.evidencePolicy==="historical-comprehensive"){
          gFields.add(field==="rulingPartyIds"?"ruling":"coalition");gTasks.push("resolve:"+field);
        }
      }
    }
  }
  if(gFields.size){
    if(!referenceRepair||[...gFields].some(f=>!["ruling","coalition"].includes(f))){
      for(const [field,k] of [["systemLabel","label"],["systemNotes","notes"]])if(writable(raw.politicalSystem,k))gFields.add(field);
      if(writable(raw.government,"status"))gFields.add("status");
      if(partyReferencesApplicable(raw)&&writable(raw.government,"coalitionName"))gFields.add("coalitionName");
    }
    work.government={fields:[...gFields],tasks:gTasks};
  }
  else if(gTasks.length)blocked.push("Established government/system prevents missing-only correction");
  const nationalFields=[];
  if(need(N.STRATEGIC_CONTEXT)){
    if(writable(raw.government,"ideology"))nationalFields.push("ideology");
    for(const k of ["goals","fears","ambitions"])if(writable(raw,k))nationalFields.push(k);
  }
  if(need(N.DOMESTIC_CONTEXT)&&writable(raw,"domesticPressures"))nationalFields.push("domesticPressures");
  if(nationalFields.length){
    const tasks=[...nationalFields];
    if(includeOptional){
      for(const field of ["approval","stability"])if(writable(raw.government,field))nationalFields.push(field);
      for(const field of ["name","tags"])if(writable(raw,field))nationalFields.push(field);
    }
    work.national={fields:nationalFields,tasks};
  }
  const behaviorFields=[];
  if(need(N.LEADERSHIP_TRAITS))behaviorFields.push("traits");
  if(need(N.PERCEPTIONS))behaviorFields.push("perceptions");
  if(behaviorFields.length)work.behavior={fields:behaviorFields,tasks:[...behaviorFields]};
  // Optional facts can ride alongside real Full-depth work, but never start
  // a standalone request or prevent a natively complete actor from finishing.
  if(includeOptional&&Object.values(work).some(g=>g.tasks.length)){
    const add=(group,fields)=>{
      if(!fields.length)return;
      if(work[group])work[group].fields=[...new Set([...work[group].fields,...fields])];
      else work[group]={fields,tasks:[],optionalOnly:true};
    };
    const gov=[];
    for(const f of ["form","headOfState","headOfGovernment","status"])if(writable(raw.government,f))gov.push(f);
    if(writable(raw,"leader"))gov.push("decisionMaker");
    for(const [f,k] of [["regime","regimeCharacter"],["systemLabel","label"],["systemNotes","notes"]])if(writable(raw.politicalSystem,k))gov.push(f);
    if(writable(raw.government,"nextElection"))gov.push("election");
    if(partyReferencesApplicable(raw)&&writable(raw.government,"coalitionName"))gov.push("coalitionName");
    add("government",gov);
    const national=[];
    for(const f of ["approval","stability"])if(writable(raw.government,f))national.push(f);
    for(const f of ["name","tags"])if(writable(raw,f))national.push(f);
    add("national",national);
    const behavioral=[];
    if(traits.POLITICAL_TRAIT_KEYS.some(k=>!Object.keys(raw.traits||{}).some(x=>traits.canonicalPoliticalTraitKey(x)===k)))behavioral.push("traits");
    if(Object.entries(raw.perceptions||{}).some(([target,row])=>perceptionTargets(input).includes(target)&&POLITICAL_PERCEPTION_FIELDS.some(k=>!Object.keys(row||{}).some(x=>canonicalPerceptionField(x)===k))))behavioral.push("perceptions");
    add("behavior",behavioral);
    const extras=[];
    for(const collection of ["parties","powerBlocs"])for(const e of list(raw[collection])){
      if(e.residual===true||targets.some(t=>t.collection===collection&&t.name===e.name))continue;
      const fields=politicalEntityOptionalFields(collection==="parties"?"parties":"blocs").filter(f=>!politicalEntityFieldPresent(e,f));
      if(fields.length)extras.push({collection,id:e.id,name:e.name,fields,optionalOnly:true});
    }
    if(extras.length){
      if(work.entities)work.entities.targets=[...work.entities.targets,...extras];
      else work.entities={allowNew:false,targets:extras,accounting:[],tasks:[],optionalOnly:true};
    }
  }
  if(input.mode==="enrich"&&insufficient&&!i.missingMetrics.length)blocked.push("Authored named support coverage is below the native generated-coverage floor; closed enrichment cannot redistribute it or invent parties");
  if(landscapeNeeds&&(!work.entities||work.entities.optionalOnly))blocked.push("Native representation/accounting need cannot be filled without changing the existing roster or established values");
  return {work,blocked};
}
const directions={
 government:"Supply missing political system, offices and explicitly known election timing. Representation describes political forces, not just legal parties: use court_factions for meaningful palace factions, party_state for ruling-party systems, and none only if no represented political forces are appropriate. Ruling and coalition contain party names only, never people, offices, institutions or power blocs; omit when no parties apply. Use an explicit election date or an unknown reason.",
 entities:"Describe each party or independent power bloc ONCE, in its own record. On roster discovery include materially distinct political forces, including relevant independent blocs, not merely the ruling organization. Do not invent filler. Use exact existing names or supplied stable ID keys. Seat allocations are not polling. For electoral parties use support; for party-state parties and independent blocs use influence. Never invent historical seats, vacancies or filler parties. Provisional simulation allocations are allowed only under explicit simulation estimation policy. For representation none with no established parties, omit parties or return an empty array, never a sentence describing their absence as an entity. Only revise prior generated numeric facts with reconcileReason. Supply meaningful distinct descriptions, priorities, foreign policy and relevant issue profiles when requested. Optional identity, taxonomy, leader, strategy and organization fields are best-effort: include only supported values. Color is a known six-digit hex color; never guess one.",
 national:"Supply the requested missing national strategic or domestic facts only.",
 behavior:"Traits describe the decision-maker; perceptions use exact permitted targets and numeric estimates only. Provide supported missing metric families for relevant targets; do not repeat or overwrite established values. Do not turn a qualitative source assessment into an arbitrary number."
};
// Translate source evidence into a human political vocabulary. The original
// source remains available in the input for independent fidelity reporting.
const officeName=v=>typeof v==="string"?v:v?.name;
export function politicalEvidence(actor){
  if(!actor)return null;
  const g=actor.government||{}, lookup=new Map(list(actor.parties).map(e=>[e.id,e.name]));
  const namesFor=ids=>list(ids).map(id=>lookup.get(id)||("[unresolved source reference "+id+"]"));
  const officeFor=v=>typeof v==="string"?{name:v}:v?project(v,["name","title","office"]):undefined;
  const rep=actor.politicalSystem?.representation;
  const convert=(e,k)=>{
    const row={name:e.name,...project(e,["seats"])};
    for(const field of [...new Set([...identityFields(k),...contextFields,...POLITICAL_RESPONSE_ATTRIBUTES])])if(politicalEntityFieldPresent(e,field)){
      const value=politicalEntityFieldValue(e,field);
      row[field]=field==="leader"?officeFor(value):clone(value);
    }
    for(const metric of ["support","influence"].filter(f=>politicalDomainContract(actor).metricAllowed(collectionFor(k),f))){
      const value=e[metric]?.percent??e[metric];
      if(typeof value==="number"&&Number.isFinite(value)&&e[metric]?.basis!=="native-fallback-estimate"){row[metric]=value;if(e[metric]?.basis)row[metric+"Basis"]=e[metric].basis;}
    }
    const rows=Object.entries(e.politicalResponse?.issues||{}).map(([issue,v])=>({issue,...project(v,["position","sensitivity","strainResponse"])}));
    if(rows.length)row.issues=rows;
    return row;
  };
  return {
    government:{...project(g,["form","legislature","status","coalitionName"]),...(g.headOfState?{headOfState:officeFor(g.headOfState)}:{}),...(g.headOfGovernment?{headOfGovernment:officeFor(g.headOfGovernment)}:{}),...(actor.leader?{decisionMaker:officeFor(actor.leader)}:{}),
      ...(actor.politicalSystem?.type?{system:actor.politicalSystem.type}:{}),...(rep?{representation:rep}:{}),...(actor.politicalSystem?.regimeCharacter?{regime:actor.politicalSystem.regimeCharacter}:{}),...(actor.politicalSystem?.label?{systemLabel:actor.politicalSystem.label}:{}),...(actor.politicalSystem?.notes?{systemNotes:actor.politicalSystem.notes}:{}),
      ...(own(g,"legislatureSeats")?{capacity:g.legislatureSeats}:{}),...(own(g,"nextElection")?{election:g.nextElection}:{}),
      ...(own(g,"rulingPartyIds")?{ruling:namesFor(g.rulingPartyIds)}:{}),...(own(g,"coalitionPartyIds")?{coalition:namesFor(g.coalitionPartyIds)}:{})},
    entities:{parties:list(actor.parties).map(e=>convert(e,"parties")),blocs:list(actor.powerBlocs).map(e=>convert(e,"blocs")), ...(own(g,"legislatureVacancies")?{vacancies:g.legislatureVacancies}:{}),...(own(g,"legislatureIndependentSeats")?{independentSeats:g.legislatureIndependentSeats}:{})},
    national:{...project(g,["ideology","approval","stability"]),...project(actor,["goals","fears","ambitions","domesticPressures","name","tags"])},
    behavior:{...project(actor,["traits"]),perceptions:Object.entries(actor.perceptions||{}).map(([target,v])=>({target,...clone(v)}))},
    // Authored evidence is not an output contract: qualitative perceptions and
    // existing custom issue semantics remain visible, not converted to numbers.
    ...(g.status?{sourceGovernmentStatus:g.status}:{})
  };
}
// Scope the repeated state to decision-relevant information. Keep identities,
// accounting and governing references visible; do not resend completed issue
// matrices or public prose in a behavior-only / narrow repair request.
export function projectPoliticalRequestState(actor,plan,{compactRepair=false}={}){
  const state=politicalEvidence(actor);
  if(!state)return state;
  const numeric=plan.entities?.allowNew||plan.entities?.accountingOnly||plan.entities?.targets.some(t=>t.fields.some(f=>["seats","support","influence"].includes(f)));
  const targetByName=new Map((plan.entities?.targets||[]).map(t=>[t.collection+"\u0000"+t.name,t]));
  const structural=compactRepair&&plan.entities?.foundationRepair;
  const compactLedger=compactRepair&&plan.entities&&numeric&&!plan.entities.allowNew&&
    !plan.government&&!plan.national&&!plan.behavior&&
    plan.entities.targets.every(t=>t.fields.every(f=>["seats","support","influence"].includes(f)));
  for(const [k,collection] of [["parties","parties"],["blocs","powerBlocs"]]){
    state.entities[k]=state.entities[k].map((row,index)=>{
      const target=targetByName.get(collection+"\u0000"+row.name);
      const compact=project(row,["name","shortName","nativeName","shortNameNative","aliases","role","kind","status","seats","support","supportBasis","influence","influenceBasis","ideology"]);
      if(compactRepair&&(structural||plan.entities?.overlapRepair||plan.entities?.allowNew&&plan.entities.targets.some(t=>t.revisionFields?.length)||plan.government?.fields.some(f=>["ruling","coalition"].includes(f)))&&collection==="parties")compact.id=actor.parties[index].id;
      if(compactLedger||structural)delete compact.ideology;
      if(target&&(!numeric&&!plan.entities.allowNew||plan.entities.referenceRepair&&target.fields.some(f=>!["seats","support","influence"].includes(f)))){
        // Existing strategic text can ground missing context on this same
        // entity, but complete issue values need not be retransmitted.
        Object.assign(compact,project(row,["description","priorities","foreignPolicy","goals","internalStrategy"]));
        if(row.issues)compact.existingIssueKeys=row.issues.map(r=>r.issue);
      }
      return compact;
    });
  }
  if(!plan.behavior)delete state.behavior;
  if(plan.entities&&numeric&&!plan.national&&!plan.behavior&&!plan.entities.referenceRepair)delete state.national;
  if(compactLedger||structural){
    delete state.national;
    const keep=["system","representation","regime","legislature","capacity","ruling","coalition","coalitionName","headOfState","headOfGovernment",...(plan.government?.fields||[])];
    state.government=project(state.government,keep);
    delete state.sourceGovernmentStatus;
    // Unrelated blocs do not participate in the electoral seat/support
    // ledger. Preserve any explicit bloc targets and their own quantities.
    if(!structural)state.entities.blocs=state.entities.blocs.filter(row=>targetByName.has("powerBlocs"+"\u0000"+row.name));
  }
  if(compactRepair&&plan.behavior){
    if(!plan.behavior.fields.includes("traits"))delete state.behavior.traits;
    if(!plan.behavior.fields.includes("perceptions"))delete state.behavior.perceptions;
  }
  return state;
}
export function sourceComparison(input,actor){
  if(!input.evaluationActor||!actor)return null;
  const source=input.evaluationActor;
  const matches=[],missing=[],added=[];
  for(const collection of ["parties","powerBlocs"]){
    const used=new Set();
    for(const old of list(source[collection])){
      const keys=new Set(entityNames(old));
      const hits=list(actor[collection]).filter(e=>entityNames(e).some(k=>keys.has(k)));
      if(hits.length!==1){missing.push({collection,name:old.name,ambiguous:hits.length>1});continue;}
      const e=hits[0];if(used.has(e.id)){missing.push({collection,name:old.name,ambiguous:true});continue;}used.add(e.id);
      matches.push({collection,source:old.name,draft:e.name,sourceSeats:old.seats,draftSeats:e.seats,sourceSupport:old.support?.percent,draftSupport:e.support?.percent,sourceInfluence:old.influence?.percent,draftInfluence:e.influence?.percent});
    }
    for(const e of list(actor[collection]))if(!used.has(e.id))added.push({collection,name:e.name});
  }
  return {basis:"saved scenario actor comparison, not external historical verification",rosterStatus:missing.length?"differs-from-saved-roster":"saved-roster-covered",matches,missing,added,government:{headOfState:{source:officeName(source.government?.headOfState),draft:officeName(actor.government?.headOfState)},headOfGovernment:{source:officeName(source.government?.headOfGovernment),draft:officeName(actor.government?.headOfGovernment)}},sourceQuality:reviewPoliticalActorQuality(source)};
}
// Comprehensive is one political profile, not a request for every optional
// field the native compiler knows how to store. The generation projection is
// deliberately smaller than the accepted native fact vocabulary: previously
// archived valid replies and optional supported facts remain compilable.
function comprehensiveEntityFields(input,k){
  return new Set(["name","shortName","aliases","color",...(k==="parties"?["nativeName","shortNameNative","role"]:["kind","status"]),
    ...numericalFields(k),...(input.depth!=="minimal"?["ideology","priorities","issues"]:[]),
    ...native.politicalPublicContextFields(input.depth).map(wireField)]);
}
const comprehensiveRootFields={
  government:["system","representation","regime","form","headOfState","headOfGovernment","decisionMaker","legislature","capacity","election","ruling","coalition","coalitionName"],
  national:["ideology","goals","fears","ambitions","domesticPressures","approval","stability"],
  behavior:["traits","perceptions"]
};
function comprehensiveInstruction(input,plan,{freshProfile,optionalChamberAccounting}){
  const e=plan.entities,g=plan.government,lines=[
    "Create a plausible political simulation baseline for "+input.key+" on "+input.date+". Supplied scenario canon, existing facts and chamber scope take precedence. Historical knowledge through this date and defensible provisional simulation estimates are authorized; they are not independently verified evidence. No later events or invented sources. Preserve established facts. Return only the requested JSON groups and fields, never JSON encoded as text."
  ];
  if(freshProfile)lines.push("Generate the complete requested political profile in this response. Finish every applicable core field before adding optional details. Use concise, specific language.");
  if(g){
    if(g.fields.some(f=>["system","representation","regime"].includes(f)))lines.push("Give a coherent system, representation and regime together: a dominant party in a competitive democracy uses electoral; a ruling-party state uses party_state; meaningful palace factions use court_factions. Use none only when no represented political forces apply.");
    if(g.fields.some(f=>["headOfState","headOfGovernment","decisionMaker","form"].includes(f)))lines.push("Give actual governing offices and government form where requested; omit inapplicable offices.");
    if(g.fields.some(f=>["ruling","coalition"].includes(f)))lines.push("Use exact party names from the roster for ruling and coalition, not coalition labels, people or blocs. Omit inapplicable lists.");
    if(g.fields.includes("election"))lines.push("For scheduled elections use YYYY, YYYY-MM, YYYY-MM-DD or an explicit date range; otherwise omit or give an explicit unknown reason.");
  }
  if(e){
    const numeric=e.allowNew||e.accounting.some(f=>f!=="reconcileReason")||e.targets.some(t=>t.fields.some(f=>["seats","support","influence"].includes(f)));
    if(e.referenceRepair)lines.push("Resolve ONLY the named missing governing references in requested.entities.referenceRepair.missingNames. Correct the governing list if a name is wrong, use the exact existing identity if it exists, or add that genuinely missing party with its applicable facts. No unrelated party discovery. A remaining ledger gap may stay unresolved; do not invent parties or accounting to close it.");
    else if(e.allowNew)lines.push("List distinct material political forces once. Include actual seat-holding parties and significant extra-parliamentary parties; do not duplicate alliance totals and their constituent parties. Add only genuinely missing parties in repair requests. No filler, no individuals counted again as parties. For representation none omit parties when inapplicable.");
    if(e.foundationRepair||input.acquisitionOnly)lines.push("Supply only the requested roster, governing references and numerical foundations; no deferred political prose or issue profiles.");
    if(numeric){
      lines.push("Electoral parties use support; party-state parties and independent blocs use influence. Percentages have at most one decimal: write 80 for eighty percent, not 0.8. The complete named electoral roster should cover at least "+native.POLITICAL_GENERATED_ELECTORAL_NAMED_COVERAGE_MIN+"% of support; combined party support or party-state party influence must not exceed 100%. Independent bloc influence is not a pooled allocation.");
      lines.push("Seats are integers, independent of polling. For a known electoral chamber, actual party seats + unaffiliated members (independentSeats) + vacancies must "+(e.referenceRepair?"not exceed capacity in this scoped repair; the complete ledger must ultimately balance":"equal capacity when the ledger is complete")+". Do not count omitted parties as independents or treat a remainder as evidence of vacancy. Give explicit zero only if defensible. Existing numerical revisions are optional and require actual numeric fields with reconcileReason; preserve authored quantities.");
    }
    if(optionalChamberAccounting)lines.push("Known chamber accounting is optional when not required by electoral representation. Count actual appointed non-party and unaffiliated members where applicable; never convert influence to seats.");
    if(e.overlapRepair)lines.push("Use overlapCorrection only for an unreferenced generated aggregate of at least two distinct already listed constituent parties, with exact IDs and reason. Never remove a genuine distinct force.");
    if(e.excludedOverlaps?.length)lines.push("Do not reintroduce the excluded aggregate identities.");
    if(e.coverageRepair&&!e.referenceRepair)lines.push("Use the existing coverage and chamber ledger. Correct or add only what is needed to represent genuinely missing political forces; do not inflate support to meet the floor.");
    if(e.accountingOnly)lines.push("The roster and per-party quantities are fixed. Return only requested explicit numeric accounting fields and a revision reason if needed; no party records.");
    else if(e.boundEntity)lines.push("Return entities as one object of missing fields for "+e.targets[0].name+". The engine already binds this response to that target. No ID, name or party list.");
    else if(e.flatRecords)lines.push("Return entities as ONE JSON array of records with the exact id and its requested fields; no grouping or repeated names.");
    else if(e.recordIds)lines.push("Return parties or blocs as arrays with the exact requested id in each record. Supply only that identity's requested fields; omit unsupported records.");
    else if(!e.allowNew)lines.push("Return parties or blocs as objects keyed by the exact stable IDs in the schema. Each key supplies only its requested missing fields; do not repeat the name or return arrays.");
    else lines.push("For new entities return their actual name, not a model-generated ID. Existing targets may use the exact supplied name or ID. Optional revisions are permissions, not facts to repeat. Use a six-digit hex color only if known.");
    if(e.newEntityFields)lines.push("requested.entities.newEntityFields describes native completeness for NEW records. Supply all applicable core fields for a new identity, not just its name and quantities.");
    if(!input.acquisitionOnly&&!e.foundationRepair){
      const fields=new Set(e.targets.flatMap(t=>t.fields));
      if(e.allowNew)for(const f of comprehensiveEntityFields(input,"parties"))fields.add(f);
      if(fields.has("description"))lines.push("For each requested description, write a short distinctive account of the entity and its constituency or power base.");
      if(fields.has("ideology"))lines.push("Give concrete ideology where requested.");
      if(fields.has("priorities"))lines.push("Include priorities explicitly where requested: 1-3 concise domestic policy priorities in their own array.");
      if(fields.has("foreignPolicy"))lines.push("Give 1-3 concise foreign-policy positions in their own array where requested.");
    }
    if(!input.acquisitionOnly&&!e.foundationRepair&&(e.allowNew&&input.depth!=="minimal"||e.targets.some(t=>t.fields.includes("issues")))){
      lines.push("Use 2-3 materially relevant registered issue rows per new entity (at least one supported row for every represented force); for existing targets use their missing issueKeys. Do not enumerate every axis. Row {\"i\":\"issue_key\",\"p\":0,\"s\":0,\"r\":0}: position -100..100, sensitivity 0..100, strain response -100..100 (positive benefits the entity under strain, negative harms it). "+issues.politicalIssuePrompt());
    }
  }
  if(plan.national)lines.push("Give each requested national field separately. Use 1-3 concrete concise entries per list, not a generic narrative.");
  if(plan.behavior?.fields.includes("traits"))lines.push("Give relevant decision-maker traits as numeric simulation estimates.");
  if(plan.behavior?.fields.includes("perceptions"))lines.push("Give perceptions of a few important polities, using exact permitted names and numeric simulation estimates. No exhaustive matrix or redundant prose.");
  if(input.acquisitionOnly)lines.push("If requested foundations cannot be supported, use unavailable with exact requested task keys and a reason; omit unsupported facts.");
  if(input.authority?.referenceAllowed)lines.push("External references are permitted only within "+JSON.stringify(input.authority)+". Do not claim reference dates outside this boundary.");
  else lines.push("External reference authority is NONE; do not claim retrieved sources or reference dates.");
  return lines.join("\n");
}
function entitySchema(input,plan,domain,{freshProfile=false}={}){
  if(plan.flatRecords){
    const fields={};
    for(const t of plan.targets)Object.assign(fields,project(entityProperties(t.collection==="parties"?"parties":"blocs"),t.fields));
    if(fields.issues)fields.issues=compactIssueRows([...new Set(plan.targets.flatMap(t=>t.issueKeys||[]))]);
    return arr(obj({id:enumS(plan.targets.map(t=>t.id)),...fields},["id"]),plan.targets.length);
  }
  if(plan.boundEntity){
    const t=plan.targets[0],k=t.collection==="parties"?"parties":"blocs";
    const fields=project(entityProperties(k),t.fields);
    if(fields.issues)fields.issues=compactIssueRows(t.issueKeys||[]);
    return obj(fields);
  }
  const props={};
  for(const k of ["parties","blocs"]){
    const collection=collectionFor(k),targets=plan.targets.filter(t=>t.collection===collection);
    if((!plan.allowNew||plan.newCollections&&!plan.newCollections.includes(collection))&&!targets.length)continue;
    if(k==="parties"&&!domain.allowNewParties&&!targets.length)continue;
    const fields=entityProperties(k);
    const compactDiscovery=input.evidencePolicy==="historical-comprehensive"&&plan.allowNew&&!input.acquisitionOnly&&!plan.foundationRepair;
    if(compactDiscovery){
      const core=comprehensiveEntityFields(input,k);
      for(const t of targets)for(const f of t.fields)core.add(f);
      for(const f of Object.keys(fields))if(!core.has(f))delete fields[f];
    }
    if(input.acquisitionOnly||plan.foundationRepair)for(const f of Object.keys(fields))if(!acquisitionFields(k).has(f))delete fields[f];
    for(const f of numericalFields(k))if(!domain.metricAllowed(collection,f))delete fields[f];
    if(!plan.allowNew){
      const wanted=new Set(["name",...targets.flatMap(t=>t.fields)]);
      for(const field of Object.keys(fields))if(!wanted.has(field))delete fields[field];
      fields.name=enumS(targets.map(t=>t.name));
    }
    if(fields.role)fields.role=enumS(politics.PARTY_ROLES);
    if(fields.issues){
      const keys=plan.allowNew?canonicalIssueKeys(input):[...new Set(targets.flatMap(t=>t.issueKeys||[]))];
      fields.issues=compactIssueRows(keys);
    }
    if(plan.allowNew){
      if(plan.referenceRepair||plan.foundationRepair)fields.name={...fields.name,description:"Exact existing target ID or name, or a genuinely missing party name within the requested roster scope."};
      const required=["name"];
      if(freshProfile&&compactDiscovery){
        // Ask for complete core rows, not optional embellishments. Conditional
        // metrics remain conditional on the selected representation.
        for(const f of new Set(["role","ideology","priorities","issues",...native.politicalPublicContextFields(input.depth).map(wireField)]))if(own(fields,f))required.push(f);
        const metric=k==="blocs"?"influence":domain.partyMetric;
        if(metric&&own(fields,metric))required.push(metric);
        if(k==="parties"&&domain.representation==="electoral"&&input.scope?.legislatureSeats&&own(fields,"seats"))required.push("seats");
      }
      props[k]=arr(obj(fields,required));
    }
    else if(plan.recordIds){
      delete fields.name;
      props[k]=arr(obj({id:enumS(targets.map(t=>t.id)),...fields},["id"]),targets.length);
    }else{
      const records={};
      for(const t of targets){
        if(!t.id||unsafe.has(t.id)||own(records,t.id))throw Error("Invalid keyed entity target");
        const selected=project(fields,t.fields);
        if(selected.issues&&t.issueKeys?.length)selected.issues=compactIssueRows(t.issueKeys);
        records[t.id]={...obj(selected),description:t.name};
      }
      props[k]=obj(records);
    }
  }
  for(const f of plan.accounting)props[f]=sections.landscape.properties[f];
  if(plan.overlapRepair)props.overlapCorrection=overlapSchema(plan.overlapRepair);
  // When revision permissions are exposed, ask for their audit reason in
  // the structured wire itself. A no-change response may say no revision
  // needed. The compiler still independently rejects unauthorized changes
  // and permits genuine additions without a fabricated revision reason.
  const revisable=own(props,"reconcileReason")&&(plan.targets.some(t=>t.revisionFields?.length)||plan.chamberRepair?.revisableAccounting?.length||plan.coverageRepair?.revisableAccounting?.length);
  return obj(props,revisable?["reconcileReason"]:[]);
}
export function buildRequest(input,draft,strategy="divided"){
  if(!["combined","divided"].includes(strategy))throw Error("Unknown strategy");
  const i=inspect(input,draft);
  if(i.actorReady)return null;
  const planned=planWork(input,draft),work=planned.work;
  const authoring=input.evidencePolicy==="historical-authoring";
  if(authoring&&draft.authorReviewPending)return null;
  if(authoring&&!input.acquisitionOnly){
    // Give each entity a substantive pass before recovery. Continue only
    // while required context improves; exhausted identities remain for review.
    // Never reopen the roster or a numerical ledger.
    const attempted=new Set(list(draft.authoringAttempted));
    const firstPass=new Set(list(draft.authoringFirstPass));
    delete work.government;
    for(const g of ["national","behavior"])if(attempted.has(g))delete work[g];
    if(work.entities){
      const e=work.entities;
      e.allowNew=false;e.accounting=[];
      delete e.newCollections;delete e.referenceRepair;delete e.chamberRepair;
      delete e.coverageRepair;delete e.overlapRepair;delete e.excludedOverlaps;
      e.targets=e.targets.filter(t=>!attempted.has(t.collection+":"+t.id)).map(t=>({
        collection:t.collection,id:t.id,name:t.name,fields:t.fields.filter(f=>!["seats","support","influence"].includes(f)),
        ...(t.issueKeys?{issueKeys:t.issueKeys}:{})
      })).filter(t=>t.fields.length);
      const fresh=e.targets.filter(t=>!firstPass.has(t.collection+":"+t.id));
      if(fresh.length)e.targets=fresh;
      else {
        // Finish substantial profile recovery before single-field cleanup.
        // Mixing the two can consume a small target's retry in a large reply.
        const required=authoringRequiredContext(input,draft);
        const substantive=e.targets.filter(t=>(required.get(t.collection+":"+t.id)?.size||0)>1);
        if(substantive.length)e.targets=substantive;
        else e.targets=e.targets.map(t=>({...t,fields:t.fields.filter(f=>required.get(t.collection+":"+t.id)?.has(f))})).filter(t=>t.fields.length);
      }
      e.tasks=e.targets.flatMap(t=>t.fields.map(f=>t.collection+":"+t.name+":"+f));
      if(!e.targets.length)delete work.entities;
    }
  }
  // Initial combined reconstruction may include all independent facts.
  // Subsequent requests are exclusively derived from native missing work.
  if(strategy==="combined"&&draft.calls===0&&input.mode!=="enrich"){
     if(work.entities&&(!input.acquisitionOnly||i.needs.includes(N.POLITICAL_SYSTEM)||i.actor.politicalSystem?.representation==="electoral")){
       const missing=[["vacancies","legislatureVacancies"],["independentSeats","legislatureIndependentSeats"]]
         .filter(([,field])=>!own(input.baseline?.government,field)).map(([wire])=>wire);
       work.entities.accounting=[...new Set([...work.entities.accounting,...missing])];
     }
    if(work.national)work.national.fields=[...new Set([...work.national.fields,...Object.keys(sections.national.properties).filter(f=>["ideology","approval","stability"].includes(f)?!own(rawActor(input,draft).government,f):!own(rawActor(input,draft),f))])];
  }
  const eligible=wireGroups.filter(g=>work[g]&&work[g].tasks.length&&(draft.attempts[g+":"+factFingerprint(work[g].tasks.slice().sort())]||0)<2);
  // Divided mode does not request entity discovery before representation is
  // known unless the government task is exhausted and independent facts can
  // still be retained. No duplicate calls to an exhausted work signature.
  let groups=strategy==="divided"?eligible.slice(0,1):eligible.length?wireGroups.filter(g=>eligible.includes(g)||work[g]?.optionalOnly):[];
  // A stalled structural transaction must not starve unrelated, missing
  // political context. Keep the existing E11 happy path; intervene only
  // after observed lack of progress or invalid existing-identity records.
  // Never infer that a numerical discrepancy establishes a new party.
  const prior=list(draft.records).at(-1);
  const knownRoster=input.evidencePolicy==="historical-comprehensive"&&draft.calls>0&&!input.acquisitionOnly&&
    i.representation.complete&&i.representation.representation==="electoral"&&!i.needs.includes(N.POLITICAL_SYSTEM)&&
    !Object.keys(i.pendingReferences).length;
  const legacyStall=prior?.status==="answered"&&!prior.error&&!prior.transportMalformedContainers?.length&&!prior.outputExhausted&&prior.groups?.length===1&&prior.groups[0]==="entities"&&
    list(prior.outcomes).some(o=>o.path==="entities.landscape"||o.path==="entities.landscape.seats")&&
    !list(prior.outcomes).some(o=>o.progress);
  const repairState=draft.structuralRecovery?.fingerprint===structuralFactFingerprint(draft)?draft.structuralRecovery:null;
  const stalled=!!repairState||prior?.structuralStall===true||legacyStall;
  const identityFailure=draft.rejected.some(r=>r.call===draft.calls&&r.section==="entities"&&
    (r.error==="Unknown or missing repair entity ID"||r.error==="Conflicting repair entity identity"||/^entities\.(parties|blocs)\[\d+\]\.name invalid string$/.test(r.error)));
  const existing=work.entities;
  const numericField=f=>["seats","support","influence"].includes(f);
  const contextTargets=existing?.targets.map(t=>({...project(t,["collection","id","name","issueKeys"]),fields:t.fields.filter(f=>!numericField(f))})).filter(t=>t.fields.length)||[];
  const independentWork=contextTargets.length||groups.some(g=>g!=="entities");
  const gapOnly=knownRoster&&i.chamber.status==="unaccounted"&&!i.missingSeats.length&&!i.missingMetrics.length;
  const failedOverlap=draft.rejected.some(r=>r.call===draft.calls&&r.path==="entities.overlapCorrection");
  // Once an overlap correction has failed but the known roster has complete
  // explicit quantities, do not reopen it merely to fill the remaining
  // accounting categories and context. Use the existing keyed repair schema.
  const closedGapContext=gapOnly&&failedOverlap&&groups.includes("entities")&&
    existing?.chamberRepair&&!existing.coverageRepair&&!existing.referenceRepair&&
    contextTargets.length>0&&existing.accounting.some(f=>f!=="reconcileReason"&&!existing.chamberRepair.revisableAccounting.includes(f));
  if(closedGapContext){
    const accounting=existing.accounting.filter(f=>!existing.chamberRepair.revisableAccounting.includes(f));
    work.entities={allowNew:false,targets:contextTargets,accounting,
      tasks:[...contextTargets.flatMap(t=>t.fields.map(f=>t.collection+":"+t.name+":"+f)),
        ...accounting.filter(f=>f!=="reconcileReason").map(f=>"accounting:"+f)],
      chamberRepair:{...existing.chamberRepair,revisableAccounting:[]}};
  }else if(knownRoster&&groups.includes("entities")&&existing&&(!existing.overlapRepair||failedOverlap)&&(stalled||identityFailure)&&independentWork){
    // Closed exact-ID context is independent of every quantitative repair.
    // The full native ledger and roster remain unchanged and outstanding.
    const tasks=contextTargets.flatMap(t=>t.fields.map(f=>t.collection+":"+t.name+":"+f));
    if(tasks.length)work.entities={allowNew:false,targets:contextTargets,accounting:[],tasks};
    else{delete work.entities;groups=groups.filter(g=>g!=="entities");}
  }else if(gapOnly&&stalled&&!repairState?.accountingOnlyAttempted&&!prior?.accountingOnly&&groups.includes("entities")&&existing?.accounting.some(f=>f!=="reconcileReason")&&!existing.overlapRepair){
    // A previous open repair failed despite complete per-party readings.
    // Ask only for the explicit accounting categories once, not the roster.
    // Native validation still requires evidence, revision reason and totals.
    work.entities={allowNew:false,targets:[],accounting:existing.accounting.slice(),
      tasks:existing.accounting.filter(f=>f!=="reconcileReason").map(f=>"accounting:"+f),
      chamberRepair:existing.chamberRepair,accountingOnly:true};
    groups=["entities"];
  }
  // Existing atomic numerical repair still owns the complete seat/share
  // transaction. Independent context never changes those numerical facts.
  const closedRepair=input.evidencePolicy==="historical-comprehensive"&&draft.calls>0&&groups.includes("entities")&&!work.entities.allowNew;
  const numerical=f=>["seats","support","influence"].includes(f);
  const numericRepair=closedRepair&&!closedGapContext&&(work.entities.targets.some(t=>t.fields.some(numerical))||work.entities.accounting.some(f=>f!=="reconcileReason"));
  const exhausted=list(draft.records).at(-1)?.outputExhausted===true;
  // Open-roster work can combine two coupled ledgers, unresolved governing
  // identities and expensive context. Preserve the initial comprehensive
  // opportunity, but separate genuinely coupled structural recovery.
  const e=work.entities;
  const hasRefs=Object.keys(i.pendingReferences).length>0;
  const hasSeatGap=i.chamber.status==="unaccounted"&&i.actor.politicalSystem?.representation==="electoral";
  const hasCoverageGap=!!e?.coverageRepair;
  const coupled=(hasSeatGap&&hasCoverageGap)||(hasRefs&&(hasSeatGap||hasCoverageGap));
  const foundationRepair=input.evidencePolicy==="historical-comprehensive"&&draft.calls>0&&!input.acquisitionOnly&&
    groups.includes("entities")&&e.allowNew&&!i.needs.includes(N.POLITICAL_SYSTEM)&&
    i.representation.reason!=="missing-representation-entities"&&
    (exhausted||coupled&&(e.targets.some(t=>t.fields.includes("issues"))||
      hasRefs&&hasSeatGap&&!e.referenceRepair&&e.targets.every(t=>t.fields.every(numerical))));
  if(foundationRepair){
    groups=groups.filter(g=>g==="entities"||g==="government");
    e.foundationRepair=true;
    e.targets=e.targets.filter(t=>t.fields.some(numerical)).map(t=>({
      collection:t.collection,id:t.id,name:t.name,fields:t.fields.filter(numerical),
      ...(t.revisionFields?.length?{revisionFields:t.revisionFields.filter(numerical)}:{})
    }));
    e.tasks=e.tasks.filter(t=>t==="reconcile-roster"||t==="resolve-governing-roster"||t==="discover-primary-roster"||t.startsWith("accounting:")||/:(seats|support|influence)$/.test(t));
  }else if(input.evidencePolicy==="historical-comprehensive"&&exhausted&&groups.length>1&&!numericRepair){
    groups=eligible.slice(0,1);
  }
  if(numericRepair){
    groups=["entities"];
    const e=work.entities;
    e.targets=e.targets.filter(t=>t.fields.some(numerical)).map(t=>({collection:t.collection,id:t.id,name:t.name,fields:t.fields.filter(numerical),...(t.revisionFields?.length?{revisionFields:t.revisionFields.filter(numerical)}:{})}));
    e.tasks=[...e.targets.flatMap(t=>t.fields.filter(f=>!t.revisionFields?.includes(f)).map(f=>t.collection+":"+t.name+":"+f)),...e.accounting.filter(f=>f!=="reconcileReason"&&!e.chamberRepair?.revisableAccounting?.includes(f)).map(f=>"accounting:"+f)];
  }
  if(!groups.length)return null;
  const plan=Object.fromEntries(groups.map(g=>[g,work[g]])),props={};
  // Closed context uses the existing target-keyed schema by default for one
  // collection. Numeric ledgers retain their atomic ID-record contract; mixed
  // collection context retains the existing compact flat wire.
  const keyedRecovery=closedGapContext||closedRepair&&plan.entities&&!numericRepair&&!plan.entities.accounting.length&&
    (new Set(plan.entities.targets.map(t=>t.collection)).size===1||
      draft.rejected.some(r=>r.call===draft.calls&&r.section==="entities"&&r.error==="Unknown or missing repair entity ID"));
  if(closedRepair&&plan.entities&&!plan.entities.accountingOnly&&!keyedRecovery)plan.entities.recordIds=true;
  const raw=rawActor(input,draft),domain=politicalDomainContract(i.needs.includes(N.POLITICAL_SYSTEM)?{}:raw,input.baseline);
  if(input.evidencePolicy==="historical-comprehensive"&&draft.calls>0&&!input.acquisitionOnly&&plan.entities?.allowNew&&!foundationRepair){
    const publicContext=native.politicalPublicContextFields(input.depth).map(wireField);
    plan.entities.newEntityFields={publicContext,
      ...(input.depth!=="minimal"?{represented:["issues"],governing:["ideology"]}:{}),
      ...(domain.partyMetric?{partyMetric:domain.partyMetric}:{}),
      ...(domain.representation==="electoral"&&Number.isSafeInteger(i.chamber.capacity)?{partySeats:true}:{})};
  }
  if((numericRepair||plan.entities?.referenceRepair||foundationRepair)&&domain.partyMetric&&plan.entities.targets.some(t=>t.collection==="parties"&&t.fields.includes(domain.partyMetric))){
    const metricName=domain.partyMetric;
    const units=actor=>list(actor?.parties).reduce((sum,e)=>sum+Math.round((metric(e,metricName)?e[metricName].percent:0)*10),0);
    const recorded=units(raw),ceiling=Math.max(1000,units(input.baseline));
    plan.entities.partyMetricRepair={metric:metricName,recorded:recorded/10,maximum:ceiling/10,remaining:(ceiling-recorded)/10};
  }
  const optionalChamberCandidate=input.evidencePolicy==="historical-comprehensive"&&draft.calls>0&&input.mode!=="enrich"&&
    Number.isSafeInteger(input.scope?.legislatureSeats)&&i.chamber.status==="unaccounted"&&
    (i.needs.includes(N.POLITICAL_SYSTEM)||i.actor.politicalSystem?.representation!=="electoral")&&plan.entities&&
    (!own(raw.government,"legislatureVacancies")||!own(raw.government,"legislatureIndependentSeats"));
  const mixed=targets=>new Set(targets.map(t=>t.collection)).size>1;
  const flatEligible=closedRepair&&plan.entities&&!numericRepair&&!plan.entities.accounting.length&&!optionalChamberCandidate&&!keyedRecovery;
  // A legacy/grouped batch failure does not establish a limit for the new
  // flat mixed-context wire. Its first use may fill the existing budgeted
  // request; a failure of that wire still shrinks through the same scheduler.
  const newFlatAttempt=flatEligible&&draft.entityRepairFormat!=="flat"&&
    mixed(plan.entities.targets.slice(0,input.maxEntityTargets));
  const targetLimit=input.evidencePolicy==="historical-comprehensive"&&Number.isSafeInteger(draft.entityRepairLimit)&&!newFlatAttempt?
    Math.min(input.maxEntityTargets,draft.entityRepairLimit):input.maxEntityTargets;
  if(plan.entities&&!plan.entities.allowNew&&Number.isSafeInteger(targetLimit)&&targetLimit>0){
    const e=plan.entities;
    if(e.targets.length>targetLimit){
      // Numerical reconciliation is atomic; only enrichment rows may be sliced.
      const numeric=e.targets.filter(t=>t.fields.some(f=>["seats","support","influence"].includes(f)));
      const context=e.targets.filter(t=>!numeric.includes(t));
      e.targets=[...numeric,...context.slice(0,Math.max(0,targetLimit-numeric.length))];
      e.tasks=[...e.targets.filter(t=>!t.optionalOnly).flatMap(t=>t.fields.filter(f=>!t.revisionFields?.includes(f)).map(f=>t.collection+":"+t.name+":"+f)),...e.accounting.filter(k=>k!=="reconcileReason").map(k=>"accounting:"+k)];
    }
  }
  if((closedRepair||authoring&&!input.acquisitionOnly)&&plan.entities&&!numericRepair&&plan.entities.targets.length===1&&!plan.entities.accounting.length&&
    plan.entities.targets[0].fields.length&&!plan.entities.targets[0].fields.some(f=>["id","name","seats","support","influence"].includes(f))){
    plan.entities.boundEntity=true;
    delete plan.entities.recordIds;
  }
  if(flatEligible&&mixed(plan.entities.targets))plan.entities.flatRecords=true;
  // A known appointed/non-electoral chamber can otherwise lose its optional
  // accounting opportunity after fallback acquisition. Piggyback on real
  // work, never manufacture seats or create a standalone readiness gate.
  const optionalChamberAccounting=input.evidencePolicy==="historical-comprehensive"&&draft.calls>0&&input.mode!=="enrich"&&
    Number.isSafeInteger(input.scope?.legislatureSeats)&&i.chamber.status==="unaccounted"&&
    (i.needs.includes(N.POLITICAL_SYSTEM)||i.actor.politicalSystem?.representation!=="electoral")&&plan.entities&&!plan.entities.boundEntity;
  if(optionalChamberAccounting){
    const missing=[["vacancies","legislatureVacancies"],["independentSeats","legislatureIndependentSeats"]]
      .filter(([,field])=>!own(raw.government,field)).map(([wire])=>wire);
    plan.entities.accounting=[...new Set([...plan.entities.accounting,...missing])];
  }
  const comprehensive=input.evidencePolicy==="historical-comprehensive";
  const freshProfile=comprehensive&&draft.calls===0&&!input.acquisitionOnly;
  for(const g of groups){
    if(g==="entities")props[g]=entitySchema(input,plan[g],domain,{freshProfile});
    else{
      const fields=project(sections[g].properties,plan[g].fields);
      if(freshProfile)for(const f of Object.keys(fields))if(!comprehensiveRootFields[g].includes(f))delete fields[f];
      if(fields.perceptions)fields.perceptions=arr(obj({...fields.perceptions.items.properties,target:enumS(perceptionTargets(input))},["target"]),actors.POLITICAL_METRIC_RECORD_MAX_KEYS);
      const required=freshProfile?
        (g==="government"?["system","representation","regime","form"]:g==="national"?["ideology","goals","fears","ambitions","domesticPressures"]:["traits","perceptions"]).filter(f=>own(fields,f)):[];
      props[g]=obj(fields,required);
    }
  }
  if(input.authority?.referenceAllowed){
    const boundary=(input.authority.cutoffInclusive?"on or before ":"before ")+input.authority.cutoffDate;
    props.referenceDates={...arr({...short,pattern:"^-?[0-9]{4,}-[0-9]{2}-[0-9]{2}$",description:"Date of external historical source/evidence available "+boundary+". Canonical YYYY-MM-DD (negative year for BCE, e.g. -0044-03-15); no annotations, source names, ranges or prose."},16),description:"Dates of external historical sources used for new facts, not dates of political events, elections, deadlines or future plans described by those sources. A known scheduled event after the cutoff is not a historical source date. Omit this optional field when no additional external source dates are claimed."};
  }
  if(input.acquisitionOnly){
    const tasks=[...new Set(Object.values(plan).flatMap(g=>g.tasks||[]))];
    if(tasks.length)props.unavailable=obj({tasks:arr(enumS(tasks),128),reason:S},["tasks","reason"]);
  }
  const schema=obj(props,freshProfile?groups.filter(g=>!plan[g].optionalOnly):[]);
  const historicalExperiment=isHistoricalExperiment(input.evidencePolicy);
  const system=comprehensive?comprehensiveInstruction(input,plan,{freshProfile,optionalChamberAccounting}):[
    historicalExperiment?"Describe a politically plausible starting landscape for this historical strategy simulation, not engine state. Use one concise record per party or bloc. Fill requested applicable facts using canon, historical model knowledge and authorized estimates; omit inapplicable or genuinely unknowable fields. Return only requested groups and fields.":"Describe political facts for a historical strategy simulation, not engine state. Use one unified record per party or bloc; omit unsupported facts. Return only requested groups and fields.",
    input.authority?.referenceAllowed?"External historical evidence is allowed only within "+JSON.stringify(input.authority):"External reference authority is NONE. Supplied scenario canon is authoritative. Do not claim external reference dates. Scenario-supported estimates are not verified polls.",
    politicalEvidenceInstruction(input.evidencePolicy,input.date),
    ...(authoring&&!input.acquisitionOnly?["Enrich only the listed established identities and requested national facts. Leave unresolved structural quantities and relationships for author review; do not reconcile the roster or account for missing seats in prose."]:[]),
    ...(input.acquisitionOnly?["Acquire the missing political foundations only. Distinguish known scenario facts from provisional estimates. Model memory and declared reference dates are not independent source verification. Electoral support is competitive party preference, not seats or the share of all surveyed respondents. If required tasks cannot be completed, return unavailable with exact requested task keys and a reason; omit unsupported facts."]:[]),
    ...(historicalExperiment&&draft.calls===0&&!input.acquisitionOnly?["Generate the complete requested political profile in this response. Cover the distinct material political forces, governing arrangements, national strategic outlook, pressures, issue positions and decision-maker behavior together. Give concise concrete priorities and tensions tied to local conditions; do not pad with generic prose. Use only the requested schema."]:[]),
    ...groups.map(g=>authoring&&!input.acquisitionOnly&&g==="entities"?"For each exact requested identity supply the missing substantive facts, including concrete ideology, domestic public priorities, foreign policy and relevant issue profiles when requested. Preserve all known values. No roster or numerical changes.":historicalExperiment&&g==="entities"?(plan.entities.foundationRepair?"Resolve the political roster and its numerical accounting only. Supply missing distinct identities, roles, aliases, seats and the applicable party metric; correct the requested governing lists. Preserve all accepted facts and authored values. Existing generated revision permissions are optional; any change requires reconcileReason. Do not write issue profiles or political prose in this repair; the engine will request remaining context after the structural ledger is coherent.":plan.entities.boundEntity?"Describe only "+plan.entities.targets[0].name+" in "+input.key+". Supply its requested missing political facts, with specific substantive positions grounded in its existing profile. Do not describe another entity or revise established information.":plan.entities.referenceRepair?"Resolve the pending governing references and supply only requested existing fields or genuinely missing referenced parties. Use the existing native seat and party metric ledger; never repeat unchanged quantities or invent filler.":plan.entities.accountingOnly?"Describe only the defensible number of actual vacant and/or unaffiliated seats within the existing ledger. Do not invent a category to close the gap. Return numeric fields, not just a prose total.":closedGapContext?"Supply only the missing political context and requested explicit chamber accounting fields. The existing roster, seats and support are fixed. Do not invent a vacancy or independent member merely to balance the chamber.":keyedRecovery?"Supply only the missing political context for the exact requested identities. Preserve every established fact.":numericRepair?"Reconcile the requested numeric ledger only. Use the native competitive party metric: electoral support OR party-state party influence. The combined named party total must not exceed 100 percentage points; independent bloc influence is not pooled. Legislative seats are integers, independent of polling; party seats plus explicit independent seats and vacancies must account for the known chamber capacity. Use zero only for an actual or defensible estimated zero. Supply provisional estimates when exact readings are unavailable; never fabricate verification. Preserve established allocations unless an explicit generated revision is requested with reconcileReason.":"Describe each material party or independent bloc once. Use support for electoral parties and influence for party-state parties or independent blocs. Both party channels have a pooled 100-point ceiling; independent bloc influence is separate. Seat allocations are not polling. When exact quantities are unavailable, propose defensible provisional simulation allocations: competitive party support totals at most 100%, and party seats plus independent seats and vacancies account for the known chamber capacity. Do not invent filler parties or falsely claim historical verification. For explicit none representation without parties, omit parties. Supply requested concrete distinct priorities, foreign policy and issue profiles; optional fields are best-effort. Use six-digit hex colors only when known. Only revise prior generated numeric facts with reconcileReason."):historicalExperiment&&g==="behavior"?"Traits describe the decision-maker; issue/trait/perception scores are simulation estimates, not measured historical facts. Use exact permitted individual polity targets, never substitute a state for a region or group. Ground estimates in relevant political relationships; do not repeat or overwrite established values.":directions[g]),
    ...(historicalExperiment&&plan.government?.fields.some(f=>["system","representation","regime"].includes(f))?["Return system, representation and regime as one explicit coherent classification. A dominant party in a competitive democracy uses electoral, not party_state. Material palace factions in an absolute monarchy use court_factions, not none. Do not equate the absence of legal parties with the absence of political forces."]:[]),
    ...(historicalExperiment&&plan.entities&&(plan.entities.allowNew||plan.entities.targets.some(t=>t.fields.some(f=>["support","influence"].includes(f))))?["Support and influence use percentage points from 0 to 100, at most one decimal: write 80 for eighty percent, not 0.8. Independent bloc influence is not a pooled 100-percent allocation."]:[]),
    ...(optionalChamberAccounting&&plan.entities.accounting.length?["Known chamber accounting is optional when not required by electoral representation. Count actual or defensibly estimated appointed non-party and unaffiliated members as independentSeats where applicable; never convert faction influence to seats or fill unknown gaps merely to balance a chamber."]:[]),
    ...(plan.entities?.overlapRepair?["If an existing generated party is merely a non-additive aggregate of at least two already listed constituent parties, optionally return overlapCorrection with its exact aggregateId, distinct constituentIds, and reason. The engine removes only that provisional unreferenced duplicate, preserving its original facts in the audit. Do not remove genuine distinct parties or independently represented electoral lists; never transfer seats or support to a power bloc. Supply corrections for actual remaining parties using their own permitted fields."]:[]),
    ...(plan.entities?.excludedOverlaps?.length?["Do not reintroduce the previously corrected non-additive aggregate identities in requested.entities.excludedOverlaps. Their constituents remain separately represented."]:[]),
    ...(plan.entities?.referenceRepair?.beforeLedgerClosure?["Resolve the missing named governing parties before closing the ledger. An unaccounted seat is not a vacancy or an independent seat. Do not fill missing party allocations with either category; positive increases must wait if named governing identities remain unresolved."]:[]),
    ...(plan.entities?.accountingOnly?["The roster and per-party quantities are fixed for this request. Return only the actual numeric vacancies and/or independentSeats where defensible, plus reconcileReason for revisions. A residual gap is not proof of either category. Do not return party records or claim a numerical correction only in prose."]:[]),
    ...(plan.entities?.chamberRepair?["requested.entities.chamberRepair contains the exact current chamber ledger and remaining unaccounted seats. Return only justified additions or corrections. Existing revisionFields (or optionalRevisions) and revisableAccounting are optional permissions, not facts to repeat. If correcting generated accounting or seats, return the actual numeric fields with reconcileReason, not totals in prose. "+(plan.entities.allowNew?"Add a genuinely missing party only if supported. ":"Do not add entities in this closed repair. ")+"IndependentSeats counts unaffiliated members, not omitted parties. Preserve authored values."]:[]),
    ...(plan.entities?.coverageRepair?["The engine found insufficient named electoral coverage. requested.entities.coverageRepair gives the actual remaining deficit and chamber ledger. Add genuinely distinct missing parties, with defensible support and explicit seats (including zero when appropriate). Return only new records and justified changes to requested existing fields; revisionFields (or optionalRevisions) and revisableAccounting authorize optional corrections, not mandatory repetitions. Do not repeat unchanged records or inflate support merely to reach the minimum. The target is the stated minimum reliable named support, not 100%. Existing estimates remain in the ledger if omitted. If adding seats, reconcile the requested draft-generated accounting or seat allocations in the same response, with reconcileReason for any revision. Independent seats are actual independents, not a bucket for omitted parties. Preserve authored figures. If the gap cannot be resolved with defensible facts or permitted estimates, omit unsupported facts."]:[]),
    ...(plan.entities&&!plan.entities.allowNew?[plan.entities.accountingOnly?"Return entities as a single object of the requested accounting fields only, never party records.":plan.entities.flatRecords?"Return entities as ONE JSON array of records, each with the exact id from requested.entities.targets and only its requested fields. The engine routes each record to its own collection. Do not group records into parties or blocs, repeat names or encode JSON as a string.":plan.entities.boundEntity?"Return entities as a single object containing only the requested fields for the one named target. The engine already binds this response to that target. Do not return an ID, name, party list, or JSON-encoded string.":plan.entities.recordIds?"Return entities as an object, with parties and/or blocs as JSON arrays of records. Each record must include the exact id from requested.entities.targets, followed only by its requested fields. Do not use entity names as keys or encode any object as a JSON string. Never invent or change IDs. Omit a record if no facts can be supplied.":"For existing entities use the exact stable ID keys in the provided object schema. The key identifies the entity; do not repeat its name or return an array. Fill only the fields listed for that ID. Omit a key if no facts can be supplied."]:[]),
    ...(groups.includes("entities")&&!plan.entities.foundationRepair&&(!input.acquisitionOnly&&plan.entities.allowNew||plan.entities.targets.some(t=>t.fields.includes("issues")))?["Use compact issue rows {\"i\": \"issue_key\", \"p\": 0, \"s\": 0, \"r\": 0} (i=issue, p=position, s=sensitivity, r=strainResponse). Use only enumerated issue keys. For each existing target, issueKeys lists missing registered or active axes that can satisfy its native coverage requirement. Return genuinely new entries from that target list, not copies of existing legacy or registered issues. For new entities include materially relevant registered axes. Prefer 3-6 when supported; do not invent filler. Position -100..100, sensitivity 0..100, strainResponse -100..100 (positive means strain benefits this entity, negative means strain harms it; independent of position and sensitivity). "+issues.politicalIssuePrompt()]:[]),
    ...(plan.entities?.allowNew&&!plan.entities.referenceRepair&&plan.government?.fields.some(f=>["ruling","coalition"].includes(f))&&Object.keys(draft.pendingRefs).length?["Resolve pending governing references with exact existing identities or genuinely distinct new parties. Return corrected complete governing lists where requested; do not duplicate an existing party or omit real partners merely to balance the ledger."]:[]),
    ...(plan.entities?.referenceRepair?["Resolve requested governing references against currentState.entities.parties using exact existing names or IDs. If a pending name describes an existing party, use that existing identity, not a duplicate. If a pending claim is historically wrong, return a corrected complete governing list. Add a new party only for a genuinely distinct missing name listed in requested.entities.referenceRepair.missingNames (name or explicit alias must match); provide its requested applicable facts and account for its seats and party metric within the existing ledger. Existing generated revisionFields (or optionalRevisions) are optional and require reconcileReason. Never add filler or remove an established party except through an explicitly requested overlapCorrection."]:[]),
    ...(plan.entities?.newEntityFields?["requested.entities.newEntityFields describes native completeness for NEW records, not existing target rows. For new entities give the actual name; the engine assigns their IDs. For existing targets use the exact supplied ID or name. Supply all applicable listed fields for each new entity, including public priorities and meaningful issue profiles, with the appropriate party metric and explicit seats where indicated. Existing target fields remain missing-only or explicit revision permissions. Do not add a bare new name and defer its profile. Omit genuinely unknowable facts rather than inventing them."]:[]),
    ...(historicalExperiment&&draft.calls>0&&plan.entities?.allowNew&&plan.entities.targets.some(t=>t.revisionFields?.length)?["In requested.entities, targets lists REQUIRED missing fields only. optionalRevisions maps each numeric field to the existing IDs authorized for correction. Those IDs are permissions, not output targets. Return only actual changed numbers, with reconcileReason; do not repeat unchanged allocations. Keep the existing identity roster."]:[]),
    ...(historicalExperiment&&draft.calls>0&&plan.entities?.targets.some(t=>t.fields.includes("priorities"))?["For every requested existing target, supply each listed missing field when defensible. priorities means a separate array of concrete public domestic policy priorities; neither description, foreignPolicy nor issue positions supplies that field. Include priorities explicitly where requested."]:[]),
    ...(plan.entities?.partyMetricRepair?["requested.entities.partyMetricRepair gives the already recorded competitive party total and remaining capacity. Existing generated revisionFields (or optionalRevisions) are optional corrections, requiring reconcileReason; preserve authored quantities. Do not duplicate the party ledger into bloc influence."]:[])
  ].join("\n");
  // Include known political facts in the same vocabulary as the wire. The
  // enrichment prompt sees existing strategic, public and behavioral context
  // once, rather than a duplicated raw actor plus separate entity inventory.
  const evidence=input.evidenceActor?projectPoliticalRequestState(input.evidenceActor,plan):input.mode==="enrich"?undefined:projectPoliticalRequestState(input.sourceActor,plan);
  const currentState=input.mode==="enrich"||Object.keys(draft.patch).length?projectPoliticalRequestState(raw,plan,{compactRepair:historicalExperiment&&draft.calls>0}):undefined;
  // Task strings are scheduler identifiers, not additional political evidence.
  // Only acquisition needs them for an explicit unavailable declaration.
  const requestPlan=input.acquisitionOnly?plan:Object.fromEntries(Object.entries(plan).map(([g,v])=>{
    const {tasks:_tasks,...fields}=v;
    if(freshProfile&&g!=="entities")return [g,{...fields,fields:fields.fields.filter(f=>own(schema.properties[g].properties,f))}];
    if(g==="entities"&&historicalExperiment&&draft.calls>0&&v.allowNew&&v.targets.some(t=>t.revisionFields?.length)){
      const optionalRevisions={};
      const targets=v.targets.flatMap(t=>{
        const {revisionFields,...required}=t;
        for(const f of revisionFields||[])(optionalRevisions[f]||=[]).push(t.id);
        required.fields=t.fields.filter(f=>!revisionFields?.includes(f));
        return required.fields.length?[required]:[];
      });
      return [g,{...fields,targets,optionalRevisions}];
    }
    return [g,fields];
  }));
  // Indexed entity errors only describe the exact previous wire and targets.
  // Never send obsolete grouped/schema errors into a different closed context
  // request. Keep the durable rejection audit intact; numeric and discovery
  // feedback retain their existing handling.
  const contextOnly=closedRepair&&plan.entities&&!numericRepair&&groups.length===1&&!plan.entities.accounting.length;
  const previous=list(draft.records).at(-1);
  const sameRequest=previous?.requestFingerprint===factFingerprint(plan);
  const relevantFeedback=historicalExperiment&&draft.calls>0?
    draft.rejected.filter(e=>e.call===draft.calls&&(e.section==="envelope"||groups.includes(e.section))&&
      (sameRequest||!e.path?.includes("["))):draft.rejected;
  const recent=(contextOnly?relevantFeedback.filter(e=>sameRequest&&e.call===previous.index):relevantFeedback).slice(-8);
  const classificationFailure=historicalExperiment&&i.needs.includes(N.POLITICAL_SYSTEM)?draft.rejected.findLast(e=>e.code==="political-classification"):null;
  const feedback=classificationFailure&&!recent.includes(classificationFailure)?[classificationFailure,...recent.slice(-7)]:recent;
  const user=JSON.stringify({polity:input.key,date:input.date,depth:input.depth,evidencePolicy:input.evidencePolicy||"strict",scenario:input.scenarioContext,localContext:input.localContext,evidence,knownChamber:input.scope,currentState,requested:requestPlan,missing:authoring&&!input.acquisitionOnly?{needs:i.needs.filter(k=>![N.POLITICAL_SYSTEM,N.GOVERNING_STRUCTURE,N.REPRESENTATION_ENTITIES,N.QUANTITATIVE_LANDSCAPE].includes(k))}:{needs:foundationRepair?i.needs.filter(k=>[N.POLITICAL_SYSTEM,N.GOVERNING_STRUCTURE,N.REPRESENTATION_ENTITIES,N.QUANTITATIVE_LANDSCAPE].includes(k)):i.needs,metrics:i.missingMetrics,seats:i.missingSeats,references:i.pendingReferences},feedback:[...feedback.map(e=>({path:e.path,error:e.error})),...list(draft.records).slice(-1).filter(()=>!contextOnly||sameRequest).flatMap(r=>list(r.unresolvedWork))]});
  return {groups,plan,system,user,tool:{name:"submit_political_facts",description:plan.entities?.flatRecords?"Flat list of missing political context records addressed by exact ID.":plan.entities?.boundEntity?"Missing political facts for "+plan.entities.targets[0].name+".":"One coherent record for each political entity, plus requested national facts.",schema},geminiSchema:toGeminiSchema(schema)};
}
