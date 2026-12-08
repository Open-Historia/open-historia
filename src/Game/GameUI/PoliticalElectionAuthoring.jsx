/*! Shared editor for the existing government.nextElection field. */
import React from "react";
import { electionDateWindow, electionScheduleLabel, ELECTION_KINDS, normalizeElectionSchedule } from "../../runtime/electionSchedule.js";
import { authoringInputStyle, authoringOptionStyle, authoringLabelStyle } from "./scenarioAuthoringStyles.js";
import { uiString } from "../../runtime/translator.js";

const kinds = {"legislative":"Legislature","head-of-state":"Head of state","head-of-government":"Head of government","unspecified":"Unspecified"};
const statuses = {"scheduled":"Planned","suspended":"Suspended","none":"None","unknown":"Unknown"};

export default function PoliticalElectionAuthoring({draft,edit,editing=true}) {
  const schedule = draft.nextElectionSchedule;
  const window = electionDateWindow(draft.nextElection);
  const legacyKind = ELECTION_KINDS.includes(draft.nextElectionKind) ? draft.nextElectionKind : "unspecified";
  const update = patch => edit("nextElectionSchedule",{...schedule,...patch});
  const label = (name,control) => <label style={{...authoringLabelStyle,display:"grid",gap:4}}>{uiString(name)}{control}</label>;
  const select = (name,value,choices,onChange) => label(name,<select style={authoringInputStyle} value={value} onChange={e=>onChange(e.target.value)}>{Object.entries(choices).map(([k,v])=><option key={k} value={k} style={authoringOptionStyle}>{uiString(v)}</option>)}</select>);
  if (!editing) return <div><small>Next election</small><p data-no-translate>{schedule ? electionScheduleLabel(schedule)||"?" : draft.nextElection||"?"}</p>{schedule&&<small>{uiString(kinds[schedule.kind])}</small>}</div>;
  return <div style={{display:"grid",gap:6}}>
    {!schedule ? <>
      {label("Next election",<input style={authoringInputStyle} value={draft.nextElection||""} onChange={e=>edit("nextElection",e.target.value)}/>)}
      <button type="button" onClick={()=>edit("nextElectionSchedule",window?{status:"scheduled",kind:legacyKind,earliestDate:window.earliestDate,latestDate:window.latestDate}:{status:"unknown",kind:legacyKind,reason:""})}>Set structured election schedule</button>
    </> : <>
      {select("Status",schedule.status,statuses,status=>{
        const next={status,kind:schedule.kind};
        if(status==="scheduled"){next.earliestDate=schedule.earliestDate||window?.earliestDate||"";next.latestDate=schedule.latestDate||window?.latestDate||"";}
        else next.reason=schedule.reason||"";
        edit("nextElectionSchedule",next);
      })}
      {select("Type",schedule.kind,Object.fromEntries(ELECTION_KINDS.map(k=>[k,kinds[k]])),kind=>update({kind}))}
      {schedule.status==="scheduled"?<>
        {label("Earliest date",<input style={authoringInputStyle} value={schedule.earliestDate||""} onChange={e=>update({earliestDate:e.target.value})} placeholder="YYYY-MM-DD"/>)}
        {label("Latest date",<input style={authoringInputStyle} value={schedule.latestDate||""} onChange={e=>update({latestDate:e.target.value})} placeholder="YYYY-MM-DD"/>)}
      </>:label("Reason",<textarea style={authoringInputStyle} maxLength={500} value={schedule.reason||""} onChange={e=>update({reason:e.target.value})}/>)}
      {!normalizeElectionSchedule(schedule)&&<small role="status">Election schedule requires a valid date window or a reason for its status.</small>}
      <button type="button" onClick={()=>{edit("nextElection","");edit("nextElectionSchedule",null);}}>Clear</button>
    </>}
  </div>;
}
