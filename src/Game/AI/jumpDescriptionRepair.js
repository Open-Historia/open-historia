/*! Open Historia - repair missing event prose without rewriting canonical effects. */
import { isCanonicalGameDate } from "../../runtime/gameDates.js";
const text = value => typeof value === "string" ? value.trim() : "";
const list = value => Array.isArray(value) ? value : [];
export const JUMP_DESCRIPTION_REPAIR_TOOL = Object.freeze({
  name:"submit_event_descriptions",
  description:"Write only the missing descriptions for the supplied fixed events.",
  schema:{type:"object",properties:{descriptions:{type:"array",maxItems:32,items:{type:"object",properties:{eventNumber:{type:"integer",minimum:1},description:{type:"string"}},required:["eventNumber","description"],additionalProperties:false}}},required:["descriptions"],additionalProperties:false},
});

export const buildJumpDescriptionRepair = (candidate, scriptedBeats = []) => {
  const events=list(candidate?.events), targets=[];
  if (!events.length) return null;
  for (const [index,event] of events.entries()) {
    if (!event || typeof event !== "object" || Object.hasOwn(event,"description")) continue;
    if (!isCanonicalGameDate(event.date) || !text(event.title) || !text(event.digest)) return null;
    const beat = text(event.scriptedBeat) && list(scriptedBeats).find(beat=>beat.id===event.scriptedBeat);
    // Keep a reference to the exact event for stale-response rejection, not a
    // mutable or guessed mapping by date or title.
    targets.push({eventNumber:index+1,event, evidence:{eventNumber:index+1,date:event.date,title:event.title,digest:event.digest,places:event.places,impacts:event.impacts,...(beat?{authoredBeat:beat}: {})}});
  }
  if (!targets.length || targets.length>32) return null;
  const userMessage=JSON.stringify(targets.map(target=>target.evidence));
  if (userMessage.length>40000) return null;
  return {targets,userMessage,systemPrompt:"Write the missing event descriptions only. The supplied event date, title, digest, authored beat and structured impacts are fixed campaign facts. Use the event's language. Write a concise narrative using only supported facts; do not invent outcomes, numbers, actors, actions or new impacts. Return exactly one description for each supplied eventNumber. Do not return or modify any other field."};
};

export const applyJumpDescriptionRepair = (candidate, request, payload) => {
  const targets=list(request?.targets), rows=payload?.descriptions;
  if (!targets.length || !Array.isArray(rows) || rows.length!==targets.length || Object.keys(payload).length!==1) return null;
  const replacements=new Map(), byNumber=new Map(targets.map(target=>[target.eventNumber,target]));
  for (const row of rows) {
    const target=byNumber.get(row?.eventNumber), description=text(row?.description);
    if (!target || replacements.has(row.eventNumber) || Object.keys(row).sort().join(",")!=="description,eventNumber" ||
        candidate.events[row.eventNumber-1]!==target.event || Object.hasOwn(target.event,"description") ||
        !description || description.length>4000) return null;
    replacements.set(row.eventNumber,description);
  }
  return {...candidate,events:candidate.events.map((event,index)=>replacements.has(index+1)?{...event,description:replacements.get(index+1)}:event)};
};
