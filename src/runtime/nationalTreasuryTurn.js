/*! Open Historia - native accepted-turn fiscal preparation. AGPL-3.0-or-later. */
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { projectFundingMode } from "./projectEngine.js";
import { appendNationalTreasuryRateAmendment } from "./nationalTreasurySettlement.js";
import { eligibleGovernmentSource, governmentSourceText } from "./recordedGovernmentSource.js";
import { normalizeFiscalIntent, normalizeFiscalOutcome, withinFiscalLimit, isApprovedFiscalAction } from "./fiscalAction.js";

import { planOrdinaryFiscalEffects,ordinaryFiscalFingerprint } from "./ordinaryFiscalEffect.js";

const fail = message => { throw new Error("Treasury: "+message); };
const exact = (value, keys) => value && typeof value==="object" && !Array.isArray(value)
  && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const identity = value => typeof value==="string" && value.length>0 && value.length<=240 && value.trim()===value;
const sameSource = event => JSON.stringify([governmentSourceText(event),event.playerRelated,
  event.kind??null,event.audience??[],event.agency??null,event.impacts?.actionIds??[],event.fiscalOutcome??null]);
const unique = (list,id) => {
  const matches=list.filter(row=>row?.id===id);
  return matches.length===1?matches[0]:null;
};

// This is a trusted native controller seam, NOT an event impact parser.
// Ordinary Action text and model-supplied actionIds alone grant no authority.
// The controller must capture the actual frozen queue and candidate events,
// explicitly authorize each exact normalized result, and hold the unwritten
// turn if any source changes. The prior fiscal boundary is acceptedAt in
// the existing journal; the dated event is the policy's cause and the
// effective day must not precede that event.
export function prepareAcceptedFiscalRates(base,period,review){
  if(!review)return null;
  const {fromDate,toDate,host,round}=period;
  const {game,mode,shared,unseen,events,actions,outcomes,authorize,cashOutcomes=[],authorizeCash,ordinarySources=[],ordinaryClearActions=true,ordinaryPriorEvents=[],ordinaryBlockedSourceIds=[],authorizeOrdinary}=review;
  if(!["jump","auto"].includes(mode)||shared!==false||unseen!==false||base.activeInteractive
    ||projectFundingMode(base)!=="gdp-proxy"||!base.nationalTreasury?.settlement
    ||!game||game.gameDate!==fromDate||!Number.isSafeInteger(game.round)||round!==game.round+1
    ||!Array.isArray(events)||!Array.isArray(actions)||!Array.isArray(outcomes)
    ||!Array.isArray(cashOutcomes)||outcomes.length+cashOutcomes.length<1||outcomes.length+cashOutcomes.length>16
    ||typeof authorize!=="function"||(cashOutcomes.length&&typeof authorizeCash!=="function")){
    fail("accepted fiscal outcomes require a trusted, fully revealed solo turn and explicit authority");
  }
  const resolve=createOwnerResolver(buildOwnerAliasMap(base.polityOverrides));
  const owner=resolve(toCountryName(game.country));
  if(!owner||resolve(toCountryName(host))!==owner||!base.nationalTreasury.accounts.some(a=>a.owner===owner)){
    fail("accepted fiscal outcome has no own-government account");
  }
  const ordinaryIds=new Set(ordinarySources);
  if(!Array.isArray(ordinarySources)||ordinaryIds.size!==ordinarySources.length||ordinaryIds.size&&typeof authorizeOrdinary!=="function")fail("invalid ordinary fiscal authority");
  if(ordinaryIds.size){
    const ordinaryEvents=events.filter(event=>ordinaryIds.has(event.id));
    const planned=planOrdinaryFiscalEffects({world:base,game,events:ordinaryEvents,actions,mode,shared,unseen,clearActions:ordinaryClearActions,toDate,
      priorEvents:ordinaryPriorEvents,blockedSourceIds:ordinaryBlockedSourceIds,allEvents:events},{
      outcomes:outcomes.filter(row=>!ordinaryIds.has(row.sourceEventId)),cashOutcomes:cashOutcomes.filter(row=>!ordinaryIds.has(row.sourceEventId))});
    const actual=[...outcomes,...cashOutcomes].filter(row=>ordinaryIds.has(row.sourceEventId));
    if(planned.rejected.length||planned.accepted.length!==ordinaryIds.size||actual.length!==ordinaryIds.size
      ||!planned.accepted.every(row=>actual.some(item=>JSON.stringify(item)===JSON.stringify(row.outcome))))fail("ordinary fiscal outcome disagrees with native admission plan");
  }
  let treasury=base.nationalTreasury;
  const sources=new Map(),usedActions=new Set(),exceptionalTransactions=[];
  // Preserve caller chronology. Existing schedule ordering is authoritative;
  // do not silently sort contradictory policy decisions or replace a rate.
  for(const [outcome,cash] of [...outcomes.map(row=>[row,false]),...cashOutcomes.map(row=>[row,true])]){
    const eventOnly=outcome?.sourceKind==="event"&&ordinaryIds.has(outcome.sourceEventId);
    if(!exact(outcome,[eventOnly?"sourceKind":"actionId","sourceEventId","effectiveDate",cash?"deltaMinor":"monthlyCashFlows"])
      ||(!eventOnly&&!identity(outcome.actionId))||!identity(outcome.sourceEventId)
      ||!isCanonicalGameDate(outcome.effectiveDate)||(!eventOnly&&usedActions.has(outcome.actionId))||sources.has(outcome.sourceEventId)){
      fail("invalid or duplicate accepted fiscal outcome");
    }
    const action=eventOnly?null:unique(actions,outcome.actionId),event=unique(events,outcome.sourceEventId);
    if(!eventOnly&&(!action||action.status!=="planned"||action.kind!=="action"||action.unitRevert
      ||typeof action.text!=="string"||!action.text.trim()
      ||(action.ownerCode&&resolve(toCountryName(action.ownerCode))!==owner))){
      fail("fiscal outcome has no eligible queued government Action");
    }
    if(!event||(!eventOnly&&(!eligibleGovernmentSource(event,owner,resolve)
      ||!Array.isArray(event.impacts?.actionIds)||!event.impacts.actionIds.includes(action.id)))
      ||!isCanonicalGameDate(event.date)||compareGameDates(event.date,fromDate)<0||compareGameDates(event.date,toDate)>0
      ||compareGameDates(outcome.effectiveDate,event.date)<0){
      fail("fiscal outcome has no eligible dated Action source");
    }
    if(action?.source==="reviewed-fiscal"&&!isApprovedFiscalAction(action,game,resolve))fail("invalid reviewed fiscal Action approval");
    if(!cash&&action?.fiscalIntent?.metric==="cashDeltaMinor")fail("one-off cash is not a recurring rate");
    const ordinary=ordinaryIds.has(event.id);
    if(ordinary&&authorizeOrdinary(structuredClone({event,action,outcome,policyEvent:event.fiscalEffect?.policyEventId?unique(ordinaryPriorEvents,event.fiscalEffect.policyEventId):null}))!==true)fail("ordinary fiscal source not authorized");
    const captured=ordinary?ordinaryFiscalFingerprint(event):sameSource(event);
    if(cash){
      if(!ordinary){
      const intent=normalizeFiscalIntent(action.fiscalIntent);
      const result=normalizeFiscalOutcome(event.fiscalOutcome);
      if(!isApprovedFiscalAction(action,game,resolve)||intent.metric!=="cashDeltaMinor"||result.actionId!==action.id
        ||result.deltaMinor!==outcome.deltaMinor||result.effectiveDate!==outcome.effectiveDate
        ||outcome.deltaMinor==="0"||!withinFiscalLimit(intent,outcome.deltaMinor)
        ||compareGameDates(outcome.effectiveDate,fromDate)<=0||compareGameDates(outcome.effectiveDate,toDate)>0){
        fail("invalid exceptional cash outcome");
      }
      }
      const entry={owner,...(eventOnly?{sourceKind:"event"}:{actionId:action.id}),sourceEventId:event.id,date:outcome.effectiveDate,deltaMinor:outcome.deltaMinor};
      if(!ordinary&&authorizeCash(structuredClone({entry,action,event}))!==true)fail("exceptional transaction not authorized");
      exceptionalTransactions.push(entry);
    }else treasury=appendNationalTreasuryRateAmendment(treasury,{
      owner,effectiveDate:outcome.effectiveDate,sourceEventId:event.id,monthlyCashFlows:outcome.monthlyCashFlows,
    },{
      gameDate:fromDate,projectFinance:base.projectFinance,resolveOwner:resolve,
      authorize:entry=>ordinary||authorize(structuredClone({entry,action,event}))===true,
    });
    if(!eventOnly)usedActions.add(action.id);
    sources.set(event.id,captured);
  }
  const verifyEvents=finalEvents=>{
    if(!Array.isArray(finalEvents))fail("accepted fiscal sources must be retained in the final event set");
    for(const [id,expected] of sources){
      const event=unique(finalEvents,id);
      if(!event||(ordinaryIds.has(id)?ordinaryFiscalFingerprint(event):sameSource(event))!==expected)fail("accepted fiscal source changed or was removed");
    }
  };
  return {treasury,verifyEvents,exceptionalTransactions};
}
