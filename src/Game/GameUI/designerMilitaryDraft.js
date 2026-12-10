/*! Starting military profile authoring. Native world records remain authoritative. */
import { MILITARY_FIELD_KINDS, militaryFieldText } from "../../Editor/militaryForm.js";
import { normalizeMilitaryStats } from "../../runtime/militaryStats.js";
import { MUSTER_DAYS_MOST, normalizeMusterPoints } from "../../runtime/warSettings.js";
import { scenarioMilitaryRoster } from "./scenarioMilitary.js";

const equal=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
const record=(world,entry)=>world?.[entry.group?"groups":"polityOverrides"]?.[entry.key];
export const militaryEntryId=entry=>JSON.stringify([entry.group,entry.key]);
export const militaryProfileBaseline=(world,entry)=>structuredClone(record(world,entry)?.military??null);
export const militaryProfileDraft=military=>{
 const kept=normalizeMilitaryStats(military);
 return {...Object.fromEntries(Object.keys(MILITARY_FIELD_KINDS).map(key=>[key,militaryFieldText(kept,key).replaceAll(",","")])),
  muster:kept?.muster?.map(([share,days])=>[String(Math.round(share*1000)/10),String(days)])??null};
};
export const militaryFieldLimits=key=>{
 const kind=MILITARY_FIELD_KINDS[key];
 return kind==="count"?[1,1000000,1]:kind==="percent"?[.1,100,.1]:kind==="share"?[0,100,.1]:[0,100,1];
};
// Move one native curve control point without moving or crossing the other.
// Integer tenths keep the graph aligned with the numeric editor's precision.
export function moveMilitaryMusterPoint(points,index,days,share,maxDays=MUSTER_DAYS_MOST){
 if(!normalizeMusterPoints(points)||![0,1].includes(index)||![days,share,maxDays].every(Number.isFinite))return points;
 const other=points[1-index];
 const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
 const otherShare=Math.round(other[0]*1000),otherDay=Math.round(other[1]*10);
 const dayLimit=Math.min(MUSTER_DAYS_MOST*10,Math.floor(maxDays*10));
 const minShare=index===0?1:otherShare+1,maxShare=index===0?otherShare-1:1000;
 const minDay=index===0?1:otherDay+1,maxDay=index===0?Math.min(otherDay-1,dayLimit):dayLimit;
 if(minShare>maxShare||minDay>maxDay)return points;
 const s=clamp(Math.round(share*1000),minShare,maxShare),d=clamp(Math.round(days*10),minDay,maxDay);
 const next=points.map((p,i)=>i===index?[s/1000,d/10]:p);
 // The native normalizer is authoritative, including its fractional separation check.
 if(normalizeMusterPoints(next))return next;
 const inward=s+(index===0?-1:1);
 if(inward<minShare||inward>maxShare)return points;
 const adjusted=points.map((p,i)=>i===index?[inward/1000,d/10]:p);
 return normalizeMusterPoints(adjusted)?adjusted:points;
}
export function readMilitaryProfileDraft(draft){
 const value={};
 for(const [key,kind] of Object.entries(MILITARY_FIELD_KINDS)){
  const raw=draft?.[key];
  if(typeof raw!=="string")return {error:"Invalid military figure."};
  if(raw.trim()==="")continue;
  const n=Number(raw),[min,max,step]=militaryFieldLimits(key);
  if(!Number.isFinite(n)||n<min||n>max||Math.abs(n/step-Math.round(n/step))>1e-7)return {error:"Invalid military figure.",field:key};
  value[key]=kind==="share"?n/100:n;
 }
 if(draft.muster!==null){
  if(!Array.isArray(draft.muster)||draft.muster.length!==2||draft.muster.some(p=>!Array.isArray(p)||p.length!==2||p.some(x=>typeof x!=="string"||!x.trim())))return {error:"Invalid mobilisation curve."};
  const points=draft.muster.map(([share,days])=>[Number(share)/100,Number(days)]);
  if(points.some(([s,d])=>!Number.isFinite(s)||!Number.isFinite(d)||s<.001||s>1||d<.1||d>MUSTER_DAYS_MOST||Math.abs(s*1000-Math.round(s*1000))>1e-7||Math.abs(d*10-Math.round(d*10))>1e-7)||points[1][0]<=points[0][0]||points[1][1]<=points[0][1])return {error:"Invalid mobilisation curve."};
  // Canonicalise the validated decimal grid before comparing adjacent shares.
  // 99.9 / 100 otherwise differs from the native 999 / 1000 representation.
  value.muster=normalizeMusterPoints(points.map(([s,d])=>[Math.round(s*1000)/1000,Math.round(d*10)/10]));
  if(!value.muster)return {error:"Invalid mobilisation curve."};
 }
 return {error:"",military:normalizeMilitaryStats(value)};
}
// Preserve all unedited raw fields, unrelated records, and unknown extensions.
// Re-read fresh scenario data immediately before this pure scoped transaction.
export function militaryProfilePatch(world,entry,baseline,draft){
 const target=scenarioMilitaryRoster(world).find(row=>militaryEntryId(row)===militaryEntryId(entry));
 if(!target)return {error:"Military profile no longer exists."};
 const current=record(world,target);
 if(!equal(current?.military,baseline))return {error:"Military profile changed elsewhere. Reopen it before saving."};
 const parsed=readMilitaryProfileDraft(draft);
 if(parsed.error)return parsed;
 const before=normalizeMilitaryStats(baseline)??{},after=parsed.military??{};
 const next={...(current??{name:target.name})},raw={...(current?.military??{})};
 for(const key of [...Object.keys(MILITARY_FIELD_KINDS),"muster"]){
  if(equal(before[key],after[key]))continue;
  if(Object.hasOwn(after,key))raw[key]=after[key];
  else delete raw[key];
 }
 if(Object.keys(raw).length)next.military=raw;
 else delete next.military;
 const scope=target.group?"groups":"polityOverrides";
 return {error:"",worldPatch:{[scope]:{...world[scope],[target.key]:next}}};
}
