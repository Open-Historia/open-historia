/*! Presentation-only operations over the existing perceptions JSON draft. */
import {POLITICAL_PERCEPTION_FAMILIES,politicalPerceptionMetricKey} from "../../runtime/politicalPerceptionRegistry.js";
import {resolveStockCountryCode} from "../../runtime/polityIdentity.js";
import {POLITICAL_METRIC_RECORD_MAX_KEYS} from "../../runtime/politicalActors.js";
export const isRecord=v=>Boolean(v)&&typeof v==="object"&&!Array.isArray(v);
export const cleanTarget=v=>String(v??"").replace(/\s+/g," ").trim();
const lower=v=>cleanTarget(v).toLocaleLowerCase();
export function parsePerceptionDraft(value){
  try{const parsed=JSON.parse(String(value??"").trim()||"{}");return isRecord(parsed)?parsed:null;}catch{return null;}
}
export function canAddPerception(record,key){
  const name=cleanTarget(key);
  return isRecord(record)&&Boolean(name)&&!["__proto__","prototype","constructor"].includes(lower(name))&&!Object.keys(record).some(k=>lower(k)===lower(name))&&Object.keys(record).length<POLITICAL_METRIC_RECORD_MAX_KEYS;
}
export function perceptionMetric(record,familyKey){
  const family=POLITICAL_PERCEPTION_FAMILIES.find(f=>f.key===familyKey);
  if(!family||!isRecord(record))return null;
  const aliases=new Set(family.aliases.map(politicalPerceptionMetricKey));
  const keys=Object.keys(record).filter(k=>aliases.has(politicalPerceptionMetricKey(k)));
  const key=keys[0]??familyKey, value=record[key];
  const numeric=typeof value==="number"||typeof value==="string"&&value.trim()!=="";
  const valid=keys.length===0||numeric&&Number.isFinite(Number(value))&&Number(value)>=0&&Number(value)<=100;
  return {key,value:keys.length?value:"",editable:keys.length<=1&&valid,keys};
}
export function changePerceptionMetric(record,target,familyKey,raw){
  if(!isRecord(record)||!target)return null;
  const exists=Object.hasOwn(record,target);
  if(!exists&&!canAddPerception(record,target))return null;
  const current=exists?record[target]:{};
  const metric=perceptionMetric(current,familyKey);
  if(!metric?.editable)return null;
  const next={...current};
  if(raw===""||raw==null)delete next[metric.key];
  else {
    if(typeof raw!=="string"&&typeof raw!=="number")return null;
    if(typeof raw==="string"&&!raw.trim())return null;
    const value=Number(raw);
    if(!Number.isFinite(value)||value<0||value>100)return null;
    if(!Object.hasOwn(next,metric.key)&&Object.keys(next).length>=POLITICAL_METRIC_RECORD_MAX_KEYS)return null;
    next[metric.key]=Math.round(value*10)/10;
  }
  const result={...record};
  if(Object.keys(next).length)Object.defineProperty(result,target,{value:next,enumerable:true,writable:true,configurable:true});
  else delete result[target];
  return result;
}
export function removePerception(record,target){
  if(!isRecord(record)||!Object.hasOwn(record,target))return null;
  const next={...record};delete next[target];return next;
}
export function perceptionTargetMatch(raw,options){
  const token=lower(raw);
  if(!token)return null;
  // Only attach a label/logo to an unambiguous exact key or declared alias.
  // Never fuzzy-match or rename an existing legacy/custom perception key.
  const exact=options.filter(o=>[o.key,...(o.aliases??[])].some(a=>lower(a)===token));
  if(exact.length)return exact.length===1?exact[0]:null;
  const separators=v=>lower(v).replace(/[_-]+/g," ").replace(/\s+/g," ").trim();
  const matches=options.filter(o=>[o.key,...(o.aliases??[])].some(a=>separators(a)===separators(raw)));
  if(matches.length)return matches.length===1?matches[0]:null;
  const stock=resolveStockCountryCode(raw);
  if(!stock)return null;
  const stockMatches=options.filter(o=>o.kind==="polity"&&o.stockCode===stock);
  return stockMatches.length===1?stockMatches[0]:null;
}
export function existingPerceptionTarget(record,option,options){
  if(Object.hasOwn(record,option.key))return option.key;
  return Object.keys(record).find(k=>perceptionTargetMatch(k,options)===option)??null;
}
