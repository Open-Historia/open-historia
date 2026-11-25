/*! Open Historia - opt-in national cash settlement/replay. AGPL-3.0-or-later. */
// This engine never constructs a national baseline, authorizes one from prose,
// or converts the GDP-proxy allowance / N010 restricted funds to free cash.
// Its daily Project inputs must come from the native accepted Projects clock.
import { addGameDays, gameDateDayNumber, isCanonicalGameDate } from "./gameDates.js";
import { normalizeProjectFinance } from "./projectFinance.js";
import { sha256 } from "@noble/hashes/sha2.js";

const LEGACY_SETTLEMENT_VERSION = 1;
export const TREASURY_SETTLEMENT_VERSION = 2;
export const TREASURY_SETTLEMENT_RECEIPT_LIMIT = 65_536;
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
    const index = i % accounts.length;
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
  const data = JSON.stringify(["national-exceptional-v1", account.source.kind, account.source.id,
    row.actionId, row.sourceEventId, row.date, row.deltaMinor]);
  return "exceptional-v1:" + Array.from(sha256(new TextEncoder().encode(data)), byte => byte.toString(16).padStart(2, "0")).join("");
};
const exceptionalOrder = (a, b) => dateOf(a.date) - dateOf(b.date)
  || a.sourceEventId.localeCompare(b.sourceEventId, "en") || a.actionId.localeCompare(b.actionId, "en");
const normalizeExceptionalRow = (account, row, fromDay, toDay, persisted) => {
  exactKeys(row, ["actionId", "sourceEventId", "date", "deltaMinor", ...(persisted ? ["id"] : [])]);
  const day = dateOf(row.date);
  if (day <= fromDay || day > toDay) fail("exceptional transaction outside accepted period");
  if (typeof row.deltaMinor !== "string" || !/^-?[1-9][0-9]{0,29}$/.test(row.deltaMinor)) fail("invalid exceptional cash delta");
  const normalized = { actionId: identifier(row.actionId), sourceEventId: identifier(row.sourceEventId),
    date: row.date, deltaMinor: row.deltaMinor };
  const id = exceptionalId(account, normalized);
  if (persisted && row.id !== id) fail("exceptional transaction identity conflicts with accepted content");
  return { id, ...normalized };
};
const exceptionalSeen = (receipts, rateAmendments = []) => {
  const actions = new Set(), events = new Set(rateAmendments.map(row => row.sourceEventId));
  for (const receipt of receipts) for (const row of receipt.exceptionalTransactions ?? []) {
    if (actions.has(row.actionId) || events.has(row.sourceEventId)) fail("duplicate exceptional transaction source");
    actions.add(row.actionId); events.add(row.sourceEventId);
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
    exactKeys(item, ["owner", "actionId", "sourceEventId", "date", "deltaMinor"]);
    const { owner, ...row } = item;
    const index = owners.get(identifier(owner));
    if (index === undefined) fail("exceptional transaction has no sourced account");
    const entry = normalizeExceptionalRow(accounts[index], row, fromDay, toDay, false);
    if (seen.actions.has(entry.actionId) || seen.events.has(entry.sourceEventId)) fail("duplicate exceptional transaction source");
    seen.actions.add(entry.actionId); seen.events.add(entry.sourceEventId);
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

const ordinaryArrearsFields = (computed, version) => version === LEGACY_SETTLEMENT_VERSION ? {} : ({
  ordinaryDueMinor: minorOut(computed.ordinaryDue),
  openingOrdinaryArrearsMinor: minorOut(computed.openingOrdinaryArrears),
  closingOrdinaryArrearsMinor: minorOut(computed.state.ordinaryArrears),
});

// One exact interval on a single canonical account. Revenue is credited at
// day start, including accepted exceptional income; ordinary spending,
// Projects and loan service precede exceptional expenditure at day close.
// No negative intraday cash is allowed, even if later days could refill it.
const replayPeriod = (account, state, receipt, schedule, version) => {
  exactKeys(receipt, [
    "id", "owner", "fromDate", "toDate", "projectCharges", "serviceCharges",
    "revenueMinor", "ordinaryExpenditureMinor", "ordinaryProjectMinor",
    "debtServiceMinor", "closingCashMinor", "revenueCarry", "expenditureCarry",
    ...(version === TREASURY_SETTLEMENT_VERSION
      ? ["ordinaryDueMinor", "openingOrdinaryArrearsMinor", "closingOrdinaryArrearsMinor"] : []),
  ], ["rateAmendmentIds", ...(version === TREASURY_SETTLEMENT_VERSION ? ["exceptionalTransactions"] : [])]);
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
  const computed = simulateCashDays(account, state, {
    fromDate: receipt.fromDate, toDate: receipt.toDate, projectCharges, serviceCharges, exceptionalTransactions,
  }, schedule, version);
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
      ...expectedArrears,
    },
    state: computed.state,
  };
};

const settlementSnapshot = (accounts, settlement) => {
  exactKeys(settlement, ["version", "receipts"], ["rateAmendments", "ordinaryArrearsSince"]);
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
  if (settlement.receipts.length % accounts.length !== 0) fail("incomplete fiscal receipt period");
  const { schedules, amendments } = normalizeRateAmendments(accounts, settlement);
  const states = accounts.map(emptyState), receipts = [];
  let activated = false;
  for (let index = 0; index < settlement.receipts.length; index += accounts.length) {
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
    for (let accountIndex = 0; accountIndex < accounts.length; accountIndex += 1) {
      const receipt = settlement.receipts[index + accountIndex];
      if (receipt?.fromDate !== fromDate || receipt?.toDate !== toDate) {
        fail("fiscal receipt period is incomplete or misordered");
      }
      const result = replayPeriod(accounts[accountIndex], states[accountIndex], receipt, schedules[accountIndex], version);
      states[accountIndex] = result.state;
      receipts.push(result.receipt);
      exceptionalCount += result.receipt.exceptionalTransactions?.length ?? 0;
    }
    if (exceptionalCount > TREASURY_EXCEPTIONAL_PERIOD_LIMIT) fail("exceptional transaction capacity exceeded in accepted period");
  }
  exceptionalSeen(receipts, amendments);
  if (upgraded && !activated) fail("ordinary arrears activation has no accepted period");
  return {
    settlement: {
      version: settlement.version, receipts,
      ...(amendments.length ? { rateAmendments: amendments } : {}),
      ...(upgraded ? { ordinaryArrearsSince: settlement.ordinaryArrearsSince } : {}),
    },
    states, schedules,
  };
};

// Canonical World read boundary must agree with BOTH immutable money books.
// Self-consistent altered fiscal receipts cannot misstate how much the N010
// loan journal actually paid or serviced on each date. Untracked countries and
// transactions dated before the explicit cash opening are not backfilled.
const assertFinanceReceiptIntegrity = (accounts, settlement, states, projectFinance, resolveOwner) => {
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
  for (const receipt of normalizeProjectFinance(projectFinance).receipts) {
    if (exceptionalEvents.has(receipt.sourceEventId)) fail("exceptional transaction shares an N010 finance source");
    if (receipt.type === "authorize") {
      borrowers.set(receipt.facilityId, resolveOwner(receipt.borrower));
      continue;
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
  accounts, settlement, resolveOwner = (owner) => owner, projectFinance,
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
  const result = settlementSnapshot(accounts, rekeyed);
  assertFinanceReceiptIntegrity(accounts, result.settlement, result.states, projectFinance, resolveOwner);
  return result.settlement;
};

// Native command contract only. Caller must supply a trusted authorization
// callback and the live campaign clock; no AI/world patch or scenario approval
// string is authorization. Does not persist state or authenticate a reviewer.
export const appendNationalTreasuryRateAmendment = (treasury, raw, {
  gameDate, authorize, projectFinance,
} = {}) => {
  if (!treasury?.settlement || typeof authorize !== "function") fail("no authorized rate amendment command");
  exactKeys(raw, ["owner", "effectiveDate", "sourceEventId", "monthlyCashFlows"]);
  const current = settlementSnapshot(treasury.accounts, treasury.settlement);
  assertFinanceReceiptIntegrity(treasury.accounts, current.settlement, current.states, projectFinance, (owner) => owner);
  dateOf(gameDate);
  if (current.states.some((state) => state.asOfDate !== gameDate)) fail("rate amendment clock does not match accepted fiscal date");
  const owner = identifier(raw.owner), index = treasury.accounts.findIndex((account) => account.owner === owner);
  if (index < 0) fail("rate amendment has no sourced account");
  const account = treasury.accounts[index], schedule = current.schedules[index];
  const afterReceipt = current.settlement.receipts.at(index - treasury.accounts.length);
  const entry = {
    owner, acceptedAt: gameDate, afterReceiptId: afterReceipt?.id ?? null,
    previousAmendmentId: schedule.at(-1)?.id ?? null,
    effectiveDate: raw.effectiveDate, sourceEventId: identifier(raw.sourceEventId),
    monthlyCashFlows: normalizeRates(raw.monthlyCashFlows),
  };
  const candidate = { id: rateId(account, entry), ...entry };
  const result = settlementSnapshot(treasury.accounts, {
    ...current.settlement, rateAmendments: [...(current.settlement.rateAmendments ?? []), candidate],
  });
  if (authorize(structuredClone(candidate), structuredClone(account)) !== true) fail("rate amendment mandate refused");
  return { ...treasury, settlement: result.settlement };
};

// Ephemeral native payment authority for a single forecast or accepted tick.
// No receipts are written here. The independent settlement writer still
// reconciles actual Project/N010 charges and replays ordinary and exceptional flows.
export const openTreasuryPaymentClock = (treasury, { fromDate, toDate, exceptionalTransactions = [] } = {}) => {
  if (!treasury?.settlement) {
    if (!Array.isArray(exceptionalTransactions) || exceptionalTransactions.length) fail("exceptional cash requires enabled settlement");
    return null;
  }
  const { states, schedules, settlement } = settlementSnapshot(treasury.accounts, treasury.settlement);
  const fromDay = dateOf(fromDate), toDay = dateOf(toDate);
  if (toDay <= fromDay || toDay - fromDay > 366) fail("invalid accepted fiscal period");
  if (states.some(state => state.asOfDate !== fromDate)) fail("fiscal clock overlaps, skips or predates its baseline");
  const owners = new Map(treasury.accounts.map((account, index) => [account.owner, index]));
  const exceptional = prepareExceptionalRows(treasury.accounts, settlement, exceptionalTransactions, fromDay, toDay);
  let currentDate = fromDate;
  let closed = false;
  const closeDay = () => {
    if (currentDate === fromDate || closed) return;
    const next = states.map((state, index) => applyExceptionalDay(state, exceptional[index], currentDate, false));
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
    closed = false;
  };
  const available = (owner) => owners.has(owner) ? states[owners.get(owner)].cash : null;
  const spend = (owner, cents) => {
    if (!owners.has(owner)) return;
    if (currentDate === fromDate || closed) fail("payment clock is not open for spending");
    const state = states[owners.get(owner)], amount = minor(cents);
    if (amount > state.cash) fail("payment exceeds available Treasury cash");
    state.cash -= amount;
  };
  const finish = () => {
    if (currentDate !== toDate) fail("payment clock did not finish its period");
    closeDay();
    checkClose();
  };
  return { advanceDay, available, spend, finish };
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
  fromDate, toDate, projectSpending, dailyPayments, financeBefore, financeAfter, exceptionalTransactions = [],
} = {}) => {
  if (!treasury?.settlement) fail("cash settlement has not been enabled");
  const { states, schedules, settlement } = settlementSnapshot(treasury.accounts, treasury.settlement);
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

  const newReceipts = byOwner.map((rows, index) => {
    const account = treasury.accounts[index], prior = states[index];
    const base = {
      id: receiptId(account, fromDate, toDate, TREASURY_SETTLEMENT_VERSION), owner: account.owner, fromDate, toDate,
      projectCharges: rows.projects, serviceCharges: rows.services,
    };
    const projectCharges = normalizeCharges(rows.projects, fromDay, toDay, "project");
    const serviceCharges = normalizeCharges(rows.services, fromDay, toDay, "service");
    const transactions = exceptional[index];
    const computed = simulateCashDays(account, prior, { fromDate, toDate, projectCharges, serviceCharges, exceptionalTransactions: transactions }, schedules[index], TREASURY_SETTLEMENT_VERSION);
    return {
      ...base, projectCharges, serviceCharges,
      ...(transactions.length ? { exceptionalTransactions: transactions } : {}),
      revenueMinor: minorOut(computed.revenue), ordinaryExpenditureMinor: minorOut(computed.expenditure),
      ordinaryProjectMinor: minorOut(computed.project), debtServiceMinor: minorOut(computed.service),
      closingCashMinor: minorOut(computed.cash),
      revenueCarry: Number(computed.revenueCarry), expenditureCarry: Number(computed.expenditureCarry),
      ...(computed.rateAmendmentIds.length ? { rateAmendmentIds: computed.rateAmendmentIds } : {}),
      ...ordinaryArrearsFields(computed, TREASURY_SETTLEMENT_VERSION),
    };
  });
  const result = {
    ...treasury,
    settlement: {
      ...treasury.settlement,
      version: TREASURY_SETTLEMENT_VERSION,
      ordinaryArrearsSince: treasury.settlement.ordinaryArrearsSince ?? fromDate,
      receipts: [...treasury.settlement.receipts, ...newReceipts],
    },
  };
  // Revalidate the whole source and receipt history before exposing a world
  // candidate. This cannot mint funds or overwrite a prior receipt.
  const validated = settlementSnapshot(result.accounts, result.settlement);
  return { ...result, settlement: validated.settlement };
};
