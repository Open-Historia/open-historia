/*! Open Historia - bounded repair of ambiguous duplicate authored-beat bindings. */
import { beatKey, validateScriptedEventBindings } from "./worldDirection.js";
import { gameDateDayNumber } from "../../runtime/gameDates.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const record = value => value && typeof value === "object" && !Array.isArray(value);
const distinct = events => {
  const narratives = new Set(), operations = new Set();
  for (const event of events) {
    const narrative = [text(event.title),text(event.description)].join("\n").toLowerCase();
    if (!text(event.title) || !text(event.description) || narratives.has(narrative)) return false;
    narratives.add(narrative);
    // Never use a binding correction to make repeated canonical operations
    // acceptable. Distinct consequences may carry their own distinct effects.
    for (const [field,rows] of Object.entries(event.impacts||{})) {
      for (const row of list(rows)) {
        const key=field+":"+JSON.stringify(row);
        if (operations.has(key)) return false;
        operations.add(key);
      }
    }
  }
  return true;
};

export const SCRIPTED_BINDING_REPAIR_TOOL = Object.freeze({
  name:"submit_scripted_bindings",
  description:"Identify the one telling of each disputed authored beat and its distinct related events.",
  schema:{type:"object",properties:{bindings:{type:"array",maxItems:8,items:{type:"object",properties:{
    beatId:{type:"string"},eventNumber:{type:"integer",minimum:1},relatedEvents:{type:"array",items:{type:"integer",minimum:1},maxItems:16},reason:{type:"string"}
  },required:["beatId","eventNumber","relatedEvents","reason"],additionalProperties:false}}},required:["bindings"],additionalProperties:false},
});

// Only duplicates of currently eligible IDs are repairable here. Missing or
// ineligible beats, conflicting authored plans and duplicated operations still
// require the original correction/hold path. No new event is ever invented.
export const buildScriptedBindingRepair = (events,due) => {
  if (!Array.isArray(events) || !Array.isArray(due) || !due.length) return null;
  const eligible=new Map(), byBeat=new Map();
  for(const beat of due){const key=beatKey(beat?.id);if(!key||eligible.has(key))return null;eligible.set(key,beat);byBeat.set(key,[]);}
  for(const [index,event] of events.entries()){
    if(!record(event))return null;
    const id=text(event.scriptedBeat);if(!id)continue;
    const rows=byBeat.get(beatKey(id));if(!rows)return null;
    rows.push({eventNumber:index+1,event,snapshot:JSON.stringify(event)});
  }
  if([...byBeat.values()].some(rows=>!rows.length))return null;
  const groups=[...byBeat].filter(([,rows])=>rows.length>1).map(([key,rows])=>({beat:eligible.get(key),rows}));
  if(!groups.length||groups.length>8||groups.reduce((n,g)=>n+g.rows.length,0)>16||
     groups.some(g=>!distinct(g.rows.map(r=>r.event))))return null;
  const userMessage=JSON.stringify(groups.map(g=>({beat:g.beat,events:g.rows.map(({eventNumber,event})=>({eventNumber,...event}))})));
  if(userMessage.length>40000)return null;
  return {groups,due,events,userMessage,systemPrompt:"The supplied events and their canonical impacts are fixed. Each eligible authored beat must bind to exactly one event. For a branched beat, bind the event that tells the selected outcome in its parent context, not merely the parent announcement. For an ordinary beat, bind the event that tells its authored text. List all other disputed event numbers ONLY if they are genuinely distinct parent setup or downstream consequences (including earlier events), not repeated or contradictory tellings. Return exact beatId, eventNumber, relatedEvents and a brief reason. If any group cannot be resolved without rewriting or deleting content, return no bindings. Never alter event prose, dates, impacts, political claims or ledger references. Do not select solely by date or ordering."};
};

export const applyScriptedBindingRepair = (events,request,payload) => {
  if (!request || request.events!==events || !record(payload) || Object.keys(payload).length!==1 ||
      !Array.isArray(payload.bindings) || payload.bindings.length!==request.groups.length) return false;
  const groups=new Map(request.groups.map(g=>[g.beat.id,g])), seen=new Set(), clear=new Set();
  for(const row of payload.bindings){
    if(!record(row)||Object.keys(row).sort().join(",")!=="beatId,eventNumber,reason,relatedEvents"||!text(row.reason)||
      !Number.isInteger(row.eventNumber)||!Array.isArray(row.relatedEvents)||seen.has(row.beatId))return false;
    const group=groups.get(row.beatId);if(!group)return false;seen.add(row.beatId);
    if(group.rows.some(r=>events[r.eventNumber-1]!==r.event||JSON.stringify(r.event)!==r.snapshot))return false;
    const expected=group.rows.map(r=>r.eventNumber);
    const supplied=[row.eventNumber,...row.relatedEvents];
    if(supplied.length!==expected.length||supplied.some(n=>!Number.isInteger(n)||!expected.includes(n))||new Set(supplied).size!==expected.length)return false;
    for(const n of row.relatedEvents)clear.add(n-1);
  }
  // Validate the entire repaired identity set before changing anything.
  // Keep the original event objects: native claims and packed ledger lines
  // have already been bound to their identities by the timeline validator.
  const preview=events.map((event,index)=>clear.has(index)?{...event,scriptedBeat:""}:event);
  if(validateScriptedEventBindings(preview,request.due))return false;
  for(const index of clear)events[index].scriptedBeat="";
  return true;
};

// Missing addresses differ from duplicate addresses: the model must identify
// existing narrative evidence, not merely choose between already named events.
// A separate bounded contract avoids extending duplicate repair's authority.
export const MISSING_SCRIPTED_BINDING_REPAIR_TOOL = Object.freeze({
  name:"submit_missing_scripted_bindings",
  description:"Bind missing authored IDs only to existing events that actually tell their selected outcomes.",
  schema:{type:"object",properties:{bindings:{type:"array",maxItems:8,items:{type:"object",properties:{
    beatId:{type:"string"},eventNumber:{type:"integer",minimum:1},beatEvidence:{type:"string"},
    eventEvidence:{type:"string"},reason:{type:"string"}
  },required:["beatId","eventNumber","beatEvidence","eventEvidence","reason"],additionalProperties:false}}},required:["bindings"],additionalProperties:false},
});

// Only a small, otherwise intact candidate with unambiguous existing IDs is
// eligible. Do not repair mixed duplicates/omissions by guessing their scope.
export const buildMissingScriptedBindingRepair = (events,due) => {
  if (!Array.isArray(events) || !Array.isArray(due) || !due.length ||
      due.length>8 || !events.every(record) || JSON.stringify(events).length>40000) return null;
  const eligible=new Map(),bound=new Set(),unbound=[];
  for(const beat of due){
    const key=beatKey(beat?.id);
    if(!key||eligible.has(key)||!text(beat.text)||gameDateDayNumber(beat.date)===null)return null;
    eligible.set(key,beat);
  }
  for(const [index,event] of events.entries()){
    if(!text(event.title)||!text(event.description)||gameDateDayNumber(event.date)===null)return null;
    if(event.scriptedBeat!==undefined && typeof event.scriptedBeat!=="string")return null;
    const id=text(event.scriptedBeat);
    if(!id){unbound.push(index+1);continue;}
    const key=beatKey(id);
    if(!eligible.has(key)||bound.has(key))return null;
    bound.add(key);
  }
  const missing=[...eligible].filter(([key])=>!bound.has(key)).map(([,beat])=>beat);
  if(!missing.length||unbound.length<missing.length||!distinct(events))return null;
  const userMessage=JSON.stringify({missingBeats:missing,events:events.map((event,index)=>({eventNumber:index+1,...event}))});
  if(userMessage.length>40000)return null;
  return {events,due,missing,unbound,eventRefs:[...events],eventSnapshots:events.map(e=>JSON.stringify(e)),dueSnapshot:JSON.stringify(due),userMessage,
    systemPrompt:"The supplied event prose, dates, native impacts, and existing bindings are fixed. Resolve ONLY missing authored IDs. For each missing beat, identify one distinct, currently unbound event which actually tells its authored text or selected outcome in its parent context, not merely the parent setup or a later reaction. Provide exact contiguous quotations from the selected beat text (beatEvidence) and the existing event title or description (eventEvidence) establishing the same concrete outcome, and explain the correspondence in reason. Use substantive excerpts, not dates, names alone, or generic phrases. Do not infer a match from date or order. If any authored outcome is absent, contradicted, ambiguous, or only anticipated, return an empty bindings array. Do not invent text or change any other event field."};
};
const validEvidence=(quote,source)=>{
  const value=text(quote);
  return value.length>=Math.min(24,text(source).length)&&value.length<=800&&source.includes(value);
};
export const applyMissingScriptedBindingRepair = (events,request,payload) => {
  if(!request||request.events!==events||!record(payload)||Object.keys(payload).length!==1||
    !Array.isArray(payload.bindings)||payload.bindings.length!==request.missing.length||
    JSON.stringify(request.due)!==request.dueSnapshot||events.length!==request.eventRefs.length||
    events.some((event,index)=>event!==request.eventRefs[index]||JSON.stringify(event)!==request.eventSnapshots[index]))return false;
  const beats=new Map(request.missing.map(beat=>[beat.id,beat])),seen=new Set(),assigned=new Map();
  for(const row of payload.bindings){
    if(!record(row)||Object.keys(row).sort().join(",")!=="beatEvidence,beatId,eventEvidence,eventNumber,reason"||
      !text(row.reason)||text(row.reason).length>1000||!Number.isInteger(row.eventNumber)||seen.has(row.beatId)||
      !request.unbound.includes(row.eventNumber)||assigned.has(row.eventNumber-1))return false;
    const beat=beats.get(row.beatId),event=events[row.eventNumber-1];
    if(!beat||!event||gameDateDayNumber(event.date)<gameDateDayNumber(beat.date)||
      !validEvidence(row.beatEvidence,beat.text))return false;
    const evidence=text(row.eventEvidence);
    if(![event.title,event.description].some(source=>validEvidence(evidence,source))||
      events.some((other,index)=>index!==row.eventNumber-1&&[other.title,other.description].some(source=>source.includes(evidence))))return false;
    seen.add(row.beatId);assigned.set(row.eventNumber-1,beat.id);
  }
  const preview=events.map((event,index)=>assigned.has(index)?{...event,scriptedBeat:assigned.get(index)}:event);
  if(validateScriptedEventBindings(preview,request.due))return false;
  for(const [index,id] of assigned)events[index].scriptedBeat=id;
  return true;
};

// An early correction replaces a whole-turn regeneration where possible. It
// may spend one existing retry slot only when a further correctness slot is
// still available. Last-chance recovery continues to use the normal cap.
export const mayRepairScriptedBindings=({finalAttempt,budget}={})=>
  finalAttempt===true||Boolean(budget?.free>=2&&budget.allows?.("jumpRetry")!==false);
