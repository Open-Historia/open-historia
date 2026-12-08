/*! Open Historia - native election window and bounded attention planner. */
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { electionObligationOf } from "./electionSchedule.js";
export { electionDateWindow, electionObligationOf } from "./electionSchedule.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { powerTierForPolity } from "./powerStatus.js";
import { getPoliticalProfile } from "./politicalActors.js";
import { advancePoliticalActorPreview } from "./politicalEventPreview.js";
import { noteReceipt } from "./applicationReceipt.js";

const clean=value=>typeof value==="string"?value.trim():"";
const list=value=>Array.isArray(value)?value:[];
export const ELECTION_ATTENTION_LIMIT=12;
const rank={ "major-power":2,"regional-power":1,"minor-power":0 };
const byDeadline=(a,b)=>compareGameDates(a.latestDate,b.latestDate)||a.polity.localeCompare(b.polity);
const byIdentity=(a,b)=>a.polity.localeCompare(b.polity)||a.id.localeCompare(b.id);

// Bound attention, not truth. Unselected obligations remain present in the
// canonical government's schedule; never mutate it merely to fit a prompt.
export const planElectionAttention=(world,{originDate,targetDate,people=[],round=0,segmentIndex=0,limit=ELECTION_ATTENTION_LIMIT}={})=>{
  if(!isCanonicalGameDate(originDate)||!isCanonicalGameDate(targetDate)||compareGameDates(targetDate,originDate)<0)return {selected:[],total:0,waiting:0};
  const seats=new Set(list(people).map(p=>resolveScriptedPolityIdentity(world,p)).filter(Boolean));
  const candidates=[],seen=new Set();
  for(const [key,actor] of Object.entries(world?.politicalActors?.byPolity??{})){
    const polity=resolveScriptedPolityIdentity(world,key);
    if(!polity||seen.has(polity))continue;
    const schedule=electionObligationOf(actor?.government);
    if(!schedule||compareGameDates(schedule.earliestDate,targetDate)>0)continue;
    seen.add(polity);
    const status=compareGameDates(schedule.latestDate,originDate)<=0?"overdue":
      compareGameDates(schedule.latestDate,targetDate)<=0?"deadline":"open-window";
    candidates.push({...schedule,polity,status,player:seats.has(polity),tier:powerTierForPolity(world,polity),
      legislature:clean(actor.government.legislature),legislatureSeats:actor.government.legislatureSeats});
  }
  const cap=Math.max(0,Math.min(ELECTION_ATTENTION_LIMIT,Math.trunc(Number(limit)||0)));
  const selected=[],used=new Set();
  const add=(rows,count)=>{
    let added=0;
    for(const row of rows){
      if(selected.length>=cap||added>=count)break;
      if(used.has(row.polity))continue;
      used.add(row.polity);selected.push(row);added++;
    }
  };
  if(candidates.length<=cap)add([...candidates].sort(byDeadline),cap);
  else if(cap){
    // Reserve room for overdue work, human/native strategic relevance and a
    // rotating identity-ordered lane. Even low-power polities are reconsidered.
    const lane=Math.max(1,Math.floor(cap/3));
    const deadline=candidates.filter(r=>r.status!=="open-window").sort(byDeadline);
    add(deadline,lane);
    const relevance=[...candidates].sort((a,b)=>Number(b.player)-Number(a.player)
      || (rank[b.tier]??0)-(rank[a.tier]??0)
      || Number(a.status==="open-window")-Number(b.status==="open-window") || byDeadline(a,b));
    add(relevance,lane);
    const rotating=[...candidates].sort(byIdentity);
    const turn=Math.max(0,Math.trunc(Number(round)||0))+Math.max(0,Math.trunc(Number(segmentIndex)||0));
    const start=(turn*lane)%rotating.length;
    add([...rotating.slice(start),...rotating.slice(0,start)],cap-selected.length);
  }
  return {selected,total:candidates.length,waiting:candidates.length-selected.length};
};

export const describeElectionAttention=plan=>{
  if(!plan?.selected?.length)return "";
  const lines=plan.selected.map(row=>{
    const window=row.earliestDate===row.latestDate?row.earliestDate:`${row.earliestDate} through ${row.latestDate}`;
    const timing=row.status==="overdue"?"overdue":row.status==="deadline"?"deadline in this segment":"window opens or remains open; not yet due";
    const type=row.kind==="unspecified"?"election type not established":row.kind;
    return `- ${row.polity}: ${window} (${timing}; ${type}; ${row.id})`;
  });
  return [
    "[Election obligations]",
    "These are calendar windows from canonical Political World, not invented dates. Address deadlines in this segment and overdue elections; an open window does not require an immediate election. If an election is held, record its actual type and matching native political result. A legislative result does not itself appoint a cabinet; an executive result writes the correct office. Resolve a changed obligation using set-government argsJson with electionResolution:{id,outcome,kind,reason} (outcome held/deferred/suspended/superseded) and patch.nextElection:{status,kind,earliestDate,latestDate} (scheduled), or {status,kind,reason} (suspended/none/unknown). Unknown next date stays unknown. Do not invent a term or date. If the event budget or established canon does not support a resolution, leave the obligation outstanding rather than inventing a postponement.",
    ...lines,
    ...(plan.waiting?[ `${plan.waiting} additional eligible election windows remain in the native backlog and will receive later attention.` ]:[]),
  ].join("\n");
};

// An obligation is outstanding only if the active canonical polity still
// carries that exact window. Renames use the native identity registry;
// an actual dissolution in the committed world is not an overdue election.
export const outstandingElectionObligations=(rows,world,stopDate)=>{
  if(!isCanonicalGameDate(stopDate))return [];
  const seen=new Set(),out=[];
  for(const row of list(rows)){
    if(!isCanonicalGameDate(row?.latestDate)||compareGameDates(row.latestDate,stopDate)>0
      ||(row.originDate&&compareGameDates(row.originDate,stopDate)>=0))continue;
    const polity=resolveScriptedPolityIdentity(world,row.polity);
    if(!polity)continue;
    const actor=getPoliticalProfile(world,polity);
    if(electionObligationOf(actor?.government)?.id!==row.id)continue;
    const key=JSON.stringify([polity,row.id]);
    if(seen.has(key))continue;
    seen.add(key);
    out.push({...row,polity});
  }
  return out;
};

// Only ask for correction of a bounded subset that fits the segment's event
// allowance. Other selected windows are still tracked for the next turn.
export const electionCorrectionReview=(plan,world,events,{stopDate,eventCeiling,authoredCount=0}={})=>{
  const capacity=Math.max(0,Math.trunc(Number(eventCeiling)||0)-Math.max(0,Math.trunc(Number(authoredCount)||0)));
  const due=list(plan?.selected).filter(row=>isCanonicalGameDate(stopDate)&&compareGameDates(row.latestDate,stopDate)<=0).slice(0,capacity);
  const preview=due.length?advancePoliticalActorPreview(world,events):world;
  const missing=outstandingElectionObligations(due,preview,stopDate);
  const feedback=missing.length?
    "Election coverage correction: the following due obligations remain unresolved in your otherwise usable answer: "+missing.map(row=>row.polity+" ("+row.id+")").join("; ")+". Redo the same interval, preserving other valid events and authored beats. Within the event ceiling, record a supported election result or genuine deferral, suspension or supersession using canonical politicalActorOps. Do not invent dates, outcomes or a postponement merely to satisfy this request.":"";
  // Keys retain the original plan identity across a same-event rename.
  const missingKeys=due.filter(row=>outstandingElectionObligations([row],preview,stopDate).length).map(row=>JSON.stringify([row.polity,row.id]));
  return {missing:missing.length,missingKeys,feedback,stopDate,eventCount:list(events).length,eventCeiling};
};

const NOTE_PREFIX="Election obligation remains outstanding: ";
// Recompute at final commit, including Intervene. A note from the longer
// journal is not evidence that the shorter prefix missed an election.
export const refreshElectionCoverageReceipt=(receipt,rows,world,stopDate)=>{
  if(!receipt)return;
  receipt.notes=receipt.notes.filter(note=>!String(note.text??"").startsWith(NOTE_PREFIX));
  for(const row of outstandingElectionObligations(rows,world,stopDate)){
    noteReceipt(receipt,"short",NOTE_PREFIX+row.polity+" ("+row.id+"). No canonical resolution was applied; keep the obligation overdue and address it in a later period.");
  }
};

// Explicit mutations that actually reached native application must also have
// their source operation in the persisted event log. An omission is soft;
// loss of the source of an applied mutation is a different invariant.
const resolutionOps=event=>list(event?.impacts?.politicalActorOps).filter(op=>{
  if(op?.op!=="set-government")return false;
  try{return Boolean(JSON.parse(op.argsJson)?.electionResolution);}catch{return false;}
});
export const verifyElectionResolutionSources=(appliedEvents,persistedEvents)=>{
  const byId=new Map(list(persistedEvents).map(event=>[event.id,event]));
  for(const event of list(appliedEvents)){
    const expected=resolutionOps(event);
    if(!expected.length)continue;
    const actual=resolutionOps(byId.get(event.id));
    const signature=op=>JSON.stringify([op.polityKey,JSON.parse(op.argsJson)]);
    const remaining=actual.map(signature);
    for(const op of expected){
      const index=remaining.indexOf(signature(op));
      if(index<0)throw new Error("Applied election resolution lost its canonical source event: "+event.id);
      remaining.splice(index,1);
    }
  }
};
