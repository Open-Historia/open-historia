// Transport only: retain addressed terminal submissions from one provider
// response. Never combine competing event mutations or choose a winner.
export const TIMELINE_CONSEQUENCE_TOOL_NAME = "submit_timeline_consequences";
export const TIMELINE_CONSEQUENCE_LIMITS = Object.freeze({eventRepairs:8,electionRepairs:12,bindings:8,strategyRepairs:3,fiscalRepairs:3});
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = Object.keys(TIMELINE_CONSEQUENCE_LIMITS);
const failure = transportError => ({transportError});

export const collectTimelineConsequenceToolCalls = (calls,tool) => {
  if(tool?.name!==TIMELINE_CONSEQUENCE_TOOL_NAME)return null;
  const matching=(Array.isArray(calls)?calls:[]).filter(call=>call?.function?.name===tool.name);
  if(!matching.length)return null;
  // There cannot be more useful fragments than the total permitted rows.
  const {eventRepairs,electionRepairs,bindings}=TIMELINE_CONSEQUENCE_LIMITS;
  if(matching.length>eventRepairs+electionRepairs+bindings)
    return failure("Too many terminal consequence submissions.");
  const merged={eventRepairs:[],summary:""},summaries=[];
  for(const [index,call] of matching.entries()){
    let value;
    try{value=typeof call.function.arguments==="string"?JSON.parse(call.function.arguments):call.function.arguments;}
    catch{return failure("Malformed consequence submission "+(index+1)+".");}
    if(!record(value)||!Array.isArray(value.eventRepairs)||typeof value.summary!=="string"||
      Object.keys(value).some(key=>key!=="summary"&&!keys.includes(key)))
      return failure("Malformed consequence submission "+(index+1)+".");
    for(const key of keys){
      if(!Object.hasOwn(value,key))continue;
      const invalid=!Array.isArray(value[key])||(merged[key]?.length??0)+value[key].length>TIMELINE_CONSEQUENCE_LIMITS[key];
      // The optional review must not poison an otherwise well-formed native
      // correction. Refuse its entire family (including later fragments);
      // null is a refusal marker, not a valid strategy submission.
      if(["strategyRepairs","fiscalRepairs"].includes(key)&&(invalid||merged[key]===null||!tool.schema?.properties?.[key])){
        merged[key]=null;continue;
      }
      if(invalid)return failure("Consequence submission exceeds the "+key+" limit.");
      merged[key]=[...(merged[key]??[]),...value[key]];
    }
    summaries.push(value.summary);
  }
  // Summary is non-authoritative. Keep single-call semantics, bound the
  // combined receipt text, and retain every addressed row for native checks.
  merged.summary=matching.length===1?summaries[0]:summaries.join("\n").slice(0,4000);
  return merged;
};
