/*! Open Historia - read-only own-government financial projection. */
import { modernDayBudgetBrief } from "./modernDayBudgetBrief.js";
import { constructionForecast, productionSchedule } from "./constructionBilling.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { modeledFiscalResult } from "./nationalTreasuryFiscalView.js";
import { treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { projectFinanceSnapshot } from "./projectFinance.js";
import { ownerMeans, projectFundingProjection } from "./projectEngine.js";
import { buildOwnerAliasMap,createOwnerResolver,toCountryName } from "./ownerNames.js";
import { compareGameDates,isCanonicalGameDate } from "./gameDates.js";
import { formatEconomicDisplayMinor,formatEconomicDisplayValue,normalizeEconomicDisplayCurrency } from "./economicDisplayCurrency.js";

const cents=value=>BigInt(value).toString();
const total=(rows,select)=>rows.reduce((sum,row)=>sum+BigInt(select(row)),0n).toString();
export const ordinaryFiscalNet = rates=>rates ? cents(BigInt(rates.revenueMinor)-BigInt(rates.ordinaryExpenditureMinor)) : null;

// Current-rate estimate, not a payment simulation. A finite reserve must not
// be extrapolated as permanent income. Within the projection window, use the
// native daily financing split; beyond it, only extrapolate if no reserve
// remains. Debt service, rate amendments and other transfers are excluded.
export function treasuryCashRunway(treasury,commitments){
  const projection=commitments&&typeof commitments==="object"?commitments:null;
  const planned=projection?projection.government:commitments;
  if(treasury?.status!=="settled"||!treasury.monthlyCashFlows||!Number.isFinite(planned)||planned<0)return null;
  const commitmentMinor=Math.round(planned*100);
  if(!Number.isSafeInteger(commitmentMinor))return null;
  const ordinary=BigInt(ordinaryFiscalNet(treasury.monthlyCashFlows));
  const monthlyNet=ordinary-BigInt(commitmentMinor);
  const cash=BigInt(treasury.liquidCashMinor),arrears=BigInt(treasury.ordinaryArrearsMinor??0);
  const available=cash>arrears?cash-arrears:0n;
  let days=monthlyNet<0n?available*30n/(-monthlyNet):null;
  if(projection&&(projection.financed>0||BigInt(projection.remainingAllocatedMinor)>0n)){
    let balance=available*30n;
    days=null;
    for(const [index,cost] of projection.dailyGovernmentMinor.entries()){
      const stepNet=ordinary-BigInt(cost)*30n;
      balance+=stepNet;
      if(stepNet<0n&&balance<=0n){days=BigInt(index);break;}
    }
    if(days===null&&BigInt(projection.remainingAllocatedMinor)===0n){
      const gross=Math.round(projection.committed*100);
      const deficit=Number.isSafeInteger(gross)?BigInt(gross)-ordinary:0n;
      if(deficit>0n)days=30n+balance/deficit;
    }
  }
  return {monthlyNetMinor:monthlyNet.toString(),days:days===null?null:Number(days>36500n?36500n:days),exhausted:cash===0n,arrears:arrears>0n,warning:cash===0n||arrears>0n||(days!==null&&days<=30n)};
}

export function governmentFinanceSummary(world,game,{target=game?.country,shared=false,unseen=false}={}){
  const resolve=createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const owner=resolve(toCountryName(game?.country));
  if(shared||unseen||!owner||resolve(toCountryName(target))!==owner||!isCanonicalGameDate(game?.gameDate)||world?.activeInteractive)return null;
  const treasury=nationalTreasuryView(world,game,{target,shared});
  if(treasury.status==="nonmonetary"||treasury.status==="clock-mismatch")return null;
  const facilities=projectFinanceSnapshot(world?.projectFinance,game.gameDate).filter(row=>row.terms.borrower===owner);
  const means=ownerMeans(world,owner,world?.projects,owner);
  const projection=projectFundingProjection(world,owner,world?.projects,owner,game.gameDate);
  const construction = Number(constructionForecast(productionSchedule(world, owner), game.gameDate)) / 100;
  const costs = projection?.scheduled ?? projection;
  const committed = projection?.scheduled ? costs.government + costs.financed : means.committed;
  return {owner,treasury,ordinaryNetMinor:ordinaryFiscalNet(treasury.monthlyCashFlows),
    latestFiscal:modeledFiscalResult(treasury.receipts?.[0]),
    projectCapacity:means.budget,...(means.unlimited && { unlimitedProjectBudget: true }),projectCommitments:committed + construction,
    governmentProjectCommitments:(costs?.government??means.committed) + construction,financedProjectCommitments:costs?.financed??0,
    ...(construction > 0 && { constructionCommitments: construction }),
    runway:treasuryCashRunway(treasury,projection??means.committed),
    facilities,financing:{outstandingMinor:total(facilities,f=>f.outstandingMinor),
      restrictedMinor:total(facilities,f=>f.remainingMinor),undrawnMinor:total(facilities,f=>f.undrawnMinor),
      arrearsMinor:total(facilities,f=>BigInt(f.arrearsPrincipalMinor)+BigInt(f.arrearsInterestMinor)),
      interestDueMinor:total(facilities,f=>f.interestDueMinor)}};
}

// Canonical normalized receipts only. Period aggregates are not invented daily
// transactions. Restricted costs and loan service already represented in cash
// settlement must not appear a second time as independent payments.
export function governmentFinanceHistory(world,game,options={}){
  const summary=options.summary??governmentFinanceSummary(world,game,options);
  if(!summary)return [];
  const {owner,facilities}=summary,rows=[];
  const ids=new Set(facilities.map(f=>f.terms.facilityId));
  const finance=(world?.projectFinance?.receipts??[]).filter(row=>ids.has(row.facilityId));
  const costs=new Map(),services=new Map(),represented=new Set();
  for(const row of finance){
    const index=row.type==="cost"?costs:row.type==="service"?services:null;
    if(!index)continue;
    const key=row.type==="cost"?JSON.stringify([row.date,row.projectId]):row.date;
    if(!index.has(key))index.set(key,[]);
    index.get(key).push(row);
  }
  const link=records=>{for(const record of records)represented.add(record.id);return [...new Set(records.map(record=>record.facilityId))];};
  const accountNames=new Map((world?.nationalTreasury?.accounts??[]).map(account=>[treasuryReparationAccountId(account),account.owner]));
  const ownAccount=[...accountNames].find(([,name])=>name===owner)?.[0];
  const transferPeriods=new Map((world?.nationalTreasury?.settlement?.reparationPeriods??[]).map(period=>[period.fromDate,period]));
  for(const receipt of world?.nationalTreasury?.settlement?.receipts??[]){
    if(receipt.owner!==owner)continue;
    const common={receiptId:receipt.id,date:receipt.toDate,fromDate:receipt.fromDate,scope:"treasury"};
    const period=(kind,amount)=>rows.push({...common,id:JSON.stringify([receipt.id,kind]),kind,amountMinor:cents(amount),cashDeltaMinor:cents(amount)});
    period("revenue",receipt.revenueMinor);
    period("ordinary",-BigInt(receipt.ordinaryExpenditureMinor));
    for(const row of receipt.exceptionalTransactions??[]){
      rows.push({id:row.id,kind:BigInt(row.deltaMinor)>0n?"exceptionalIncome":"exceptionalExpenditure",
        scope:"treasury",receiptId:receipt.id,date:row.date,amountMinor:row.deltaMinor,cashDeltaMinor:row.deltaMinor,
        ...(row.sourceKind==="event"?{sourceKind:"event"}:{actionId:row.actionId}),sourceEventId:row.sourceEventId});
    }
    const transferPeriod=transferPeriods.get(receipt.fromDate);
    const claimSources=new Map((transferPeriod?.openingClaims??[]).map(claim=>[claim.id,claim]));
    const externalNames=new Map((transferPeriod?.openingClaims??[]).flatMap(claim=>[
      ...(claim.externalReceiver!==undefined?[[claim.receiver,claim.externalReceiver]]:[]),
      ...(claim.externalPayer!==undefined?[[claim.payer,claim.externalPayer]]:[]),
    ]));
    for(const row of transferPeriod?.rows??[]){
      if(!ownAccount||!BigInt(row.paidMinor)||(row.payer!==ownAccount&&row.receiver!==ownAccount))continue;
      const outgoing=row.payer===ownAccount;
      const amount=cents(outgoing?-BigInt(row.paidMinor):BigInt(row.paidMinor));
      rows.push({id:JSON.stringify([receipt.id,"reparation",row.id,row.date]),kind:outgoing?"reparationExpenditure":"reparationIncome",
        scope:"treasury",receiptId:receipt.id,date:row.date,amountMinor:amount,cashDeltaMinor:amount,reparationId:row.id,
        counterparty:accountNames.get(outgoing?row.receiver:row.payer)??externalNames.get(outgoing?row.receiver:row.payer),
        ...(outgoing&&externalNames.has(row.receiver)?{externalRecipient:true}:{}),
        ...(!outgoing&&externalNames.has(row.payer)?{modeledForeignFunding:true}:{}),
        ...(claimSources.get(row.id)?.sourceWarId?{warId:claimSources.get(row.id).sourceWarId}:{})});
    }
    for(const charge of receipt.projectCharges){
      const paid=BigInt(charge.paidMinor),restricted=BigInt(charge.loanFundedMinor);
      rows.push({id:JSON.stringify([receipt.id,"project",charge.date,charge.projectId]),kind:"project",scope:"treasury",receiptId:receipt.id,
        date:charge.date,projectId:charge.projectId,amountMinor:cents(-paid),cashDeltaMinor:cents(restricted-paid),
        restrictedMinor:cents(restricted),facilityIds:link(costs.get(JSON.stringify([charge.date,charge.projectId]))??[])});
    }
    for(const charge of receipt.serviceCharges){
      const amount=-(BigInt(charge.interestMinor)+BigInt(charge.principalMinor));
      rows.push({id:JSON.stringify([receipt.id,"service",charge.date]),kind:"service",scope:"treasury",receiptId:receipt.id,date:charge.date,
        amountMinor:cents(amount),cashDeltaMinor:cents(amount),interestMinor:cents(charge.interestMinor),principalMinor:cents(charge.principalMinor),
        facilityIds:link(services.get(charge.date)??[])});
    }
  }
  const agreementSources=new Map();
  for(const batch of world?.nationalTreasury?.settlement?.agreementBoundaries??[])
    for(const entry of batch.occurrences)agreementSources.set(entry.source.id,entry.source);
  const agreementHistory=[
    ...(world?.nationalTreasury?.settlement?.agreementBoundaries??[]),
    ...(world?.nationalTreasury?.settlement?.agreementPeriods??[]).map(period=>({...period,id:JSON.stringify(["agreement-period",period.fromDate,period.toDate])})),
  ];
  for(const batch of agreementHistory)for(const row of batch.rows){
    if(!ownAccount||!BigInt(row.paidMinor)||(row.payer!==ownAccount&&row.receiver!==ownAccount))continue;
    const outgoing=row.payer===ownAccount,amount=cents(outgoing?-BigInt(row.paidMinor):BigInt(row.paidMinor));
    const source=agreementSources.get(row.id);
    rows.push({id:JSON.stringify([batch.id,"agreement",row.id,row.date]),kind:outgoing?"agreementExpenditure":"agreementIncome",
      scope:"treasury",receiptId:batch.id,date:row.date,amountMinor:amount,cashDeltaMinor:amount,
      agreementId:source?.agreementId,agreementPaymentId:row.id,
      counterparty:accountNames.get(outgoing?row.receiver:row.payer)??(outgoing?row.externalReceiver:row.externalPayer),
      ...(row.externalPayer?{modeledForeignFunding:true}:{}),...(row.externalReceiver?{externalRecipient:true}:{})});
  }
  for(const receipt of finance){
    if(represented.has(receipt.id))continue;
    const amount=receipt.type==="authorize"?receipt.limitMinor:receipt.type==="service"?BigInt(receipt.interestMinor)+BigInt(receipt.principalMinor):receipt.amountMinor;
    const marketDraw=receipt.type==="draw"&&(Boolean(receipt.marketOfferId)||receipt.recordedLoan===true&&facilities.some(f=>f.terms.facilityId===receipt.facilityId&&!f.terms.earmark));
    rows.push({id:JSON.stringify(["finance",receipt.id]),kind:marketDraw?"marketLoanProceeds":receipt.type,scope:marketDraw?"treasury":"financing",date:receipt.date,receiptId:receipt.id,
      amountMinor:amount==null?null:cents(["cost","service","return","restrictedExpense"].includes(receipt.type)?-BigInt(amount):amount),
      cashDeltaMinor:marketDraw?cents(receipt.amountMinor):null,facilityIds:[receipt.facilityId],...(receipt.projectId?{projectId:receipt.projectId}:{}),
      ...(receipt.sourceEventId?{sourceEventId:receipt.sourceEventId}:{}),...(receipt.expensePurpose?{expensePurpose:receipt.expensePurpose}:{}),...(receipt.sourceDate?{sourceDate:receipt.sourceDate}:{})});
  }
  return rows.sort((a,b)=>compareGameDates(b.date,a.date)||a.id.localeCompare(b.id,"en"));
}

// Current authoritative readings plus bounded actual history. Never grant
// mutation authority or send the entire historical journal to every request.
export function governmentFinanceAdvisorContext(world,game,options={}){
  let summary;
  try { summary=governmentFinanceSummary(world,game,options); }
  catch { return "[Own-government finances unavailable: the financial record could not be read. Do not invent a balance or claim an assessment.]"; }
  if(!summary)return "";
  const {treasury,facilities,...rest}=summary;
  const currency=normalizeEconomicDisplayCurrency(game.economicDisplayCurrency);
  const show=value=>value==null?null:formatEconomicDisplayMinor(value,currency);
  const projects=new Map();
  for(const row of treasury.receipts?.[0]?.projectCharges??[]){
    const sum=projects.get(row.projectId)??{paid:0n,restricted:0n};
    sum.paid+=BigInt(row.paidMinor);sum.restricted+=BigInt(row.loanFundedMinor);projects.set(row.projectId,sum);
  }
  const payments=[...projects].map(([id,sum])=>({id,name:world.projects?.find(p=>p.id===id)?.name??id,paidMinor:cents(sum.paid),restrictedMinor:cents(sum.restricted)}));
  const facilityIds=new Set(facilities.map(f=>f.terms.facilityId));
  const financeRecords=(world?.projectFinance?.receipts??[]).filter(row=>facilityIds.has(row.facilityId)&&!["cost","service"].includes(row.type));
  // Same own-government, recent accepted receipt window as the summary.
  // Preserve dates and source identities rather than inviting reconstruction
  // of individual payments from period aggregates.
  const recentExceptional=(treasury.receipts??[]).slice(0,3).flatMap(receipt=>
    (receipt.exceptionalTransactions??[]).map(row=>({...row,receiptId:receipt.id})))
    .sort((a,b)=>compareGameDates(b.date,a.date)||a.id.localeCompare(b.id,"en"));
  const payload={...rest,displayCurrency:currency,treasury:{status:treasury.status,asOfDate:treasury.asOfDate??null,
    liquidCashMinor:treasury.liquidCashMinor??null,monthlyCashFlows:treasury.monthlyCashFlows??null,
    ordinaryArrearsMinor:treasury.ordinaryArrearsMinor??null,ordinaryArrearsSince:treasury.ordinaryArrearsSince??null,
    source:treasury.source??null,openingAssessment:treasury.openingAssessment??null,activeRate:treasury.activeRate??null,pendingRates:(treasury.pendingRates??[]).slice(0,32),
    omittedPendingRates:Math.max(0,(treasury.pendingRates?.length??0)-32),
    ...(treasury.reparationObligations?{reparationObligations:treasury.reparationObligations}:{}),
    ...(treasury.agreementObligations?{agreementObligations:treasury.agreementObligations.slice(0,32)}:{}),
    ...(treasury.budgetComposition?{budgetComposition:{
      ...treasury.budgetComposition,assessment:treasury.budgetComposition.assessment?{
        id:treasury.budgetComposition.assessment.id,kind:treasury.budgetComposition.assessment.kind,
        asOfDate:treasury.budgetComposition.assessment.asOfDate,
        basis:treasury.budgetComposition.assessment.basis,uncertainty:treasury.budgetComposition.assessment.uncertainty,
      }:null}}:{}),
    ...(treasury.agreementBoundaryTotals?{agreementBoundaryTotals:treasury.agreementBoundaryTotals}:{})},
    displayed:{cash:show(treasury.liquidCashMinor),revenuePer30Days:show(treasury.monthlyCashFlows?.revenueMinor),
      ordinaryExpenditurePer30Days:show(treasury.monthlyCashFlows?.ordinaryExpenditureMinor),ordinaryNet:show(rest.ordinaryNetMinor),
      projectCapacity:rest.projectCapacity==null?null:formatEconomicDisplayValue(rest.projectCapacity,currency,{compact:false}),
      projectCommitments:formatEconomicDisplayValue(rest.projectCommitments,currency,{compact:false}),
      ...(rest.constructionCommitments && { constructionCommitments: formatEconomicDisplayValue(rest.constructionCommitments,currency,{compact:false}) }),
      governmentProjectCommitments:formatEconomicDisplayValue(rest.governmentProjectCommitments,currency,{compact:false}),
      financedProjectCommitments:formatEconomicDisplayValue(rest.financedProjectCommitments,currency,{compact:false}),
      financing:Object.fromEntries(Object.entries(rest.financing).map(([key,value])=>[key,show(value)]))},
    facilities:facilities.slice(0,24).map(({terms,...f})=>({id:terms.facilityId,lenderId:terms.lenderId,lenderKind:terms.lenderKind,
      maturity:terms.maturity,annualRateBps:terms.annualRateBps,limitMinor:terms.limitMinor,repaymentSource:terms.repaymentSource,projectIds:terms.projectIds,
      ...(terms.contractDate?{contractDate:terms.contractDate,earmark:terms.earmark,sourceEventId:terms.sourceEventId}:{}),currency:terms.currency,minorDigits:terms.minorDigits,originalLimitMinor:terms.originalLimitMinor,
      ...Object.fromEntries(Object.entries(f).filter(([key])=>key!=="buckets"))})),omittedFacilities:Math.max(0,facilities.length-24),
    recentSettlements:(treasury.receipts??[]).slice(0,3).map(modeledFiscalResult),latestProjectPayments:payments.slice(0,40),
    omittedLatestProjectPayments:Math.max(0,payments.length-40),
    recentFinancingRecords:financeRecords.slice(-12),omittedFinancingRecords:Math.max(0,financeRecords.length-12),
    recentAgreementPayments:governmentFinanceHistory(world,game,{...options,summary}).filter(r=>r.kind==="agreementIncome"||r.kind==="agreementExpenditure").slice(0,12),
    recentExceptionalTransactions:recentExceptional.slice(0,12),omittedRecentExceptionalTransactions:Math.max(0,recentExceptional.length-12)};
  const daily = modernDayBudgetBrief(world,game,payload,options.compactAmounts === true,options.continuous === true);
  if (daily) return daily;
  return ["[Own-government finances - canonical readings]",
    "Exact fields ending in Minor are constant-2026 USD cents; project capacity and commitments are USD major units per 30 days. Displayed values use the player's selected currency. Null means unknown, not zero. Ordinary net excludes Projects and debt service. Project capacity is an estimate, not cash or new income. Government and financed Project commitments split the next 30 days at current planned costs; finite eligible reserves reduce government-funded costs only until exhausted. Coverage is partial: optional budget composition estimates describe assessed recurring rates, not actual category-level payments or appropriations. Unclassified amounts are unknown in composition; stale categories are not current. Only accepted native fiscal outcomes are booked; reports or estimates alone do not move money. Ordinary net excludes one-off transactions; only native accepted receipts are booked. Unpaid obligations are not savings. Do not count restricted funding as Treasury cash.",
    rest.latestFiscal?"Actual recent settlements and project payments are already booked. Do not book them again.":"No accepted fiscal interval yet; opening balance and rates are not transaction history.",
    "Restricted financing records are not extra Treasury deposits. A market loan draw is already credited to available Treasury cash. Do not book it again. Original contractual minor units are in the currency and minorDigits of their agreement, not USD cents. Recent exceptional transactions are actual dated cash receipts from at most the latest three accepted periods (up to 12 rows), not pending Actions. Do not fabricate omitted historical detail.",
    "Reparation and Agreement receipts from an unassessed payer use modeled foreign debt funding when GDP and debt are known, not an assessed foreign cash stock. Do not treat an outstanding receivable as money received.",
    "Budget composition is advisory evidence only. Never use it to book cash, claim a sector received actual payments, infer the unclassified split, or silently rescale stale categories. Agreement boundary totals are separate from the latest fiscal interval.",
    "Discuss fiscal options in ordinary language. Propose Actions for player review where appropriate; approval queues an order, not enacted fiscal policy. Do not claim a rate change or payment is booked unless recorded.",
    treasury.status==="settled"?"Use ordinary fiscal Actions by default. Include fiscalIntent only when the player explicitly requests an enforceable limit, using fiscalIntent:{metric: revenueMinor, ordinaryExpenditureMinor, or cashDeltaMinor; maxDeltaMinor: signed exact USD-2026 cents string}. The first two are recurring per 30 days (positive raises, negative lowers); cashDeltaMinor is a one-off domestic non-financing, non-project cash receipt (+) or expense (-), within the resolving turn. State the maximum, direction and whether recurring or one-off in prose. The optional reviewed limit covers one metric; Proceed authorizes the limit, not the actual outcome (partial or zero allowed). Ordinary policy Actions may have paired recurring consequences without separate bookkeeping orders. Do not use for Projects, loans, debt service, treaty/aid payments, or unknown amounts. Cancel/re-propose changed terms.":"Do not offer structured fiscal Actions without a settled Treasury.",
    JSON.stringify(payload)].join("\n");
}
