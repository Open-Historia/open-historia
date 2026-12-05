/*! Open Historia - optional, non-authoritative budget composition assessment. */
import { treasuryBudgetContext,previewTreasuryBudgetComposition } from "../../runtime/nationalTreasuryBudgetReview.js";
import { BUDGET_CATEGORY_LIMIT,normalizeBudgetCategories,budgetCompositionView } from "../../runtime/treasuryBudgetComposition.js";
import { extractJsonPayload,unwrapMimickedToolCall } from "./jsonSalvage.js";
import { governmentSourceText,findExactGovernmentSource } from "../../runtime/recordedGovernmentSource.js";
import { OPENING_EVIDENCE_LIMIT,OPENING_EVIDENCE_TEXT_LIMIT } from "../../runtime/nationalTreasuryOpeningProvenance.js";
import { compareGameDates } from "../../runtime/gameDates.js";
import { eventHasAnyTag,STATS_ECONOMIC_TAGS } from "./statsEventEvidence.js";
const fail=message=>{throw new Error("Treasury: "+message);};
const exact=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const text=(value,max)=>{
  if(typeof value!=="string"||!value.trim()||value.length>max)fail("missing or oversized budget explanation");
  return value.trim();
};
const rows={type:"array",maxItems:BUDGET_CATEGORY_LIMIT,items:{type:"object",additionalProperties:false,
  required:["label","amountMinor"],properties:{label:{type:"string",maxLength:80},
    amountMinor:{type:"string",description:"Exact nonnegative 2026 USD cents, plain decimal string."}}}};
export const TREASURY_BUDGET_ASSESSMENT_TOOL={
  name:"submit_treasury_budget_composition",description:"Propose an optional estimated composition of the assessed ordinary fiscal rates. No state change.",
  schema:{type:"object",additionalProperties:false,required:["status","reason"],properties:{
    status:{type:"string",enum:["estimate","insufficient"]},reason:{type:"string",maxLength:1000},
    estimate:{type:"object",additionalProperties:false,required:["revenue","expenditure","basis","uncertainty","sourceIds"],properties:{
      revenue:rows,expenditure:rows,basis:{type:"string",maxLength:2000},uncertainty:{type:"string",maxLength:1000},
      sourceIds:{type:"array",maxItems:OPENING_EVIDENCE_LIMIT,items:{type:"string"}},
    }},
  }},
};
export function treasuryBudgetAssessmentRequest(capture){
  const {actor,resolve,monthlyCashFlows,account,treasury,rateId}=treasuryBudgetContext(capture);
  const {world,game}=capture;
  const events=Array.isArray(capture.events)?capture.events:[];
  const counts=new Map();for(const e of events)counts.set(e?.id,(counts.get(e?.id)??0)+1);
  const activeRate=treasury.settlement.rateAmendments?.find(r=>r.id===rateId);
  const sources=events.filter(e=>counts.get(e?.id)===1&&typeof e?.id==="string"&&e.id.length<=240
    &&governmentSourceText(e).length<=OPENING_EVIDENCE_TEXT_LIMIT
    &&findExactGovernmentSource({events:[e],sourceId:e.id,expectedSource:governmentSourceText(e),currentDate:game.gameDate,actor,resolve}))
    .sort((a,b)=>Number(b.id===activeRate?.sourceEventId)-Number(a.id===activeRate?.sourceEventId)||Number(eventHasAnyTag(b,STATS_ECONOMIC_TAGS))-Number(eventHasAnyTag(a,STATS_ECONOMIC_TAGS))||compareGameDates(b.date,a.date))
    .slice(0,OPENING_EVIDENCE_LIMIT).map(e=>({id:e.id,expectedSource:governmentSourceText(e)}));
  return {tool:TREASURY_BUDGET_ASSESSMENT_TOOL,sources,monthlyCashFlows,
    systemPrompt:[
      "Estimate an optional composition of ONE government's existing assessed ordinary fiscal rates in a strategy simulation. This is a draft for review, not a budget change, actual payment ledger, or audited accounts.",
      "Use historically and scenario-appropriate categories, e.g. customs, excises, land or income taxes, military, education, administration, welfare where relevant. Do not impose a modern template on a different era. Categories within each side must be mutually exclusive, without subtotal rows. Use short clear labels in the language of the campaign.",
      "Amounts are exact nonnegative constant-2026 USD cents per 30 game days, as plain decimal strings. For each side the category sum MUST be at most its supplied fixed total. You may leave part or all of either side unclassified if uncertain; the engine computes the residual. Do not include a residual row, invented zeros, separately booked Projects, loan principal or interest, one-off payments, reparations or Agreement transfers. Do not propose a changed total or use GDP as a budget.",
      "When revising an earlier assessment, preserve still-current categories unless there is a defensible reason to revise them. Stale categories are historical only. Prefer documented allocations in the supplied canon. Where exact categories are absent, a plausible era-appropriate model estimate is acceptable if assumptions and uncertainty are explicit. Never claim it is verified. Cite only exact supplied event IDs, or [] if no event supports it. If nothing defensible can be estimated, return status insufficient and reason only.",
      "Return status estimate, reason, and estimate containing revenue and expenditure arrays of {label,amountMinor}, basis, uncertainty, sourceIds. Basis belongs only inside estimate. No other fields.",
    ].join("\n"),
    userMessage:JSON.stringify({government:actor,date:game.gameDate,scenarioStart:game.startDate??null,
      monthlyCashFlows:Object.fromEntries(Object.entries(monthlyCashFlows).map(([k,v])=>[k,String(v)])),
      activeRate:activeRate?{effectiveDate:activeRate.effectiveDate,sourceEventId:activeRate.sourceEventId}:null,
      previousComposition:account.budgetComposition?(()=>{
        const {assessment,...sides}=budgetCompositionView(account,treasury.settlement,game.gameDate);
        return {...sides,assessment:{kind:assessment.kind,asOfDate:assessment.asOfDate,basis:assessment.basis,uncertainty:assessment.uncertainty}};
      })():null,
      openingBasis:account.openingAssessment?{basis:account.openingAssessment.basis,uncertainty:account.openingAssessment.uncertainty}:null,
      macroContext:world.countryStats?.[actor]?.economy??null,
      scenarioRules:String(world.simulationRules??"").slice(0,4000),
      authorStartingBriefing:String(world.startingTimelineText??"").slice(0,5000),
      prehistorySummary:String(world.prehistory?.summary??"").slice(0,2000),
      ownProjectContext:(world.projects??[]).filter(p=>resolve(p.ownerCode||actor)===actor).slice(0,12)
        .map(p=>({name:p.name,status:p.status,monthlyCost:p.plan?.monthlyCost})),
      recordedEvidence:sources.map(s=>JSON.parse(s.expectedSource))})};
}
export function readTreasuryBudgetAssessment(value,request){
  if(value?.status==="estimate"&&Object.hasOwn(value,"basis")&&exact(value,["status","reason","estimate","basis"])
    &&exact(value.estimate,["revenue","expenditure","basis","uncertainty","sourceIds"])){
    const a=text(value.estimate.basis,2000),b=text(value.basis,2000);
    value={status:value.status,reason:value.reason,estimate:{...value.estimate,basis:text(a===b?a:a+"\n\n"+b,2000)}};
  }
  const reason=text(value?.reason,1000);
  if(value?.status==="insufficient"){
    if(!exact(value,["status","reason"]))fail("invalid insufficient budget response");
    return {status:"insufficient",reason};
  }
  if(value?.status!=="estimate"||!exact(value,["status","reason","estimate"])
    ||!exact(value.estimate,["revenue","expenditure","basis","uncertainty","sourceIds"]))fail("invalid budget estimate fields");
  const e=value.estimate;
  const revenue=normalizeBudgetCategories(e.revenue,request.monthlyCashFlows.revenueMinor).categories;
  const expenditure=normalizeBudgetCategories(e.expenditure,request.monthlyCashFlows.ordinaryExpenditureMinor).categories;
  if(!revenue.length&&!expenditure.length)fail("estimate contains no budget categories; return insufficient instead");
  if(!Array.isArray(e.sourceIds)||e.sourceIds.length>OPENING_EVIDENCE_LIMIT||new Set(e.sourceIds).size!==e.sourceIds.length)
    fail("invalid budget source IDs");
  const sources=e.sourceIds.map(id=>{
    const row=request.sources.find(s=>s.id===id);if(!row)fail("budget estimate cited an unavailable source");
    return {sourceId:row.id,expectedSource:row.expectedSource};
  });
  return {status:"estimate",reason,command:{revenue,expenditure,basis:text(e.basis,2000),uncertainty:text(e.uncertainty,1000),sources}};
}
export async function requestTreasuryBudgetAssessment({capture,ask,expectedOwner,expectedScope,signal}){
  signal?.throwIfAborted();
  const first=await capture();signal?.throwIfAborted();
  if((expectedOwner&&first.actor!==expectedOwner)||(expectedScope&&(first.campaignId!==expectedScope.campaignId||first.gameUrl!==expectedScope.gameUrl)))
    fail("selected government or campaign changed before budget assessment");
  const context=treasuryBudgetContext(first),request=treasuryBudgetAssessmentRequest(first);
  const check=async()=>{
    const latest=await capture();signal?.throwIfAborted();
    if(first.campaignId!==latest.campaignId||first.gameUrl!==latest.gameUrl
      ||JSON.stringify(context.stamp)!==JSON.stringify(treasuryBudgetContext(latest).stamp)
      ||request.userMessage!==treasuryBudgetAssessmentRequest(latest).userMessage)fail("campaign changed during budget assessment; request a fresh estimate");
    return latest;
  };
  const decode=response=>readTreasuryBudgetAssessment(response?.toolInput??unwrapMimickedToolCall(
    extractJsonPayload(typeof response==="string"?response:response?.rawText),request.tool.name),request);
  const response=await ask(request,signal);signal?.throwIfAborted();
  let proposal;
  try{proposal=decode(response);}
  catch(error){
    if(!String(error?.message).startsWith("Treasury: "))throw error;
    await check();
    const retry=await ask({...request,systemPrompt:request.systemPrompt+"\nPrevious draft rejected: "+error.message+
      ". Return a complete valid response. Leave the unclassified remainder to the engine."},signal);
    signal?.throwIfAborted();proposal=decode(retry);
  }
  const latest=await check();
  if(proposal.status==="insufficient")return proposal;
  return {status:"estimate",reason:proposal.reason,ticket:{campaignId:latest.campaignId,gameUrl:latest.gameUrl,
    review:previewTreasuryBudgetComposition({...latest,command:proposal.command})}};
}
