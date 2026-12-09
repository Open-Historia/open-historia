/*! Open Historia - one source slot per eligible authored beat. */
import {beatKey,beatIsWritten,scriptedEventFor} from "./worldDirection.js";
import {scriptedImpactsOf} from "./scriptedEventImpacts.js";
import {gameDateDayNumber} from "../../runtime/gameDates.js";

const list=x=>Array.isArray(x)?x:[];
const text=x=>typeof x==="string"?x.trim():"";
const record=x=>x&&typeof x==="object"&&!Array.isArray(x);
const date=x=>gameDateDayNumber(x);
const narrative=e=>JSON.stringify([e?.date,e?.title,e?.description]);
const exactEvidence=(quote,source)=>typeof source==="string"&&text(quote).length>=Math.min(24,text(source).length)&&text(quote).length>0&&text(quote).length<=800&&source.includes(text(quote));

// Only a complete, exact irreversible dissolution/transfer footprint can
// address an untagged territorial telling. Never infer ownership from prose,
// map names, date alone, or a partial subset of territorial effects.
const emptyField=value=>value==null||value===""||(Array.isArray(value)&&value.length===0);
// Do not erase a lifecycle or territorial row that carries additional writes.
const onlyFields=(row,allowed)=>record(row)&&Object.entries(row).every(([key,value])=>allowed.includes(key)||emptyField(value));
const footprint=impacts=>{
  const changes=list(impacts?.polityChanges),transfers=list(impacts?.regionTransfers);
  if(changes.length!==1||changes[0]?.operation!=="dissolve"||!text(changes[0].code)||!transfers.length||
     !onlyFields(changes[0],["operation","code","note"])||
     list(impacts?.regionControlOps).length||list(impacts?.regionClaims).length)return null;
  const from=text(changes[0].code);
  const keys=transfers.map(t=>{
    if(!onlyFields(t,["fromCode","toCode","regionId","regionName","wholeCountry","basis","note"])||
       !text(t?.toCode)||text(t.toCode)===from||text(t.fromCode)!==from||
       (t.wholeCountry!==true&&!text(t.regionId)))return "";
    // The author owns the transfer; basis may be absent on authored rows.
    // A competing non-annexation basis is not an exact irreversible match.
    if(t.basis&&t.basis!=="annexation")return "";
    return JSON.stringify([from,text(t.toCode),t.wholeCountry===true?"*":text(t.regionId)]);
  });
  return keys.every(Boolean)&&new Set(keys).size===keys.length&&
    (!transfers.some(t=>t.wholeCountry===true)||transfers.length===1)&&new Set(transfers.map(t=>t.toCode)).size===1
    ? JSON.stringify(keys.sort()):null;
};
const exactMatch=(event,beat)=>{
  if(date(event.date)===null||date(event.date)!==date(beat.date))return false;
  const author=scriptedEventFor(beat);
  if(narrative(event)===narrative(author))return true;
  const authored=footprint(scriptedImpactsOf(beat));
  return !!authored&&authored===footprint(event.impacts);
};

export const recoverExactScriptedSlots=(events,due)=>{
  const candidates=list(events),beats=list(due),notes=[];
  const matches=beats.map(beat=>({beat,events:candidates.filter(e=>!text(e.scriptedBeat)&&exactMatch(e,beat))}));
  for(const entry of matches){
    if(beatIsWritten(entry.beat,candidates)||entry.events.length!==1)continue;
    const event=entry.events[0];
    if(matches.filter(m=>m.events.includes(event)).length!==1)continue;
    event.scriptedBeat=entry.beat.id;
    notes.push({event:event.title,reason:"Recovered unique exact authored source slot."});
  }
  return notes;
};

// After authored insertion, one eligible slot owns an exact irreversible
// footprint. Only duplicated effect rows are withheld, never an event,
// its other impacts, or ledger references. A competing transition disables
// this recovery rather than guessing which occurrence was intended.
export const deduplicateAuthoredSlotEffects=(events,due)=>{
  const rows=list(events),beats=list(due),notes=[];
  const plans=beats.map(beat=>({beat,key:footprint(scriptedImpactsOf(beat))}));
  for(const {beat,key} of plans){
    if(!key||plans.filter(p=>p.key===key).length!==1)continue;
    const owners=rows.filter(e=>beatKey(e.scriptedBeat)===beatKey(beat.id));
    if(owners.length!==1||date(owners[0].date)!==date(beat.date)||footprint(owners[0].impacts)!==key)continue;
    const owner=owners[0],duplicates=rows.filter(e=>e!==owner&&!text(e.scriptedBeat)&&
      date(e.date)===date(beat.date)&&footprint(e.impacts)===key);
    if(!duplicates.length)continue;
    const scope=JSON.parse(key).map(entry=>JSON.parse(entry)),names=new Set(scope.flatMap(([from,to])=>[from,to])),
      ids=new Set(scope.map(([, ,region])=>region));
    const other=rows.filter(e=>e!==owner&&!duplicates.includes(e));
    const touches=e=>list(e.impacts?.polityChanges).some(c=>names.has(text(c.code))||names.has(text(c.name)))||
      [...list(e.impacts?.regionTransfers),...list(e.impacts?.regionControlOps)].some(t=>
        names.has(text(t.fromCode))||names.has(text(t.toCode))||ids.has(text(t.regionId)));
    if(other.some(touches))continue;
    for(const e of duplicates){
      e.impacts={...e.impacts,regionTransfers:[],polityChanges:[]};
      notes.push({event:e.title,reason:"Repeated exact annexation effects withheld; the authored source slot owns them."});
    }
  }
  return notes;
};

// A model can associate existing narrative evidence, but cannot create or
// alter an event or its impacts. Independent missing slots are repairable
// individually. The existing native once-only validator still decides.
export const buildScriptedSlotBindingPlan=(events,due)=>{
  const beats=list(due),rows=list(events);
  if(new Set(beats.map(b=>beatKey(b.id))).size!==beats.length)return null;
  const missing=beats.filter(b=>!beatIsWritten(b,rows)&&text(b.text)&&date(b.date)!==null).slice(0,8);
  const available=rows.filter(e=>!text(e.scriptedBeat)&&text(e.id)&&text(e.title)&&text(e.description)&&date(e.date)!==null);
  if(!missing.length||!available.length)return null;
  const targets=missing.map(beat=>({beat,events:available.filter(e=>date(e.date)>=date(beat.date))})).filter(t=>t.events.length);
  if(!targets.length)return null;
  const blocks={beats:targets.map(t=>({beatId:t.beat.id,date:t.beat.date,title:t.beat.title,text:t.beat.text,parentText:t.beat.parentText,selectedOutcomeId:t.beat.selectedOutcomeId,eventIds:t.events.map(e=>e.id)})),
    events:available.map(e=>({eventId:e.id,date:e.date,title:e.title,description:e.description}))};
  if(JSON.stringify(blocks).length>30000)return null;
  return {targets,blocks,due:beats,dueSnapshot:JSON.stringify(beats),events:rows,refs:[...rows],snapshots:rows.map(e=>JSON.stringify([e.id,narrative(e),e.scriptedBeat]))};
};

export const applyScriptedSlotBindings=(events,plan,bindings)=>{
  const rejected=[],notes=[];
  if(!plan||!Array.isArray(bindings)||bindings.length>8||events!==plan.events||JSON.stringify(plan.due)!==plan.dueSnapshot||
     events.length!==plan.refs.length||events.some((e,i)=>e!==plan.refs[i]||JSON.stringify([e.id,narrative(e),e.scriptedBeat])!==plan.snapshots[i]))return {notes,rejected};
  const targets=new Map(plan.targets.map(t=>[t.beat.id,t]));
  for(const row of bindings){
    const target=targets.get(row?.beatId),event=target?.events.find(e=>e.id===row?.eventId);
    if(!record(row)||Object.keys(row).sort().join(",")!=="beatEvidence,beatId,eventEvidence,eventId,reason"||
       !event||!text(row.reason)||text(row.reason).length>1000||text(event.scriptedBeat)||beatIsWritten(target.beat,events)||
       bindings.filter(b=>b?.beatId===row.beatId||b?.eventId===row.eventId).length!==1||
       !exactEvidence(row.beatEvidence,target.beat.text)||
       ![event.title,event.description].some(s=>exactEvidence(row.eventEvidence,s))||
       events.some(other=>other!==event&&[other.title,other.description].some(s=>typeof s==="string"&&s.includes(text(row.eventEvidence))))){
      rejected.push({eventId:text(row?.eventId),reason:"Unproven, repeated or stale authored source binding."});continue;
    }
    event.scriptedBeat=target.beat.id;
    notes.push({event:event.title,reason:"Bound authored source slot using existing narrative evidence."});
  }
  return {notes,rejected};
};
