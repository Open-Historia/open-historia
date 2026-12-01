/*! Adapt the shared Political World editor to detached review operations.
 * Diff only explicitly changed editor fields; never normalize or publish a
 * provisional actor through the scenario editor's canonical save function.
 */
import { politicalActorToEditorState } from "./countryEditorPolitical.js";
import { samePoliticalAuthoringValue as same } from "../../runtime/politicalAuthoringReview.js";
import { politicalDomainContract } from "../AI/politicalWorldV3/politicalDomainContract.js";
import { authorReviewFields, authorFieldProtected, authorReviewEntityId, evaluateAuthorReview } from "../AI/politicalWorldV3/authorReviewDraft.js";
const list=v=>Array.isArray(v)?v:[];
const own=(o,k)=>Object.hasOwn(o||{},k);
const text=v=>String(v??"").trim()||null;
const num=v=>String(v??"").trim()===""?null:Number(v);
const lines=v=>String(v??"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
const identity=v=>v??null;
const gov={governmentForm:["form",text],governmentIdeology:["ideology",text],governmentStatus:["status",text],coalitionName:["coalitionName",text],legislature:["legislature",text],legislatureSeats:["legislatureSeats",num],legislatureVacancies:["legislatureVacancies",num],legislatureIndependentSeats:["legislatureIndependentSeats",num],headOfState:["headOfState",text],headOfGovernment:["headOfGovernment",text],approval:["approval",num],politicalStability:["stability",num],nextElectionSchedule:["nextElection",identity],_reviewRulingIds:["rulingPartyIds",identity],_reviewCoalitionIds:["coalitionPartyIds",identity]};
const system={politicalSystemType:["type",text],politicalRepresentation:["representation",text],regimeCharacter:["regimeCharacter",text],politicalSystemLabel:["label",text],politicalSystemNotes:["notes",text]};
const actor={politicalLeader:["leader",text],goalsText:["goals",lines],fearsText:["fears",lines],ambitionsText:["ambitions",lines],domesticPressuresText:["domesticPressures",lines]};
const common={name:["name",text],shortName:["shortName",text],leader:["leader",text],ideology:["ideology",text],publicDescription:["publicDescription",text],publicPrioritiesText:["publicPriorities",lines],publicForeignPolicyText:["publicForeignPolicy",lines],_reviewAliases:["aliases",lines],_reviewGoals:["goals",lines],_reviewInternalStrategy:["internalStrategy",text],_reviewInternalPressure:["internalPressure",text],_reviewPrivateGoal:["privateGoal",text],influencePercent:["influence",num]};
const party={...common,role:["role",text],seats:["seats",num],supportPercent:["support",num],nameNative:["nameNative",text],shortNameNative:["shortNameNative",text],founded:["founded",text],color:["color",text],ideologyFamily:["ideologyFamily",text],politicalPosition:["politicalPosition",text]};
const bloc={...common,kind:["kind",text],status:["status",text]};
const groups={government:gov,politicalSystem:system,actor};
const rowFields=k=>k==="parties"?party:bloc;
const empty= v=>v===null||v===undefined||v===""||Array.isArray(v)&&!v.length;
const check=(v,m)=>{if(!v)throw Error(m);};
function locked(source,collection,id,map){
 return Object.entries(map).filter(([, [field]])=>authorFieldProtected(source,collection,id,field)).map(([key])=>key);
}
export function detachedPoliticalEditorState(source,raw){
 const draft=politicalActorToEditorState(raw);
 draft._reviewLocked=Object.entries(groups).flatMap(([k,map])=>locked(source,k,null,map));
 draft._reviewLocked.push("nextElection","nextElectionKind");
 draft._reviewRulingIds=list(raw.government?.rulingPartyIds);
 draft._reviewCoalitionIds=list(raw.government?.coalitionPartyIds);
 draft._reviewPending=structuredClone(source.draft.pendingRefs);
 draft._reviewTraitLocks=Object.keys(authorReviewFields.traits).filter(k=>authorFieldProtected(source,"traits",null,k));
 const domain=politicalDomainContract(raw,source.input.baseline);
 for(const collection of ["parties","powerBlocs"])for(const row of draft[collection]){
   const original=list(raw[collection]).find(e=>e.id===row._sourceId);
   row._reviewLocked=[...locked(source,collection,row._sourceId,rowFields(collection)),"id","influenceLabel"];
   for(const [key,field] of [["seats","seats"],["supportPercent","support"],["influencePercent","influence"]])if(!domain.metricAllowed(collection,field))row._reviewLocked.push(key);
   row._reviewAliases=list(original.aliases).join("\n");
   row._reviewGoals=list(original.goals).join("\n");
   row._reviewInternalStrategy=original.internalStrategy??"";
   row._reviewInternalPressure=original.internalPressure??"";
   row._reviewPrivateGoal=original.privateGoal??"";
   // Never display fallback goals as already generated public priorities.
   row.publicPrioritiesText=list(original.publicPriorities).join("\n");
   row.priorityField="publicPriorities";
   row._reviewIssues=structuredClone(original.politicalResponse?.issues||{});
   row._reviewIssueLocks=structuredClone(list(source.input.baseline?.[collection]).find(e=>e.id===row._sourceId)?.politicalResponse?.issues||{});
   row._reviewCanRemove=source.input.mode!=="enrich"&&!list(source.input.baseline?.[collection]).some(e=>e.id===row._sourceId);
 }
 draft._reviewCanAdd=source.input.mode!=="enrich";
 return draft;
}
function jsonRecord(value,label){
 const parsed=JSON.parse(value||"{}");
 check(parsed&&typeof parsed==="object"&&!Array.isArray(parsed),label+" must be an object");
 return parsed;
}
function metricDiff(old,next,fields,collection,id,ops,issue){
 for(const field of new Set([...Object.keys(old||{}),...Object.keys(next||{})])){
   if(same(old?.[field],next?.[field]))continue;
   check(fields.includes(field),"Unsupported detached "+collection+" field: "+field);
   ops.push({op:issue?"issue":"set",collection,id,field,value:next?.[field]??null,...(issue?{issue}:{})});
 }
}
export function detachedPoliticalEditorChanges(source,prior,editor){
 const initial=evaluateAuthorReview(source,prior,{preview:true});
 const old=detachedPoliticalEditorState(source,initial.raw),ops=structuredClone(prior);
 const set=(collection,id,field,value)=>ops.push({op:"set",collection,id,field,value});
 for(const [collection,map] of Object.entries(groups))for(const [key,[field,convert]] of Object.entries(map)){
   if(!key.startsWith("_review")&&!same(old[key],editor[key]))set(collection,null,field,convert(editor[key]));
 }
 const extensionTraits=v=>Object.fromEntries(Object.entries(jsonRecord(v,"Traits")).filter(([k])=>!own(authorReviewFields.traits,k)));
 check(same(extensionTraits(old.traitsJson),extensionTraits(editor.traitsJson)),"Unsupported detached extension trait edit");
 for(const k of Object.keys(authorReviewFields.traits))if(!same(old.traitValues[k],editor.traitValues[k]))set("traits",null,k,num(editor.traitValues[k]));
 if(!same(old.perceptionsJson,editor.perceptionsJson)){
   const a=jsonRecord(old.perceptionsJson,"Perceptions"),b=jsonRecord(editor.perceptionsJson,"Perceptions");
   for(const id of new Set([...Object.keys(a),...Object.keys(b)]))metricDiff(a[id],b[id],Object.keys(authorReviewFields.perceptions),"perceptions",id,ops);
 }
 for(const collection of ["parties","powerBlocs"]){
   const rows=list(editor[collection]),byId=new Map(list(old[collection]).map(r=>[r._sourceId,r]));
   const mappedIds=new Map();
   for(const r of rows){
     let id=r._sourceId,previous=byId.get(id);
     if(!previous){
       check(!id,"Unknown stable entity ID");
       id=authorReviewEntityId(collection,r.name);
       ops.push({op:"add",collection,id,name:r.name});
     }else check(r.id===previous.id,"Stable entity IDs cannot be edited in detached review");
     check(![...mappedIds.values()].includes(id),"Duplicate political entity ID");
     mappedIds.set(r.id,id);
     for(const [key,[field,convert]] of Object.entries(rowFields(collection))){
       if(!previous&&key==="name")continue;
       if(previous?same(previous[key],r[key]):empty(convert(r[key])))continue;
       set(collection,id,field,convert(r[key]));
     }
     const before=previous?._reviewIssues||{},after=r._reviewIssues||{};
     for(const issue of new Set([...Object.keys(before),...Object.keys(after)]))metricDiff(before[issue],after[issue],["position","sensitivity","strainResponse"],collection,id,ops,issue);
   }
   for(const [id] of byId)if(![...mappedIds.values()].includes(id))ops.push({op:"remove",collection,id});
   if(collection==="parties"){
     // Map only explicitly edited governing lists; never silently clear a
     // pending named reference because a role/roster field changed.
     for(const [key,field] of [["_reviewRulingIds","rulingPartyIds"],["_reviewCoalitionIds","coalitionPartyIds"]]){
       if(!same(old[key],editor[key])||editor[key+"Confirmed"]){
         set("government",null,field,list(editor[key]).map(id=>mappedIds.get(id)||id));
       }
     }
   }
 }
 // Keep unsupported manual fields read-only rather than silently dropping edits.
 for(const k of ["nextElection","nextElectionKind"])if(!same(old[k],editor[k])&&same(editor.nextElectionSchedule,old.nextElectionSchedule))
   check(!editor[k],"Use a structured election schedule in detached review");
 return ops;
}
