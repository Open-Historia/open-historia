export const POLITICAL_CLAIM_EFFECTS = Object.freeze([
  "election",
  "election-schedule",
  "party-policy",
  "strategy",
  "government",
  "coalition",
  "leadership",
  "head-of-state",
  "head-of-government",
  "party-leadership",
  "system",
  "parties",
]);

// New provider-facing labels remove two ambiguous abbreviations. Both
// spellings retain the exact existing canonical obligation; no claim is erased
// or inferred from the presence/absence of a mutation.
const wireNames=Object.freeze({election:"legislative-election-result",government:"government-formation"});
export const POLITICAL_CLAIM_WIRE_EFFECTS=Object.freeze(POLITICAL_CLAIM_EFFECTS
  .filter(effect=>effect!=="leadership").map(effect=>Object.hasOwn(wireNames,effect)?wireNames[effect]:effect));
export const canonicalPoliticalClaimEffect=value=>
  Object.entries(wireNames).find(([,wire])=>wire===value)?.[0]??value;

// Strategy is national priorities, not independently owned faction policy or
// domestic pressure evidence. Explicit clearing is allowed.
export const POLITICAL_STRATEGY_CLAIM_FIELDS = Object.freeze(["goals","fears","ambitions"]);

// Event-local provider claim transport. The canonical numbered ledger remains strict.
const text = value => String(value ?? "").trim();
const list = value => Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
const key = value => text(value).replace(/\s+/g," ").toLowerCase();
const effects = new Set(POLITICAL_CLAIM_EFFECTS);

const corroboratedSchedule = (event, polity, kind, date, latestDate=date) => {
  const ops = [...list(event.politicalActorOps), ...list(event.impacts?.politicalActorOps)]
    .filter(op => key(op?.op) === "set-government" && key(op?.polityKey) === key(polity));
  const schedules = [];
  for (const op of ops) {
    let args;
    try { args = JSON.parse(op.argsJson); } catch { return false; }
    if (args?.patch && Object.hasOwn(args.patch,"nextElection")) schedules.push(args.patch.nextElection);
  }
  return schedules.length === 1 && schedules[0]?.status === "scheduled"
    && schedules[0].kind === kind && schedules[0].earliestDate === date && schedules[0].latestDate === latestDate;
};

// The event itself supplies the only address. Never accept invented effects,
// discard unrecognized fragments, or strip prose that could contradict a write.
export const localPoliticalClaimRows = (line,event) => {
  if (line.length > 4096) return [line];
  const parts=line.split(";");
  if (parts.length > 16) return [line];
  const rows=[];
  let polity="";
  for (const part of parts) {
    const fields=part.split("~").map(text);
    if (fields.length===2 && fields[0] && !/^\d+$/.test(fields[0])) polity=fields[0];
    else if (fields.length!==1 || !polity) return [line];
    const raw=fields.at(-1);
    const annotation=/^election-schedule\s*\(\s*typed\s+nextElection(?:\s*:\s*|\s+)(head-of-state|head-of-government|legislative)(?:\s*,\s*|\s+)(\d{4}-\d{2}-\d{2})\s*\)$/i.exec(raw)
      || /^election-schedule\s*:\s*nextElection\s+(head-of-state|head-of-government|legislative)\s+(\d{4}-\d{2}-\d{2})$/i.exec(raw);
    const tokens=annotation && corroboratedSchedule(event,polity,annotation[1].toLowerCase(),annotation[2])
      ? ["election-schedule"] : raw.split(",").map(key).map(canonicalPoliticalClaimEffect);
    if (!tokens.length || tokens.some(token=>!effects.has(token))) return [line];
    rows.push(polity+"~"+tokens.join(","));
  }
  return rows;
};

// The root claim omitted its event number, but includes the exact proposed
// schedule. Recover only when one event already carries that exact typed
// write; never select an event from narrative, a date alone, or a polity name.
export const resolveAnnotatedScheduleClaim = (line, events) => {
  const match=/^([^~;\r\n]+)~election-schedule~nextElection\s+(\d{4}-\d{2}-\d{2}),\s*kind\s+(head-of-state|head-of-government|legislative)$/i.exec(line);
  const object=/^([^~;\r\n]+)~election-schedule,\s*nextElection\s*\{([^{}~;\r\n]+)\}$/i.exec(line);
  let polity,date,kind,latestDate;
  if(match){
    polity=text(match[1]);date=latestDate=match[2];kind=match[3].toLowerCase();
  }else if(object){
    const pairs=object[2].split(",").map(field=>field.split(":").map(text));
    if(pairs.length!==4||pairs.some(pair=>pair.length!==2)||new Set(pairs.map(pair=>pair[0])).size!==4)return null;
    const schedule=Object.fromEntries(pairs);
    if(schedule.status!=="scheduled"||!["head-of-state","head-of-government","legislative"].includes(schedule.kind)||
        !/^\d{4}-\d{2}-\d{2}$/.test(schedule.earliestDate||"")||!/^\d{4}-\d{2}-\d{2}$/.test(schedule.latestDate||""))return null;
    polity=text(object[1]);date=schedule.earliestDate;latestDate=schedule.latestDate;kind=schedule.kind;
  }else return null;
  if(!polity||/^\d+$/.test(polity))return null;
  const matches=events.flatMap((event,index)=>event&&corroboratedSchedule(event,polity,kind,date,latestDate)?[index]:[]);
  if(matches.length!==1)return null;
  return {event:matches[0],row:(matches[0]+1)+"~"+polity+"~election-schedule"};
};
