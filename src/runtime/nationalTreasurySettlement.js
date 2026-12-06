/*! Open Historia - opt-in national cash settlement/replay. AGPL-3.0-or-later. */
// This engine never constructs a national baseline, authorizes one from prose,
// or converts the GDP-proxy allowance / N010 restricted funds to free cash.
// Its daily Project inputs must come from the native accepted Projects clock.
import { addGameDays, gameDateDayNumber, isCanonicalGameDate } from "./gameDates.js";
import { normalizeProjectFinance } from "./projectFinance.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { nameKey } from "../../server/nameKey.js";
import { treasuryReparationAccountId, prepareReparationClaims, applyReparationCashPhase,
  rememberReparationClaims, assertReparationPeriod, verifyReparationRows } from "./treasuryReparationPeriod.js";

import { AGREEMENT_BOUNDARY_LIMIT, emptyAgreementBoundaryState, computeAgreementBoundary,
  replayAgreementBoundary, bindAgreementBoundarySources, collectAgreementDay, verifyAgreementPeriod, normalizeAgreementFunding,reconcileAgreementFunding,carrySharedAgreementFunding } from "./treasuryAgreementBoundary.js";

const LEGACY_SETTLEMENT_VERSION = 1;
export const TREASURY_SETTLEMENT_VERSION = 2;
export const TREASURY_SETTLEMENT_RECEIPT_LIMIT = 65_536;
export const NATIONAL_TREASURY_ACCOUNT_LIMIT = 256;
export const TREASURY_SETTLEMENT_CHARGE_LIMIT = 8_192;
export const TREASURY_RATE_AMENDMENT_LIMIT = 4_096;
export const TREASURY_ACCOUNT_AMENDMENT_LIMIT = 256;
export const TREASURY_EXCEPTIONAL_PERIOD_LIMIT = 16;
const DAY_DENOMINATOR = 30n;
const MAX_MINOR = 10n ** 30n - 1n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (value, key) => Object.hasOwn(value ?? {}, key);

const exactKeys = (value, fields, optional = []) => {
  if (!isRecord(value) || fields.some((key) => !has(value, key))
    || Object.keys(value).some((key) => !fields.includes(key) && !optional.includes(key))) fail("invalid fiscal settlement fields");
};
const identifier = (value) => {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()
    || value.length > 240 || [...value].some((ch) => ch.charCodeAt(0) < 32)) fail("invalid fiscal identity");
  return value;
};
const dateOf = (value) => {
  if (typeof value !== "string" || value !== value.trim() || !isCanonicalGameDate(value)) {
    fail("noncanonical fiscal date");
  }
  const day = gameDateDayNumber(value);
  if (!Number.isSafeInteger(day)) fail("invalid fiscal day number");
  return day;
};
const minor = (value) => {
  let amount;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    amount = BigInt(value);
  } else if (typeof value === "string" && /^(?:0|[1-9][0-9]{0,29})$/.test(value)) {
    amount = BigInt(value);
  } else fail("invalid fiscal minor-unit amount");
  if (amount > MAX_MINOR) fail("fiscal cash exceeds exact accounting capacity");
  return amount;
};
const minorOut = (value) => {
  if (value < 0n || value > MAX_MINOR) fail("fiscal amount outside supported bounds");
  return value <= MAX_SAFE ? Number(value) : value.toString();
};
const carryOf = (value) => {
  if (!Number.isInteger(value) || value < 0 || value >= 30) fail("invalid 30-day fiscal carry");
  return BigInt(value);
};
const emptyState = (account) => ({
  asOfDate: account.cashAsOfDate, cash: minor(account.liquidCashMinor),
  revenueCarry: 0n, expenditureCarry: 0n, ordinaryArrears: 0n,
});
const receiptId = (account, fromDate, toDate, version) =>
  JSON.stringify([`national-cash-v${version}`, account.source.kind, account.source.id, fromDate, toDate]);

// A rate is a native accepted command, never a replacement opening baseline.
const normalizeRates = (raw) => {
  exactKeys(raw, ["revenueMinor", "ordinaryExpenditureMinor"]);
  return {
    revenueMinor: minorOut(minor(raw.revenueMinor)),
    ordinaryExpenditureMinor: minorOut(minor(raw.ordinaryExpenditureMinor)),
  };
};
const rateId = (account, entry) => {
  const data = JSON.stringify(["national-rate-v1", account.source.kind, account.source.id,
    entry.acceptedAt, entry.afterReceiptId, entry.previousAmendmentId,
    entry.effectiveDate, entry.sourceEventId, entry.monthlyCashFlows]);
  const digest = Array.from(sha256(new TextEncoder().encode(data)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `rate-v1:${digest}`;
};
const normalizeRateAmendments = (accounts, settlement) => {
  const schedules = accounts.map(() => []);
  if (!has(settlement, "rateAmendments")) return { schedules, amendments: [] };
  const raw = settlement.rateAmendments;
  if (!Array.isArray(raw) || raw.length > TREASURY_RATE_AMENDMENT_LIMIT) fail("invalid or oversized rate amendment journal");
  if (!raw.length) return { schedules, amendments: [] };
  const owners = new Map(accounts.map((account, index) => [account.owner, index]));
  // The receipt boundary itself is independently validated by replay below.
  const boundaries = accounts.map((account) => new Map([[account.cashAsOfDate, null]]));
  for (let i = 0; i < settlement.receipts.length; i += 1) {
    const receipt = settlement.receipts[i];
    const index = owners.get(receipt?.owner);
    if (index === undefined) fail("fiscal receipt has no sourced account");
    boundaries[index].set(receipt?.toDate, receipt?.id);
  }
  const amendments = [], seenEvents = accounts.map(() => new Set());
  let lastAccepted = -Infinity;
  for (const entry of raw) {
    exactKeys(entry, ["id", "owner", "acceptedAt", "afterReceiptId", "previousAmendmentId",
      "effectiveDate", "sourceEventId", "monthlyCashFlows"]);
    const owner = identifier(entry.owner), index = owners.get(owner);
    if (index === undefined) fail("rate amendment has no sourced account");
    const account = accounts[index], schedule = schedules[index], previous = schedule.at(-1);
    if (schedule.length >= TREASURY_ACCOUNT_AMENDMENT_LIMIT) fail("account rate amendment capacity exceeded");
    const accepted = dateOf(entry.acceptedAt), effective = dateOf(entry.effectiveDate);
    if (accepted < dateOf(account.cashAsOfDate) || accepted < lastAccepted
      || effective <= accepted || (previous && effective <= dateOf(previous.effectiveDate))) {
      fail("retroactive or out-of-order rate amendment");
    }
    if (!boundaries[index].has(entry.acceptedAt)
      || boundaries[index].get(entry.acceptedAt) !== entry.afterReceiptId
      || entry.previousAmendmentId !== (previous?.id ?? null)) {
      fail("rate amendment does not follow its accepted receipt boundary");
    }
    const sourceEventId = identifier(entry.sourceEventId);
    if (seenEvents[index].has(sourceEventId)) fail("duplicate rate amendment source event");
    seenEvents[index].add(sourceEventId);
    const normalized = {
      id: entry.id, owner, acceptedAt: entry.acceptedAt, afterReceiptId: entry.afterReceiptId,
      previousAmendmentId: entry.previousAmendmentId, effectiveDate: entry.effectiveDate,
      sourceEventId, monthlyCashFlows: normalizeRates(entry.monthlyCashFlows),
    };
    if (normalized.id !== rateId(account, normalized)) fail("rate amendment identity conflicts with accepted content");
    amendments.push(normalized);
    schedule.push(normalized);
    lastAccepted = accepted;
  }
  return { schedules, amendments };
};

const normalizeCharges = (raw, fromDay, toDay, type) => {
  if (!Array.isArray(raw) || raw.length > TREASURY_SETTLEMENT_CHARGE_LIMIT) fail("fiscal charges capacity exceeded");
  const rows = [];
  let previousDay = -Infinity;
  let previousProject = "";
  for (const entry of raw) {
    if (type === "project") exactKeys(entry, ["date", "projectId", "paidMinor", "loanFundedMinor"]);
    else exactKeys(entry, ["date", "interestMinor", "principalMinor"]);
    const day = dateOf(entry.date);
    if (!(day > fromDay && day <= toDay) || day < previousDay) fail("out-of-order fiscal charge date");
    const normalized = { date: entry.date };
    if (type === "project") {
      const projectId = identifier(entry.projectId);
      if (day === previousDay && projectId.localeCompare(previousProject, "en") <= 0) {
        fail("duplicate or unsorted daily Project charge");
      }
      const paid = minor(entry.paidMinor), loan = minor(entry.loanFundedMinor);
      if (!paid || loan > paid) fail("invalid paid or loan-covered daily Project cents");
      normalized.projectId = projectId;
      normalized.paidMinor = minorOut(paid);
      normalized.loanFundedMinor = minorOut(loan);
      previousProject = projectId;
    } else {
      if (day === previousDay) fail("duplicate daily loan-service entry");
      const interest = minor(entry.interestMinor), principal = minor(entry.principalMinor);
      if (!(interest + principal)) fail("empty daily loan-service entry");
      normalized.interestMinor = minorOut(interest);
      normalized.principalMinor = minorOut(principal);
    }
    rows.push(normalized);
    previousDay = day;
  }
  return rows;
};

// One-off cash is not a rate, loan, Project charge or debt adjustment.
// Identity is tied to the immutable account source, not its renameable owner.
const exceptionalId = (account, row) => {
  const data = JSON.stringify(row.sourceKind==="event"?
    ["national-exceptional-event-v1",account.source.kind,account.source.id,row.sourceEventId,row.date,row.deltaMinor]:
    ["national-exceptional-v1", account.source.kind, account.source.id,row.actionId, row.sourceEventId, row.date, row.deltaMinor]);
  return "exceptional-v1:" + Array.from(sha256(new TextEncoder().encode(data)), byte => byte.toString(16).padStart(2, "0")).join("");
};
const exceptionalOrder = (a, b) => dateOf(a.date) - dateOf(b.date)
  || a.sourceEventId.localeCompare(b.sourceEventId, "en") || (a.actionId??"").localeCompare(b.actionId??"", "en");
const normalizeExceptionalRow = (account, row, fromDay, toDay, persisted) => {
  const eventOnly=row?.sourceKind==="event";
  exactKeys(row, [eventOnly?"sourceKind":"actionId", "sourceEventId", "date", "deltaMinor", ...(persisted ? ["id"] : [])]);
  const day = dateOf(row.date);
  if (day <= fromDay || day > toDay) fail("exceptional transaction outside accepted period");
  if (typeof row.deltaMinor !== "string" || !/^-?[1-9][0-9]{0,29}$/.test(row.deltaMinor)) fail("invalid exceptional cash delta");
  const normalized = { ...(eventOnly?{sourceKind:"event"}:{actionId:identifier(row.actionId)}), sourceEventId: identifier(row.sourceEventId),
    date: row.date, deltaMinor: row.deltaMinor };
  const id = exceptionalId(account, normalized);
  if (persisted && row.id !== id) fail("exceptional transaction identity conflicts with accepted content");
  return { id, ...normalized };
};
const exceptionalSeen = (receipts, rateAmendments = []) => {
  const actions = new Set(), events = new Set(rateAmendments.map(row => row.sourceEventId));
  for (const receipt of receipts) for (const row of receipt.exceptionalTransactions ?? []) {
    if ((row.actionId!==undefined&&actions.has(row.actionId)) || events.has(row.sourceEventId)) fail("duplicate exceptional transaction source");
    if(row.actionId!==undefined)actions.add(row.actionId);
    events.add(row.sourceEventId);
  }
  return { actions, events };
};
// Native controller input only. Both forecast and writer check accepted history.
const prepareExceptionalRows = (accounts, settlement, raw, fromDay, toDay) => {
  if (!Array.isArray(raw) || raw.length > TREASURY_EXCEPTIONAL_PERIOD_LIMIT) fail("invalid exceptional transaction capacity");
  const groups = accounts.map(() => []);
  const seen = exceptionalSeen(settlement.receipts, settlement.rateAmendments);
  const owners = new Map(accounts.map((account, index) => [account.owner, index]));
  for (const item of raw) {
    exactKeys(item, ["owner", item?.sourceKind==="event"?"sourceKind":"actionId", "sourceEventId", "date", "deltaMinor"]);
    const { owner, ...row } = item;
    const index = owners.get(identifier(owner));
    if (index === undefined) fail("exceptional transaction has no sourced account");
    const entry = normalizeExceptionalRow(accounts[index], row, fromDay, toDay, false);
    if ((entry.actionId!==undefined&&seen.actions.has(entry.actionId)) || seen.events.has(entry.sourceEventId)) fail("duplicate exceptional transaction source");
    if(entry.actionId!==undefined)seen.actions.add(entry.actionId);
    seen.events.add(entry.sourceEventId);
    groups[index].push(entry);
  }
  for (const group of groups) group.sort(exceptionalOrder);
  return groups;
};
const applyExceptionalDay = (state, rows, date, incoming) => {
  let cash = state.cash;
  for (const row of rows) {
    if (row.date !== date) continue;
    const delta = BigInt(row.deltaMinor);
    if ((delta > 0n) !== incoming) continue;
    cash += delta;
    if (cash < 0n) fail("insufficient cash for accepted exceptional expenditure on " + date);
    if (cash > MAX_MINOR) fail("exceptional cash stock overflow");
  }
  return cash === state.cash ? state : { ...state, cash };
};

// Single daily ordinary-flow calculation used by the transient payment clock
// and the independent accepted receipt writer/replay. Carries belong to the
// account, including across a rate change.
const ordinaryCashDay = (account, state, schedule, date, version) => {
  let rateIndex = state.rateIndex ?? 0;
  if (schedule[rateIndex]?.effectiveDate === date) rateIndex += 1;
  const active = schedule[rateIndex - 1];
  const rates = active?.monthlyCashFlows ?? account.monthlyCashFlows;
  const revenueBase = minor(rates.revenueMinor) + state.revenueCarry;
  const expenditureBase = minor(rates.ordinaryExpenditureMinor) + state.expenditureCarry;
  const revenue = revenueBase / DAY_DENOMINATOR;
  const due = expenditureBase / DAY_DENOMINATOR;
  const cash = state.cash + revenue;
  const obligation = state.ordinaryArrears + due;
  // V1 history retains its original full-payment/no-overdraft rule.
  // V2 pays existing and newly incurred ordinary obligations before any
  // unrestricted discretionary charge. Unpaid amounts are not cash or N010 debt.
  const expenditure = version === LEGACY_SETTLEMENT_VERSION ? due
    : cash < obligation ? cash : obligation;
  const ordinaryArrears = version === LEGACY_SETTLEMENT_VERSION ? 0n : obligation - expenditure;
  if (ordinaryArrears < 0n || ordinaryArrears > MAX_MINOR) fail("ordinary arrears outside supported bounds");
  return { revenue, expenditure, due, active,
    state: { asOfDate: date, rateIndex, cash: cash - expenditure, ordinaryArrears,
      revenueCarry: revenueBase % DAY_DENOMINATOR, expenditureCarry: expenditureBase % DAY_DENOMINATOR } };
};

// Shared deterministic calculation for BOTH accepted writes and save replay.
// No period-total approximation: a positive closing balance cannot excuse a
// transient cash overdraft at any earlier day of the interval.
const simulateCashDays = (account, state, { fromDate, toDate, projectCharges, serviceCharges, exceptionalTransactions = [] }, schedule, version) => {
  const days = dateOf(toDate) - dateOf(fromDate);
  if (days < 1 || days > 366) fail("unsupported or overlapping fiscal period");
  let current = state;
  const rateAmendmentIds = [];
  let revenue = 0n, expenditure = 0n, ordinaryDue = 0n, project = 0n, service = 0n;
  const openingOrdinaryArrears = state.ordinaryArrears;
  let pi = 0, si = 0;
  for (let i = 1; i <= days; i += 1) {
    const date = addGameDays(fromDate, i);
    current = applyExceptionalDay(current, exceptionalTransactions, date, true);
    const day = ordinaryCashDay(account, current, schedule, date, version);
    if (day.active && (i === 1 || day.state.rateIndex !== (current.rateIndex ?? 0))) rateAmendmentIds.push(day.active.id);
    current = day.state;
    revenue += day.revenue;
    expenditure += day.expenditure;
    ordinaryDue += day.due;
    while (pi < projectCharges.length && projectCharges[pi].date === date) {
      const charge = projectCharges[pi];
      const ordinary = minor(charge.paidMinor) - minor(charge.loanFundedMinor);
      project += ordinary;
      current.cash -= ordinary;
      pi += 1;
    }
    while (si < serviceCharges.length && serviceCharges[si].date === date) {
      const charge = serviceCharges[si];
      const paid = minor(charge.interestMinor) + minor(charge.principalMinor);
      service += paid;
      current.cash -= paid;
      si += 1;
    }
    if (current.cash < 0n) fail(`insufficient cash for accepted obligations on ${date}`);
    current = applyExceptionalDay(current, exceptionalTransactions, date, false);
    if (current.cash > MAX_MINOR) fail("cash stock overflow");
  }
  if (pi !== projectCharges.length || si !== serviceCharges.length) fail("unsettled dated charges");
  return {
    revenue, expenditure, ordinaryDue, openingOrdinaryArrears, project, service, cash: current.cash,
    revenueCarry: current.revenueCarry, expenditureCarry: current.expenditureCarry, rateAmendmentIds,
    state: current,
  };
};

// Transfer periods replay ALL accounts by day. Independently verified Project
// and N010 charges supply the other phases; only the opening claim snapshot
// enters the reparation kernel. Stored actual transfer rows are never inputs.
const simulateReparationPeriod = (accounts, opening, groups, schedules, fromDate, toDate, openingClaims, agreementProgress=null,agreementFunding=[]) => {
  const days = dateOf(toDate)-dateOf(fromDate);
  if(days<1||days>366)fail("unsupported reparation fiscal period");
  let states=opening.map(state=>({...state})),claims=openingClaims;
  let modeled=reconcileAgreementFunding(normalizeAgreementFunding(agreementFunding,[...(agreementProgress?.outstanding.values()??[])]).map,claims,true);
  const rows=[],agreementRows=[], indexes=new Map(accounts.map((a,i)=>[treasuryReparationAccountId(a),i]));
  const totals=opening.map(state=>({revenue:0n,expenditure:0n,ordinaryDue:0n,openingOrdinaryArrears:state.ordinaryArrears,
    project:0n,service:0n,...(openingClaims.length?{reparationIncome:0n,reparationExpenditure:0n}:{}),
    ...(agreementProgress?{agreementIncome:0n,agreementExpenditure:0n}:{}),rateAmendmentIds:[],pi:0,si:0}));
  for(let i=1;i<=days;i++){
    const date=addGameDays(fromDate,i);
    states=accounts.map((account,j)=>{
      const t=totals[j],g=groups[j],current=applyExceptionalDay(states[j],g.exceptionalTransactions,date,true);
      const day=ordinaryCashDay(account,current,schedules[j],date,TREASURY_SETTLEMENT_VERSION);
      if(day.active&&(i===1||day.state.rateIndex!==(current.rateIndex??0)))t.rateAmendmentIds.push(day.active.id);
      t.revenue+=day.revenue;t.expenditure+=day.expenditure;t.ordinaryDue+=day.due;
      let state=day.state;
      while(t.si<g.serviceCharges.length&&g.serviceCharges[t.si].date===date){
        const charge=g.serviceCharges[t.si++],paid=minor(charge.interestMinor)+minor(charge.principalMinor);
        t.service+=paid;state.cash-=paid;
      }
      if(state.cash<0n||state.cash>MAX_MINOR)fail("insufficient cash or overflow before reparations on "+date);
      return state;
    });
    const phase=applyReparationCashPhase(accounts,states,date,claims);
    states=phase.states;claims=phase.claims;
    for(const row of phase.rows){
      const paid=minor(row.paidMinor);
      if(indexes.has(row.payer))totals[indexes.get(row.payer)].reparationExpenditure+=paid;
      if(indexes.has(row.receiver))totals[indexes.get(row.receiver)].reparationIncome+=paid;
      rows.push(row);
    }
    let reservedIncome=phase.incomeByAccount;
    if(agreementProgress){
      modeled=reconcileAgreementFunding(modeled,claims);
      const collected=collectAgreementDay(accounts,states,agreementProgress,date,reservedIncome,modeled);
      modeled=collected.externalDebtByPayer;claims=carrySharedAgreementFunding(claims,modeled);
      states=collected.states;agreementProgress=collected.progress;reservedIncome=collected.reservedByAccount;
      for(const row of collected.rows){
        const paid=minor(row.paidMinor);
        if(indexes.has(row.payer))totals[indexes.get(row.payer)].agreementExpenditure+=paid;
        if(indexes.has(row.receiver))totals[indexes.get(row.receiver)].agreementIncome+=paid;
        agreementRows.push(row);
      }
    }
    states=states.map((state,j)=>{
      const t=totals[j],g=groups[j],reserved=reservedIncome[j];
      // Incoming transfers are booked today, but not spendable again before
      // tomorrow's ordinary and service phases. No higher-priority arrears
      // can be bypassed by a same-day receipt of treaty money.
      state={...state,cash:state.cash-reserved};
      while(t.pi<g.projectCharges.length&&g.projectCharges[t.pi].date===date){
        const charge=g.projectCharges[t.pi++],paid=minor(charge.paidMinor)-minor(charge.loanFundedMinor);
        t.project+=paid;state.cash-=paid;
      }
      if(state.cash<0n)fail("insufficient cash for accepted Project obligations after reparations on "+date);
      const closing=applyExceptionalDay(state,g.exceptionalTransactions,date,false);
      if(closing.cash+reserved>MAX_MINOR)fail("cash stock overflow after bilateral receipts");
      return {...closing,cash:closing.cash+reserved};
    });
  }
  const computed=totals.map(({pi,si,...t},j)=>{
    if(pi!==groups[j].projectCharges.length||si!==groups[j].serviceCharges.length)fail("unsettled dated reparation-period charges");
    const state=states[j];
    return {...t,cash:state.cash,revenueCarry:state.revenueCarry,expenditureCarry:state.expenditureCarry,state};
  });
  return {computed,claims,rows,agreementProgress,agreementRows};
};
const reparationTotals = computed => computed.reparationIncome===undefined?{}:{
  reparationIncomeMinor:minorOut(computed.reparationIncome),
  reparationExpenditureMinor:minorOut(computed.reparationExpenditure),
};
const agreementTotals = computed=>computed.agreementIncome===undefined?{}:{
  agreementIncomeMinor:minorOut(computed.agreementIncome),agreementExpenditureMinor:minorOut(computed.agreementExpenditure),
};
const ordinaryArrearsFields = (computed, version) => version === LEGACY_SETTLEMENT_VERSION ? {} : ({
  ordinaryDueMinor: minorOut(computed.ordinaryDue),
  openingOrdinaryArrearsMinor: minorOut(computed.openingOrdinaryArrears),
  closingOrdinaryArrearsMinor: minorOut(computed.state.ordinaryArrears),
});

// One exact interval on a single canonical account. Revenue is credited at
// day start, including accepted exceptional income; ordinary spending,
// Projects and loan service precede exceptional expenditure at day close.
// No negative intraday cash is allowed, even if later days could refill it.
const readPeriodCharges = (account, state, receipt, version, hasReparations = false, hasAgreements = false) => {
  exactKeys(receipt, [
    "id", "owner", "fromDate", "toDate", "projectCharges", "serviceCharges",
    "revenueMinor", "ordinaryExpenditureMinor", "ordinaryProjectMinor",
    "debtServiceMinor", "closingCashMinor", "revenueCarry", "expenditureCarry",
    ...(version === TREASURY_SETTLEMENT_VERSION
      ? ["ordinaryDueMinor", "openingOrdinaryArrearsMinor", "closingOrdinaryArrearsMinor"] : []),
  ], ["rateAmendmentIds", ...(version === TREASURY_SETTLEMENT_VERSION ? ["exceptionalTransactions"] : []),
    ...(hasReparations ? ["reparationIncomeMinor","reparationExpenditureMinor"] : []),
    ...(hasAgreements ? ["agreementIncomeMinor","agreementExpenditureMinor"] : [])]);
  const fromDay = dateOf(receipt.fromDate), toDay = dateOf(receipt.toDate);
  if (receipt.owner !== account.owner || receipt.fromDate !== state.asOfDate
    || receipt.id !== receiptId(account, receipt.fromDate, receipt.toDate, version)) {
    fail("settlement owner, period or identity conflicts with its baseline");
  }
  const days = toDay - fromDay;
  if (days < 1 || days > 366) fail("unsupported or overlapping fiscal period");
  const projectCharges = normalizeCharges(receipt.projectCharges, fromDay, toDay, "project");
  const serviceCharges = normalizeCharges(receipt.serviceCharges, fromDay, toDay, "service");
  const rawExceptional = receipt.exceptionalTransactions;
  if (has(receipt, "exceptionalTransactions") && (!Array.isArray(rawExceptional) || !rawExceptional.length
    || rawExceptional.length > TREASURY_EXCEPTIONAL_PERIOD_LIMIT)) fail("invalid exceptional receipt rows");
  const exceptionalTransactions = (rawExceptional ?? []).map(row => normalizeExceptionalRow(account, row, fromDay, toDay, true));
  if (exceptionalTransactions.some((row, i) => i > 0 && exceptionalOrder(exceptionalTransactions[i - 1], row) >= 0)) fail("unsorted exceptional receipt rows");
  return {projectCharges,serviceCharges,exceptionalTransactions};
};
const replayPeriod = (account, state, receipt, schedule, version, sharedComputed, charges) => {
  const {projectCharges,serviceCharges,exceptionalTransactions}=charges??readPeriodCharges(account,state,receipt,version);
  const computed = sharedComputed ?? simulateCashDays(account, state, {
    fromDate: receipt.fromDate, toDate: receipt.toDate, projectCharges, serviceCharges, exceptionalTransactions,
  }, schedule, version);
  const transferTotals={...reparationTotals(computed),...agreementTotals(computed)};
  if(Object.entries(transferTotals).some(([key,amount])=>minor(receipt[key])!==minor(amount)))fail("stored reparation totals disagree with native cash replay");
  const expectedArrears = ordinaryArrearsFields(computed, version);
  if (Object.entries(expectedArrears).some(([key, amount]) => minor(receipt[key]) !== minor(amount))) {
    fail("stored receipt does not reconcile to deterministic ordinary obligations");
  }
  const expectedRates = computed.rateAmendmentIds;
  if (expectedRates.length ? !Array.isArray(receipt.rateAmendmentIds)
    || receipt.rateAmendmentIds.length !== expectedRates.length
    || expectedRates.some((id, i) => receipt.rateAmendmentIds[i] !== id)
    : has(receipt, "rateAmendmentIds")) {
    fail("stored receipt does not bind the accepted rate amendments");
  }
  if (minor(receipt.revenueMinor) !== computed.revenue
    || minor(receipt.ordinaryExpenditureMinor) !== computed.expenditure
    || minor(receipt.ordinaryProjectMinor) !== computed.project
    || minor(receipt.debtServiceMinor) !== computed.service
    || minor(receipt.closingCashMinor) !== computed.cash
    || carryOf(receipt.revenueCarry) !== computed.revenueCarry
    || carryOf(receipt.expenditureCarry) !== computed.expenditureCarry) {
    fail("stored receipt does not reconcile to deterministic fiscal cash");
  }
  return {
    receipt: {
      id: receipt.id, owner: account.owner, fromDate: receipt.fromDate, toDate: receipt.toDate,
      projectCharges, serviceCharges,
      ...(exceptionalTransactions.length ? { exceptionalTransactions } : {}),
      revenueMinor: minorOut(computed.revenue), ordinaryExpenditureMinor: minorOut(computed.expenditure),
      ordinaryProjectMinor: minorOut(computed.project), debtServiceMinor: minorOut(computed.service),
      closingCashMinor: minorOut(computed.cash),
      revenueCarry: Number(computed.revenueCarry), expenditureCarry: Number(computed.expenditureCarry),
      ...(expectedRates.length ? { rateAmendmentIds: expectedRates } : {}),
      ...expectedArrears, ...transferTotals,
    },
    state: computed.state,
  };
};

// Enrollments are append-only suffix accounts, anchored to both journals.
// No retroactive receipts, synthetic transfers or rehashing old boundaries.
const enrollmentAnchor = (account, receipts, boundaries) => ({
  accountId: treasuryReparationAccountId(account), date: account.cashAsOfDate,
  afterReceiptCount: receipts.length, afterReceiptId: receipts.at(-1)?.id ?? null,
  afterBoundaryCount: boundaries.length, afterBoundaryId: boundaries.at(-1)?.id ?? null,
});
const enrollmentFields = ["accountId","date","afterReceiptCount","afterReceiptId","afterBoundaryCount","afterBoundaryId"];
const enrollmentMatches = (raw, expected) => enrollmentFields.every(key=>raw[key]===expected[key]);

// A previously external endpoint cannot silently become an internal account.
// Agreement series can recur even when no arrears remain. Retired reparation
// claims cannot recur and therefore do not block a prospective cash opening.
const assertEnrollmentEndpoints = (owner, reparationHistory, agreementProgress, resolveOwner) => {
  const key=nameKey(resolveOwner(owner));
  const involves = row => [row.externalPayer,row.externalReceiver].some(name=>name!==undefined && nameKey(resolveOwner(name))===key);
  if ([...reparationHistory.values()].some(row=>(row.elapsedDays<row.days||row.arrearsMinor!=="0")&&involves(row))
      || [...agreementProgress.seriesHistory.values()].some(involves)) {
    fail("Treasury enrollment requires reconciliation of existing external payment endpoints");
  }
};

// Market draws are immediate, source-bound cash deposits at an existing
// accepted clock boundary. Their ordering relative to account enrollment and
// Agreement boundaries matters; a deposit cannot rewrite a prior period.
const MARKET_DRAW_LIMIT = 4096;
const marketDrawEntry = (draw, account, date, receipts, boundaryCount, enrollmentCount) => ({
  drawId: identifier(draw.id), accountId: treasuryReparationAccountId(account), date,
  amountMinor: minorOut(minor(draw.amountMinor)),
  afterReceiptCount: receipts.length, afterReceiptId: receipts.at(-1)?.id??null,
  afterBoundaryCount: boundaryCount, afterEnrollmentCount: enrollmentCount,
});
const settlementSnapshot = (accounts, settlement, resolveOwner = owner => owner) => {
  exactKeys(settlement, ["version", "receipts"], ["rateAmendments", "ordinaryArrearsSince", "reparationPeriods", "agreementBoundaries", "agreementPeriods", "accountEnrollments", "marketDraws"]);
  if (![LEGACY_SETTLEMENT_VERSION, TREASURY_SETTLEMENT_VERSION].includes(settlement.version) || !Array.isArray(settlement.receipts)
    || settlement.receipts.length > TREASURY_SETTLEMENT_RECEIPT_LIMIT) {
    fail("unsupported or oversized fiscal settlement journal");
  }
  const upgraded = settlement.version === TREASURY_SETTLEMENT_VERSION;
  if (upgraded !== has(settlement, "ordinaryArrearsSince")) fail("invalid ordinary arrears activation");
  const activationDay = upgraded ? dateOf(settlement.ordinaryArrearsSince) : null;
  if (accounts.length === 0) fail("a live fiscal settlement needs at least one sourced account");
  if (accounts.some((account) => !account.monthlyCashFlows)) {
    fail("complete ordinary monthly revenue/expenditure rates are required to settle cash");
  }
  const sources = new Set();
  for (const account of accounts) {
    const source = JSON.stringify([account.source.kind, account.source.id]);
    if (sources.has(source)) fail("duplicate immutable fiscal account source");
    sources.add(source);
  }
  const enrollments = has(settlement,"accountEnrollments") ? settlement.accountEnrollments : [];
  if (has(settlement,"accountEnrollments") && (!Array.isArray(enrollments)||!enrollments.length||enrollments.length>=accounts.length)) fail("invalid fiscal account enrollment capacity");
  for (const entry of enrollments) {
    exactKeys(entry,enrollmentFields);
    dateOf(entry.date);
    if (!Number.isSafeInteger(entry.afterReceiptCount)||entry.afterReceiptCount<0||entry.afterReceiptCount>settlement.receipts.length
      ||!Number.isSafeInteger(entry.afterBoundaryCount)||entry.afterBoundaryCount<0) fail("invalid fiscal enrollment boundary");
  }
  let activeCount=accounts.length-enrollments.length, enrollmentIndex=0;
  if (!enrollments.length && settlement.receipts.length % accounts.length !== 0) fail("incomplete fiscal receipt period");
  const { schedules, amendments } = normalizeRateAmendments(accounts, settlement);
  const states = accounts.slice(0,activeCount).map(emptyState), receipts = [];
  const rawReparations=settlement.reparationPeriods??[];
  if(has(settlement,"reparationPeriods")&&(!upgraded||!Array.isArray(rawReparations)||!rawReparations.length
    ||rawReparations.length>settlement.receipts.length))fail("invalid reparation period journal capacity");
  const reparationPeriods=[],reparationHistory=new Map();
  let reparationIndex=0;
  const rawBoundaries=settlement.agreementBoundaries??[];
  if(has(settlement,"agreementBoundaries")&&(!Array.isArray(rawBoundaries)||!rawBoundaries.length
    ||rawBoundaries.length>AGREEMENT_BOUNDARY_LIMIT))fail("invalid Agreement boundary journal capacity");
  const rawAgreementPeriods=settlement.agreementPeriods??[];
  if(has(settlement,"agreementPeriods")&&(!Array.isArray(rawAgreementPeriods)||!rawAgreementPeriods.length
    ||rawAgreementPeriods.length>settlement.receipts.length))fail("invalid Agreement period journal capacity");
  const agreementPeriods=[];let agreementPeriodIndex=0;
  const agreementBoundaries=[];
  let agreementProgress=emptyAgreementBoundaryState(),boundaryIndex=0;
  const rawMarketDraws=settlement.marketDraws??[],marketDraws=[],marketIds=new Set();
  if(has(settlement,"marketDraws")&&(!Array.isArray(rawMarketDraws)||!rawMarketDraws.length||rawMarketDraws.length>MARKET_DRAW_LIMIT))fail("invalid market draw journal capacity");
  let marketIndex=0;
  const applyBoundaries=(reparationRows=[])=>{
    for (;;) {
      const deposit=rawMarketDraws[marketIndex];
      if(deposit?.afterReceiptCount===receipts.length&&deposit.afterBoundaryCount===boundaryIndex&&deposit.afterEnrollmentCount===enrollmentIndex){
        const index=accounts.slice(0,activeCount).findIndex(account=>treasuryReparationAccountId(account)===deposit.accountId);
        if(index<0||marketIds.has(deposit.drawId)||states.some(state=>state.asOfDate!==deposit.date))fail("invalid market draw boundary");
        dateOf(deposit.date);
        const expected=marketDrawEntry({id:deposit.drawId,amountMinor:deposit.amountMinor},accounts[index],deposit.date,receipts,boundaryIndex,enrollmentIndex);
        exactKeys(deposit,Object.keys(expected));
        if(!minor(expected.amountMinor)||Object.keys(expected).some(key=>expected[key]!==deposit[key]))fail("market draw differs from accepted cash boundary");
        states[index]={...states[index],cash:minor(minorOut(states[index].cash+minor(expected.amountMinor)))};
        marketIds.add(deposit.drawId);marketDraws.push(expected);marketIndex++;continue;
      }
      const enrollment=enrollments[enrollmentIndex];
      if (enrollment?.afterReceiptCount===receipts.length && enrollment.afterBoundaryCount===boundaryIndex) {
        const account=accounts[activeCount];
        if (!account?.openingAssessment || account.source.kind!=="reviewed"
          || !enrollmentMatches(enrollment,enrollmentAnchor(account,receipts,agreementBoundaries))
          || states.some(state=>state.asOfDate!==account.cashAsOfDate)) fail("fiscal enrollment does not match the accepted opening boundary");
        assertEnrollmentEndpoints(account.owner,reparationHistory,agreementProgress,resolveOwner);
        states.push(emptyState(account));
        activeCount++;enrollmentIndex++;
        continue;
      }
      if (rawBoundaries[boundaryIndex]?.afterReceiptCount!==receipts.length) break;
      const raw=rawBoundaries[boundaryIndex++];
      const result=replayAgreementBoundary(raw,{accounts:accounts.slice(0,activeCount),states,receipts,
        previous:agreementBoundaries.at(-1),progress:agreementProgress,reparationRows});
      for(const [i,state] of result.states.entries())states[i]=state;
      agreementProgress=result.progress;agreementBoundaries.push(result.entry);
    }
  };
  applyBoundaries();
  let activated = false;
  for (let index = 0; index < settlement.receipts.length;) {
    const periodAccounts=accounts.slice(0,activeCount), periodSchedules=schedules.slice(0,activeCount);
    if (index+activeCount>settlement.receipts.length) fail("incomplete fiscal receipt period");
    const fromDate = settlement.receipts[index]?.fromDate;
    const toDate = settlement.receipts[index]?.toDate;
    const fromDay = dateOf(fromDate), toDay = dateOf(toDate);
    const version = upgraded && fromDay >= activationDay ? TREASURY_SETTLEMENT_VERSION : LEGACY_SETTLEMENT_VERSION;
    if (version === TREASURY_SETTLEMENT_VERSION && !activated) {
      if (fromDay !== activationDay) fail("ordinary arrears activation must begin at an accepted period boundary");
      activated = true;
    }
    if (upgraded && version === LEGACY_SETTLEMENT_VERSION && toDay > activationDay) fail("receipt crosses ordinary arrears activation");
    let exceptionalCount = 0;
    const raw=rawReparations[reparationIndex];
    const transferPeriod=raw?.fromDate===fromDate?raw:null;
    const hasAgreementArrears=agreementProgress.outstanding.size>0;
    const agreementPeriod=rawAgreementPeriods[agreementPeriodIndex];
    const actualAgreementPeriod=agreementPeriod?.fromDate===fromDate?agreementPeriod:null;
    if(hasAgreementArrears!==Boolean(actualAgreementPeriod))fail("missing or unexpected Agreement daily settlement");
    let transfer,groups;
    const claims=prepareReparationClaims(periodAccounts,states,reparationHistory,transferPeriod?.openingClaims??[],fromDate);
    if(transferPeriod||hasAgreementArrears){
      if(version!==TREASURY_SETTLEMENT_VERSION)fail("bilateral settlement cannot amend legacy receipts");
      if(transferPeriod)assertReparationPeriod(transferPeriod,fromDate,toDate);
      groups=periodAccounts.map((account,j)=>readPeriodCharges(account,states[j],settlement.receipts[index+j],version,Boolean(transferPeriod),hasAgreementArrears));
      if(groups.some((_,j)=>settlement.receipts[index+j].fromDate!==fromDate||settlement.receipts[index+j].toDate!==toDate))fail("incomplete bilateral fiscal period");
      transfer=simulateReparationPeriod(periodAccounts,states,groups,periodSchedules,fromDate,toDate,claims,hasAgreementArrears?agreementProgress:null,actualAgreementPeriod?.funding??[]);
      if(transferPeriod){
        verifyReparationRows(transferPeriod.rows,transfer.rows);
        rememberReparationClaims(reparationHistory,transfer.claims);
        reparationPeriods.push({fromDate,toDate,openingClaims:claims,rows:transfer.rows});
        reparationIndex++;
      }
      if(hasAgreementArrears){
        verifyAgreementPeriod(actualAgreementPeriod,fromDate,toDate,transfer.agreementRows);
        const funding=normalizeAgreementFunding(actualAgreementPeriod.funding??[],[...agreementProgress.outstanding.values()]).rows;
        if(Object.hasOwn(actualAgreementPeriod,"funding")!==Boolean(funding.length))fail("invalid Agreement funding presence");
        agreementPeriods.push({fromDate,toDate,rows:transfer.agreementRows,...(funding.length?{funding}:{})});agreementPeriodIndex++;
        agreementProgress=transfer.agreementProgress;
      }
    }
    for (let accountIndex = 0; accountIndex < activeCount; accountIndex += 1) {
      const receipt = settlement.receipts[index + accountIndex];
      if (receipt?.fromDate !== fromDate || receipt?.toDate !== toDate) {
        fail("fiscal receipt period is incomplete or misordered");
      }
      const result = replayPeriod(accounts[accountIndex], states[accountIndex], receipt, schedules[accountIndex], version,
        transfer?.computed[accountIndex],groups?.[accountIndex]);
      states[accountIndex] = result.state;
      receipts.push(result.receipt);
      exceptionalCount += result.receipt.exceptionalTransactions?.length ?? 0;
    }
    if (exceptionalCount > TREASURY_EXCEPTIONAL_PERIOD_LIMIT) fail("exceptional transaction capacity exceeded in accepted period");
    index+=activeCount;
    applyBoundaries(transfer?.rows??[]);
  }
  if(enrollmentIndex!==enrollments.length||activeCount!==accounts.length)fail("unmatched or misordered fiscal enrollment boundary");
  if(boundaryIndex!==rawBoundaries.length)fail("unmatched or misordered Agreement boundary");
  if(marketIndex!==rawMarketDraws.length)fail("unmatched or misordered market draw boundary");
  if(agreementPeriodIndex!==rawAgreementPeriods.length)fail("unmatched or misordered Agreement daily period");
  if(reparationIndex!==rawReparations.length)fail("unmatched or misordered reparation period");
  exceptionalSeen(receipts, amendments);
  if (upgraded && !activated) fail("ordinary arrears activation has no accepted period");
  return {
    settlement: {
      version: settlement.version, receipts,
      ...(enrollments.length ? { accountEnrollments: enrollments } : {}),
      ...(amendments.length ? { rateAmendments: amendments } : {}),
      ...(upgraded ? { ordinaryArrearsSince: settlement.ordinaryArrearsSince } : {}),
      ...(reparationPeriods.length ? {reparationPeriods} : {}),
      ...(agreementBoundaries.length ? {agreementBoundaries} : {}),
      ...(agreementPeriods.length ? {agreementPeriods} : {}),
      ...(marketDraws.length ? {marketDraws} : {}),
    },
    states, schedules, reparationHistory,agreementProgress,
  };
};

// Canonical World read boundary must agree with BOTH immutable money books.
// Self-consistent altered fiscal receipts cannot misstate how much the N010
// loan journal actually paid or serviced on each date. Untracked countries and
// transactions dated before the explicit cash opening are not backfilled.
const assertFinanceReceiptIntegrity = (accounts, settlement, states, projectFinance, resolveOwner, { projectFinanceNormalized = false } = {}) => {
  const tracked = new Map();
  for (let index = 0; index < accounts.length; index += 1) {
    if (states[index].asOfDate !== accounts[index].cashAsOfDate) {
      tracked.set(accounts[index].owner, {
        from: dateOf(accounts[index].cashAsOfDate), to: dateOf(states[index].asOfDate),
      });
    }
  }
  const expectedCosts = new Map(), expectedService = new Map(), exceptionalEvents = new Set();
  const addCost = (owner, projectId, date, value) => {
    const key = JSON.stringify([owner, projectId, date]);
    expectedCosts.set(key, (expectedCosts.get(key) ?? 0n) + value);
  };
  const addService = (owner, date, interest, principal) => {
    const key = JSON.stringify([owner, date]);
    const total = expectedService.get(key) ?? { interest: 0n, principal: 0n };
    total.interest += interest;
    total.principal += principal;
    expectedService.set(key, total);
  };
  for (const fiscal of settlement.receipts) {
    for (const row of fiscal.exceptionalTransactions ?? []) exceptionalEvents.add(row.sourceEventId);
    for (const charge of fiscal.projectCharges) {
      const loan = minor(charge.loanFundedMinor);
      if (loan) addCost(fiscal.owner, charge.projectId, charge.date, loan);
    }
    for (const charge of fiscal.serviceCharges) {
      addService(fiscal.owner, charge.date, minor(charge.interestMinor), minor(charge.principalMinor));
    }
  }
  const borrowers = new Map(), actualCosts = new Map(), actualService = new Map();
  const sovereignFacilities=new Map(),deposits=new Map((settlement.marketDraws??[]).map(row=>[row.drawId,row]));
  const financeReceipts = projectFinanceNormalized
    ? (projectFinance?.receipts ?? [])
    : normalizeProjectFinance(projectFinance).receipts;
  for (const receipt of financeReceipts) {
    if (exceptionalEvents.has(receipt.sourceEventId)) fail("exceptional transaction shares an N010 finance source");
    if (receipt.type === "authorize") {
      borrowers.set(receipt.facilityId, resolveOwner(receipt.borrower));
      if(receipt.repaymentSource==="treasury")sovereignFacilities.set(receipt.facilityId,{receipt,drawn:false});
      continue;
    }
    if(receipt.type==="draw"&&sovereignFacilities.has(receipt.facilityId)){
      const facility=sovereignFacilities.get(receipt.facilityId),deposit=deposits.get(receipt.id);
      const index=accounts.findIndex(a=>a.owner===borrowers.get(receipt.facilityId));
      if(facility.drawn||index<0||dateOf(receipt.date)<dateOf(accounts[index].cashAsOfDate)||dateOf(receipt.date)>dateOf(states[index].asOfDate))fail("sovereign debt has no current sourced Treasury");
      if(facility.receipt.earmark){
        if(deposit)fail("earmarked sovereign proceeds cannot enter unrestricted cash");
      }else if(!deposit||deposit.accountId!==treasuryReparationAccountId(accounts[index])||deposit.date!==receipt.date||minor(deposit.amountMinor)!==minor(receipt.amountMinor))fail("market debt has no matching Treasury disbursement");
      facility.drawn=true;deposits.delete(receipt.id);
    }
    if (receipt.type !== "cost" && receipt.type !== "service") continue;
    const owner = borrowers.get(receipt.facilityId);
    const covered = tracked.get(owner);
    if (!covered) continue;
    const day = dateOf(receipt.date);
    if (day <= covered.from || day > covered.to) continue;
    if (receipt.type === "cost") {
      const key = JSON.stringify([owner, receipt.projectId, receipt.date]);
      actualCosts.set(key, (actualCosts.get(key) ?? 0n) + minor(receipt.amountMinor));
    } else {
      const key = JSON.stringify([owner, receipt.date]);
      const total = actualService.get(key) ?? { interest: 0n, principal: 0n };
      total.interest += minor(receipt.interestMinor);
      total.principal += minor(receipt.principalMinor);
      actualService.set(key, total);
    }
  }
  if(deposits.size||[...sovereignFacilities.values()].some(facility=>!facility.drawn))fail("unmatched market financing or Treasury disbursement");
  if (expectedCosts.size !== actualCosts.size
    || [...expectedCosts].some(([key, value]) => actualCosts.get(key) !== value)) {
    fail("N010 restricted Project cost does not match national fiscal receipts");
  }
  if (expectedService.size !== actualService.size || [...expectedService].some(([key, amount]) => {
    const actual = actualService.get(key);
    return !actual || amount.interest !== actual.interest || amount.principal !== actual.principal;
  })) {
    fail("N010 loan service does not match national fiscal receipts");
  }
};

export const normalizeNationalTreasurySettlement = (
  accounts, settlement, resolveOwner = (owner) => owner, projectFinance, { projectFinanceNormalized = false } = {},
) => {
  // A legal polity rename changes the canonical owner token but never the
  // immutable source-derived receipt ID or its accepted cash transactions.
  // Resolve before replay; an ambiguous or spoofed identity still refuses.
  const rekeyed = isRecord(settlement) && Array.isArray(settlement.receipts)
    ? {
      ...settlement,
      receipts: settlement.receipts.map((receipt) =>
        isRecord(receipt) && has(receipt, "owner")
          ? { ...receipt, owner: resolveOwner(identifier(receipt.owner)) } : receipt),
      ...(Array.isArray(settlement.rateAmendments) ? {
        rateAmendments: settlement.rateAmendments.map((entry) =>
          isRecord(entry) && has(entry, "owner")
            ? { ...entry, owner: resolveOwner(identifier(entry.owner)) } : entry),
      } : {}),
    }
    : settlement;
  const result = settlementSnapshot(accounts, rekeyed, resolveOwner);
  assertFinanceReceiptIntegrity(accounts, result.settlement, result.states, projectFinance, resolveOwner, { projectFinanceNormalized });
  return result.settlement;
};

// Prospective reviewed account enrollment. A baseline-only ledger is not an
// opt-in; its authored accounts cannot be converted to live cash implicitly.
export const assertTreasuryEnrollmentReady = (treasury, owner, {
  gameDate, projectFinance, resolveOwner = name => name,
} = {}) => {
  if (!treasury?.settlement) fail("existing Treasury has no live settlement");
  if (treasury.accounts.some(account=>nameKey(resolveOwner(account.owner))===nameKey(resolveOwner(owner)))) fail("existing Treasury account cannot be replaced");
  if (treasury.accounts.length>=NATIONAL_TREASURY_ACCOUNT_LIMIT) fail("account capacity exceeded");
  const current=settlementSnapshot(treasury.accounts,treasury.settlement,resolveOwner);
  assertFinanceReceiptIntegrity(treasury.accounts,current.settlement,current.states,projectFinance,resolveOwner);
  dateOf(gameDate);
  if (current.states.some(state=>state.asOfDate!==gameDate)) fail("enrollment clock does not match accepted fiscal date");
  assertEnrollmentEndpoints(owner,current.reparationHistory,current.agreementProgress,resolveOwner);
  return current;
};

export const appendNationalTreasuryAccount = (treasury, account, {
  gameDate, projectFinance, resolveOwner = name => name, authorize,
} = {}) => {
  if(typeof authorize!=="function"||!account?.openingAssessment||account.source?.kind!=="reviewed"||account.cashAsOfDate!==gameDate) fail("reviewed prospective account required");
  const current=assertTreasuryEnrollmentReady(treasury,account.owner,{gameDate,projectFinance,resolveOwner});
  const accounts=[...treasury.accounts,account];
  const entry=enrollmentAnchor(account,current.settlement.receipts,current.settlement.agreementBoundaries??[]);
  const result=settlementSnapshot(accounts,{...current.settlement,
    accountEnrollments:[...(current.settlement.accountEnrollments??[]),entry]},resolveOwner);
  assertFinanceReceiptIntegrity(accounts,result.settlement,result.states,projectFinance,resolveOwner);
  if(authorize(structuredClone(account),structuredClone(entry))!==true)fail("enrollment mandate refused");
  return {...treasury,accounts,settlement:result.settlement};
};

// Native command contract only. Caller must supply a trusted authorization
// callback and the live campaign clock; no AI/world patch or scenario approval
// string is authorization. Does not persist state or authenticate a reviewer.
export const appendNationalTreasuryRateAmendment = (treasury, raw, {
  gameDate, authorize, projectFinance, resolveOwner = (owner) => owner,
} = {}) => {
  if (!treasury?.settlement || typeof authorize !== "function") fail("no authorized rate amendment command");
  exactKeys(raw, ["owner", "effectiveDate", "sourceEventId", "monthlyCashFlows"]);
  const current = settlementSnapshot(treasury.accounts, treasury.settlement, resolveOwner);
  assertFinanceReceiptIntegrity(treasury.accounts, current.settlement, current.states, projectFinance, resolveOwner);
  dateOf(gameDate);
  if (current.states.some((state) => state.asOfDate !== gameDate)) fail("rate amendment clock does not match accepted fiscal date");
  const owner = identifier(raw.owner), index = treasury.accounts.findIndex((account) => account.owner === owner);
  if (index < 0) fail("rate amendment has no sourced account");
  const account = treasury.accounts[index], schedule = current.schedules[index];
  const afterReceipt = current.settlement.receipts.findLast(receipt=>receipt.owner===owner);
  const entry = {
    owner, acceptedAt: gameDate, afterReceiptId: afterReceipt?.id ?? null,
    previousAmendmentId: schedule.at(-1)?.id ?? null,
    effectiveDate: raw.effectiveDate, sourceEventId: identifier(raw.sourceEventId),
    monthlyCashFlows: normalizeRates(raw.monthlyCashFlows),
  };
  const candidate = { id: rateId(account, entry), ...entry };
  const result = settlementSnapshot(treasury.accounts, {
    ...current.settlement, rateAmendments: [...(current.settlement.rateAmendments ?? []), candidate],
  }, resolveOwner);
  if (authorize(structuredClone(candidate), structuredClone(account)) !== true) fail("rate amendment mandate refused");
  return { ...treasury, settlement: result.settlement };
};

// A native loan acceptance must append both finance receipts and the cash
// deposit atomically. No caller-supplied amount becomes an independent credit.
export const appendMarketTreasuryDraw = (treasury,{gameDate,financeBefore,financeAfter,authorize,resolveOwner=owner=>owner}={})=>{
  if(!treasury?.settlement||typeof authorize!=="function")fail("no authorized market draw");
  const current=settlementSnapshot(treasury.accounts,treasury.settlement,resolveOwner);
  assertFinanceReceiptIntegrity(treasury.accounts,current.settlement,current.states,financeBefore,resolveOwner);
  dateOf(gameDate);
  if(current.states.some(state=>state.asOfDate!==gameDate))fail("market draw clock mismatch");
  const suffix=financeNewReceipts(financeBefore,financeAfter);
  if(suffix.length!==2||suffix[0].type!=="authorize"||suffix[0].repaymentSource!=="treasury"||suffix[1].type!=="draw"
    ||suffix[0].earmark||suffix[0].facilityId!==suffix[1].facilityId||suffix.some(row=>row.date!==gameDate))fail("market draw requires one complete accepted unrestricted loan");
  const [terms,draw]=suffix;
  const account=treasury.accounts.find(a=>a.owner===resolveOwner(terms.borrower));
  if(!account)fail("market draw has no sourced account");
  const entries=current.settlement.marketDraws??[];
  if(entries.length>=MARKET_DRAW_LIMIT)fail("market draw journal capacity exceeded");
  const entry=marketDrawEntry(draw,account,gameDate,current.settlement.receipts,(current.settlement.agreementBoundaries??[]).length,(current.settlement.accountEnrollments??[]).length);
  if(authorize(structuredClone({terms,draw,entry}))!==true)fail("market draw mandate refused");
  const next=settlementSnapshot(treasury.accounts,{...current.settlement,marketDraws:[...entries,entry]},resolveOwner);
  assertFinanceReceiptIntegrity(treasury.accounts,next.settlement,next.states,financeAfter,resolveOwner);
  return {...treasury,settlement:next.settlement};
};

// Native-only boundary writer. A trusted controller must verify each source
// against actual accepted Agreement lifecycle execution. No caller in
// gameplay uses this command yet. No generic World patch or AI authorization.
export const appendNationalTreasuryAgreementBoundary=(treasury,occurrences,{
  gameDate,authorize,projectFinance,externalNames,resolveOwner=owner=>owner,funding=[],
}={})=>{
  if(!treasury?.settlement||typeof authorize!=="function")fail("no authorized Agreement boundary command");
  const current=settlementSnapshot(treasury.accounts,treasury.settlement,resolveOwner);
  assertFinanceReceiptIntegrity(treasury.accounts,current.settlement,current.states,projectFinance,resolveOwner);
  dateOf(gameDate);
  if(current.states.some(s=>s.asOfDate!==gameDate))fail("Agreement boundary clock mismatch");
  const boundaries=current.settlement.agreementBoundaries??[];
  if(boundaries.length>=AGREEMENT_BOUNDARY_LIMIT)fail("Agreement boundary journal capacity exceeded");
  const sources=bindAgreementBoundarySources(treasury.accounts,occurrences,{externalNames,resolveOwner});
  const latest=current.settlement.reparationPeriods?.at(-1);
  const result=computeAgreementBoundary({accounts:treasury.accounts,states:current.states,
    receipts:current.settlement.receipts,previous:boundaries.at(-1),progress:current.agreementProgress,
    date:gameDate,occurrences:sources,reparationRows:latest?.toDate===gameDate?latest.rows:[],funding});
  if(authorize(structuredClone(result.entry))!==true)fail("Agreement boundary mandate refused");
  const validated=settlementSnapshot(treasury.accounts,{...current.settlement,
    agreementBoundaries:[...boundaries,result.entry]},resolveOwner);
  return {...treasury,settlement:validated.settlement};
};

// Ephemeral native payment authority for a single forecast or accepted tick.
// No receipts are written here. The independent settlement writer still
// reconciles actual Project/N010 charges and replays ordinary and exceptional flows.
export const openTreasuryPaymentClock = (treasury, { fromDate, toDate, exceptionalTransactions = [], reparationClaims = [],agreementFunding=[] } = {}) => {
  if (!treasury?.settlement) {
    if (!Array.isArray(exceptionalTransactions) || exceptionalTransactions.length) fail("exceptional cash requires enabled settlement");
    if (!Array.isArray(reparationClaims)||reparationClaims.length)fail("reparation cash requires enabled settlement");
    return null;
  }
  const { states, schedules, settlement, reparationHistory,agreementProgress:openingAgreementProgress } = settlementSnapshot(treasury.accounts, treasury.settlement);
  const fromDay = dateOf(fromDate), toDay = dateOf(toDate);
  if (toDay <= fromDay || toDay - fromDay > 366) fail("invalid accepted fiscal period");
  if (states.some(state => state.asOfDate !== fromDate)) fail("fiscal clock overlaps, skips or predates its baseline");
  const owners = new Map(treasury.accounts.map((account, index) => [account.owner, index]));
  const exceptional = prepareExceptionalRows(treasury.accounts, settlement, exceptionalTransactions, fromDay, toDay);
  let claims=prepareReparationClaims(treasury.accounts,states,reparationHistory,reparationClaims,fromDate);
  const hasReparations=claims.length>0, reparationRows=[],agreementRows=[];
  const hasAgreementArrears=openingAgreementProgress.outstanding.size>0;
  const hasBilateral=hasReparations||hasAgreementArrears;
  let agreementProgress=openingAgreementProgress;
  let modeled=reconcileAgreementFunding(normalizeAgreementFunding(agreementFunding,[...agreementProgress.outstanding.values()]).map,claims,true);
  let transferred=false, reservedIncome=[];
  let currentDate = fromDate;
  let closed = false;
  const closeDay = () => {
    if (currentDate === fromDate || closed) return;
    if(hasBilateral&&!transferred)fail("daily reparation phase was skipped");
    const next = states.map((state,index)=>{
      const reserved=transferred?reservedIncome[index]:0n;
      if(!reserved)return applyExceptionalDay(state,exceptional[index],currentDate,false);
      const closing=applyExceptionalDay({...state,cash:state.cash-reserved},exceptional[index],currentDate,false);
      return {...closing,cash:closing.cash+reserved};
    });
    for (const [index, state] of next.entries()) states[index] = state;
    closed = true;
  };
  const checkClose = () => {
    if (states.some(state => state.cash < 0n || state.cash > MAX_MINOR)) fail("cash stock outside supported bounds");
  };
  const advanceDay = (date) => {
    if (date !== addGameDays(currentDate, 1) || dateOf(date) > toDay) fail("payment clock day out of order");
    closeDay();
    checkClose();
    const next = treasury.accounts.map((account, index) => {
      const credited = applyExceptionalDay(states[index], exceptional[index], date, true);
      const state = ordinaryCashDay(account, credited, schedules[index], date, TREASURY_SETTLEMENT_VERSION).state;
      if (state.cash < 0n) fail("negative cash after ordinary settlement");
      return state;
    });
    for (const [index, state] of next.entries()) states[index] = state;
    currentDate = date;
    closed = false;transferred=false;reservedIncome=[];
  };
  const available = owner => {
    const index=owners.get(owner);
    if(index===undefined)return null;
    return states[index].cash-(transferred&&!closed?reservedIncome[index]:0n);
  };
  const debit = (owner, cents) => {
    if (!owners.has(owner)) return;
    if (currentDate === fromDate || closed) fail("payment clock is not open for spending");
    const state = states[owners.get(owner)], amount = minor(cents);
    if (amount > available(owner)) fail("payment exceeds available Treasury cash");
    state.cash -= amount;
  };
  const spend = (owner,cents)=>{
    if(hasBilateral&&!transferred)fail("Project spending precedes reparation phase");
    debit(owner,cents);
  };
  const spendService = (owner,cents)=>{
    if(hasBilateral&&transferred)fail("loan service follows reparation phase");
    debit(owner,cents);
  };
  const settleReparations = ()=>{
    if(!hasBilateral||transferred||closed||currentDate===fromDate)fail("invalid daily reparation phase");
    const phase=applyReparationCashPhase(treasury.accounts,states,currentDate,claims);
    for(const [i,state] of phase.states.entries())states[i]=state;
    claims=phase.claims;reservedIncome=phase.incomeByAccount;reparationRows.push(...phase.rows);
    if(hasAgreementArrears){
      modeled=reconcileAgreementFunding(modeled,claims);
      const result=collectAgreementDay(treasury.accounts,states,agreementProgress,currentDate,reservedIncome,modeled);
      modeled=result.externalDebtByPayer;claims=carrySharedAgreementFunding(claims,modeled);
      for(const [i,state] of result.states.entries())states[i]=state;
      agreementProgress=result.progress;reservedIncome=result.reservedByAccount;agreementRows.push(...result.rows);
    }
    transferred=true;
  };
  const finish = () => {
    if (currentDate !== toDate) fail("payment clock did not finish its period");
    closeDay();
    checkClose();
  };
  return { advanceDay, available, spend, spendService, settleReparations, hasReparations,hasBilateral,hasAgreementArrears, finish,
    agreementResult:()=>{if(!closed||currentDate!==toDate)fail("Agreement clock not finished");return structuredClone({rows:agreementRows});},
    reparationResult:()=>{if(!closed||currentDate!==toDate)fail("reparation clock not finished");return structuredClone({claims,rows:reparationRows});} };
};

// Native controller read, including retired source IDs. Not a public or
// adviser projection: the accepted turn must use it to prevent reactivation.
export const fiscalReparationHistory = treasury => {
  if(!treasury?.settlement?.reparationPeriods?.length)return [];
  const {reparationHistory}=settlementSnapshot(treasury.accounts,treasury.settlement);
  return structuredClone([...reparationHistory.values()]);
};

export const fiscalAgreementProgress = treasury => {
  if(!treasury?.settlement?.agreementBoundaries?.length)return emptyAgreementBoundaryState();
  return settlementSnapshot(treasury.accounts,treasury.settlement).agreementProgress;
};
export const fiscalTreasuryReplay = (treasury) => {
  if (!treasury?.settlement) return null;
  const { states, agreementProgress } = settlementSnapshot(treasury.accounts, treasury.settlement);
  return {
    balances: states.map((state, index) => ({
      owner: treasury.accounts[index].owner,
      asOfDate: state.asOfDate,
      liquidCashMinor: minorOut(state.cash),
    })),
    agreementProgress,
  };
};
export const fiscalCashBalances = (treasury) => {
  if (!treasury?.settlement) return null;
  const { states } = settlementSnapshot(treasury.accounts, treasury.settlement);
  return states.map((state, index) => ({
    owner: treasury.accounts[index].owner,
    asOfDate: state.asOfDate,
    liquidCashMinor: minorOut(state.cash),
  }));
};

const financeNewReceipts = (before, after) => {
  const prior = normalizeProjectFinance(before).receipts;
  const current = normalizeProjectFinance(after).receipts;
  if (current.length < prior.length || prior.some((receipt, i) => JSON.stringify(receipt) !== JSON.stringify(current[i]))) {
    fail("N010 receipt history changed before fiscal settlement");
  }
  const borrowers = new Map();
  for (const receipt of current) {
    if (receipt.type === "authorize") borrowers.set(receipt.facilityId, receipt.borrower);
  }
  return current.slice(prior.length).map((receipt) => ({
    ...receipt, borrower: borrowers.get(receipt.facilityId),
  }));
};

// Accepted native-only writer: construct rows from the Projects clock's actual
// rounded daily payments and the same accepted N010 receipt suffix. The normal
// World read boundary will replay every persisted receipt independently.
export const settleNationalTreasuryPeriod = (treasury, {
  fromDate, toDate, projectSpending, dailyPayments, financeBefore, financeAfter, exceptionalTransactions = [], reparationClaims = [],agreementFunding=[],
} = {}) => {
  if (!treasury?.settlement) fail("cash settlement has not been enabled");
  const { states, schedules, settlement, reparationHistory,agreementProgress:openingAgreementProgress } = settlementSnapshot(treasury.accounts, treasury.settlement);
  const fromDay = dateOf(fromDate), toDay = dateOf(toDate);
  if (toDay <= fromDay || toDay - fromDay > 366) fail("invalid accepted fiscal period");
  if (states.some((state) => state.asOfDate !== fromDate)) fail("fiscal clock overlaps, skips or predates its baseline");
  if (projectSpending?.fromDate !== fromDate || projectSpending?.toDate !== toDate
    || projectSpending?.accountingUnit !== treasury.accountingUnit
    || !Array.isArray(projectSpending.projectCosts) || !Array.isArray(projectSpending.debtService)
    || !Array.isArray(dailyPayments)) fail("missing native Project settlement evidence");

  const owners = new Map(treasury.accounts.map((account, index) => [account.owner, index]));
  const exceptional = prepareExceptionalRows(treasury.accounts, settlement, exceptionalTransactions, fromDay, toDay);
  const byOwner = treasury.accounts.map(() => ({ projects: [], services: [] }));
  const projectSums = new Map();
  for (const row of dailyPayments) {
    if (!isRecord(row)) fail("invalid native daily payment");
    const index = owners.get(row.owner);
    if (index === undefined) continue; // Accounts are explicit, not fabricated for foreign states.
    const date = row.date, day = dateOf(date), id = identifier(row.projectId);
    if (day <= fromDay || day > toDay) fail("daily Project payment outside accepted period");
    const paid = minor(row.paidMinor), loan = minor(row.loanFundedMinor);
    if (!paid || loan > paid) fail("unreconciled daily Project payment");
    byOwner[index].projects.push({ date, projectId: id, paidMinor: minorOut(paid), loanFundedMinor: minorOut(loan) });
    const key = JSON.stringify([row.owner, id]);
    const sum = projectSums.get(key) ?? { paid: 0n, loan: 0n };
    sum.paid += paid; sum.loan += loan;
    projectSums.set(key, sum);
  }
  const expected = new Set();
  for (const row of projectSpending.projectCosts) {
    if (!owners.has(row.owner)) continue;
    const key = JSON.stringify([row.owner, row.projectId]);
    if (expected.has(key)) fail("duplicate period Project identity");
    expected.add(key);
    const sum = projectSums.get(key);
    if (!sum || sum.paid !== minor(row.paidMinor) || sum.loan !== minor(row.loanFundedMinor)
      || sum.paid - sum.loan !== minor(row.ordinaryMinor)) fail("native daily Project cash differs from paid-to-date");
  }
  for (const key of projectSums.keys()) if (!expected.has(key)) fail("unmatched daily Project cash charge");

  const loanByDay = new Map(), serviceByOwner = new Map();
  for (const receipt of financeNewReceipts(financeBefore, financeAfter)) {
    const index = owners.get(receipt.borrower);
    if (index === undefined) continue;
    const day = dateOf(receipt.date);
    if (day <= fromDay || day > toDay) fail("N010 fiscal receipt outside accepted period");
    if (receipt.type === "cost") {
      const key = JSON.stringify([receipt.borrower, receipt.projectId, receipt.date]);
      loanByDay.set(key, (loanByDay.get(key) ?? 0n) + minor(receipt.amountMinor));
    } else if (receipt.type === "service") {
      const key = JSON.stringify([receipt.borrower, receipt.date]);
      const sum = serviceByOwner.get(key) ?? { interest: 0n, principal: 0n };
      sum.interest += minor(receipt.interestMinor);
      sum.principal += minor(receipt.principalMinor);
      serviceByOwner.set(key, sum);
    } else fail("unexpected financing command in accepted clock");
  }
  for (const [index, rows] of byOwner.entries()) {
    rows.projects.sort((a, b) => dateOf(a.date) - dateOf(b.date) || a.projectId.localeCompare(b.projectId, "en"));
    for (const row of rows.projects) {
      const key = JSON.stringify([treasury.accounts[index].owner, row.projectId, row.date]);
      const paid = minor(row.loanFundedMinor);
      if ((loanByDay.get(key) ?? 0n) !== paid) fail("daily N010 cost does not match restricted funding");
      loanByDay.delete(key);
    }
  }
  if (loanByDay.size) fail("N010 expense without a native Project payment");
  for (const [key, amounts] of serviceByOwner) {
    const [owner, date] = JSON.parse(key);
    byOwner[owners.get(owner)].services.push({
      date, interestMinor: minorOut(amounts.interest), principalMinor: minorOut(amounts.principal),
    });
  }
  const serviceTotals = new Map();
  for (const [index, rows] of byOwner.entries()) {
    rows.services.sort((a, b) => dateOf(a.date) - dateOf(b.date));
    const owner = treasury.accounts[index].owner;
    serviceTotals.set(owner, rows.services.reduce((sum, row) =>
      sum + minor(row.interestMinor) + minor(row.principalMinor), 0n));
  }
  for (const row of projectSpending.debtService) {
    if (!owners.has(row.owner)) continue;
    const total = minor(row.interestMinor) + minor(row.principalMinor);
    if ((serviceTotals.get(row.owner) ?? 0n) !== total) fail("N010 loan service does not match native period total");
    serviceTotals.delete(row.owner);
  }
  for (const total of serviceTotals.values()) if (total) fail("unmatched native N010 loan service");

  const claims=prepareReparationClaims(treasury.accounts,states,reparationHistory,reparationClaims,fromDate);
  const groups=byOwner.map((rows,index)=>({
    projectCharges:normalizeCharges(rows.projects,fromDay,toDay,"project"),
    serviceCharges:normalizeCharges(rows.services,fromDay,toDay,"service"),
    exceptionalTransactions:exceptional[index],
  }));
  const hasAgreementArrears=openingAgreementProgress.outstanding.size>0;
  const funding=normalizeAgreementFunding(agreementFunding,[...openingAgreementProgress.outstanding.values()]).rows;
  const transfer=claims.length||hasAgreementArrears?simulateReparationPeriod(treasury.accounts,states,groups,schedules,fromDate,toDate,claims,
    hasAgreementArrears?openingAgreementProgress:null,funding):null;
  const newReceipts = byOwner.map((rows, index) => {
    const account = treasury.accounts[index], prior = states[index];
    const base = {
      id: receiptId(account, fromDate, toDate, TREASURY_SETTLEMENT_VERSION), owner: account.owner, fromDate, toDate,
      projectCharges: rows.projects, serviceCharges: rows.services,
    };
    const {projectCharges,serviceCharges,exceptionalTransactions:transactions}=groups[index];
    const computed = transfer?.computed[index] ?? simulateCashDays(account, prior, { fromDate, toDate, projectCharges, serviceCharges, exceptionalTransactions: transactions }, schedules[index], TREASURY_SETTLEMENT_VERSION);
    return {
      ...base, projectCharges, serviceCharges,
      ...(transactions.length ? { exceptionalTransactions: transactions } : {}),
      revenueMinor: minorOut(computed.revenue), ordinaryExpenditureMinor: minorOut(computed.expenditure),
      ordinaryProjectMinor: minorOut(computed.project), debtServiceMinor: minorOut(computed.service),
      closingCashMinor: minorOut(computed.cash),
      revenueCarry: Number(computed.revenueCarry), expenditureCarry: Number(computed.expenditureCarry),
      ...(computed.rateAmendmentIds.length ? { rateAmendmentIds: computed.rateAmendmentIds } : {}),
      ...ordinaryArrearsFields(computed, TREASURY_SETTLEMENT_VERSION), ...reparationTotals(computed),...agreementTotals(computed),
    };
  });
  const result = {
    ...treasury,
    settlement: {
      ...treasury.settlement,
      version: TREASURY_SETTLEMENT_VERSION,
      ordinaryArrearsSince: treasury.settlement.ordinaryArrearsSince ?? fromDate,
      receipts: [...treasury.settlement.receipts, ...newReceipts],
      ...(claims.length?{reparationPeriods:[...(settlement.reparationPeriods??[]),{fromDate,toDate,openingClaims:claims,rows:transfer.rows}]}:{}),
      ...(hasAgreementArrears?{agreementPeriods:[...(settlement.agreementPeriods??[]),{fromDate,toDate,rows:transfer.agreementRows,...(funding.length?{funding}:{})}]}:{}),
    },
  };
  // Revalidate the whole source and receipt history before exposing a world
  // candidate. This cannot mint funds or overwrite a prior receipt.
  const validated = settlementSnapshot(result.accounts, result.settlement);
  return { ...result, settlement: validated.settlement };
};
