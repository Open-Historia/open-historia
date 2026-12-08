/*! Staged military assessment; scenario data changes only on reviewed application. */
import {formDiffers} from "../../runtime/editorForm.js";
import {startingStatBaselineIssue,normalizeBaselineDefinition} from "../../runtime/scenarioStatBaselines.js";
import {POPULATION_FIGURE_MOST} from "../../runtime/populationFigure.js";
import {eraOf} from "../../runtime/unitMotion.js";
import {normalizeWarSettings} from "../../runtime/warSettings.js";
import {MILITARY_RATED_FIELDS,MILITARY_BATCH_MOST,ratedFigures,wantsRating,rateMilitaryBatch,readinessBindingEnabled} from "../AI/militaryRating.js";
import {scenarioMilitaryRoster,nextMilitaryRequest,scenarioMilitaryPopulation} from "./scenarioMilitary.js";
import {militaryEntryId} from "./designerMilitaryDraft.js";

const fields=[...MILITARY_RATED_FIELDS,"readiness"];
const fold=s=>String(s??"").trim().toLowerCase();
const own=(o,k)=>Object.hasOwn(o??{},k);
const record=v=>v&&typeof v==="object"&&!Array.isArray(v);
export const MILITARY_RUN_CEILING=100;
export const militaryGenerationInput=(details,definition)=>({
 id:details?.scenario?.id??"",
 date:details?.data?.game?.gameDate??"",
 era:eraOf(details?.data?.game?.gameDate??"",normalizeWarSettings(details?.data?.world?.warSettings)?.era??null),
 rules:details?.data?.world?.simulationRules??"",
 history:details?.data?.world?.startingTimelineText??"",
 customStats:normalizeBaselineDefinition(definition).custom,
 ...(readinessBindingEnabled(normalizeBaselineDefinition(definition))?{includeReadiness:true}:{}),
 roster:scenarioMilitaryRoster(details?.data?.world??{}),
});
export const militaryGenerationNeedsRating=(input,row)=>wantsRating(row.military,{includeReadiness:Boolean(input.includeReadiness&&!row.group)});
export const militaryGenerationTargets=(input,mode)=>input.roster.filter(row=>mode==="all"||militaryGenerationNeedsRating(input,row)||!row.population);
export const newMilitaryCheckpoint=(input,mode)=>({
 version:1,input:structuredClone(input),mode,attempted:[],proposals:{},selection:{},calls:0,lastError:""
});
export const militaryCheckpointMatches=(cp,input)=>Boolean(cp?.version===1&&!formDiffers(cp.input,input));
export const militaryPopulationEstimateValid=v=>Number.isSafeInteger(v)&&v>=1&&v<=POPULATION_FIGURE_MOST;
const rowById=(input,id)=>input.roster.find(row=>militaryEntryId(row)===id);
export function militaryProposalChanges(row,proposal,mode){
 const changes={};
 for(const field of fields){
  const next=proposal?.military?.[field];
  if(next!==undefined&&(mode==="all"||row.military?.[field]==null)&&row.military?.[field]!==next)changes[field]=next;
 }
 if(!row.population&&militaryPopulationEstimateValid(proposal?.population))changes.population=proposal.population;
 return changes;
}
export function militaryProposalComplete(row,proposal,mode,{includeReadiness=false}={}){
 const m=mode==="all"?proposal?.military:{...row.military,...proposal?.military};
 return !wantsRating(m,{includeReadiness:includeReadiness&&!row.group})&&Boolean(row.population||militaryPopulationEstimateValid(proposal?.population));
}
export function validMilitaryCheckpoint(cp,input){
 if(!input?.id||!Array.isArray(input.roster)||!militaryCheckpointMatches(cp,input)||!["missing","all"].includes(cp.mode)||typeof cp.lastError!=="string"||!Number.isSafeInteger(cp.calls)||cp.calls<0||cp.calls>MILITARY_RUN_CEILING||!Array.isArray(cp.attempted)||!record(cp.proposals)||!record(cp.selection))return false;
 const ids=new Map(militaryGenerationTargets(input,cp.mode).map(r=>[militaryEntryId(r),r]));
 if(new Set(cp.attempted).size!==cp.attempted.length||cp.attempted.some(id=>!ids.has(id)))return false;
 for(const [id,p] of Object.entries(cp.proposals)){
  if(!ids.has(id)||!record(p)||Object.keys(p).some(k=>k!=="military"&&k!=="population"))return false;
  if(own(p,"military")&&(!record(p.military)||formDiffers(ratedFigures(p.military),p.military)))return false;
  if(own(p,"population")&&(ids.get(id).population||!militaryPopulationEstimateValid(p.population)))return false;
 }
 for(const [id,keys] of Object.entries(cp.selection)){
  if(!own(cp.proposals,id)||!Array.isArray(keys)||new Set(keys).size!==keys.length)return false;
  const changes=militaryProposalChanges(ids.get(id),cp.proposals[id],cp.mode);
  if(keys.some(k=>!own(changes,k)))return false;
 }
 return true;
}
export function militaryReview(cp){
 const target=militaryGenerationTargets(cp.input,cp.mode);
 return target.map(row=>{
  const id=militaryEntryId(row),proposal=cp.proposals[id],attempted=cp.attempted.includes(id);
  const changes=militaryProposalChanges(row,proposal,cp.mode);
  return {id,row,proposal,changes,selected:cp.selection[id]??[],attempted,complete:attempted&&militaryProposalComplete(row,proposal,cp.mode,{includeReadiness:cp.input.includeReadiness})};
 });
}
// Count actual changes, not merely provider responses or complete profiles.
export function militaryReviewSummary(reviews){
 const summary={remaining:0,complete:0,incomplete:0,changed:0,unchanged:0,selected:0};
 for(const r of reviews){
  if(!r.attempted)summary.remaining++;
  else if(r.complete)summary.complete++;
  else summary.incomplete++;
  if(Object.keys(r.changes).length)summary.changed++;
  else if(r.attempted&&r.complete)summary.unchanged++;
  summary.selected+=r.selected.length;
 }
 return summary;
}
export function nextStagedMilitaryRequest(cp){
 const list=cp.input.roster.map(row=>{
  const id=militaryEntryId(row),p=cp.proposals[id],changes=militaryProposalChanges(row,p,cp.mode);
  const military={...row.military};
  for(const key of fields)if(own(changes,key))military[key]=changes[key];
  return {...row,key:id,population:row.population||p?.population||0,military:cp.mode==="all"?(p?.military??{}):military};
 });
 // Keep incomplete attempted entries out of the remaining worklist until an
 // explicit retry. The native comparative planner still establishes its scale.
 return nextMilitaryRequest(list,{tried:new Set(cp.attempted),again:cp.mode==="all",includeReadiness:Boolean(cp.input.includeReadiness)});
}
export function recordMilitaryBatch(cp,request,ratings){
 const next=structuredClone(cp),wanted=new Map(request.wanted.map(r=>[fold(r.name),r.key]));
 const accepted=new Set();
 for(const rating of ratings??[]){
  const id=wanted.get(fold(rating?.name));
  if(!id||accepted.has(id)||accepted.size>=MILITARY_BATCH_MOST)continue;
  const row=rowById(cp.input,id);if(!row)continue;
  const military=ratedFigures(rating.military),population=!row.population&&militaryPopulationEstimateValid(rating.population)?rating.population:null;
  if(!military&&!population)continue;
  accepted.add(id);
  const before=next.proposals[id]??{};
  const proposal={...before,...(military?{military:{...before.military,...military}}:{}),...(population?{population}:{})};
  next.proposals[id]=proposal;
  const changes=militaryProposalChanges(row,proposal,cp.mode),previousChanges=militaryProposalChanges(row,before,cp.mode);
  next.selection[id]=Object.keys(changes).filter(k=>own(previousChanges,k)?next.selection[id]?.includes(k):k!=="population");
 }
 const asked=request.pickFrom?[...accepted]:request.wanted.map(r=>r.key);
 next.attempted=[...new Set([...next.attempted,...asked])];
 next.lastError="";
 if(!asked.length)next.lastError="The AI did not return usable military assessments.";
 return next;
}
export function retryMilitaryIncomplete(cp){
 const incomplete=new Set(militaryReview(cp).filter(r=>r.attempted&&!r.complete).map(r=>r.id));
 // Existing proposals remain available for review. Retrying them requires
 // explicit intent and never deletes accepted or rejected field choices.
 return {...cp,attempted:cp.attempted.filter(id=>!incomplete.has(id)),lastError:""};
}
export function selectMilitaryProposal(cp,id,field,checked){
 const row=rowById(cp.input,id);
 if(!row||!own(militaryProposalChanges(row,cp.proposals[id],cp.mode),field))return cp;
 const keys=new Set(cp.selection[id]??[]);
 if(checked)keys.add(field);else keys.delete(field);
 return {...cp,selection:{...cp.selection,[id]:[...keys]}};
}
// Persist JSON before each billable request and after each response. This is
// workspace state, keyed by exact scenario ID, never a scenario asset.
const storageKey=id=>"oh-military-assessment-v1:"+encodeURIComponent(id);
export function readMilitaryCheckpoint(id,storage=localStorage){
 const raw=storage.getItem(storageKey(id));
 return raw===null?null:JSON.parse(raw);
}
export function saveMilitaryCheckpoint(cp,storage=localStorage){
 if(!cp?.input?.id)throw Error("Military assessment requires a saved scenario.");
 storage.setItem(storageKey(cp.input.id),JSON.stringify(cp));
 return cp;
}
export function clearMilitaryCheckpoint(id,storage=localStorage){storage.removeItem(storageKey(id));}
export async function runMilitaryAssessment(cp,{budget,shouldPause=()=>false,onCheckpoint=()=>{},persist=saveMilitaryCheckpoint,rate=rateMilitaryBatch}){
 if(!validMilitaryCheckpoint(cp,cp?.input)||cp.input.roster.some(r=>r.populationSource==="invalid"))throw Error("Invalid military assessment checkpoint.");
 if(!Number.isInteger(budget)||budget<1||budget>MILITARY_RUN_CEILING)throw Error("Invalid AI request limit.");
 let next=cp;
 for(let count=0;count<budget&&next.calls<MILITARY_RUN_CEILING&&!shouldPause();count++){
  const request=nextStagedMilitaryRequest(next);
  if(!request)break;
  // Do not spend if persistence fails. A failed/interrupted call counts too.
  next={...next,calls:next.calls+1,lastError:""};persist(next);onCheckpoint(next);
  try{
   const ratings=await rate({...(request.pickFrom?{pickFrom:request.pickFrom}:{polities:request.polities}),rated:request.rated,date:next.input.date,era:next.input.era,rules:next.input.rules,includeReadiness:Boolean(next.input.includeReadiness)});
   next=recordMilitaryBatch(next,request,ratings);
  }catch(error){next={...next,lastError:String(error?.message??error)};}
  // Expose results even if storage is now unavailable; UI reports the error
  // and stops, rather than spending another request.
  onCheckpoint(next);persist(next);
  if(next.lastError)break;
 }
 return next;
}
export function planMilitaryAssessmentApply(details,definition,cp){
 const input=militaryGenerationInput(details,definition);
 if(input.roster.some(r=>r.populationSource==="invalid")||!validMilitaryCheckpoint(cp,input))return {error:"Scenario assessment inputs changed. Start a fresh assessment before applying."};
 const world=details.data.world;
 let patch={},count=0;
 for(const {row,changes,selected} of militaryReview(cp)){
  if(!selected.length)continue;
  const scope=row.group?"groups":"polityOverrides";
  const old=world[scope]?.[row.key]??{name:row.name};
  const next={...old};
  const chosen=selected.filter(k=>own(changes,k));
  const military=chosen.filter(k=>k!=="population");
  if(military.length){
   next.military={...old.military,...Object.fromEntries(military.map(k=>[k,changes[k]]))};
   patch[scope]={...(patch[scope]??world[scope]),[row.key]:next};
  }
  if(chosen.includes("population")){
   const info=scenarioMilitaryPopulation(world,row.key,row.group);
   if(info.population||!militaryPopulationEstimateValid(changes.population))return {error:"Existing population cannot be replaced by military generation."};
   if(!row.group){
    const baselines=patch.startingStatBaselines??world.startingStatBaselines??{},entry=baselines[row.key]??{};
    patch.startingStatBaselines={...baselines,[row.key]:{...entry,native:{...entry.native,totalPopulation:changes.population}}};
   }else{
    next.population=changes.population;
    patch[scope]={...(patch[scope]??world[scope]),[row.key]:next};
   }
  }
  count+=chosen.length;
 }
 if(patch.startingStatBaselines){
  const error=startingStatBaselineIssue(patch.startingStatBaselines,{...world,...patch},definition);
  if(error)return {error};
 }
 return count?{worldPatch:patch,count}:{error:"Select at least one proposed change."};
}
