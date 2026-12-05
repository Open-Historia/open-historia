/*! PW G9: deterministic actor work units derived from native completeness. */
import { POLITICAL_GENERATION_NEEDS as N, assessPoliticalGenerationNeeds, politicalPublicContextTargets, politicalResponseProfileTargets, politicalGoverningContextTargets } from "../../../runtime/politicalWorldGeneration.js";
import { STAGED_ACTOR_CONTRACT, ACTOR_STAGE_NAMES } from "./stagedActorContract.js";
const group = {
 foundations:[N.POLITICAL_SYSTEM,N.GOVERNING_STRUCTURE,N.REPRESENTATION_ENTITIES,N.QUANTITATIVE_LANDSCAPE],
 substance:[N.GOVERNING_ENTITY_CONTEXT,N.ENTITY_PUBLIC_CONTEXT,N.STRATEGIC_CONTEXT,N.DOMESTIC_CONTEXT],
 behavior:[N.LEADERSHIP_TRAITS,N.RESPONSE_PROFILES,N.PERCEPTIONS],
};
const options = checkpoint => ({behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:checkpoint?.allowEntityExpansion===true});
const present = v => typeof v==="string"?!!v.trim():Array.isArray(v)?v.some(present):!!v&&typeof v==="object"&&Object.keys(v).length>0;
const unique = xs => [...new Set(xs)];
const array = v => Array.isArray(v)?v:[];
export const stagedActorEnabled = checkpoint => checkpoint?.actorGenerationContract===STAGED_ACTOR_CONTRACT;
export const actorStageAttemptKey = (polity,stage,unit) => "political-actor-stage:"+encodeURIComponent(polity)+":"+stage+":"+encodeURIComponent(unit);
export const actorStageAttemptCount = (checkpoint,polity,stage,unit) => Math.max(0,Math.trunc(Number(checkpoint?.attempts?.[actorStageAttemptKey(polity,stage,unit)])||0));
export const ACTOR_STAGE_ATTEMPTS = 2;

const actorUnits = (actor,depth,needs,stage) => {
 const units=[];
 const needSet=new Set(needs);
 if(stage==="foundations")return needs.length?[{id:"actor",needs,obligations:needs}]:[];
 const rootNeeds=needs.filter(n=>![N.GOVERNING_ENTITY_CONTEXT,N.ENTITY_PUBLIC_CONTEXT,N.RESPONSE_PROFILES].includes(n));
 if(rootNeeds.length){
  const obligations=[];
  for(const n of rootNeeds){
   if(n===N.STRATEGIC_CONTEXT){
    if(!present(actor?.government?.ideology))obligations.push("government.ideology");
    for(const k of ["goals","fears","ambitions"])if(!present(actor?.[k]))obligations.push(k);
   }else obligations.push(n);
  }
  units.push({id:"actor",needs:rootNeeds,obligations:obligations.length?obligations:rootNeeds});
 }
 const byId=new Map();
 const add=(target,n)=>{
  const id=JSON.stringify([target.collection,target.id]);
  const previous=byId.get(id)||{id,collection:target.collection,entityId:target.id,fields:[],needs:[],obligations:[]};
  previous.fields=unique([...previous.fields,...target.fields]);
  previous.needs=unique([...previous.needs,n]);
  previous.obligations=unique([...previous.obligations,...target.fields]);
  byId.set(id,previous);
 };
 if(stage==="substance"){
  if(needSet.has(N.ENTITY_PUBLIC_CONTEXT))for(const t of politicalPublicContextTargets(actor,depth))add(t,N.ENTITY_PUBLIC_CONTEXT);
  if(needSet.has(N.GOVERNING_ENTITY_CONTEXT))for(const t of politicalGoverningContextTargets(actor))add(t,N.GOVERNING_ENTITY_CONTEXT);
 }else if(needSet.has(N.RESPONSE_PROFILES)){
  for(const t of politicalResponseProfileTargets(actor,{requireIssueCoverage:true}))add({...t,fields:["politicalResponse"]},N.RESPONSE_PROFILES);
 }
 units.push(...byId.values());
 // The native gate is still authoritative. A disagreement in target derivation
 // must remain unresolved, not fall through as completed or cause a no-op loop.
 const unrepresented=needs.filter(n=>!units.some(u=>u.needs.includes(n)));
 if(unrepresented.length)units.push({id:"unresolved-native-need",needs:unrepresented,obligations:unrepresented});
 return units;
};
export const stagedActorState = ({actor,depth,checkpoint,needs=null}) => {
 const missing=needs||assessPoliticalGenerationNeeds(actor,depth,options(checkpoint));
 const stage=ACTOR_STAGE_NAMES.find(s=>group[s].some(n=>missing.includes(n)));
 if(!stage)return {stage:"coverage",units:[],needs:[]};
 const stageNeeds=missing.filter(n=>group[stage].includes(n));
 return {stage,needs:stageNeeds,units:actorUnits(actor,depth,stageNeeds,stage)};
};
const workFor = (polity,item,checkpoint) => {
 const actor=checkpoint?.stagedWorld?.politicalActors?.byPolity?.[polity];
 const state=item?stagedActorState({actor,depth:item.depth,checkpoint,needs:item.needs}):{stage:"coverage",units:[],needs:[]};
 const open=state.units.filter(u=>actorStageAttemptCount(checkpoint,polity,state.stage,u.id)<ACTOR_STAGE_ATTEMPTS);
 const deferred=state.units.filter(u=>!open.includes(u));
 const firstAttempt=open.length?Math.min(...open.map(u=>actorStageAttemptCount(checkpoint,polity,state.stage,u.id))):0;
 const same=open.filter(u=>actorStageAttemptCount(checkpoint,polity,state.stage,u.id)===firstAttempt);
 const units=[...same.filter(u=>!u.collection),...same.filter(u=>u.collection).slice(0,firstAttempt?1:4)];
 const needs=unique(units.flatMap(u=>u.needs));
 return {polity,depth:item?.depth,stage:state.stage,needs,units,deferred,allUnits:state.units,attempt:firstAttempt,
  contextChars:JSON.stringify(actor||{}).length,
  entityTargets:units.filter(u=>u.collection).map(u=>({collection:u.collection,id:u.entityId,fields:u.fields}))};
};
const numericOnly=w=>w.needs.length===1&&w.needs[0]===N.QUANTITATIVE_LANDSCAPE;
// Pack small same-stage units across polities without growing the entity
// workload. Larger actors still receive at most four entity rows per call;
// a corrective call isolates one polity and one failed entity.
const packStage = open => {
 const first=open[0];
 if(!first)return [];
 const max=first.stage==="coverage"?48:first.stage==="foundations"&&!first.attempt?(numericOnly(first)?12:2):first.attempt?1:4;
 const batch=[];
 let chars=0,entities=0;
 for(const w of open){
  if(w.stage!==first.stage||w.attempt!==first.attempt||(w.stage==="foundations"&&numericOnly(w)!==numericOnly(first)))continue;
  const size=w.contextChars+JSON.stringify(w.units).length;
  const entityCount=w.units.filter(u=>u.collection).length;
  if(batch.length&&(chars+size>48000||entities+entityCount>4))continue;
  batch.push(w);chars+=size;entities+=entityCount;
  if(batch.length>=max)break;
 }
 return batch;
};
const currentCallEstimate=(open,checkpoint)=>{
 const slices=[];
 for(const w of open){
  if(w.stage==="coverage")continue;
  if(w.stage==="foundations"){slices.push(w);continue;}
  const available=w.allUnits.filter(u=>!w.deferred.includes(u));
  for(const attempt of [0,1]){
   const same=available.filter(u=>actorStageAttemptCount(checkpoint,w.polity,w.stage,u.id)===attempt);
   const roots=same.filter(u=>!u.collection);
   const entities=same.filter(u=>u.collection);
   const size=attempt?1:4;
   if(!entities.length&&roots.length)slices.push({...w,attempt,units:roots});
   for(let i=0;i<entities.length;i+=size)slices.push({...w,attempt,units:[...(i===0?roots:[]),...entities.slice(i,i+size)]});
  }
 }
 // The estimate covers presently known units. At most one slice of a polity
 // can be packed in a call, since each proposal carries one actor patch.
 let calls=0;
 let remaining=slices;
 while(remaining.length){
  const first=remaining[0],seen=new Set();
  const candidates=remaining.filter(w=>{
   if(w.stage!==first.stage||w.attempt!==first.attempt||seen.has(w.polity))return false;
   seen.add(w.polity);return true;
  });
  const selected=new Set(packStage(candidates));
  if(!selected.size)break;
  calls++;remaining=remaining.filter(w=>!selected.has(w));
 }
 return calls;
};
export const stagedActorWorklist = (targets,checkpoint,itemsByPolity) => {
 const all=targets.map(p=>workFor(p,itemsByPolity.get(p),checkpoint));
 const open=all.filter(w=>w.stage==="coverage"||w.units.length);
 // Fresh work across the world precedes corrective retries. Foundation work
 // precedes dependent substance/behavior at equal attempt counts.
 const priority=w=>w.stage==="coverage"?-1:ACTOR_STAGE_NAMES.indexOf(w.stage);
 open.sort((a,b)=>a.attempt-b.attempt||priority(a)-priority(b)||a.polity.localeCompare(b.polity));
 const batch=packStage(open);
 // Estimate the current runnable work only. Future entity count is unknown
 // until foundations exist. The additional stage lower bound is explicit.
 const readyUnits=currentCallEstimate(open,checkpoint);
 const futureStages=open.reduce((sum,w)=>sum+(w.stage==="foundations"&&w.depth!=="minimal"?2:w.stage==="substance"?1:0),0);
 return {batch,open,all,estimatedCalls:readyUnits+futureStages,pendingCalls:readyUnits+(open.some(w=>w.stage==="coverage")?1:0),
  deferred:all.filter(w=>w.deferred.length).map(w=>({kind:"political-actor",target:w.polity,actorStage:w.stage,units:w.deferred.map(u=>u.id)}))};
};
export const stagedActorTask = (worklist) => {
 const batch=worklist.batch;
 if(!batch.length)return null;
 const stage=batch[0].stage;
 const targets=batch.map(w=>w.polity);
 return {id:"simple:actor:"+stage+":"+targets.join("|"),type:"political-actor",stage:"politics",targets,payload:{
   actorStage:stage,actorWorkByPolity:Object.fromEntries(batch.map(w=>[w.polity,{stage:w.stage,needs:w.needs,units:w.units,entityTargets:w.entityTargets,depth:w.depth,attempt:w.attempt}]))
 }};
};
export const updateStagedActorAttempts = (checkpoint,task,polity,{actor,rejected=false,completed=false}={}) => {
 const work=task.payload?.actorWorkByPolity?.[polity];
 if(!work||work.stage==="coverage")return;
 const after=stagedActorState({actor,depth:work.depth,checkpoint});
 checkpoint.attempts ||= {};
 for(const unit of array(work.units)){
  const key=actorStageAttemptKey(polity,work.stage,unit.id);
  const remaining=after.stage===work.stage?after.units.find(u=>u.id===unit.id):null;
  const before=new Set(unit.obligations);
  const regressed=ACTOR_STAGE_NAMES.includes(after.stage)&&ACTOR_STAGE_NAMES.indexOf(after.stage)<ACTOR_STAGE_NAMES.indexOf(work.stage);
  const progress=!rejected&&!regressed&&(completed||!remaining||(remaining.obligations.length<before.size&&remaining.obligations.every(o=>before.has(o))));
  if(progress)delete checkpoint.attempts[key];
  else checkpoint.attempts[key]=actorStageAttemptCount(checkpoint,polity,work.stage,unit.id)+1;
 }
};
export const failStagedActorAttempts = (checkpoint,task) => {
 for(const polity of task.targets||[])updateStagedActorAttempts(checkpoint,task,polity,{actor:checkpoint?.stagedWorld?.politicalActors?.byPolity?.[polity],rejected:true});
};
