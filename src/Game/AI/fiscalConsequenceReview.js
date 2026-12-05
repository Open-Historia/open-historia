/*! Open Historia - bounded fiscal consequence review and native provisional admission. */
import {normalizeEvents} from "../../runtime/gameState.js";
import {nationalTreasuryView} from "../../runtime/nationalTreasuryView.js";
import {normalizeOrdinaryFiscalEffect,normalizeFiscalClaim,fiscalClaimMatchesEffect,ordinaryFiscalAction,planOrdinaryFiscalEffects} from "../../runtime/ordinaryFiscalEffect.js";
import {acceptedFiscalActionReview} from "../../runtime/fiscalActionTurn.js";
import {buildOwnerAliasMap,createOwnerResolver,toCountryName} from "../../runtime/ownerNames.js";
import {eventAgencyStructureReason} from "../../runtime/eventAgency.js";
import {playerAgencyViolationReason,bindWorldEventAuthorityRefs} from "./nativeWorldIntegrity.js";
import {TIMELINE_CONSEQUENCE_LIMITS} from "./timelineConsequenceWire.js";
const list=value=>Array.isArray(value)?value:[];
const clean=value=>typeof value==="string"?value.replace(/\s+/g," ").trim():"";
const exact=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const enabled=context=>context&&["jump","auto"].includes(context.mode)&&context.shared===false&&context.unseen===false
 &&!context.world?.activeInteractive&&nationalTreasuryView(context.world,context.game).status==="settled";
const normalized=event=>normalizeEvents([{...event,source:event.source||"ai"}])[0];
const sourceValid=(event,context)=>!eventAgencyStructureReason(event.agency)&&!playerAgencyViolationReason(event,{
 world:context.world,gameCountry:context.game.country,actions:context.actions,chats:context.chats??[],
});
// Project the existing native authority binder on a clone, not on the accepted
// event. Explicit malformed/contradictory agency cannot be laundered by it.
const projected=(event,context)=>{
 if(!sourceValid(event,context))return null;
 if(event.agency!=null)return normalized(event);
 const copy={events:[structuredClone(event)]};
 bindWorldEventAuthorityRefs(copy,{world:context.world,gameCountry:context.game.country,actions:context.actions,chats:context.chats??[]});
 const bound=copy.events[0];
 return sourceValid(bound,context)?normalized(bound):null;
};
const repairable=event=>event.fiscalEffect!==undefined&&!normalizeOrdinaryFiscalEffect(event.fiscalEffect);
const submission=event=>JSON.stringify([event.fiscalEffect??null,event.fiscalEffectIncomplete===true,event.fiscalClaim??null]);
const nativePlan=(context,events)=>{
 try{
  if(!enabled(context))return [];
  const all=[...list(context.previousEvents),...list(events)].filter(event=>event?.id);
  // Reject rather than let normalization mint a fresh address or normalize a
  // contradictory authority into a valid-looking receipt.
  const hasFiscal=event=>event.fiscalEffect!==undefined||event.fiscalOutcome!==undefined;
  const projections=all.map(event=>hasFiscal(event)?projected(event,context):null);
  // Preserve every other event for duplicate and project-conflict checks, even
  // if it does not have admissible fiscal provenance.
  const shaped=all.map((event,i)=>projections[i]??normalized(event)).filter(Boolean);
  const inputs={...context,events:shaped,allEvents:shaped,priorEvents:context.priorEvents??[],
   blockedSourceIds:[...list(context.blockedSourceIds),...all.filter((e,i)=>(e.fiscalEffect!==undefined||e.fiscalOutcome!==undefined)&&!projections[i]).map(e=>e.id)]};
  const reviewed=acceptedFiscalActionReview(inputs);
  const ordinary=planOrdinaryFiscalEffects(inputs,reviewed?.review).accepted.map(row=>row.event.id);
  const reviewedIds=[...list(reviewed?.review?.outcomes),...list(reviewed?.review?.cashOutcomes)]
   .map(row=>row.sourceEventId).filter(id=>!inputs.blockedSourceIds.includes(id));
  return [...reviewedIds,...ordinary];
 }catch{return [];}
};
export const admittedFiscalConsequenceIds=(context,events)=>{
 if(!context||![...list(context.previousEvents),...list(events)].some(event=>event?.fiscalEffect!==undefined||event?.fiscalOutcome!==undefined))return new Set();
 return new Set(nativePlan(context,events));
};
const ownSourceScope=(event,context,resolve,owner)=>{
 if(!event||!event.id||event.source!=="ai"||!event.playerRelated||event.audience?.length||!event.agency
  ||event.kind==="interactive"||event.kind==="espionage"||event.fiscalOutcome!==undefined||event.impacts?.projectOps?.length)return null;
 const own=name=>resolve(toCountryName(name))===owner;
 const orders=list(context.actions).filter(a=>ordinaryFiscalAction(a)&&(!a.ownerCode||own(a.ownerCode))
  &&event.impacts?.actionIds?.includes(a.id)&&event.agency.sovereignActors?.some(row=>own(row.polity)&&row.authority==="player-order"&&row.authorityRef===a.id));
 if(orders.length===1&&context.clearActions===true)return {actionId:orders[0].id};
 if(event.impacts?.actionIds?.length||event.agency.sovereignPolity||event.agency.sovereignActors?.length||!list(event.concerns).some(own))return null;
 if(!["canonical-process","delegated-routine","endogenous-domestic","external-consequence"].includes(event.agency.authority))return null;
 return {actionId:""};
};
// Retrieval signal only. Never read a monetary delta from this macro statistic.
const hasOwnBudgetChange=(event,resolve,owner)=>list(event.impacts?.polityChanges).some(change=>
 resolve(toCountryName(change.code||change.countryCode||change.polityKey||change.country||change.name))===owner
 &&(Object.hasOwn(change.stats?.backend??{},"budgetBalance")||Object.hasOwn(change.stats?.economy??{},"budgetBalance")));
export function buildFiscalConsequenceReview(candidate,context,{allowStandaloneReview,existingReview}={}){
 if(!context?.directive||!enabled(context))return null;
 const events=list(candidate.events),resolve=createOwnerResolver(buildOwnerAliasMap(context.world.polityOverrides)),owner=resolve(toCountryName(context.game.country));
 const candidates=[];
 for(const [index,raw] of events.entries()){
  if(!raw?.id||events.filter(e=>e.id===raw.id).length!==1||(raw.fiscalEffect!==undefined&&!repairable(raw)))continue;
  const event=projected(raw,context),scope=ownSourceScope(event,context,resolve,owner);
  if(!scope||!event.description||event.description.length>5000||context.blockedSourceIds?.includes(event.id))continue;
  const claim=normalizeFiscalClaim(raw.fiscalClaim,event.description);
  const macro=hasOwnBudgetChange(event,resolve,owner)||hasOwnBudgetChange(raw,resolve,owner);
  const malformed=repairable(raw);
  const incomplete=raw.fiscalEffectIncomplete===true;
  if(malformed&&raw.fiscalEffect?.actionId!==scope.actionId)continue;
  if(!claim&&!malformed&&!incomplete&&!(macro&&(allowStandaloneReview||existingReview))&&!(existingReview&&list(event.tags).includes("Economy")))continue;
  // A missing agency with multiple cited orders needs an exact fiscal citation,
  // not a guess about which action authorized money.
  if(!raw.agency&&scope.actionId&&!malformed&&list(raw.impacts?.actionIds).filter(id=>list(context.actions).some(a=>ordinaryFiscalAction(a)&&a.id===id)).length!==1)continue;
  candidates.push({eventId:event.id,eventNumber:index+1,scope,claim,submitted:submission(raw),priority:claim||malformed||incomplete?0:macro?1:2,
   date:event.date,title:event.title,description:event.description,agency:event.agency});
 }
 const selected=candidates.sort((a,b)=>a.priority-b.priority||a.eventNumber-b.eventNumber).slice(0,TIMELINE_CONSEQUENCE_LIMITS.fiscalRepairs);
 if(!selected.length)return null;
 return {context,targets:selected,blocks:selected.map(({priority,submitted,...row})=>row),contextText:context.directive,
  instruction:"Fiscal review is separate from political repairs. For each offered fiscal target, return fiscalRepairs only if its unchanged narrative explicitly establishes a realized quantified change of the existing own-government recurring rates or a one-off cash movement. Use the exact eventId and eventNumber. Complete the effect with the supplied actionId (empty for non-sovereign consequences), exact signed USD-2026 cents and effective date supported by the narrative, and verbatim source basis. If a fiscal claim is present, preserve its lane and exact basis. For delegated routine supply the exact prior policy event and verbatim policy mandate. Never derive cash from a macro budgetBalance or GDP, invent a date or monetary amount, add a new decision, infer a realized result from a forecast, rewrite the event, or repeat a previously booked amount. Omit unsupported repairs. Respect the ordinary fiscal context limits."};
}
export function applyFiscalConsequenceReview(candidate,review,rows){
 const rejected=[],result={applied:0,rejected},refuse=(id,reason)=>rejected.push({eventId:clean(id),reason});
 if(!review?.targets?.length||!Array.isArray(rows)||rows.length>TIMELINE_CONSEQUENCE_LIMITS.fiscalRepairs){
  refuse("","Malformed, oversized or unoffered fiscal review withheld.");return result;
 }
 const events=list(candidate.events),context=review.context;
 for(const row of rows){
  const target=review.targets.find(t=>t.eventId===row?.eventId),event=target&&events[target.eventNumber-1];
  const effect=normalizeOrdinaryFiscalEffect(row?.effect);
  if(!exact(row,["eventId","eventNumber","effect"])||!target||row.eventNumber!==target.eventNumber||event?.id!==target.eventId
   ||rows.filter(r=>r?.eventId===row.eventId).length!==1||submission(event)!==target.submitted||(event.fiscalEffect!==undefined&&!repairable(event))||!effect
   ||clean(event.description)!==clean(target.description)||event.date!==target.date||effect.actionId!==target.scope.actionId
   ||target.claim&&!fiscalClaimMatchesEffect(target.claim,effect)){
   refuse(row?.eventId,"Fiscal repair has no exact missing source, unchanged narrative or compatible claim.");continue;
  }
  const old=admittedFiscalConsequenceIds(context,events);
  const trial=events.map(e=>{
   if(e!==event)return e;
   const next={...e,fiscalEffect:effect};
   delete next.fiscalEffectIncomplete;
   return next;
  });
  const admitted=admittedFiscalConsequenceIds(context,trial);
  if(!admitted.has(event.id)||[...old].some(id=>!admitted.has(id))){
   refuse(event.id,"Fiscal repair refused by native admission or would displace an independently admitted source.");continue;
  }
  event.fiscalEffect=effect;delete event.fiscalEffectIncomplete;result.applied++;
 }
 return result;
}
