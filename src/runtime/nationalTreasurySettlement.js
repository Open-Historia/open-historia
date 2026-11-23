/*! Open Historia - opt-in national cash settlement/replay. AGPL-3.0-or-later. */
// This engine never constructs a national baseline, authorizes one from prose,
// or converts the GDP-proxy allowance / N010 restricted funds to free cash.
// Its daily Project inputs must come from the native accepted Projects clock.
import { addGameDays, gameDateDayNumber, isCanonicalGameDate } from "./gameDates.js";
import { normalizeProjectFinance } from "./projectFinance.js";

export const TREASURY_SETTLEMENT_VERSION = 1;
export const TREASURY_SETTLEMENT_RECEIPT_LIMIT = 65_536;
export const TREASURY_SETTLEMENT_CHARGE_LIMIT = 8_192;
const DAY_DENOMINATOR = 30n;
const MAX_MINOR = 10n ** 30n - 1n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (value, key) => Object.hasOwn(value ?? {}, key);

const exactKeys = (value, fields) => {
  if (!isRecord(value) || fields.some((key) => !has(value, key))
    || Object.keys(value).some((key) => !fields.includes(key))) fail("invalid fiscal settlement fields");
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
  revenueCarry: 0n, expenditureCarry: 0n,
});
const receiptId = (account, fromDate, toDate) =>
  JSON.stringify(["national-cash-v1", account.source.kind, account.source.id, fromDate, toDate]);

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

// Shared deterministic calculation for BOTH accepted writes and save replay.
// No period-total approximation: a positive closing balance cannot excuse a
// transient cash overdraft at any earlier day of the interval.
const simulateCashDays = (account, state, { fromDate, toDate, projectCharges, serviceCharges }) => {
  const days = dateOf(toDate) - dateOf(fromDate);
  if (days < 1 || days > 366) fail("unsupported or overlapping fiscal period");
  const monthlyRevenue = minor(account.monthlyCashFlows.revenueMinor);
  const monthlyExpenditure = minor(account.monthlyCashFlows.ordinaryExpenditureMinor);
  let cash = state.cash;
  let revenueCarry = state.revenueCarry, expenditureCarry = state.expenditureCarry;
  let revenue = 0n, expenditure = 0n, project = 0n, service = 0n;
  let pi = 0, si = 0;
  for (let i = 1; i <= days; i += 1) {
    const date = addGameDays(fromDate, i);
    const revenueBase = monthlyRevenue + revenueCarry;
    const expenditureBase = monthlyExpenditure + expenditureCarry;
    const dailyRevenue = revenueBase / DAY_DENOMINATOR;
    const dailyExpenditure = expenditureBase / DAY_DENOMINATOR;
    revenueCarry = revenueBase % DAY_DENOMINATOR;
    expenditureCarry = expenditureBase % DAY_DENOMINATOR;
    revenue += dailyRevenue;
    expenditure += dailyExpenditure;
    cash += dailyRevenue - dailyExpenditure;
    while (pi < projectCharges.length && projectCharges[pi].date === date) {
      const charge = projectCharges[pi];
      const ordinary = minor(charge.paidMinor) - minor(charge.loanFundedMinor);
      project += ordinary;
      cash -= ordinary;
      pi += 1;
    }
    while (si < serviceCharges.length && serviceCharges[si].date === date) {
      const charge = serviceCharges[si];
      const paid = minor(charge.interestMinor) + minor(charge.principalMinor);
      service += paid;
      cash -= paid;
      si += 1;
    }
    if (cash < 0n) fail(`insufficient cash for accepted obligations on ${date}`);
    if (cash > MAX_MINOR) fail("cash stock overflow");
  }
  if (pi !== projectCharges.length || si !== serviceCharges.length) fail("unsettled dated charges");
  return {
    revenue, expenditure, project, service, cash, revenueCarry, expenditureCarry,
    state: { asOfDate: toDate, cash, revenueCarry, expenditureCarry },
  };
};

// One exact interval on a single canonical account. Revenue is credited at
// day start; ordinary spending, Projects and loan service are then charged.
// No negative intraday cash is allowed, even if later days could refill it.
const replayPeriod = (account, state, receipt) => {
  exactKeys(receipt, [
    "id", "owner", "fromDate", "toDate", "projectCharges", "serviceCharges",
    "revenueMinor", "ordinaryExpenditureMinor", "ordinaryProjectMinor",
    "debtServiceMinor", "closingCashMinor", "revenueCarry", "expenditureCarry",
  ]);
  const fromDay = dateOf(receipt.fromDate), toDay = dateOf(receipt.toDate);
  if (receipt.owner !== account.owner || receipt.fromDate !== state.asOfDate
    || receipt.id !== receiptId(account, receipt.fromDate, receipt.toDate)) {
    fail("settlement owner, period or identity conflicts with its baseline");
  }
  const days = toDay - fromDay;
  if (days < 1 || days > 366) fail("unsupported or overlapping fiscal period");
  const projectCharges = normalizeCharges(receipt.projectCharges, fromDay, toDay, "project");
  const serviceCharges = normalizeCharges(receipt.serviceCharges, fromDay, toDay, "service");
  const computed = simulateCashDays(account, state, {
    fromDate: receipt.fromDate, toDate: receipt.toDate, projectCharges, serviceCharges,
  });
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
      revenueMinor: minorOut(computed.revenue), ordinaryExpenditureMinor: minorOut(computed.expenditure),
      ordinaryProjectMinor: minorOut(computed.project), debtServiceMinor: minorOut(computed.service),
      closingCashMinor: minorOut(computed.cash),
      revenueCarry: Number(computed.revenueCarry), expenditureCarry: Number(computed.expenditureCarry),
    },
    state: computed.state,
  };
};

const settlementSnapshot = (accounts, settlement) => {
  exactKeys(settlement, ["version", "receipts"]);
  if (settlement.version !== TREASURY_SETTLEMENT_VERSION || !Array.isArray(settlement.receipts)
    || settlement.receipts.length > TREASURY_SETTLEMENT_RECEIPT_LIMIT) {
    fail("unsupported or oversized fiscal settlement journal");
  }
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
  const states = accounts.map(emptyState), receipts = [];
  for (let index = 0; index < settlement.receipts.length; index += accounts.length) {
    const fromDate = settlement.receipts[index]?.fromDate;
    const toDate = settlement.receipts[index]?.toDate;
    for (let accountIndex = 0; accountIndex < accounts.length; accountIndex += 1) {
      const receipt = settlement.receipts[index + accountIndex];
      if (receipt?.fromDate !== fromDate || receipt?.toDate !== toDate) {
        fail("fiscal receipt period is incomplete or misordered");
      }
      const result = replayPeriod(accounts[accountIndex], states[accountIndex], receipt);
      states[accountIndex] = result.state;
      receipts.push(result.receipt);
    }
  }
  return { settlement: { version: TREASURY_SETTLEMENT_VERSION, receipts }, states };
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
  const expectedCosts = new Map(), expectedService = new Map();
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
    ? { ...settlement, receipts: settlement.receipts.map((receipt) =>
      isRecord(receipt) && has(receipt, "owner")
        ? { ...receipt, owner: resolveOwner(identifier(receipt.owner)) }
        : receipt) }
    : settlement;
  const result = settlementSnapshot(accounts, rekeyed);
  assertFinanceReceiptIntegrity(accounts, result.settlement, result.states, projectFinance, resolveOwner);
  return result.settlement;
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
  fromDate, toDate, projectSpending, dailyPayments, financeBefore, financeAfter,
} = {}) => {
  if (!treasury?.settlement) fail("cash settlement has not been enabled");
  const { states } = settlementSnapshot(treasury.accounts, treasury.settlement);
  const fromDay = dateOf(fromDate), toDay = dateOf(toDate);
  if (toDay <= fromDay || toDay - fromDay > 366) fail("invalid accepted fiscal period");
  if (states.some((state) => state.asOfDate !== fromDate)) fail("fiscal clock overlaps, skips or predates its baseline");
  if (projectSpending?.fromDate !== fromDate || projectSpending?.toDate !== toDate
    || projectSpending?.accountingUnit !== treasury.accountingUnit
    || !Array.isArray(projectSpending.projectCosts) || !Array.isArray(projectSpending.debtService)
    || !Array.isArray(dailyPayments)) fail("missing native Project settlement evidence");

  const owners = new Map(treasury.accounts.map((account, index) => [account.owner, index]));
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
      id: receiptId(account, fromDate, toDate), owner: account.owner, fromDate, toDate,
      projectCharges: rows.projects, serviceCharges: rows.services,
    };
    const projectCharges = normalizeCharges(rows.projects, fromDay, toDay, "project");
    const serviceCharges = normalizeCharges(rows.services, fromDay, toDay, "service");
    const computed = simulateCashDays(account, prior, { fromDate, toDate, projectCharges, serviceCharges });
    return {
      ...base, projectCharges, serviceCharges,
      revenueMinor: minorOut(computed.revenue), ordinaryExpenditureMinor: minorOut(computed.expenditure),
      ordinaryProjectMinor: minorOut(computed.project), debtServiceMinor: minorOut(computed.service),
      closingCashMinor: minorOut(computed.cash),
      revenueCarry: Number(computed.revenueCarry), expenditureCarry: Number(computed.expenditureCarry),
    };
  });
  const result = {
    ...treasury,
    settlement: {
      version: TREASURY_SETTLEMENT_VERSION,
      receipts: [...treasury.settlement.receipts, ...newReceipts],
    },
  };
  // Revalidate the whole source and receipt history before exposing a world
  // candidate. This cannot mint funds or overwrite a prior receipt.
  const validated = settlementSnapshot(result.accounts, result.settlement);
  return { ...result, settlement: validated.settlement };
};
