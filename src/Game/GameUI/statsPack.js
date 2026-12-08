/*! Portable Scenario Designer statistics definitions. No scenario or campaign values. */
import {STAT_SHEET_VERSION,normalizeStatSheetDefinition,serializeStatSheet} from "../../runtime/statIndexDefinitions.js";
import {startingStatBaselineIssue} from "../../runtime/scenarioStatBaselines.js";
import {statsDraftSaveIssue,validateAdvancedStatsSections} from "./advancedStatsDraft.js";

const SCHEMA="open-historia-stats-pack",VERSION=1;
export const MAX_STATS_PACK_BYTES=2*1024*1024;
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const fail=message=>{throw new Error(message);};
const same=(a,b)=>{
 if(a===b)return true;
 if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]));
 if(!object(a)||!object(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
};
function checkedDefinition(draft){
 if(!draft?.custom||!Array.isArray(draft.sections))fail("Choose a custom statistics dashboard first.");
 if(draft.sections.some(s=>!object(s)||!Array.isArray(s.stats)||s.stats.some(r=>!object(r))))fail("Invalid statistics definition.");
 const issue=statsDraftSaveIssue(draft);
 if(issue)fail(issue);
 validateAdvancedStatsSections(draft.sections);
 return serializeStatSheet(draft);
}

export function statsPackFromDraft(draft){
 return {schema:SCHEMA,version:VERSION,definition:checkedDefinition(draft)};
}

export function statsDraftFromPack(text){
 if(typeof text!=="string"||text.length>MAX_STATS_PACK_BYTES||new TextEncoder().encode(text).length>MAX_STATS_PACK_BYTES)
  fail("The statistics file is too large.");
 let pack;
 try{pack=JSON.parse(text);}catch{fail("This is not a supported custom statistics export.");}
 if(!object(pack)||pack.schema!==SCHEMA||pack.version!==VERSION||
   Object.keys(pack).length!==3||!object(pack.definition)||pack.definition.version!==STAT_SHEET_VERSION)
  fail("This is not a supported custom statistics export.");
 const raw=pack.definition;
 const serialized=checkedDefinition({...raw,custom:true});
 // Our exports contain canonical definitions. Refuse silent repairs, unknown
 // fields, truncation or changes of identity from a malformed/foreign export.
 // Property order is irrelevant; all array order and explicit values matter.
 if(!same(raw,serialized))fail("The statistics file contains invalid or unsupported definitions. Nothing was imported.");
 return normalizeStatSheetDefinition(serialized,{fallbackStandard:false});
}

export function assertStatsImportBaselines(definition,baselines,world){
 const issue=startingStatBaselineIssue(baselines,world,definition);
 if(issue)fail(issue);
}
