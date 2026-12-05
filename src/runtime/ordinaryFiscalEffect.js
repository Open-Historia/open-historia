/*! Open Historia - ordinary authorized event fiscal effects. AGPL-3.0-or-later. */
import { compareGameDates,diffGameDays,isCanonicalGameDate } from "./gameDates.js";
import { eligibleGovernmentSource,governmentSourceText } from "./recordedGovernmentSource.js";
import { buildOwnerAliasMap,createOwnerResolver,toCountryName,ownerIdentityKey,isDissolvedPolity,isRealCountryName } from "./ownerNames.js";
import { isBelief } from "./projectEngine.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";

const fields=["actionId","effectiveDate","revenueDeltaMinor","ordinaryExpenditureDeltaMinor","cashDeltaMinor","basis"];
const signed=value=>typeof value==="string"&&/^(?:0|-?[1-9][0-9]{0,29})$/.test(value);
const identity=value=>typeof value==="string"&&value.length>0&&value.length<=240&&value===value.trim()&&![...value].some(ch=>ch.charCodeAt(0)<32);
const clean=value=>String(value??"").replace(/\s+/g," ").trim();
const evidence=value=>typeof value==="string"&&clean(value).length>=16&&value.length<=600;
const abs=n=>n<0n?-n:n;
const minor=n=>n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):n.toString();
const max=(a,b)=>a>b?a:b;
export const ORDINARY_FISCAL_EFFECT_LIMIT=8;
// A claim is evidence of an asserted consequence, never authorization or cash.
export function normalizeFiscalClaim(raw,description){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).length!==2
  ||!["rates","cash"].includes(raw.lane)||!evidence(raw.basis)||!clean(description).includes(clean(raw.basis)))return null;
 return {lane:raw.lane,basis:raw.basis};
}
export function fiscalClaimMatchesEffect(claim,effect){
 return Boolean(claim&&effect&&claim.lane===(effect.cashDeltaMinor==="0"?"rates":"cash")
  &&clean(claim.basis)===clean(effect.basis));
}
export function normalizeOrdinaryFiscalEffect(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||!fields.every(key=>Object.hasOwn(raw,key))
   ||Object.keys(raw).some(key=>!fields.includes(key)&&!["policyEventId","policyBasis"].includes(key))
   ||(raw.actionId!==""&&!identity(raw.actionId))
   ||Object.hasOwn(raw,"policyEventId")!==Object.hasOwn(raw,"policyBasis")
   ||(Object.hasOwn(raw,"policyEventId")&&(raw.actionId!==""||!identity(raw.policyEventId)||!evidence(raw.policyBasis)))
   ||!isCanonicalGameDate(raw.effectiveDate)||!fields.slice(2,5).every(key=>signed(raw[key]))
   ||!evidence(raw.basis))return null;
 const rate=raw.revenueDeltaMinor!=="0"||raw.ordinaryExpenditureDeltaMinor!=="0";
 if(rate===(raw.cashDeltaMinor!=="0"))return null;
 return Object.fromEntries([...fields,...(Object.hasOwn(raw,"policyEventId")?["policyEventId","policyBasis"]:[])].map(key=>[key,raw[key]]));
}
export const ordinaryFiscalFingerprint=event=>JSON.stringify([governmentSourceText(event),event.playerRelated,event.kind,event.audience??[],event.agency??null,
 event.source,event.concerns??[],event.impacts?.actionIds??[],event.impacts?.projectOps??[],event.fiscalOutcome??null,event.fiscalEffect??null,event.fiscalEffectIncomplete===true]);
export const ordinaryFiscalAction=action=>Boolean(action&&action.status==="planned"&&action.kind==="action"&&!action.unitRevert&&
 action.fiscalIntent===undefined&&action.fiscalApproval===undefined&&["manual","advisor"].includes(action.source)&&typeof action.text==="string"&&action.text.trim());
// Exact prior event, not an adviser forecast or a fabricated renewed Action.
const ownPolicy=(event,owner,resolve)=>Boolean(event?.source==="ai"&&eligibleGovernmentSource(event,owner,resolve)
 &&event.fiscalOutcome===undefined&&event.fiscalEffectIncomplete!==true
 &&event.agency?.sovereignActors?.some(row=>resolve(toCountryName(row.polity))===owner&&row.authority==="player-order"
   &&identity(row.authorityRef)&&event.impacts?.actionIds?.includes(row.authorityRef)));
const ownOperatingProject=(project,owner,resolve)=>project?.status==="active"&&project.established===true
 &&project.plan?.ongoing===true&&!isBelief(project)&&resolve(toCountryName(project.ownerCode||owner))===owner;
const projectMutated=(project,events)=>events.some(event=>(event.impacts?.projectOps??[]).some(op=>
 (op.projectId||op.project?.id)===project.id||ownerIdentityKey(op.name||op.project?.name)===ownerIdentityKey(project.name)));
export function ordinaryFiscalDirective(world,game,actions,previous,shared,priorEvents=[]){
 if(shared||world.activeInteractive)return "";
 const view=nationalTreasuryView(world,game);
 if(view.status!=="settled"||!view.monthlyCashFlows)return "";
 const already=previous.filter(event=>event.fiscalEffect).map(event=>event.fiscalEffect.actionId);
 const eligible=actions.filter(action=>ordinaryFiscalAction(action)&&!already.includes(action.id));
 const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides)),owner=resolve(toCountryName(game.country));
 const policyCandidates=priorEvents.filter(event=>ownPolicy(event,owner,resolve)&&isCanonicalGameDate(event.date)&&compareGameDates(event.date,game.gameDate)<=0)
  .sort((a,b)=>compareGameDates(b.date,a.date));
 // Prefer economic context for the bounded list without treating a category
 // tag as authority. An exact older source in the existing timeline is valid.
 const policies=[...new Map([...policyCandidates.filter(event=>event.tags?.includes("Economy")).slice(0,8),...policyCandidates.slice(0,8)]
  .map(event=>[event.id,event])).values()].map(({id,date,title,description})=>({id,date,title:String(title??"").slice(0,120),excerpt:clean(description).slice(0,280)}));
 const projects=(world.projects??[]).filter(project=>ownOperatingProject(project,owner,resolve)).slice(0,12).map(({id,name})=>({id,name:String(name??"").slice(0,160)}));
 const latest=view.pendingRates.at(-1);
 return "Ordinary fiscal consequences: when an accepted ordinary player order actually changes recurring government revenue or ordinary spending, or realizes a domestic one-off cash receipt/payment, include fiscalEffect on its resolving event. Cite its exact queued actionId in impacts.actionIds and bind player-order authority. State the realized monetary amounts in the narrative and copy the supporting sentence(s) into basis. All deltas are signed exact USD-2026 cents strings, per 30 days for rates, once for cash; zero means unchanged. Both rates may change atomically; use a separate event/order for one-off cash, never both lanes together. Do not book a forecast, approval ceiling, loan, debt service, project expenditure, private capital, treaty or reparation payment. Omit if no realized quantified effect. If the event explicitly establishes a quantified realized fiscal change but its structured effect is missing or uncertain, include fiscalClaim with lane rates or cash and exact source basis; this is a claim for completion, never a cash posting. Do not mark proposals or forecasts as realized. Without a fresh order use actionId as an empty string (no Action citation): delegated-routine in our jurisdiction may realize a prior authorized policy, with the exact prior policyEventId and policyBasis copied from its narrative; canonical-process may realize a benefit from an already operating own Project named by authorityRef, with no project operation; external-consequence or endogenous-domestic may change recurring tax revenue only, never create new expenditure or one-off cash. All such events must explicitly concern our government. Use neither policyEventId nor policyBasis for project or external/domestic effects. Do not book the same realization twice or infer cash from GDP/yield changes. Never repeat an earlier effect. Effective dates must follow the opening day and the event date (on or after event); recurring changes must follow the latest scheduled rate date. Cash must actually settle within the skip. Maximum eight ordinary effects, combined absolute rate change per side at most one quarter of the larger monthly opening rate; one-off absolute total at most that monthly scale. No negative resulting rates. Current/latest scheduled rates: "+JSON.stringify(latest?.monthlyCashFlows??view.monthlyCashFlows)+"; latest effective boundary: "+(latest?.effectiveDate??game.gameDate)+". Opening cash: "+view.liquidCashMinor+". Eligible ordinary action IDs: "+JSON.stringify(eligible.map(a=>a.id))+". Prior policy sources: "+JSON.stringify(policies)+". Operating own Projects: "+JSON.stringify(projects)+". Earlier segment effects: "+JSON.stringify(previous.filter(e=>e.fiscalEffect).map(e=>e.fiscalEffect))+".";
}

// Separate from the reviewed fiscal contract: validate the actual ordinary
// order and its accepted sovereign authority, not merely a model-cited ID.
// The quote establishes exact source identity, not independent historical truth.
function autonomousAuthority({world,game,event,effect,priorEvents,owner,resolve,allEvents}){
 const agency=event.agency;
 if(!agency?.principal||agency.principalKind==="polity"||agency.sovereignPolity||agency.sovereignActors?.length||event.impacts?.actionIds?.length
  ||resolve(toCountryName(agency.principal))===owner||isRealCountryName(toCountryName(agency.principal))
  ||Object.hasOwn(world.polityOverrides??{},resolve(toCountryName(agency.principal)))
  ||!event.concerns?.some(name=>resolve(toCountryName(name))===owner)
  ||["politicalActorOps","regionTransfers","regionClaims","regionControlOps","groupOps","institutionLifecycleOps","spyOps"].some(key=>event.impacts?.[key]?.length))return false;
 // Non-sovereign consequences do not authorize any fresh player decision.
 if(agency.authority==="delegated-routine"){
  if(agency.authorityRef||!["domestic-actor","organization","person","institution"].includes(agency.principalKind)
    ||resolve(toCountryName(agency.jurisdictionPolity))!==owner||!clean(agency.mandateBasis)
    ||!effect.policyEventId)return false;
  const prior=priorEvents.filter(row=>row.id===effect.policyEventId);
  return prior.length===1&&isCanonicalGameDate(prior[0].date)&&compareGameDates(prior[0].date,game.gameDate)<=0
   &&ownPolicy(prior[0],owner,resolve)&&compareGameDates(prior[0].date,event.date)<0
   &&clean(prior[0].description).includes(clean(effect.policyBasis))
   &&!prior[0].impacts?.projectOps?.length;
 }
 if(effect.policyEventId!==undefined)return false;
 if(agency.authority==="canonical-process"){
  const projects=(world.projects??[]).filter(project=>project.id===agency.authorityRef);
  // Only realized benefits of established own operating projects; project
  // costs and GDP/stat yields remain their existing native lanes.
  return projects.length===1&&ownOperatingProject(projects[0],owner,resolve)&&!projectMutated(projects[0],allEvents)
   &&BigInt(effect.revenueDeltaMinor)>=0n&&BigInt(effect.ordinaryExpenditureDeltaMinor)<=0n&&BigInt(effect.cashDeltaMinor)>=0n;
 }
 // Economic conditions may affect existing tax receipts without making a
 // sovereign choice. No invented government payments or new spending here.
 if(effect.cashDeltaMinor!=="0"||effect.ordinaryExpenditureDeltaMinor!=="0"||agency.authorityRef)return false;
 return agency.authority==="external-consequence"&&agency.principalKind==="exogenous-process"
  ||agency.authority==="endogenous-domestic"&&["domestic-process","domestic-actor","organization","person"].includes(agency.principalKind)
   &&resolve(toCountryName(agency.jurisdictionPolity))===owner;
}
export function ordinaryFiscalOutcome({world,game,event,action,toDate,rates,lastDate,priorEvents=[],allEvents=[event]}){
 const effect=normalizeOrdinaryFiscalEffect(event?.fiscalEffect);
 if(!effect||event.fiscalEffectIncomplete===true||event.fiscalOutcome!==undefined)return null;
 const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
 const owner=resolve(toCountryName(game.country));
 if(!owner||isDissolvedPolity(world,owner)||!event.playerRelated||event.audience?.length||["interactive","espionage"].includes(event.kind)||event.source!=="ai"
  ||event.impacts?.projectOps?.length
  ||(effect.actionId?(!ordinaryFiscalAction(action)||action.id!==effect.actionId||!eligibleGovernmentSource(event,owner,resolve)
   ||!event.impacts?.actionIds?.includes(action.id)||(action.ownerCode&&resolve(toCountryName(action.ownerCode))!==owner)
   ||!event.agency?.sovereignActors?.some(row=>resolve(toCountryName(row.polity))===owner&&row.authority==="player-order"&&row.authorityRef===action.id)):
   !autonomousAuthority({world,game,event,effect,priorEvents,owner,resolve,allEvents}))
  ||!isCanonicalGameDate(event.date)||compareGameDates(event.date,game.gameDate)<0||compareGameDates(event.date,toDate)>0
  ||compareGameDates(effect.effectiveDate,event.date)<0||compareGameDates(effect.effectiveDate,game.gameDate)<=0
  ||!clean(event.description).includes(clean(effect.basis)))return null;
 const scale=max(BigInt(rates.revenueMinor),BigInt(rates.ordinaryExpenditureMinor));
 const rev=BigInt(effect.revenueDeltaMinor),exp=BigInt(effect.ordinaryExpenditureDeltaMinor),cash=BigInt(effect.cashDeltaMinor);
 const common={...(effect.actionId?{actionId:action.id}:{sourceKind:"event"}),sourceEventId:event.id,effectiveDate:effect.effectiveDate};
 if(cash!==0n){
  if(abs(cash)>scale||compareGameDates(effect.effectiveDate,toDate)>0)return null;
  return {cash:true,outcome:{...common,deltaMinor:effect.cashDeltaMinor}};
 }
 const nextRev=BigInt(rates.revenueMinor)+rev,nextExp=BigInt(rates.ordinaryExpenditureMinor)+exp;
 if(abs(rev)*4n>scale||abs(exp)*4n>scale||nextRev<0n||nextExp<0n||nextRev>=10n**30n||nextExp>=10n**30n
  ||compareGameDates(effect.effectiveDate,lastDate)<=0||diffGameDays(event.date,effect.effectiveDate)>366)return null;
 return {cash:false,outcome:{...common,monthlyCashFlows:{revenueMinor:minor(nextRev),ordinaryExpenditureMinor:minor(nextExp)}}};
}

export function planOrdinaryFiscalEffects({world,game,events,actions,mode,shared,unseen,clearActions,toDate,priorEvents=[],blockedSourceIds=[],allEvents=events},reviewed){
 const candidates=events.filter(event=>event.fiscalEffect!==undefined);
 const rejected=[],accepted=[];
 if(!candidates.length)return {accepted,rejected};
 const view=nationalTreasuryView(world,game,{shared});
 if(!["jump","auto"].includes(mode)||shared!==false||unseen!==false||world.activeInteractive||view.status!=="settled"||!view.monthlyCashFlows)
  return {accepted,rejected:candidates.map(event=>({event,reason:"No authorized settled solo Treasury advance."}))};
 const latest=view.pendingRates.at(-1),openingRates=latest?.monthlyCashFlows??view.monthlyCashFlows;
 let rates=reviewed?.outcomes?.at(-1)?.monthlyCashFlows??openingRates;
 let lastDate=reviewed?.outcomes?.at(-1)?.effectiveDate??latest?.effectiveDate??game.gameDate;
 const journal=world.nationalTreasury.settlement,oldCash=journal.receipts.flatMap(row=>row.exceptionalTransactions??[]);
 const usedSources=new Set([...(journal.rateAmendments??[]).map(row=>row.sourceEventId),...oldCash.map(row=>row.sourceEventId),...blockedSourceIds,
  ...(world.projectFinance?.receipts??[]).map(row=>row.sourceEventId).filter(Boolean)]);
 // An exact repeated realization from the same mandate/process is not a
 // second payment. Distinct event IDs alone cannot authorize that repeat.
 const realization=(event,effect)=>JSON.stringify([event.agency?.authority,event.agency?.authorityRef??"",effect.policyEventId??"",clean(effect.basis)]);
 const bookedEffects=priorEvents.filter(event=>usedSources.has(event.id)&&event.fiscalEffect);
 const usedRealizations=new Set(bookedEffects.filter(event=>event.fiscalEffect.actionId==="").map(event=>realization(event,event.fiscalEffect)));
 const postedEvidence=new Set(bookedEffects.map(event=>clean(event.fiscalEffect.basis)));
 const usedActions=new Set([...oldCash.map(row=>row.actionId),...priorEvents.filter(event=>usedSources.has(event.id)).flatMap(event=>event.impacts?.actionIds??[]),
  ...(reviewed?.outcomes??[]).map(row=>row.actionId),...(reviewed?.cashOutcomes??[]).map(row=>row.actionId)]);
 for(const row of [...(reviewed?.outcomes??[]),...(reviewed?.cashOutcomes??[])])usedSources.add(row.sourceEventId);
 const limit=Math.min(ORDINARY_FISCAL_EFFECT_LIMIT,16-(reviewed?.outcomes?.length??0)-(reviewed?.cashOutcomes?.length??0));
 const scale=max(BigInt(openingRates.revenueMinor),BigInt(openingRates.ordinaryExpenditureMinor));
 let revTotal=0n,expTotal=0n,cashTotal=0n;
 for(const event of [...candidates].sort((a,b)=>compareGameDates(a.fiscalEffect?.effectiveDate,b.fiscalEffect?.effectiveDate))){
  const effect=normalizeOrdinaryFiscalEffect(event.fiscalEffect),matches=actions.filter(action=>action.id===effect?.actionId),action=matches[0];
  const bound=effect&&(effect.actionId?clearActions===true&&matches.length===1&&!usedActions.has(action.id)
   &&candidates.filter(row=>row.fiscalEffect?.actionId===action.id).length===1:
   !usedRealizations.has(realization(event,effect))&&!postedEvidence.has(clean(effect.basis))
   &&!candidates.some(other=>other.fiscalEffect?.actionId&&clean(other.fiscalEffect.basis)===clean(effect.basis)));
  const result=bound&&events.filter(row=>row.id===event.id).length===1&&!usedSources.has(event.id)
   &&!priorEvents.some(row=>row.id===event.id)
   &&ordinaryFiscalOutcome({world,game,event,action,toDate,rates,lastDate,priorEvents,allEvents});
  if(!result||accepted.length>=limit){rejected.push({event,reason:"Unbound, duplicate, excluded, unscheduled or out-of-bounds ordinary fiscal effect."});continue;}
  const rev=abs(BigInt(effect.revenueDeltaMinor)),exp=abs(BigInt(effect.ordinaryExpenditureDeltaMinor)),cash=abs(BigInt(effect.cashDeltaMinor));
  if((revTotal+rev)*4n>scale||(expTotal+exp)*4n>scale||cashTotal+cash>scale){rejected.push({event,reason:"Ordinary fiscal advance exceeds aggregate guardrail."});continue;}
  revTotal+=rev;expTotal+=exp;cashTotal+=cash;
  if(!result.cash){rates=result.outcome.monthlyCashFlows;lastDate=result.outcome.effectiveDate;}
  accepted.push({...result,event,action:effect.actionId?action:null});
  usedSources.add(event.id);
  if(effect.actionId)usedActions.add(action.id);
  else usedRealizations.add(realization(event,effect));
  postedEvidence.add(clean(effect.basis));
 }
 return {accepted,rejected};
}
