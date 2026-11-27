/*! Open Historia - pure initial Treasury review. AGPL-3.0-or-later. */
import { isCanonicalGameDate } from "./gameDates.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { projectFundingMode } from "./projectEngine.js";
import { statsBackendOf } from "./statsBackend.js";
import { normalizeNationalTreasury, NATIONAL_TREASURY_VERSION, NATIONAL_TREASURY_UNIT } from "./nationalTreasury.js";
import { assertTreasuryEnrollmentReady, appendNationalTreasuryAccount } from "./nationalTreasurySettlement.js";
import { findExactGovernmentSource, governmentSourceText } from "./recordedGovernmentSource.js";
import { normalizeOpeningAssessment, openingAssessmentSourceId, OPENING_EVIDENCE_LIMIT } from "./nationalTreasuryOpeningProvenance.js";

export const CONFIRM_TREASURY_OPENING = "confirm-treasury-opening-estimate";
export const TREASURY_OPENING_REVIEW_VERSION=1;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail = message=>{throw new Error(`Treasury: ${message}`);};
const exact=(value,keys)=>{
  if(!record(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))fail("invalid opening review command fields");
};

export const treasuryOpeningContext = ({world,game,shared=false,unseen=false}={})=>{
  if(!record(world)||!record(game)||shared||unseen||world.activeInteractive||projectFundingMode(world)!=="gdp-proxy")fail("opening review requires a fully revealed single-player monetary campaign outside a scene");
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor=resolve(toCountryName(game.country));
  if(!actor||!isCanonicalGameDate(game.gameDate)||!Number.isSafeInteger(game.round)||game.round<0
    ||Object.keys(world.groups??{}).some(key=>resolve(toCountryName(key))===actor))fail("opening review requires a current national government, date and round");
  if(Object.hasOwn(world,"nationalTreasury")&&world.nationalTreasury===undefined)fail("invalid existing Treasury ledger");
  const existing=normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:world.projectFinance});
  // An existing authored account cannot be overwritten. A live ledger may
  // acquire a reviewed account only at the current synchronized boundary.
  if(existing&&(existing.accounts.length||existing.settlement))assertTreasuryEnrollmentReady(existing,actor,{
    gameDate:game.gameDate,projectFinance:world.projectFinance,resolveOwner:resolve,
  });
  const stats=world.countryStats?.[actor];
  const macroContext=statsBackendOf(stats);
  if(!macroContext||!(macroContext.gdp>0))fail("assess the government's native population and annual GDP first");
  const stamp={country:game.country,actor,date:game.gameDate,round:game.round,startDate:game.startDate??null,
    actorRevision:game.playerControl?.revision??0,
    stats:JSON.stringify(stats),treasury:JSON.stringify(existing??null),
    finance:JSON.stringify(world.projectFinance??null),
    projects:JSON.stringify((world.projects??[]).filter(row=>resolve(toCountryName(row.ownerCode||actor))===actor)),
    scenario:JSON.stringify([world.simulationRules??null,world.startingTimelineText??null,world.prehistory??null]),
  };
  return {resolve,actor,macroContext,stamp,existing};
};

const prepare=({world,game,events,command,shared=false,unseen=false}={})=>{
  const {resolve,actor,macroContext,stamp,existing}=treasuryOpeningContext({world,game,shared,unseen});
  exact(command,["liquidCashMinor","monthlyCashFlows","basis","uncertainty","sources"]);
  if(!Array.isArray(command.sources)||command.sources.length>OPENING_EVIDENCE_LIMIT)fail("invalid opening evidence references");
  const used=new Set(),sources=command.sources.map(ref=>{
    exact(ref,["sourceId","expectedSource"]);
    if(used.has(ref.sourceId))fail("duplicate opening evidence reference");
    const event=findExactGovernmentSource({events,sourceId:ref.sourceId,expectedSource:ref.expectedSource,currentDate:game.gameDate,actor,resolve});
    if(!event)fail("opening evidence is unavailable, changed or not a recorded government event");
    used.add(ref.sourceId);
    return {sourceId:event.id,expectedSource:governmentSourceText(event)};
  });
  const assessment=normalizeOpeningAssessment({version:1,method:"reviewed-estimate",acceptedOwner:actor,round:game.round,
    basis:command.basis,uncertainty:command.uncertainty,macroContext,evidence:sources.map(ref=>ref.expectedSource)},game.gameDate);
  const draft={version:NATIONAL_TREASURY_VERSION,accountingUnit:NATIONAL_TREASURY_UNIT,accounts:[{
    owner:actor,cashAsOfDate:game.gameDate,liquidCashMinor:command.liquidCashMinor,source:{kind:"reviewed",id:"opening-preview"},
    monthlyCashFlows:command.monthlyCashFlows,
  }],settlement:{version:1,receipts:[]}};
  // Reuse the exact native amount and flow-pair validator. No Number scaling
  // and no conversion of GDP or budget balance into an invented cash stock.
  const account=normalizeNationalTreasury(draft,{resolveOwner:resolve,projectFinance:world.projectFinance}).accounts[0];
  account.source.id=openingAssessmentSourceId(account,assessment);
  account.openingAssessment=assessment;
  const candidate=existing?.settlement ? appendNationalTreasuryAccount(existing,account,{
    gameDate:game.gameDate,projectFinance:world.projectFinance,resolveOwner:resolve,
    authorize:accepted=>same(accepted,account),
  }) : {...draft,accounts:[account]};
  const next=normalizeNationalTreasury(candidate,{resolveOwner:resolve,projectFinance:world.projectFinance});
  const review={version:TREASURY_OPENING_REVIEW_VERSION,stamp,command:{
    liquidCashMinor:account.liquidCashMinor,monthlyCashFlows:account.monthlyCashFlows,
    basis:assessment.basis,uncertainty:assessment.uncertainty,sources,
  },account:next.accounts.find(entry=>entry.owner===actor)};
  return {review,next};
};

export const previewTreasuryOpening=(args={})=>prepare(args).review;
export const applyReviewedTreasuryOpening=({world,game,events,review,approval,shared=false,unseen=false}={})=>{
  if(approval!==CONFIRM_TREASURY_OPENING||review?.version!==TREASURY_OPENING_REVIEW_VERSION||!record(review.account)||!record(review.stamp))fail("explicit opening estimate approval required");
  const result=prepare({world,game,events,command:review.command,shared,unseen});
  if(!same(result.review,review))fail("opening assessment, source or campaign changed; reopen review");
  return {...world,nationalTreasury:result.next};
};
