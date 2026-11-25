/*! Open Historia - bounded fiscal Action intent, not a ledger. AGPL-3.0-or-later. */
import { isCanonicalGameDate } from "./gameDates.js";
const exact=(raw,keys)=>raw&&typeof raw==="object"&&!Array.isArray(raw)
  &&Object.keys(raw).length===keys.length&&keys.every(key=>Object.hasOwn(raw,key));
const signedMinor=value=>typeof value==="string"&&/^(?:0|-?[1-9][0-9]{0,29})$/.test(value);
const fail=message=>{throw new Error("Fiscal Action: "+message);};
export function normalizeFiscalIntent(raw){
  if(!exact(raw,["metric","maxDeltaMinor"])||!["revenueMinor","ordinaryExpenditureMinor","cashDeltaMinor"].includes(raw.metric)
    ||!signedMinor(raw.maxDeltaMinor)||raw.maxDeltaMinor==="0")fail("invalid fiscal limit");
  return {metric:raw.metric,maxDeltaMinor:raw.maxDeltaMinor};
}
export function normalizeFiscalOutcome(raw){
  if(!exact(raw,["actionId","deltaMinor","effectiveDate"])||typeof raw.actionId!=="string"||!raw.actionId
    ||raw.actionId.trim()!==raw.actionId||raw.actionId.length>150||!signedMinor(raw.deltaMinor)
    ||!isCanonicalGameDate(raw.effectiveDate))fail("invalid dated outcome");
  return {actionId:raw.actionId,deltaMinor:raw.deltaMinor,effectiveDate:raw.effectiveDate};
}
export function withinFiscalLimit(intent,delta){
  const cap=BigInt(normalizeFiscalIntent(intent).maxDeltaMinor);
  if(!signedMinor(delta))return false;
  const value=BigInt(delta);
  return cap>0n?value>=0n&&value<=cap:value<=0n&&value>=cap;
}
export const sameFiscalIntent=(a,b)=>a===undefined&&b===undefined
  ||Boolean(a&&b&&a.metric===b.metric&&a.maxDeltaMinor===b.maxDeltaMinor);
export function fiscalActionPrompt(action){
  if(action?.status!=="planned"||!action.fiscalIntent)return "";
  const {metric,maxDeltaMinor}=normalizeFiscalIntent(action.fiscalIntent);
  return " [Approved fiscal limit: "+metric+" "+maxDeltaMinor+" signed USD-2026 cents"
    +(metric==="cashDeltaMinor"?" once, positive income/negative expense":" per 30 days")+"]";
}
export function fiscalActionDirective(actions,priorEvents=[],treasury=null){
  const answered=new Set(priorEvents.map(event=>event.fiscalOutcome?.actionId).filter(Boolean));
  const pending=actions.filter(action=>action.status==="planned"&&action.fiscalIntent&&!answered.has(action.id));
  if(!pending.length)return "";
  const scheduled=treasury?.pendingRates?.at(-1);
  const rates=scheduled?.monthlyCashFlows??treasury?.monthlyCashFlows;
  const hasCash=pending.some(action=>action.fiscalIntent.metric==="cashDeltaMinor");
  const hasRates=pending.some(action=>action.fiscalIntent.metric!=="cashDeltaMinor");
  const baseline=hasRates&&rates?"Native fiscal rates (USD-2026 cents per 30 days): "+JSON.stringify(rates)
    +". New effective dates must follow "+(scheduled?.effectiveDate??treasury.asOfDate)+". Rates cannot become negative.":"";
  return ["Fiscal Actions: each cited approved order needs exactly one fiscalOutcome on its resolving event, with actionId, actual signed USD-2026 cents deltaMinor (within its limit, zero for no enacted change), and effectiveDate after the turn start, on or after that event. Do not repeat a fiscal outcome already written in an earlier segment. Distinct nonzero recurring rate changes require distinct effective dates after any existing scheduled amendment. Do not treat an approved maximum as enacted policy. Pending fiscal orders:",
    baseline,hasCash?"One-off cashDeltaMinor: domestic non-project, non-financing cash only, effective within this accepted time advance. Income is credited before daily obligations; expenditure is paid after ordinary obligations, debt service and Projects. Actual expense must fit available cash on that day, not future income; use partial or zero if not enacted. Never book the same payment as a Project, loan, treaty or other transfer. Opening liquid cash (before obligations): "+(treasury?.liquidCashMinor??"unknown"):"",...pending.map(action=>action.id+fiscalActionPrompt(action))].filter(Boolean).join("\n");
}
