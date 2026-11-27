/*! Open Historia - native election window and bounded attention planner. */
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { electionObligationOf } from "./electionSchedule.js";
export { electionDateWindow, electionObligationOf } from "./electionSchedule.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { powerTierForPolity } from "./powerStatus.js";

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
    "These are calendar windows from canonical Political World, not invented dates. Address deadlines in this segment and overdue elections; an open window does not require an immediate election. If an election is held, record its actual type and matching native political result. A legislative result does not itself appoint a cabinet; an executive result writes the correct office. Resolve a changed obligation using set-government argsJson with electionResolution:{id,outcome,kind,reason} (outcome held/deferred/suspended/superseded) and patch.nextElection:{status,kind,earliestDate,latestDate} (scheduled), or {status,kind,reason} (suspended/none/unknown). Unknown next date stays unknown. Do not invent a term or date.",
    ...lines,
    ...(plan.waiting?[ `${plan.waiting} additional eligible election windows remain in the native backlog and will receive later attention.` ]:[]),
  ].join("\n");
};
