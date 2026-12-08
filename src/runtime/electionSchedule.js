/*! Open Historia - canonical election schedule and transition validation. */
import { compareGameDates, gameDateDaysInMonth, formatGameDate, isCanonicalGameDate } from "./gameDates.js";
const clean=value=>typeof value==="string"?value.trim():"";
const cleanReason=value=>clean(value).replace(/\s+/g," ");
export const ELECTION_KINDS=Object.freeze(["legislative","head-of-state","head-of-government","unspecified"]);

// Read exactly the precision the campaign established. Prose containing a year
// is not a date, and a month/year is not a deadline on its first day.
export const electionDateWindow=value=>{
  const raw=clean(value);
  if(!raw)return null;
  if(isCanonicalGameDate(raw))return {earliestDate:raw,latestDate:raw,precision:"day"};
  // Older authored scenarios store exact English date labels. Recognize only
  // a complete, unambiguous date, not arbitrary prose containing a year.
  const labelled=/^(\d{1,2})(st|nd|rd|th)? (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4,6})$/i.exec(raw);
  if(labelled){
    const day=Number(labelled[1]),year=Number(labelled[4]);
    const month=["january","february","march","april","may","june","july","august","september","october","november","december"].indexOf(labelled[3].toLowerCase())+1;
    const suffix=day%100>=11&&day%100<=13?"th":({1:"st",2:"nd",3:"rd"}[day%10]||"th");
    if((!labelled[2]||labelled[2].toLowerCase()===suffix)&&year>0&&day>0&&day<=gameDateDaysInMonth(year,month)){
      const date=formatGameDate({year,month,day});
      if(isCanonicalGameDate(date))return {earliestDate:date,latestDate:date,precision:"day"};
    }
    return null;
  }
  const range=raw.split("..");
  if(range.length===2 && range.every(isCanonicalGameDate) && compareGameDates(range[0],range[1])<=0){
    return {earliestDate:range[0],latestDate:range[1],precision:"range"};
  }
  const match=/^(-?\d{4,6})(?:-(\d{2}))?$/.exec(raw);
  if(!match)return null;
  const year=Number(match[1]),month=match[2]?Number(match[2]):null;
  if(!year||Math.abs(year)>999999||(month!==null&&(month<1||month>12)))return null;
  const earliestDate=formatGameDate({year,month:month??1,day:1});
  const latestDate=formatGameDate({year,month:month??12,day:month===null?31:gameDateDaysInMonth(year,month)});
  // Refuse ambiguous padding and out-of-contract spellings.
  if((month===null?earliestDate.slice(0,-6):earliestDate.slice(0,-3))!==raw)return null;
  return {earliestDate,latestDate,precision:month===null?"year":"month"};
};


// The existing government.nextElection field is the sole schedule authority.
// Strings are retained verbatim (apart from whitespace), including old prose.
// New typed schedules are validated without guessing dates or election kind.
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o??{},k);
const record=v=>v&&typeof v==="object"&&!Array.isArray(v);
const statuses=["scheduled","suspended","none","unknown"];
export const normalizeElectionSchedule=value=>{
  if(typeof value==="string")return cleanReason(value)||null;
  if(!record(value)||!statuses.includes(value.status)||!ELECTION_KINDS.includes(value.kind))return null;
  if(Object.keys(value).some(key=>!["status","kind","earliestDate","latestDate","reason"].includes(key)))return null;
  const {status,kind}=value;
  const reason=cleanReason(value.reason);
  if(own(value,"reason")&&(!reason||reason.length>500))return null;
  if(status==="scheduled"){
    if(!isCanonicalGameDate(value.earliestDate)||!isCanonicalGameDate(value.latestDate)||compareGameDates(value.earliestDate,value.latestDate)>0)return null;
    return {status,kind,earliestDate:value.earliestDate,latestDate:value.latestDate,...(reason?{reason}:{})};
  }
  if(own(value,"earliestDate")||own(value,"latestDate")||!reason)return null;
  return {status,kind,reason};
};
export const electionObligationOf=government=>{
  const schedule=normalizeElectionSchedule(government?.nextElection);
  if(!schedule)return null;
  const typed=record(schedule);
  if(typed&&schedule.status!=="scheduled")return null;
  const window=typed?{earliestDate:schedule.earliestDate,latestDate:schedule.latestDate,precision:schedule.earliestDate===schedule.latestDate?"day":"range"}:electionDateWindow(schedule);
  if(!window)return null;
  const kind=typed?schedule.kind:ELECTION_KINDS.includes(government?.nextElectionKind)?government.nextElectionKind:"unspecified";
  return {...window,kind,id:`election:${kind}:${window.earliestDate}..${window.latestDate}`};
};
export const electionScheduleLabel=value=>{
  const s=normalizeElectionSchedule(value);
  if(typeof s==="string")return s;
  if(!s)return "";
  if(s.status==="scheduled")return s.earliestDate===s.latestDate?s.earliestDate:`${s.earliestDate}..${s.latestDate}`;
  return `${{suspended:"Suspended",none:"No election scheduled by the constitution",unknown:"Next election date unknown"}[s.status]}: ${s.reason}`;
};

// At the generated-wire boundary only: a non-held resolution has one
// explicit reason, which the canonical successor must also retain. Missing
// duplicated text is not a new decision. An explicit (even blank or wrong)
// successor reason is never overwritten, and the unchanged strict validator
// still checks all dates, identity, kind, outcome and reason consistency.
export const carryElectionResolutionReason=(schedule,resolution)=>{
  if(!record(schedule)||own(schedule,"reason")||!record(resolution)||
    !["deferred","suspended","superseded"].includes(resolution.outcome)||
    !clean(resolution.reason)||clean(resolution.reason).length>500)return schedule;
  const next={...schedule,reason:resolution.reason};
  return normalizeElectionSchedule(next)?next:schedule;
};

export const validateElectionChangeShape=operation=>{
  const patch=operation.patch;
  if(own(patch,"nextElection")&&patch.nextElection!==null&&typeof patch.nextElection!=="string"&&normalizeElectionSchedule(patch.nextElection)===null)return "nextElection requires a nonempty legacy string, a valid typed schedule, or explicit null.";
  if(own(patch,"nextElectionKind"))return "Election kind belongs in a typed nextElection schedule.";
  if(!own(operation,"electionResolution"))return "";
  const r=operation.electionResolution;
  if(!record(r)||!clean(r.id)||!["held","deferred","suspended","superseded"].includes(r.outcome)||!ELECTION_KINDS.includes(r.kind)||!clean(r.reason)||clean(r.reason).length>500)return "electionResolution requires obligation id, outcome, election kind and a nonempty reason (max 500 characters).";
  if(!own(patch,"nextElection")||!record(patch.nextElection))return "An election resolution must explicitly write its next typed schedule, including unknown when the next date is not established.";
  if(r.outcome==="held"&&r.kind==="unspecified")return "A held election requires its actual election kind.";
  return "";
};

export const ELECTION_RESOLUTION_REQUIRED = "Changing an established election obligation requires an explicit electionResolution.";

// Native state-dependent guard. Old string-only operations can still replay;
// new generated timeline writes can opt into the stricter legacy guard.
export const validateElectionScheduleChange=(government,operation,{strictLegacy=false,eventDate=""}={})=>{
  const patch=operation.patch;
  const r=operation.electionResolution;
  if(!own(patch,"nextElection"))return "";
  const previous=normalizeElectionSchedule(government?.nextElection);
  const next=normalizeElectionSchedule(patch.nextElection);
  const old=electionObligationOf(government);
  const same=JSON.stringify(previous)===JSON.stringify(next);
  if(!r){
    if(same)return "";
    if(old&&(strictLegacy||record(previous)||record(next)))return ELECTION_RESOLUTION_REQUIRED;
    if(record(previous)&&!record(next))return "A structured election schedule cannot be replaced with unstructured text or null.";
    if(record(previous)&&previous.status!=="scheduled"&&!cleanReason(next?.reason))return "Changing a non-scheduled election state requires an explicit reason.";
    return "";
  }
  if(!old||r.id!==old.id)return "Election resolution does not address the current obligation.";
  if(old.kind!=="unspecified"&&r.kind!==old.kind)return "Election resolution kind does not match the current obligation.";
  if(same)return "Election resolution must change the obligation.";
  const successor=electionObligationOf({nextElection:next});
  if(successor?.id===old.id)return "Election resolution must not recreate the same obligation.";
  if(successor&&isCanonicalGameDate(eventDate)&&compareGameDates(successor.earliestDate,eventDate)<=0)return "The successor election window must start after the resolution event date.";
  if(r.outcome!=="held"&&cleanReason(next.reason)!==cleanReason(r.reason))return "The successor schedule must retain the resolution reason.";
  if(r.outcome==="deferred"){
    if(!successor||compareGameDates(successor.latestDate,old.latestDate)<=0||successor.kind!==r.kind)return "Deferral requires a later scheduled window of the same election kind.";
  }else if(r.outcome==="suspended"){
    if(next.status!=="suspended"||next.kind!==r.kind)return "Suspension requires a suspended schedule of the same election kind.";
  }else if(r.outcome==="held"){
    if(!["scheduled","unknown"].includes(next.status))return "A held election requires a scheduled or explicitly unknown successor.";
  }else if(!["scheduled","none","unknown"].includes(next.status)){
    return "Supersession requires an explicit replacement, abolition, or unknown schedule.";
  }
  return "";
};
