/*! Experimental bounded political authoring. Generated proposals remain detached. */
import { POLITICAL_SYSTEM_TYPES, POLITICAL_REPRESENTATIONS as R, POLITICAL_REGIME_CHARACTERS, POLITICAL_LEADER_OFFICES } from "../../../runtime/politicalActors.js";
import { PARTY_ROLES } from "../../../runtime/politics.js";
import { ELECTION_KINDS } from "../../../runtime/electionSchedule.js";
import { createDraft, applyFacts, inspect, factFingerprint, historicalClassificationError } from "./factCompiler.js";
import { POLITICAL_PRESSURE_AXES } from "../../../runtime/politicalIssueRegistry.js";
import { POLITICAL_TRAIT_KEYS } from "../../../runtime/politicalTraitRegistry.js";
import { POLITICAL_PERCEPTION_FIELDS } from "./politicalDomainContract.js";
import { parseUnambiguousContainer, parseEncodedFactContainer } from "./factTransportJson.js";

export const MINIMAL_AUTHORING_PROTOTYPE="minimal-authoring-v1";
const own=(o,k)=>Object.hasOwn(o||{},k);
const record=o=>o!==null&&typeof o==="object"&&!Array.isArray(o);
const clone=structuredClone;
const str={type:"string"};
const en=values=>({...str,enum:[...values]});
const num={type:"number",minimum:0,maximum:100};
const seats={type:"integer",minimum:0,maximum:10000000};
const obj=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
const arr=items=>({type:"array",items,maxItems:128});
const office=obj({name:str,title:str},["name"]);
const project=(o,keys)=>Object.fromEntries(keys.filter(k=>own(o,k)).map(k=>[k,o[k]]));
const check=(ok,message)=>{if(!ok)throw Error(message);};
const allowedPolicy=p=>["historical-authoring","simulation"].includes(p);
const isParty=rep=>rep===R.ELECTORAL||rep===R.PARTY_STATE;
const isFaction=rep=>!isParty(rep)&&rep!==R.NONE;
function assertInput(input,representation){
  check(input?.key&&input.date&&input.sourceHash&&record(input.scope)&&!input.acquisitionOnly&&allowedPolicy(input.evidencePolicy),"Explicit detached simulation authoring input required");
  check(Object.values(R).includes(representation),"Select the political representation before generating");
  const existing=input.baseline?.politicalSystem?.representation;
  check(!existing||existing===representation,"Selected representation conflicts with established political system");
}
export function explicitSourceClassification(source){
  if(!record(source)||!POLITICAL_SYSTEM_TYPES.includes(source.type)||!Object.values(R).includes(source.representation)||!POLITICAL_REGIME_CHARACTERS.includes(source.regimeCharacter))return null;
  return project(source,["type","representation","regimeCharacter"]);
}
function sourceClassification(input,representation){
  const source=explicitSourceClassification(input.authoringClassification);
  if(!source)return null;
  check(source.representation===representation,"Selected representation conflicts with authored classification.");
  const error=historicalClassificationError(input,createDraft(input),{system:source.type,representation,regime:source.regimeCharacter},{});
  check(!error,"Authored classification is inconsistent: "+error);
  return source;
}
export function minimalAuthoringSchema(input,representation){
  assertInput(input,representation);
  const electoral=representation===R.ELECTORAL;
  const partyFields={
    name:{...str,description:"One distinct political party, not a coalition or combined total."},
    abbreviation:str,
    ...(electoral?{seats:{...seats,description:"Seats held in the national lower house."},support:{...num,description:"Estimated national electoral support percentage."}}:{influence:{...num,description:"Estimated party political influence percentage."}}),
    role:{...en(PARTY_ROLES),description:"National role. Coalition means formal government membership; outside support is not coalition membership."},
    description:{...str,description:"Political identity, ideology, priorities and support base."},
    combined:{type:"boolean",description:"Only true for a summary of multiple entities; leave such summaries in unlisted instead."}
  };
  const partyRequired=["name","abbreviation",electoral?"support":"influence","role","description"];
  if(electoral&&input.scope.legislatureSeats)partyRequired.push("seats");
  const groups=arr(obj({name:str,influence:{...num,description:"Independent political influence on a 0-100 scale, not a vote share."},role:str,description:{...str,description:"Political identity, interests, priorities and sources of power."},combined:{type:"boolean",description:"Only true for a combined summary, not an individual political force."}},["name","influence","role","description"]));
  const government=obj({
    form:str,headOfState:office,headOfGovernment:office,
    decisionMaker:obj({...office.properties,office:en(POLITICAL_LEADER_OFFICES)},["name","office"]),
    overview:str,
    ...(electoral&&!input.scope.legislatureSeats?{legislature:str,capacity:{...seats,minimum:1}}:{}),
    ...(electoral?{nextElection:obj({kind:en(ELECTION_KINDS),date:{...str,description:"Expected date or year (YYYY, YYYY-MM, YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD). Omit if unknown."}},["kind","date"])}:{})
  },[]);
  return obj({system:en(POLITICAL_SYSTEM_TYPES),regime:en(POLITICAL_REGIME_CHARACTERS),government,
    ...(isParty(representation)?{parties:arr(obj(partyFields,partyRequired))}:{}),
    ...(isFaction(representation)||representation===R.PARTY_STATE?{groups}:{}),
    ...(electoral?{vacancies:seats,independentSeats:seats}:{}),
    unlisted:{...str,description:"Optional notes about unlisted or uncertain actors and remaining seats, not another political entity."},
    uncertainties:arr(str)
  },["system","regime","government",...(isParty(representation)?["parties"]:isFaction(representation)?["groups"]:[])]);
}

function requestedAuthoringSchema(input,representation,source){
  const schema=minimalAuthoringSchema(input,representation);
  if(source){delete schema.properties.system;delete schema.properties.regime;schema.required=schema.required.filter(k=>!["system","regime"].includes(k));}
  return schema;
}

// The shared gameplay context truncates authored history. Use the existing
// structured Round-Zero source here, without editing its authority or guessing
// which authored facts matter. Historical recollection is only a draft prior.
export function buildMinimalAuthoringRequest({input,roundZeroContext,representation}){
  assertInput(input,representation);
  check(record(roundZeroContext)&&roundZeroContext.scenarioDate===input.date,"Matching Round-Zero context required");
  const c=roundZeroContext, electoral=representation===R.ELECTORAL;
  const task=electoral?"Identify significant political parties, including regional and smaller parliamentary parties, their estimated national electoral support, parliamentary seats where applicable, and relationship to the government."
    :representation===R.PARTY_STATE?"Identify significant political parties and their estimated influence, plus meaningful independent political forces where applicable."
    :isFaction(representation)?"Identify significant political forces, including meaningful informal factions, elite networks and organized interests. Describe their influence and relationship to the government. Do not invent electoral parties or parliamentary competition."
    :"Describe the governing arrangement without inventing political parties or factions.";
  const prior=input.evidencePolicy==="historical-authoring"
    ?"Use historical knowledge through the starting date and reasonable estimates where exact historical figures are uncertain."
    :"Use plausible simulation estimates compatible with the scenario. Do not import real-world events after a stated divergence as established history.";
  const source=sourceClassification(input,representation);
  const schema=requestedAuthoringSchema(input,representation,source);
  const context=authoringContext(input,c);
  return {system:"",
    user:["Create a politically rich and plausible starting political landscape for "+input.key+" on "+input.date+" for a geopolitical strategy simulation.",
      task,prior,
      "This is an editable proposal for a scenario creator, not an authoritative historical record. Explicit scenario facts take precedence. Prioritize political diversity, plausibility and gameplay usefulness.",
      source?"Established scenario classification (do not regenerate): "+JSON.stringify({...source,...project(input.evaluationActor?.politicalSystem,["label","notes"])}):"Return system and regime at the root, separately from government offices.",
      "Describe each distinct actor separately. Do not count coalitions or combined groups as another party. Leave unknown or unrepresented seats unassigned rather than inventing filler. Known seat allocations must not exceed the chamber capacity.",
      context.text].filter(Boolean).join("\n\n"),contextScope:context.scope,
    tool:{name:"submit_political_landscape",description:"Describe the country's political landscape.",schema}};
}
// Explicit, narrowly recognized domain headings scope future simulation rules.
// Keep unknown, general, political and diplomacy sections verbatim; history
// and pregame events are never filtered. This projection never edits canon.
const otherDomains=new Set(["military/war rules","national stats sheet rules","rostra rules"]);
export function scopePoliticalAuthoringRules(rules){
  const kept=[],omitted=[];
  let section=null;
  for(const line of String(rules||"").split("\n")){
    const match=line.match(/^\s*---\s*(.*?)\s*---\s*$/);
    if(match){const name=match[1].trim().toLowerCase();section=otherDomains.has(name)?{heading:match[1].trim(),characters:0}:null;if(section)omitted.push(section);}
    if(section)section.characters+=line.length+1;
    else kept.push(line);
  }
  return {text:kept.join("\n").trim(),omitted};
}
function authoringContext(input,c){
  check(record(c)&&c.scenarioDate===input.date,"Matching Round-Zero context required");
  const rules=scopePoliticalAuthoringRules(c.simulationRules);
  return {scope:{omittedRuleSections:rules.omitted},text:[
    c.scenario?.name&&"Scenario: "+c.scenario.name,
    c.scenario?.description&&"Scenario description: "+c.scenario.description,
    c.scenario?.premise&&"Scenario premise: "+c.scenario.premise,
    c.universe?.type&&"Universe: "+c.universe.type,
    c.divergence?.date&&"Divergence date: "+c.divergence.date,
    c.worldBeforeRoundOne&&"Authoritative world before round one:\n"+c.worldBeforeRoundOne,
    c.pregameHistory?.length&&"Established pregame history:\n"+c.pregameHistory.map(e=>[e.date,e.title,e.description].filter(Boolean).join(" - ")).join("\n"),
    rules.text&&"Scenario rules relevant to political authoring:\n"+rules.text,
    input.localContext&&"Local scenario context: "+JSON.stringify(input.localContext),
    Object.keys(input.scope).length&&"Known legislature: "+input.scope.legislature+", capacity "+input.scope.legislatureSeats+" seats.",
    input.baseline&&"Established political details (preserve these): "+JSON.stringify(input.baseline)
  ].filter(Boolean).join("\n\n")};
}

// Decode only complete JSON values accidentally quoted at the proposal boundary.
// A misplaced sibling is accepted only from the explicit metadata allowlist,
// with no collision (even identical) with existing root fields. No text repair,
// inferred fields, arbitrary key promotion or changes to canonical validation.
const skipSpace=(s,i)=>{while(i<s.length&&/[ \t\r\n]/.test(s[i]))i++;return i;};
function jsonValueEnd(s,start){
  const first=s[start];
  if(first==="\""||first==="["||first==="{"){
    const stack=[];
    let quoted=false,escaped=false;
    for(let i=start;i<s.length;i++){
      const c=s[i];
      if(quoted){
        if(escaped){escaped=false;continue;}
        if(c==="\\"){escaped=true;continue;}
        if(c==="\""){quoted=false;if(!stack.length)return i+1;}
        continue;
      }
      if(c==="\""){quoted=true;continue;}
      if(c==="["||c==="{"){stack.push(c==="["?"]":"}");if(stack.length>64)throw Error("JSON nesting limit");}
      else if(c==="]"||c==="}"){if(stack.pop()!==c)throw Error("Unbalanced JSON");if(!stack.length)return i+1;}
    }
    throw Error("Incomplete JSON value");
  }
  let end=start;
  while(end<s.length&&!/[,\]} \t\r\n]/.test(s[end]))end++;
  if(end===start)throw Error("Missing JSON value");
  return end;
}
const movedMetadata=new Set(["system","regime","uncertainties","unlisted"]);
export function decodeMinimalProposalWire(wire,schema,{allowMisplacedMetadata=false}={}){
  const value=clone(wire),notes=[];
  if(!record(value)||JSON.stringify(value).length>512000)return {wire:value,notes};
  for(const [field,shape] of Object.entries(schema.properties)){
    if(shape.type!=="array"||typeof value[field]!=="string")continue;
    const source=value[field],start=skipSpace(source,0);
    if(source[start]!=="[")continue;
    try{
      const end=jsonValueEnd(source,start),rows=parseUnambiguousContainer(source.slice(start,end));
      if(!Array.isArray(rows)||rows.length>(shape.maxItems??128))throw Error("Array limit");
      let i=skipSpace(source,end);
      const moved=Object.create(null);
      let suffix="";
      if(i<source.length){
        // Same complete-container decoder as the native fact route. Accept
        // only its strictly parsed single surplus terminal delimiter case.
        try{const parsed=parseEncodedFactContainer(source.trim(),"array");if(parsed.suffix&&Array.isArray(parsed.parsed)){suffix=parsed.suffix;i=source.length;}}catch{/* explicit sibling grammar below */}
      }
      while(i<source.length){
        if(!allowMisplacedMetadata||source[i]!==",")throw Error("Unexpected trailing content");
        i=skipSpace(source,i+1);
        if(source[i]!=="\"")throw Error("Expected quoted sibling key");
        const keyEnd=jsonValueEnd(source,i),key=JSON.parse(source.slice(i,keyEnd));
        if(!movedMetadata.has(key)||!own(schema.properties,key)||own(value,key)||own(moved,key))throw Error("Unexpected or conflicting sibling");
        i=skipSpace(source,keyEnd);
        if(source[i]!==":")throw Error("Expected sibling value");
        i=skipSpace(source,i+1);
        const valueEnd=jsonValueEnd(source,i),v=parseUnambiguousContainer(source.slice(i,valueEnd)),shape=schema.properties[key];
        if(shape.type==="string"&&(typeof v!=="string"||shape.enum&&!shape.enum.includes(v)))throw Error("Invalid sibling value");
        if(shape.type==="array"&&(!Array.isArray(v)||v.length>(shape.maxItems??128)||v.some(x=>typeof x!=="string")))throw Error("Invalid sibling array");
        moved[key]=v;i=skipSpace(source,valueEnd);
      }
      value[field]=rows;
      Object.assign(value,moved);
      notes.push({path:field,reason:"Decoded quoted JSON array",rows:rows.length,movedFields:Object.keys(moved),...(suffix?{suffix}:{})});
    }catch{/* Leave the entire ambiguous field untouched for native rejection. */}
  }
  // Decode nested requested containers as well, never prose or unrequested
  // keys. The raw payload is retained separately and all values are validated.
  const visit=(v,s,path,depth=0)=>{
    if(!s||depth>12)return v;
    if(typeof v==="string"&&["array","object"].includes(s.type)&&v.length<=262144){
      try{
        const {parsed,suffix}=parseEncodedFactContainer(v.trim(),s.type);
        if(s.type==="array"?Array.isArray(parsed)&&parsed.length<=(s.maxItems??128):record(parsed)){
          notes.push({path,reason:"Decoded quoted JSON "+s.type,...(suffix?{suffix}:{})});v=parsed;
        }
      }catch{/* malformed input stays malformed */}
    }
    if(record(v)&&s.type==="object")return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,visit(x,own(s.properties,k)?s.properties[k]:null,path?path+"."+k:k,depth+1)]));
    if(Array.isArray(v)&&s.type==="array"&&v.length<=(s.maxItems??128))return v.map((x,i)=>visit(x,s.items,path+"["+i+"]",depth+1));
    return v;
  };
  // Root arrays already handled above; never retry a rejected parent envelope.
  for(const [field,shape] of Object.entries(schema.properties))if(own(value,field)&&!(shape.type==="array"&&typeof value[field]==="string"))value[field]=visit(value[field],shape,field);
  return {wire:value,notes};
}

export function compileMinimalAuthoringProposal({input,representation,wire}){
  assertInput(input,representation);
  const draft=createDraft(input);
  draft.phase="enrichment";
  draft.calls=1;
  draft.authoringPrototype=MINIMAL_AUTHORING_PROTOTYPE;
  draft.authoringAttempted=[];
  draft.authorReviewPending=true;
  const notes=[];
  const reject=(path,error)=>draft.rejected.push({call:1,section:"proposal",path,error,accepted:false,progress:false});
  const schema=minimalAuthoringSchema(input,representation);
  // Project only the advertised fields. Retain the source separately for
  // review. No automatic transfers, invented parties or normalized totals.
  check(record(wire),"Expected a structured political landscape");
  check(JSON.stringify(wire).length<=512000,"Political proposal exceeds the detached evidence limit");
  const originalWire=clone(wire);
  const decoded=decodeMinimalProposalWire(wire,schema,{allowMisplacedMetadata:true});
  wire=decoded.wire;
  notes.push(...decoded.notes);
  for(const key of Object.keys(wire))if(!own(schema.properties,key))reject(key,"Unexpected or inapplicable proposal field");
  const g=wire.government;
  check(record(g),"Expected a structured political government");
  const authored=sourceClassification(input,representation);
  const classification=proposedClassification(wire);
  const government={...project(g,["form","headOfState","headOfGovernment","decisionMaker"]),...Object.fromEntries(Object.entries(classification).filter(([,v])=>v!==undefined)),representation};
  if(authored){
    for(const [field,key] of [["system","type"],["regime","regimeCharacter"]]){
      const values=[wire[field],g[field],g.government?.[field]].filter(v=>v!==undefined);
      if(values.some(v=>v!==authored[key]))reject(field,"Model classification conflicts with authored scenario classification");
      government[field]=authored[key];
    }
  }else for(const field of ["system","regime"])if(classification[field]===undefined)reject(field,"Missing or conflicting explicit classification");
  for(const key of Object.keys(g))if(!own(schema.properties.government.properties,key)&&!["system","regime"].includes(key)&&!(representation===R.ELECTORAL&&["legislature","capacity"].includes(key)))reject("government."+key,"Unexpected or inapplicable government field");
  if(own(g,"overview"))government.systemNotes=g.overview;
  if(representation===R.ELECTORAL){
    Object.assign(government,project(g,["legislature","capacity"]));
    if(own(g,"nextElection"))government.election=record(g.nextElection)?{...project(g.nextElection,["kind","date"]),status:"scheduled"}:g.nextElection;
  }
  const entities=representation===R.ELECTORAL?project(wire,["vacancies","independentSeats"]):{};
  for(const [field,collection] of [["parties","parties"],["groups","blocs"]]){
    if(!own(schema.properties,field))continue;
    if(!own(wire,field)){
      if(schema.required.includes(field))reject(field,"Missing political roster");
      continue;
    }
    const rows=wire[field];
    if(!Array.isArray(rows)||rows.length>128){reject(field,"Expected bounded political roster");continue;}
    const projected=[];
    for(const [i,row] of rows.entries()){
      const path=field+"["+i+"]";
      if(!record(row)){reject(path,"Expected political entity");continue;}
      if(row.combined===true){reject(path,"Combined entity retained in evidence, not compiled");continue;}
      if(own(row,"combined")&&row.combined!==false){reject(path+".combined","Invalid combined marker");continue;}
      const allowed=schema.properties[field].items.properties;
      for(const k of Object.keys(row))if(!own(allowed,k))reject(path+"."+k,"Unexpected or inapplicable entity field");
      const next=project(row,["name","description"]);
      if(collection==="parties"){
        if(own(row,"abbreviation"))next.shortName=row.abbreviation;
        if(own(row,"role"))next.role=row.role;
        if(representation===R.ELECTORAL&&own(row,"seats"))next.seats=row.seats;
      }else if(own(row,"role"))next.status=row.role;
      const metric=collection==="parties"&&representation===R.ELECTORAL?"support":"influence";
      if(own(row,metric)){
        const value=row[metric];
        if(typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=100){
          const rounded=Math.round(value*10)/10;
          if(rounded!==value)notes.push({path:path+"."+metric,before:value,after:rounded,reason:"Native one-decimal precision"});
          next[metric]=rounded;
        }else next[metric]=value; // native field validation owns rejection
      }
      projected.push(next);
    }
    entities[collection]=projected;
  }
  if(isParty(representation)){
    const parties=entities.parties||[];
    if(!own(input.baseline?.government,"rulingPartyIds")&&parties.some(p=>p.role==="governing"))government.ruling=parties.filter(p=>p.role==="governing").map(p=>p.name);
    if(!own(input.baseline?.government,"coalitionPartyIds"))government.coalition=parties.filter(p=>p.role==="coalition").map(p=>p.name);
  }
  const outcomes=applyFacts(input,draft,{government,entities},["government","entities"]);
  const state=inspect(input,draft);
  if(authored)check(Object.entries(authored).every(([k,v])=>draft.patch.politicalSystem?.[k]===v),"Native compiler rejected authored classification");
  // Preserve the actual proposed content, including rejected combined rows,
  // for the human author; do not mark the draft as aligned or publish it.
  draft.records=[{index:1,groups:["government","entities"],status:"answered",requestFingerprint:factFingerprint(requestedAuthoringSchema(input,representation,authored)),outcomes:outcomes.slice(-128),prototypeEvidence:{wire:originalWire,notes,...(authored?{sourceClassification:authored}:{})}}];
  draft.accepted=draft.accepted.slice(-512);
  draft.rejected=draft.rejected.slice(-128);
  return {draft,state,notes};
}

// Closed, phase-scoped completion. The native compiler is still the sole writer
// of accepted facts. The first pass remains the source of roster identity.
const texts={...arr(str),maxItems:16};
const nationalTexts={...arr(str),maxItems:24};
const issue=obj({issue:en(Object.keys(POLITICAL_PRESSURE_AXES)),position:{type:"number",minimum:-100,maximum:100},sensitivity:num,strainResponse:{type:"number",minimum:-100,maximum:100}},["issue","position","sensitivity","strainResponse"]);
const contextFields={ideology:str,priorities:texts,foreignPolicy:texts,issues:{...arr(issue),maxItems:24}};
const nationalFields={ideology:str,goals:nationalTexts,fears:nationalTexts,ambitions:nationalTexts,domesticPressures:nationalTexts,approval:num,stability:num};
const traitFields=Object.fromEntries(POLITICAL_TRAIT_KEYS.map(k=>[k,num]));
const perception=obj({target:str,...Object.fromEntries(POLITICAL_PERCEPTION_FIELDS.map(k=>[k,num]))},["target"]);
export function proposedClassification(wire){
  const g=wire?.government;
  const pick=values=>{
    const present=values.filter(v=>v!==undefined);
    return present.length&&present.every(v=>v===present[0])?present[0]:undefined;
  };
  return {system:pick([wire?.system,g?.system,g?.government?.system]),regime:pick([wire?.regime,g?.regime,g?.government?.regime])};
}
export function buildMinimalCompletionRequest({input,roundZeroContext,representation,draft,phase="all"}){
  assertInput(input,representation);
  check(draft.authoringPrototype===MINIMAL_AUTHORING_PROTOTYPE&&draft.calls>=1&&draft.calls<4&&!input.baseline,"Completion requires a fresh retained proposal");
  check(["all","structure","entities","national","structure-national","entity-repair"].includes(phase),"Unknown completion phase");
  const structure=["all","structure","structure-national"].includes(phase),contextWork=["all","entities","entity-repair"].includes(phase),nationalWork=["all","national","structure-national"].includes(phase);
  const a=draft.patch,sys=a.politicalSystem||{},g=a.government||{};
  const current=inspect(input,draft);
  if(current.actorReady&&!historicalClassificationError(input,draft,{},{}))return null;
  const source=decodeMinimalProposalWire(draft.records[0]?.prototypeEvidence?.wire,minimalAuthoringSchema(input,representation),{allowMisplacedMetadata:true}).wire;
  const properties={},required=[],plan={},targets=[],roster=[];
  const governmentFields=[];
  for(const [field,canonical,values] of [["system","type",POLITICAL_SYSTEM_TYPES],["regime","regimeCharacter",POLITICAL_REGIME_CHARACTERS]]){
    if(structure&&!own(sys,canonical)){
      properties[field]=en(values);required.push(field);governmentFields.push(field);
    }
  }
  if(structure&&(governmentFields.length||!own(sys,"representation")))governmentFields.push("representation");
  // Only writable, applicable missing government fields; the authored chamber
  // is never a revision target.
  const governmentOptions={};
  for(const [field,canonical,shape] of [
    ["form","form",str],["headOfState","headOfState",office],["headOfGovernment","headOfGovernment",office],
    ["decisionMaker","leader",obj({...office.properties,office:en(POLITICAL_LEADER_OFFICES)},["name","office"])],
    ...(representation===R.ELECTORAL?[["legislature","legislature",str],["capacity","legislatureSeats",{...seats,minimum:1}],["nextElection","nextElection",obj({kind:en(ELECTION_KINDS),date:str},["kind","date"])]]:[])
  ]){
    if(structure&&!own(field==="decisionMaker"?a:g,canonical)&&!own(input.scope,canonical)){
      governmentOptions[field]=shape;governmentFields.push(field==="nextElection"?"election":field);
    }
  }
  if(Object.keys(governmentOptions).length)properties.government=obj(governmentOptions);
  if(governmentFields.length)plan.government={fields:governmentFields};
  for(const [collection,field] of [["parties","parties"],["powerBlocs","groups"]]){
    if(collection==="parties"&&!isParty(representation)||collection==="powerBlocs"&&!(isFaction(representation)||representation===R.PARTY_STATE))continue;
    const rows=a[collection]||[],wireRows=Array.isArray(source?.[field])?source[field]:[],rowProps={name:str};
    for(const entity of rows){
      const metric=collection==="powerBlocs"||representation===R.PARTY_STATE?"influence":"support";
      const fields=[];
      if(structure&&!own(entity,metric))fields.push(metric);
      if(structure&&collection==="parties"&&representation===R.ELECTORAL&&!own(entity,"seats"))fields.push("seats");
      for(const [f,k] of [["ideology","ideology"],["priorities","publicPriorities"],["foreignPolicy","publicForeignPolicy"]]){
        if(contextWork&&!own(entity,k))fields.push(f);
      }
      if(contextWork&&!Object.values(entity.politicalResponse?.issues||{}).some(v=>typeof v?.position==="number"||typeof v?.sensitivity==="number"||typeof v?.strainResponse==="number"))fields.push("issues");
      const original=wireRows.filter(r=>r?.name===entity.name);
      const proposed=original.length===1?project(original[0],["seats","support","influence"].filter(f=>!own(entity,f))):{};
      roster.push(phase==="all"?{name:entity.name,collection,role:entity.role??entity.status,description:entity.publicDescription,accepted:project(entity,["seats","support","influence"]),proposed,missing:fields}:structure?{name:entity.name,role:entity.role??entity.status,accepted:project(entity,["seats","support","influence"]),proposed,missing:fields,...(nationalWork&&entity.ideology?{ideology:entity.ideology}:{})}:contextWork?{name:entity.name,role:entity.role??entity.status,description:entity.publicDescription,missing:fields}:{name:entity.name,role:entity.role??entity.status,...(["governing","coalition"].includes(entity.role)?{ideology:entity.ideology}: {})});
      if(!fields.length)continue;
      targets.push({collection,id:entity.id,name:entity.name,fields});
      for(const f of fields)rowProps[f]=f==="seats"?seats:f===metric?num:contextFields[f];
    }
    if(Object.keys(rowProps).length>1){
      const relevant=targets.filter(t=>t.collection===collection);
      const common=Object.keys(rowProps).filter(f=>f!=="name"&&relevant.every(t=>t.fields.includes(f)));
      properties[field]=arr(obj(rowProps,["name",...common]));
      required.push(field);
    }
  }
  // With no usable primary roster, a closed completion call cannot help.
  if(representation!==R.NONE&&!(a.parties?.length||a.powerBlocs?.length))return null;
  const accounting=[];
  if(structure&&representation===R.ELECTORAL){
    for(const [field,key] of [["vacancies","legislatureVacancies"],["independentSeats","legislatureIndependentSeats"]]){
      if(!own(g,key)&&current.chamber.status!=="accounted"){
        properties[field]=seats;accounting.push(field);
      }
    }
  }
  if(targets.length||accounting.length)plan.entities={allowNew:false,targets,accounting};
  const national=Object.keys(nationalFields).filter(k=>!own(["ideology","approval","stability"].includes(k)?g:a,k));
  if(nationalWork&&national.length){
    properties.national=obj(project(nationalFields,national),national.filter(k=>!["approval","stability"].includes(k)));
    required.push("national");plan.national={fields:national};
  }
  const behavior=[];
  if(nationalWork&&!Object.keys(a.traits||{}).length){properties.traits=obj(traitFields);required.push("traits");behavior.push("traits");}
  if(nationalWork&&!Object.keys(a.perceptions||{}).length&&input.knownPolities.some(k=>k!==input.key)){
    properties.perceptions={...arr(perception),maxItems:32};required.push("perceptions");behavior.push("perceptions");
  }
  if(behavior.length)plan.behavior={fields:behavior};
  if(!Object.keys(properties).length)return null;
  const scope={...input.scope,...project(g,["legislature","legislatureSeats","legislatureVacancies","legislatureIndependentSeats"])};
  const context=authoringContext(input,roundZeroContext);
  const issueGuide=Object.entries(POLITICAL_PRESSURE_AXES).map(([k,v])=>k+": negative "+v.negative+", positive "+v.positive).join("; ");
  if(phase!=="all"){
    const seatValues=roster.map(r=>r.accepted?.seats??r.proposed?.seats);
    const validSeat=n=>Number.isSafeInteger(n)&&n>=0&&n<=seats.maximum;
    const named=seatValues.every(validSeat)?seatValues.reduce((a,b)=>a+b,0):null;
    const independent=scope.legislatureIndependentSeats??source?.independentSeats,vacant=scope.legislatureVacancies??source?.vacancies;
    const total=named!==null&&validSeat(independent??0)&&validSeat(vacant??0)?named+(independent??0)+(vacant??0):null;
    const ledger=structure&&representation===R.ELECTORAL?{capacity:scope.legislatureSeats,proposedNamedTotal:named,acceptedIndependentSeats:scope.legislatureIndependentSeats,acceptedVacancies:scope.legislatureVacancies,proposedIndependentSeats:source?.independentSeats,proposedVacancies:source?.vacancies,knownProposedTotal:total,...(total!==null&&Number.isSafeInteger(scope.legislatureSeats)?{excess:Math.max(0,total-scope.legislatureSeats),unaccounted:Math.max(0,scope.legislatureSeats-total)}:{})}:null;
    return {phase,contextScope:context.scope,system:"",user:[
      "Complete only the "+phase+" fields for "+input.key+" on "+input.date+". Editable simulation estimates, not verified historical measurements.",
      "Keep the roster and accepted facts unchanged. Use exact names. Return every requested field for each listed missing target. Never add, rename or combine entities.",
      ...(structure?["Resolve missing classification, offices or quantitative readings only where requested. Do not invent filler parties, independents or vacancies; a truthful unaccounted remainder is preferable to false allocations."]:[]),
      ...(contextWork?["For each missing field, give a concise distinct ideology, 2-3 concrete priorities, 1-2 defensible foreign-policy observations, and 2-4 salient issue estimates. If an actor has no distinct foreign-policy platform, explain its actual limited focus or lack of a separate position; do not return an empty list or invent a position. Do not supply electoral arithmetic or national strategy."]:[]),
      ...(nationalWork?["Supply the national strategy, government ideology, leadership traits and perceptions requested by the schema. Use the actual scenario polity keys for perceptions."]:[]),
      "Accepted government: "+JSON.stringify({system:sys,government:g,leader:a.leader}),
      ...(ledger?["Native arithmetic (not historical validation): "+JSON.stringify(ledger)]:[]),
      "Roster: "+JSON.stringify(roster),
      ...(contextWork&&targets.some(t=>t.fields.includes("issues"))?["Registered issue directions: "+issueGuide]:[]),
      ...(nationalWork&&plan.behavior?.fields.includes("perceptions")?["Allowed perception targets: "+JSON.stringify(input.knownPolities.filter(k=>k!==input.key))]:[]),
      context.text
    ].join("\n\n"),tool:{name:"complete_political_landscape",description:"Fill only the requested "+phase+" fields.",schema:obj(properties,required)},plan};
  }
  return {phase,contextScope:context.scope,system:"",user:[
    "Complete the missing starting political profile for "+input.key+" on "+input.date+". This is the second and final proposal call.",
    "Use the existing roster and accepted facts exactly. Return only missing fields listed for each named actor. Do not add, rename, combine or remove parties or groups. Correct rejected numerical proposals only where a missing field is requested. Estimates are editable simulation proposals, not verified historical measurements.",
    ...(representation===R.ELECTORAL?["Account for the entire chamber using distinct named party seats and genuinely independent or vacant seats if applicable. Count existing accepted seats too. Never fabricate filler parties or vacancies to close a gap. Do not convert electoral support into seats."]:[]),
    "Give distinct ideology, concrete domestic priorities, foreign-policy outlook, and 2-4 salient issue estimates for each actor where requested. Position and strainResponse range from -100 to 100; sensitivity is 0-100. Do not invent issues outside the registered axes.",
    "For national context, describe goals, fears, ambitions and domestic pressures; estimate leadership traits and perceptions of relevant existing polities where requested. Perception target names must match actual scenario polity keys. Use 0-100 estimates, not exact factual claims.",
    "Established political system and government: "+JSON.stringify({system:sys,government:g,leader:a.leader}),
    "First-pass classification and overview (unverified proposal, not accepted facts): "+JSON.stringify({...proposedClassification(source),overview:source?.government?.overview}),
    "Legislature scope and accepted accounting: "+JSON.stringify(scope),
    "Roster and missing fields (proposed values are unaccepted first-pass estimates): "+JSON.stringify(roster),
    "Allowed perception targets: "+JSON.stringify(input.knownPolities.filter(k=>k!==input.key)),
    "Registered issue directions: "+issueGuide,
    "Preserve explicit scenario facts. "+context.text
  ].join("\n\n"),tool:{name:"complete_political_landscape",description:"Fill missing political context and estimates for the existing roster.",schema:obj(properties,required)},plan};
}
export function compileMinimalCompletion({input,draft,representation,request,wire}){
  assertInput(input,representation);
  check(record(wire)&&JSON.stringify(wire).length<=512000,"Expected bounded political completion");
  check(draft.calls>=1&&draft.calls<4&&draft.authoringPrototype===MINIMAL_AUTHORING_PROTOTYPE,"Expected retained proposal");
  const working=clone(draft);working.calls=draft.calls+1;
  const reject=(path,error)=>working.rejected.push({call:working.calls,section:"completion",path,error,accepted:false,progress:false});
  const schema=request.tool.schema,plan=request.plan;
  const originalWire=clone(wire),decoded=decodeMinimalProposalWire(wire,schema);
  wire=decoded.wire;
  for(const k of Object.keys(wire))if(!own(schema.properties,k))reject(k,"Unexpected or already established completion field");
  const reply={};
  if(plan.government){
    const g=record(wire.government)?wire.government:{};
    const classification=proposedClassification(wire);
    const government=project(g,["form","headOfState","headOfGovernment","decisionMaker","legislature","capacity"]);
    if(own(g,"nextElection"))government.election=record(g.nextElection)?{...project(g.nextElection,["kind","date"]),status:"scheduled"}:g.nextElection;
    for(const field of ["system","regime"])if(own(schema.properties,field)&&classification[field]!==undefined)government[field]=classification[field];
    if(plan.government.fields.includes("representation"))government.representation=representation;
    reply.government=government;
  }
  if(plan.entities){
    const entities=project(wire,plan.entities.accounting);
    for(const [field,k,collection] of [["parties","parties","parties"],["groups","blocs","powerBlocs"]]){
      if(!own(schema.properties,field)||!own(wire,field))continue;
      const rows=wire[field];
      if(!Array.isArray(rows)||rows.length>128){reject(field,"Expected bounded completion rows");continue;}
      entities[k]=[];
      for(const [i,row] of rows.entries()){
        const path=field+"["+i+"]";
        const matches=plan.entities.targets.filter(t=>t.collection===collection&&t.name===row?.name);
        if(!record(row)||matches.length!==1||rows.filter(r=>r?.name===row.name).length!==1){reject(path,"Unknown or duplicate completion identity");continue;}
        const target=matches[0];
        for(const key of Object.keys(row))if(key!=="name"&&!target.fields.includes(key))reject(path+"."+key,"Unrequested or already established field");
        const next={name:target.id,...project(row,target.fields)};
        for(const metric of ["support","influence"])if(typeof next[metric]==="number"&&Number.isFinite(next[metric])&&next[metric]>=0&&next[metric]<=100)next[metric]=Math.round(next[metric]*10)/10;
        entities[k].push(next);
      }
    }
    reply.entities=entities;
  }
  if(plan.national&&own(wire,"national"))reply.national=wire.national;
  if(plan.behavior)reply.behavior=project(wire,plan.behavior.fields);
  const outcomes=applyFacts(input,working,reply,Object.keys(reply),plan);
  const state=inspect(input,working);
  working.records.push({index:working.calls,groups:Object.keys(reply),status:"answered",requestFingerprint:factFingerprint(schema),outcomes:outcomes.slice(-128),completionEvidence:{wire:originalWire,request:clone(request),notes:decoded.notes}});
  working.accepted=working.accepted.slice(-512);working.rejected=working.rejected.slice(-128);
  return {draft:working,state};
}
