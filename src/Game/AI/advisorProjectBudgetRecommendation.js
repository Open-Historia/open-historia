/*! A review-only financial recommendation in legacy free-form Advisor chat. */
import { validateAgainstSchema } from "./gameplaySchemas.js";
import { parseUnambiguousContainer } from "./politicalWorldV3/factTransportJson.js";
import { prepareProjectBudgetAmendment } from "../../runtime/projectBudgetAuthority.js";

export const PROJECT_BUDGET_AMENDMENT_SCHEMA = {
  type: "object", additionalProperties: false,
  description: "Financial amendment to one existing own open Project; no change to benefits, historical expenditure or progress.",
  properties: {
    projectId: {type:"string",minLength:1,description:"Exact existing Project ID."},
    monthlyCeilingMinor: {anyOf:[{type:"integer",minimum:0,maximum:Number.MAX_SAFE_INTEGER},{type:"null"}],
      description:"Recommended new maximum monthly expenditure in constant-2026 USD cents; null explicitly recommends removing the ceiling. Omit to keep existing ceiling."},
    monthlyCost: {type:"number",minimum:0,maximum:1e15,description:"Optional recommended new base cost in constant-2026 USD per 30 days."},
    durationDays: {type:"integer",minimum:14,maximum:3650,description:"Optional revised total duration of unchanged work."},
  },
  required:["projectId"],
};

export const reviewAdvisorBudgetRecommendation = (proposal,context) => {
  const problem=validateAgainstSchema(PROJECT_BUDGET_AMENDMENT_SCHEMA,proposal,"$.projectBudget");
  if(problem)throw new Error(problem);
  return prepareProjectBudgetAmendment({...context,proposal});
};

// No lenient JSON recovery for monetary authority. Hide unclosed blocks
// during streaming; a malformed or duplicate block can never offer approval.
export const extractAdvisorBudgetRecommendation = (text,{streaming=false}={}) => {
  const opening=/(?:^|\r?\n)[ \t]{0,3}```projectbudget[ \t]*\r?\n/;
  const closing=/^[ \t]{0,3}```[ \t]*(?:\r?\n|$)/m;
  let rest=String(text ?? ""), found=0, proposal=null, problem="";
  while(true){
    const start=opening.exec(rest);
    if(!start)break;
    found++;
    const begin=start.index+start[0].length;
    const tail=rest.slice(begin);
    const close=closing.exec(tail);
    if(!close){
      rest=rest.slice(0,start.index);
      if(!streaming)problem="Project budget recommendation was incomplete.";
      break;
    }
    const raw=tail.slice(0,close.index);
    rest=rest.slice(0,start.index)+"\n\n"+tail.slice(close.index+close[0].length);
    if(streaming)continue;
    try{
      if(raw.length>16000)throw new Error("Project budget recommendation was oversized.");
      const value=parseUnambiguousContainer(raw.trim());
      if(!Array.isArray(value)||value.length!==1)throw new Error("Offer exactly one Project budget amendment.");
      const issue=validateAgainstSchema(PROJECT_BUDGET_AMENDMENT_SCHEMA,value[0],"$.projectBudget");
      if(issue)throw new Error(issue);
      proposal=value[0];
    }catch(error){problem=String(error.message||error);}
  }
  if(found>1&&!streaming)problem="Multiple Project budget recommendations require separate review.";
  return {rest,found:Boolean(found),proposal:streaming||problem?null:proposal,problem};
};
