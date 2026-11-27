/*! Open Historia - pure optional budget composition review. AGPL-3.0-or-later. */
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { buildOwnerAliasMap,createOwnerResolver,toCountryName } from "./ownerNames.js";
import { projectFundingMode } from "./projectEngine.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { findExactGovernmentSource,governmentSourceText } from "./recordedGovernmentSource.js";
import { OPENING_EVIDENCE_LIMIT } from "./nationalTreasuryOpeningProvenance.js";
import { budgetRateAt,createReviewedBudgetComposition,budgetCompositionView } from "./treasuryBudgetComposition.js";
export const CONFIRM_BUDGET_COMPOSITION="confirm-budget-composition-estimate";
const fail=message=>{throw new Error("Treasury: "+message);};
const exact=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
export function treasuryBudgetContext({world,game,shared=false,unseen=false}={}){
  if(!world||!game||shared||unseen||world.activeInteractive||projectFundingMode(world)!=="gdp-proxy"
    ||!isCanonicalGameDate(game.gameDate)||!Number.isSafeInteger(game.round)||game.round<0)
    fail("budget composition requires a fully revealed single-player monetary campaign");
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides)),actor=resolve(toCountryName(game.country));
  const treasury=normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:world.projectFinance});
  const account=treasury?.accounts.find(a=>a.owner===actor);
  if(!actor||!account||!treasury.settlement||Object.keys(world.groups??{}).some(k=>resolve(toCountryName(k))===actor))
    fail("budget composition requires an own settled national Treasury");
  const last=treasury.settlement.receipts.filter(r=>r.owner===actor).at(-1);
  if((last?.toDate??account.cashAsOfDate)!==game.gameDate)fail("budget composition requires the current fiscal clock");
  const {rateId,monthlyCashFlows}=budgetRateAt(account,treasury.settlement,game.gameDate);
  if(!monthlyCashFlows)fail("budget composition requires assessed rates");
  const stamp={country:game.country,actor,date:game.gameDate,round:game.round,
    actorRevision:game.playerControl?.revision??0,
    treasury:JSON.stringify(treasury),finance:JSON.stringify(world.projectFinance??null),
    stats:JSON.stringify(world.countryStats?.[actor]??null),
    scenario:JSON.stringify([world.simulationRules??null,world.startingTimelineText??null,world.prehistory??null]),
    projects:JSON.stringify((world.projects??[]).filter(r=>resolve(toCountryName(r.ownerCode||actor))===actor))};
  return {resolve,actor,treasury,account,rateId,monthlyCashFlows,stamp};
}
const prepare=({world,game,events,command,shared=false,unseen=false})=>{
  const {resolve,actor,treasury,account,stamp}=treasuryBudgetContext({world,game,shared,unseen});
  if(!exact(command,["revenue","expenditure","basis","uncertainty","sources"])||!Array.isArray(command.sources)
    ||command.sources.length>OPENING_EVIDENCE_LIMIT)fail("invalid budget composition review command");
  const seen=new Set(),sources=command.sources.map(ref=>{
    if(!exact(ref,["sourceId","expectedSource"])||seen.has(ref.sourceId))fail("invalid or duplicate budget evidence");
    const event=findExactGovernmentSource({events,...ref,currentDate:game.gameDate,actor,resolve});
    if(!event)fail("budget evidence is unavailable, changed or not a recorded government event");
    seen.add(ref.sourceId);return {sourceId:event.id,expectedSource:governmentSourceText(event)};
  });
  const composition=createReviewedBudgetComposition(account,treasury.settlement,game.gameDate,{...command,evidence:sources.map(s=>s.expectedSource)});
  if(!composition.revenue.length&&!composition.expenditure.length)fail("budget estimate contains no categories");
  const next=normalizeNationalTreasury({...treasury,accounts:treasury.accounts.map(a=>a===account?{...a,budgetComposition:composition}:a)},
    {resolveOwner:resolve,projectFinance:world.projectFinance});
  const review={version:1,stamp,command:{revenue:composition.revenue,expenditure:composition.expenditure,
    basis:composition.basis,uncertainty:composition.uncertainty,sources},composition,
    breakdown:budgetCompositionView(next.accounts.find(a=>a.owner===actor),next.settlement,game.gameDate)};
  return {review,next};
};
export const previewTreasuryBudgetComposition=args=>prepare(args).review;
export function applyReviewedTreasuryBudgetComposition({world,game,events,review,approval,shared=false,unseen=false}={}){
  if(approval!==CONFIRM_BUDGET_COMPOSITION||review?.version!==1)fail("explicit budget composition approval required");
  const result=prepare({world,game,events,command:review.command,shared,unseen});
  if(JSON.stringify(result.review)!==JSON.stringify(review))fail("budget composition, campaign or evidence changed; reopen review");
  return {...world,nationalTreasury:result.next};
}
