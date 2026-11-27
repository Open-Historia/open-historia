/*! PW G9: bounded typed generation wire contracts. Canonical mutation validation remains native. */
import { POLITICAL_SYSTEM_TYPES, POLITICAL_REPRESENTATIONS, POLITICAL_REGIME_CHARACTERS } from "../../../runtime/politicalActors.js";
import { ELECTION_KINDS, normalizeElectionSchedule, electionDateWindow } from "../../../runtime/electionSchedule.js";
import { POLITICAL_TRAIT_KEYS } from "../../../runtime/politicalTraitRegistry.js";
import { canonicalPoliticalIssueKey } from "../../../runtime/politicalIssueRegistry.js";
import { nameKey } from "../../../../server/nameKey.js";
import { collectScenarioPoliticalPolities } from "../../../runtime/scenarioPolities.js";

export const STAGED_ACTOR_CONTRACT = "staged-v1";
export const ACTOR_STAGE_NAMES = Object.freeze(["foundations","substance","behavior"]);
const record = v => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o,k) => Object.hasOwn(o || {},k);
const text = {type:"string"};
const integer = (minimum,maximum) => ({type:"integer",minimum,...(maximum===undefined?{}:{maximum})});
const number = (minimum,maximum) => ({type:"number",minimum,maximum});
const percent = number(0,100);
const choice = values => ({type:"string",enum:[...values]});
const obj = (properties,required=[]) => ({type:"object",properties,required,additionalProperties:false});
const arr = (items,maxItems) => ({type:"array",items,maxItems});
const strings = arr(text,24);
const officeholder = obj({name:text,title:text},["name"]);
const leader = obj({name:text,title:text,office:choice(["headOfState","headOfGovernment","other"])},["name"]);
const election = obj({status:choice(["scheduled","suspended","none","unknown"]),kind:choice(ELECTION_KINDS),earliestDate:text,latestDate:text,reason:text},["status","kind"]);
const identity = {id:text,name:text,shortName:text,aliases:strings,ideology:text,leader:officeholder,color:text};
const foundation = obj({
  politicalSystem:obj({type:choice(POLITICAL_SYSTEM_TYPES),representation:choice(Object.values(POLITICAL_REPRESENTATIONS)),regimeCharacter:choice(POLITICAL_REGIME_CHARACTERS),label:text,notes:text},["type","representation","regimeCharacter"]),
  government:obj({form:text,status:text,headOfState:officeholder,headOfGovernment:officeholder,legislature:text,legislatureSeats:integer(1),legislatureVacancies:integer(0),legislatureIndependentSeats:integer(0),nextElection:election,rulingPartyIds:strings,coalitionPartyIds:strings,coalitionName:text}),
  leader,
  parties:arr(obj({...identity,nameNative:text,shortNameNative:text,ideologyFamily:text,subideology:text,politicalPosition:text,role:text,seats:integer(0),founded:text,supportEstimate:percent,influenceEstimate:percent},["id"]),128),
  powerBlocs:arr(obj({...identity,kind:text,status:text,influenceEstimate:percent},["id"]),128),
});
const substanceEntity = obj({id:text,ideology:text,goals:strings,publicDescription:text,publicPriorities:strings,publicForeignPolicy:strings,internalStrategy:text,internalPressure:text,privateGoal:text},["id"]);
const substance = obj({
  government:obj({ideology:text,approval:percent,stability:percent}),
  goals:strings,fears:strings,ambitions:strings,domesticPressures:strings,
  parties:arr(substanceEntity,4),powerBlocs:arr(substanceEntity,4),
});
const issue = obj({issue:text,position:number(-100,100),sensitivity:percent,strainResponse:number(-100,100)},["issue","position","sensitivity","strainResponse"]);
const response = obj({issues:arr(issue,24),organization:percent,credibility:percent,inertia:percent,resilience:percent},["issues"]);
const behaviorEntity = obj({id:text,politicalResponse:response},["id","politicalResponse"]);
const behavior = obj({
  traits:obj(Object.fromEntries(POLITICAL_TRAIT_KEYS.map(key=>[key,percent]))),
  perceptions:obj({entries:arr(obj({target:text,threat:percent,opportunity:percent,weakness:percent,cohesionEstimate:percent},["target"]),32)},["entries"]),
  parties:arr(behaviorEntity,4),powerBlocs:arr(behaviorEntity,4),
});
const schemas = {foundations:foundation,substance,behavior};
export const stagedActorTool = (stage,{polityKeys=[],historyAuthority=null,workByPolity=null,fieldScope=null,chamberScope=null,existingByPolity={},expansionByPolity={}}={}) => {
  const patch = schemas[stage];
  if (!patch) throw new Error("Unknown political actor generation stage");
  const keys=[...new Set(polityKeys)];
  const singleton=keys.length===1;
  const referenceAllowed=!historyAuthority||historyAuthority.referenceAllowed===true;
  const props={polityKey:{...(keys.length?choice(keys):text),description:singleton?"Optional: the engine binds this request to the sole target. If supplied, copy the exact value.":"Copy one exact requested canonical key."},confidence:choice(["low","moderate","high","unknown"]),actorPatch:structuredClone(patch)};
  const required=[...(!singleton?["polityKey"]:[]),"actorPatch"];
  if(referenceAllowed){
    props.sourceAsOf={...text,description:"Optional external evidence date only, YYYY-MM-DD. Never the target scenario date merely because it is the target."};
    props.referenceDates={...arr(text,16),description:"Optional external evidence dates only, within the supplied authority boundary."};
  }
  if(stage==="foundations"){
    props.actorPatch.properties.government.properties.nextElection={anyOf:[
      obj({status:choice(["scheduled"]),kind:choice(ELECTION_KINDS),date:{...text,description:"Exact YYYY-MM-DD, month YYYY-MM, year YYYY, or YYYY-MM-DD..YYYY-MM-DD. Never invent precision."},reason:text},["status","kind","date"]),
      obj({status:choice(["suspended","none","unknown"]),kind:choice(ELECTION_KINDS),reason:{...text,description:"Why no date is established."}},["status","kind","reason"])
    ]};
    if(singleton&&chamberScope?.legislature&&Number.isSafeInteger(chamberScope.legislatureSeats)){
      const government=props.actorPatch.properties.government.properties;
      government.legislature=choice([chamberScope.legislature]);
      government.legislatureSeats=integer(chamberScope.legislatureSeats,chamberScope.legislatureSeats);
    }
  }
  const actorProperties=props.actorPatch.properties;
  if(fieldScope){
    for(const key of Object.keys(actorProperties))if(!fieldScope.topLevel.includes(key))delete actorProperties[key];
    if(actorProperties.government){
      for(const field of Object.keys(actorProperties.government.properties))if(!fieldScope.government.includes(field))delete actorProperties.government.properties[field];
      if(!Object.keys(actorProperties.government.properties).length)delete actorProperties.government;
    }
  }
  for(const collection of ["parties","powerBlocs"]){
    if(!actorProperties[collection])continue;
    const entity=actorProperties[collection].items;
    if(stage!=="foundations"&&workByPolity){
      const targets=keys.flatMap(key=>(workByPolity[key]?.entityTargets||[]).filter(t=>t.collection===collection));
      const ids=[...new Set(targets.map(t=>t.id))];
      if(!ids.length){delete actorProperties[collection];continue;}
      entity.properties.id=choice(ids);
      const fields=new Set(["id",...targets.flatMap(t=>t.fields)]);
      for(const field of Object.keys(entity.properties))if(!fields.has(field))delete entity.properties[field];
    }else if(stage==="foundations"){
      if(fieldScope){
        const fields=fieldScope[collection];
        for(const field of Object.keys(entity.properties)){
          const nativeField=field==="supportEstimate"?"support":field==="influenceEstimate"?"influence":field;
          if(!fields.includes(nativeField))delete entity.properties[field];
        }
      }
      if(keys.length&&keys.every(key=>existingByPolity[key]&&!expansionByPolity[key])){
        const ids=[...new Set(keys.flatMap(key=>(existingByPolity[key]?.[collection]||[]).map(e=>e.id)))];
        if(!ids.length){delete actorProperties[collection];continue;}
        entity.properties.id=choice(ids);
      }
    }
  }
  return {name:"submit_political_actor_"+stage,description:"Submit one typed "+stage+" patch per requested polity. "+(singleton?"The sole target is bound by the engine; omit polityKey. ":"Use exact canonical polity keys. ")+"Omit unsupported optional facts. Never encode the patch as JSON text.",
    schema:obj({proposals:arr(obj(props,required),keys.length||12)},["proposals"])};
};
// Use the game's existing whole-name fold, but never its permissive
// last-writer-wins alias resolver. Include the full roster (even inactive
// polities), raw override keys and existing actor keys to detect collisions.
export const buildStagedPolityResolver = (world,requestedKeys) => {
  const requested=new Set(requestedKeys);
  const canonical=new Set([...requested,...(world?collectScenarioPoliticalPolities(world).map(p=>p.polityKey):[]),...Object.keys(world?.polityOverrides||{}),...Object.keys(world?.politicalActors?.byPolity||{})]);
  const names=new Map();
  const add=(name,key)=>{
    if(typeof name!=="string"||!name.trim())return;
    const folded=nameKey(name);
    if(!folded)return;
    if(!names.has(folded))names.set(folded,new Set());
    names.get(folded).add(key);
  };
  if(world)for(const key of canonical){
    add(key,key);
    const override=world.polityOverrides?.[key];
    add(override?.name,key);
    for(const alias of Array.isArray(override?.aliases)?override.aliases:[])add(alias,key);
  }
  return value=>{
    if(typeof value!=="string")return null;
    if(canonical.has(value))return requested.has(value)?value:null;
    const matches=names.get(nameKey(value));
    if(matches?.size!==1)return null;
    const key=[...matches][0];
    return requested.has(key)?key:null;
  };
};
const metadata = ["polityKey","confidence","sourceAsOf","referenceDates"];
const fields = [...metadata,"actorPatch","actorPatchJson"];
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const parse = value => {if(typeof value!=="string")return value;try{return JSON.parse(value);}catch{return null;}};

// Recover only lossless, unambiguous transport shapes. Do not repair syntax,
// invent a missing identity, or choose between conflicting root/row metadata.
export const normalizePoliticalActorEnvelope = (payload,{singletonKey=null}={}) => {
  const errors = [], rejectedPolityKeys=[];
  if(!record(payload))return {proposals:[],errors:["Political actor response envelope must be an object"]};
  let rows = own(payload,"proposals") ? parse(payload.proposals) : null;
  if(!own(payload,"proposals") && (own(payload,"actorPatch")||own(payload,"actorPatchJson"))) rows=[Object.fromEntries(fields.filter(k=>own(payload,k)).map(k=>[k,payload[k]]))];
  if(!Array.isArray(rows))return {proposals:[],errors:["Political actor response has a malformed proposals array"]};
  if(rows.length>12)return {proposals:[],errors:["Political actor response exceeds 12 proposals"]};
  const rootFields=metadata.filter(k=>own(payload,k));
  if(rootFields.length&&rows.length!==1)return {proposals:[],errors:["Ambiguous metadata outside multiple political actor proposals"]};
  const proposals=[];
  for(const raw of rows){
    if(!record(raw)){errors.push("Malformed political actor proposal row");continue;}
    const row={...raw};
    if(rootFields.some(k=>own(row,k)&&!same(row[k],payload[k]))){errors.push("Conflicting political actor proposal metadata");for(const key of [row.polityKey,payload.polityKey])if(typeof key==="string"&&key.trim())rejectedPolityKeys.push(key);continue;}
    for(const k of rootFields)if(!own(row,k))row[k]=payload[k];
    if(!own(row,"polityKey")&&singletonKey&&rows.length===1)row.polityKey=singletonKey;
    if(typeof row.polityKey!=="string"||!row.polityKey.trim()){errors.push("Political actor proposal has no exact polityKey");if(singletonKey)rejectedPolityKeys.push(singletonKey);continue;}
    if(own(row,"referenceDates")){
      const dates=parse(row.referenceDates);
      if(!Array.isArray(dates)||dates.length>16||dates.some(d=>typeof d!=="string")){errors.push(row.polityKey+": malformed referenceDates");rejectedPolityKeys.push(row.polityKey);continue;}
      row.referenceDates=dates;
    }
    if(own(row,"actorPatch")&&own(row,"actorPatchJson")){errors.push(row.polityKey+": conflicting actor patch fields");rejectedPolityKeys.push(row.polityKey);continue;}
    proposals.push(row);
  }
  return {proposals,errors,rejectedPolityKeys:[...new Set(rejectedPolityKeys)]};
};

export const isPoliticalActorTool = tool => tool?.name==="submit_political_world_generation" || ACTOR_STAGE_NAMES.some(s=>tool?.name==="submit_political_actor_"+s);
// OpenAI-compatible extraction is opt-in by exact tool identity, not a global
// change to unrelated tools. Retain all matching call rows for native duplicate
// and requested-polity checks. Failed calls remain explicit diagnostics.
export const collectPoliticalActorToolCalls = (calls,tool) => {
  const matching=(Array.isArray(calls)?calls:[]).filter(c=>c?.function?.name===tool?.name);
  if(!matching.length)return null;
  const proposals=[],errors=[],rejectedPolityKeys=[];
  for(const [index,c] of matching.entries()){
    const parsed=parse(c.function.arguments);
    const keys=tool?.schema?.properties?.proposals?.items?.properties?.polityKey?.enum;
    const normalized=normalizePoliticalActorEnvelope(parsed,{singletonKey:isPoliticalActorTool(tool)&&keys?.length===1?keys[0]:null});
    proposals.push(...normalized.proposals);
    rejectedPolityKeys.push(...(normalized.rejectedPolityKeys||[]));
    errors.push(...normalized.errors.map(e=>"Tool call "+(index+1)+": "+e));
  }
  return {proposals,_pwTransportErrors:errors.slice(0,24),_pwMatchingToolCalls:matching.length,_pwRejectedPolityKeys:[...new Set(rejectedPolityKeys)]};
};

const check = (v,s,p,errors) => {
  if(s.type==="object"){
    if(!record(v)){errors.push(p+" must be an object");return;}
    for(const k of s.required || [])if(!own(v,k))errors.push(p+"."+k+" is required");
    for(const [k,value] of Object.entries(v)){
      if(!own(s.properties,k)){errors.push(p+"."+k+" is not in this stage contract");continue;}
      check(value,s.properties[k],p+"."+k,errors);
    }
  }else if(s.type==="array"){
    if(!Array.isArray(v)||v.length>s.maxItems){errors.push(p+" must be an array of at most "+s.maxItems+" items");return;}
    v.forEach((value,i)=>check(value,s.items,p+"["+i+"]",errors));
  }else if(s.type==="string"){
    if(typeof v!=="string" || (s.enum&&!s.enum.includes(v)))errors.push(p+" must be a permitted string");
  }else if(s.type==="number"||s.type==="integer"){
    if(typeof v!=="number"||!Number.isFinite(v)||(s.type==="integer"&&!Number.isSafeInteger(v))||v<s.minimum||(s.maximum!==undefined&&v>s.maximum))errors.push(p+" has an invalid numeric value");
  }
};

// Only compile information explicitly supplied by the model or already known
// by native task scope. Never infer an exact date from an earliest-only bound.
export const compileStagedActorProposal = (raw,work,existing,scope,historyAuthority) => {
  const row=structuredClone(raw),errors=[];
  if(historyAuthority&&historyAuthority.referenceAllowed!==true){
    if(own(row,"sourceAsOf")&&row.sourceAsOf!=="")errors.push("External sourceAsOf is prohibited for this scenario; received "+String(JSON.stringify(row.sourceAsOf)).slice(0,240)+". Omit external evidence metadata.");
    if(own(row,"referenceDates")&&(!Array.isArray(row.referenceDates)||row.referenceDates.length))errors.push("External referenceDates are prohibited for this scenario; received "+String(JSON.stringify(row.referenceDates)).slice(0,240)+". Omit external evidence metadata.");
  }
  const p=row.actorPatch;
  if(work?.stage==="foundations"&&record(p)){
    if(record(p.government?.nextElection)&&own(p.government.nextElection,"date")){
      const s=p.government.nextElection;
      const window=typeof s.date==="string"?electionDateWindow(s.date):null;
      if(s.status!=="scheduled"||!window||own(s,"earliestDate")||own(s,"latestDate")||Object.keys(s).some(k=>!["status","kind","date","reason"].includes(k))){
        errors.push("Invalid election date: scheduled requires an explicit exact date, month, year or range; do not combine date with bounds");
      }else{
        const {date:_date,...rest}=s;
        p.government.nextElection={...rest,earliestDate:window.earliestDate,latestDate:window.latestDate};
      }
    }
    const chamber=scope||existing?.government;
    if(chamber?.legislature&&Number.isInteger(chamber.legislatureSeats)&&(!existing?.government?.legislature||!Number.isInteger(existing?.government?.legislatureSeats))){
      if(!own(p,"government"))p.government={};
      if(record(p.government)){
        if(!own(p.government,"legislature"))p.government.legislature=chamber.legislature;
        if(!own(p.government,"legislatureSeats"))p.government.legislatureSeats=chamber.legislatureSeats;
      }
    }
  }
  return {row,errors};
};

export const validateStagedActorWire = (row,work,existing,scope,allowExpansion=false) => {
  const errors=[];
  if(!work||!schemas[work.stage])return ["Missing native political actor stage"];
  // Validate the canonical compiled wire, including legacy canonical election
  // objects. Optional external evidence is checked by the native validator.
  check(row,obj({polityKey:text,confidence:choice(["low","moderate","high","unknown"]),sourceAsOf:text,referenceDates:arr(text,16),actorPatch:schemas[work.stage]},["polityKey","actorPatch"]),"proposal",errors);
  if(errors.length)return errors.slice(0,16);
  const p=row.actorPatch;
  const ids=new Set();
  for(const collection of ["parties","powerBlocs"]){
    for(const entity of p[collection]||[]){
      if(!entity.id.trim()||ids.has(entity.id)){errors.push("Duplicate or blank entity ID "+entity.id);continue;}
      ids.add(entity.id);
      if(work.stage!=="foundations"){
        const target=work.entityTargets.find(t=>t.collection===collection&&t.id===entity.id);
        if(!target||!(existing?.[collection]||[]).some(e=>e.id===entity.id)){errors.push("Unrequested or unknown entity ID "+collection+"/"+entity.id);continue;}
        for(const k of Object.keys(entity))if(k!=="id"&&!target.fields.includes(k))errors.push("Unrequested field "+collection+"/"+entity.id+"."+k);
      }else if(!(existing?.[collection]||[]).some(e=>e.id===entity.id)){
        if(existing&&!allowExpansion)errors.push("Unrequested roster expansion: "+entity.id);
        if(!entity.name?.trim())errors.push("New entity requires name: "+entity.id);
      }
      if(entity.politicalResponse){
        const issues=new Set();
        for(const i of entity.politicalResponse.issues||[]){
          const key=canonicalPoliticalIssueKey(i.issue);
          if(!key||issues.has(key))errors.push("Invalid or duplicate issue "+i.issue);
          issues.add(key);
        }
      }
    }
  }
  const perceptions=new Set();
  for(const r of p.perceptions?.entries||[]){
    if(!r.target.trim()||["__proto__","constructor","prototype"].includes(r.target)||perceptions.has(r.target)||Object.keys(r).length===1)errors.push("Invalid or duplicate perception target "+r.target);
    perceptions.add(r.target);
  }
  if(p.government?.nextElection&&!normalizeElectionSchedule(p.government.nextElection))errors.push("Invalid typed election schedule: "+JSON.stringify(p.government.nextElection).slice(0,320)+". Scheduled requires date (day/month/year/range) or both canonical date boundaries; other statuses require a reason and no dates.");
  const chamber=scope||existing?.government;
  if(work.stage==="foundations"){
    const representation=p.politicalSystem?.representation||existing?.politicalSystem?.representation;
    for(const party of p.parties||[]){
      if(own(party,"supportEstimate")&&representation!=="electoral")errors.push("Non-electoral parties cannot have polling support estimates");
      if(own(party,"influenceEstimate")&&representation!=="party_state")errors.push("Party influence estimates are reserved for party_state representation");
    }
    if(chamber?.legislature&&Number.isInteger(chamber.legislatureSeats)){
      if((scope&&!existing?.government?.legislature||own(p.government,"legislature"))&&p.government?.legislature!==chamber.legislature)errors.push("Legislature scope must preserve the established body");
      if((scope&&!Number.isInteger(existing?.government?.legislatureSeats)||own(p.government,"legislatureSeats"))&&p.government?.legislatureSeats!==chamber.legislatureSeats)errors.push("Legislature capacity must preserve the established body");
    }
  }
  return errors.slice(0,16);
};
