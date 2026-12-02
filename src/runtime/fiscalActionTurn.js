/*! Open Historia - connect reviewed Actions to existing native fiscal settlement. AGPL-3.0-or-later. */
import { compareGameDates,isCanonicalGameDate } from "./gameDates.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { eligibleGovernmentSource,governmentSourceText } from "./recordedGovernmentSource.js";
import { buildOwnerAliasMap,createOwnerResolver,toCountryName } from "./ownerNames.js";
import { normalizeFiscalIntent,normalizeFiscalOutcome,withinFiscalLimit,sameFiscalIntent,isApprovedFiscalAction } from "./fiscalAction.js";

const fail=message=>{throw new Error("Fiscal Action: "+message);};
const fingerprint=event=>JSON.stringify([governmentSourceText(event),event.playerRelated,event.kind??null,event.audience??[],event.agency??null,event.impacts?.actionIds??[],event.fiscalOutcome??null]);
const exactRate=(a,b)=>BigInt(a.revenueMinor)===BigInt(b.revenueMinor)&&BigInt(a.ordinaryExpenditureMinor)===BigInt(b.ordinaryExpenditureMinor);
const minorOut=n=>n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):n.toString();

export function acceptedFiscalActionReview({world,game,events,actions,mode,shared,unseen,clearActions,toDate}){
  const planned=actions.filter(action=>action.status==="planned"&&action.fiscalIntent!==undefined);
  const sources=events.filter(event=>event.fiscalOutcome!==undefined);
  const cited=new Set(events.flatMap(event=>event.impacts?.actionIds??[]).filter(id=>planned.some(action=>action.id===id)));
  if(!sources.length&&!cited.size)return null;
  if(!["jump","auto"].includes(mode)||shared!==false||unseen!==false||clearActions!==true||world.activeInteractive)fail("fiscal outcomes require a fully revealed solo time advance");
  const view=nationalTreasuryView(world,game);
  if(view.status!=="settled"||!view.monthlyCashFlows)fail("government Treasury is not settled");
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const owner=resolve(toCountryName(game.country));
  const byAction=new Map(),captured=new Map();
  for(const event of sources){
    const result=normalizeFiscalOutcome(event.fiscalOutcome);
    const matches=planned.filter(action=>action.id===result.actionId);
    const action=matches[0];
    if(matches.length!==1||!isApprovedFiscalAction(action,game)||action.kind!=="action"||action.unitRevert
      ||(action.ownerCode&&resolve(toCountryName(action.ownerCode))!==owner)
      ||byAction.has(action.id)||captured.has(event.id)||events.filter(row=>row.id===event.id).length!==1
      ||!event.impacts?.actionIds?.includes(action.id)||!eligibleGovernmentSource(event,owner,resolve)
      ||!isCanonicalGameDate(event.date)||compareGameDates(event.date,game.gameDate)<0||compareGameDates(event.date,toDate)>0
      ||compareGameDates(result.effectiveDate,event.date)<0||compareGameDates(result.effectiveDate,game.gameDate)<=0
      ||(action.fiscalIntent.metric==="cashDeltaMinor"&&compareGameDates(result.effectiveDate,toDate)>0)
      ||!withinFiscalLimit(action.fiscalIntent,result.deltaMinor))fail("unapproved, ambiguous or out-of-bounds fiscal outcome");
    byAction.set(action.id,{action,event,result});captured.set(event.id,fingerprint(event));
  }
  // A resolved Action needs one explicit outcome; other related events may
  // cite it without applying another mutation. Unanswered orders remain queued.
  for(const id of cited)if(!byAction.has(id))fail("resolved fiscal Action lacks an explicit outcome");
  const changes=[...byAction.values()].filter(row=>row.result.deltaMinor!=="0")
    .sort((a,b)=>compareGameDates(a.result.effectiveDate,b.result.effectiveDate));
  let rates=view.pendingRates.at(-1)?.monthlyCashFlows??view.monthlyCashFlows;
  let lastDate=view.pendingRates.at(-1)?.effectiveDate??game.gameDate;
  const outcomes=[],cashOutcomes=[],expected=new Map(),expectedCash=new Map();
  for(const {action,event,result} of changes){
    const {metric}=normalizeFiscalIntent(action.fiscalIntent);
    if(metric==="cashDeltaMinor"){
      const outcome={actionId:action.id,sourceEventId:event.id,effectiveDate:result.effectiveDate,deltaMinor:result.deltaMinor};
      cashOutcomes.push(outcome);expectedCash.set(event.id,{outcome,action,event});continue;
    }
    if(compareGameDates(result.effectiveDate,lastDate)<=0)fail("fiscal effective dates conflict with an existing or accepted schedule");
    const next=BigInt(rates[metric])+BigInt(result.deltaMinor);
    if(next<0n||next>=10n**30n)fail("realized fiscal rate outside native accounting bounds");
    rates={...rates,[metric]:minorOut(next)};
    const outcome={actionId:action.id,sourceEventId:event.id,effectiveDate:result.effectiveDate,monthlyCashFlows:rates};
    outcomes.push(outcome);expected.set(event.id,{outcome,action,event});lastDate=result.effectiveDate;
  }
  const verifyEvents=finalEvents=>{
    for(const [id,value] of captured){
      const matches=finalEvents.filter(event=>event.id===id);
      if(matches.length!==1||fingerprint(matches[0])!==value)fail("accepted fiscal outcome source changed or was removed");
    }
  };
  return {verifyEvents,review:outcomes.length||cashOutcomes.length?{game,mode,shared,unseen,events,actions,outcomes,cashOutcomes,authorize:({entry,action,event})=>{
    const source=expected.get(event.id);
    return Boolean(source&&source.action.id===action.id&&isApprovedFiscalAction(action,game)&&sameFiscalIntent(source.action.fiscalIntent,action.fiscalIntent)
      &&fingerprint(source.event)===fingerprint(event)&&entry.sourceEventId===event.id
      &&entry.owner===owner&&entry.effectiveDate===source.outcome.effectiveDate&&exactRate(entry.monthlyCashFlows,source.outcome.monthlyCashFlows));
  },authorizeCash:({entry,action,event})=>{
    const source=expectedCash.get(event.id);
    return Boolean(source&&source.action.id===action.id&&isApprovedFiscalAction(action,game)&&sameFiscalIntent(source.action.fiscalIntent,action.fiscalIntent)
      &&fingerprint(source.event)===fingerprint(event)&&entry.sourceEventId===event.id&&entry.actionId===action.id
      &&entry.owner===owner&&entry.date===source.outcome.effectiveDate&&entry.deltaMinor===source.outcome.deltaMinor);
  }}:null};
}
