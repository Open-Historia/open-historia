/*! Open Historia - optional national cash baseline contract. AGPL-3.0-or-later. */
// Explicitly sourced national opening cash, never inferred from GDP or debt
// ratios. A baseline alone is read-only. Only an explicit optional settlement
// journal invokes the separate accepted-time cash writer; N010 restricted
// Project funding remains its own authoritative loan receipt journal.
import { isCanonicalGameDate } from "./gameDates.js";
import { nameKey } from "../../server/nameKey.js";
import { normalizeNationalTreasurySettlement, NATIONAL_TREASURY_ACCOUNT_LIMIT } from "./nationalTreasurySettlement.js";
import { normalizeBudgetComposition } from "./treasuryBudgetComposition.js";
import { normalizeOpeningAssessment, openingAssessmentSourceId, OPENING_SOURCE_PREFIX } from "./nationalTreasuryOpeningProvenance.js";

export const NATIONAL_TREASURY_VERSION = 1;
export { NATIONAL_TREASURY_ACCOUNT_LIMIT };
export const NATIONAL_TREASURY_UNIT = "USD_2026_CENTS";
// A declared baseline alone is not permission to run a fiscal cash writer.
export const nationalTreasurySettlementEnabled = (world) => Boolean(world?.nationalTreasury?.settlement);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value ?? {}, key);

const exactKeys = (value, required, optional = []) => {
  if (!record(value) || required.some((key) => !own(value, key))
    || Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))) {
    fail("invalid or unsupported fields");
  }
};

const minorAmount = (value) => {
  let amount;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) fail("unsafe or fractional cash amount");
    amount = BigInt(value);
  } else if (typeof value === "string" && /^(?:0|[1-9][0-9]{0,29})$/.test(value)) {
    amount = BigInt(value);
  } else {
    fail("invalid cash amount");
  }
  return amount <= MAX_SAFE_BIGINT ? Number(amount) : amount.toString();
};

const identifier = (value) => {
  if (typeof value !== "string" || !value || value !== value.trim() || value.length > 240 || [...value].some((char) => char.charCodeAt(0) < 32)) {
    fail("invalid source or polity identity");
  }
  return value;
};

const normalizeAccount = (raw, resolveOwner) => {
  exactKeys(raw, ["owner", "cashAsOfDate", "liquidCashMinor", "source"], ["monthlyCashFlows", "openingAssessment", "budgetComposition"]);
  const rawOwner = identifier(raw.owner);
  const owner = identifier(resolveOwner(rawOwner));
  if (typeof raw.cashAsOfDate !== "string" || raw.cashAsOfDate !== raw.cashAsOfDate.trim()
    || !isCanonicalGameDate(raw.cashAsOfDate)) {
    fail("invalid cash baseline date");
  }
  exactKeys(raw.source, ["kind", "id"]);
  if (!["scenario", "reviewed"].includes(raw.source.kind)) {
    fail("unsupported cash baseline provenance");
  }
  const source = { kind: raw.source.kind, id: identifier(raw.source.id) };
  const normalized = {
    owner,
    cashAsOfDate: raw.cashAsOfDate,
    liquidCashMinor: minorAmount(raw.liquidCashMinor),
    source,
  };
  // Monthly means the existing Projects accounting convention of 30 game days.
  // Ordinary spending EXCLUDES Project payments and N010 loan service/costs;
  // these will require independently accepted receipts before treasury debits.
  // An absent pair is UNKNOWN; it never becomes two invented zero flows.
  if (raw.monthlyCashFlows !== undefined) {
    exactKeys(raw.monthlyCashFlows, ["revenueMinor", "ordinaryExpenditureMinor"]);
    normalized.monthlyCashFlows = {
      revenueMinor: minorAmount(raw.monthlyCashFlows.revenueMinor),
      ordinaryExpenditureMinor: minorAmount(raw.monthlyCashFlows.ordinaryExpenditureMinor),
    };
  }
  if (own(raw, "openingAssessment")) {
    if (source.kind !== "reviewed" || !normalized.monthlyCashFlows) fail("invalid reviewed opening assessment");
    normalized.openingAssessment = normalizeOpeningAssessment(raw.openingAssessment, normalized.cashAsOfDate);
    if (source.id !== openingAssessmentSourceId(normalized, normalized.openingAssessment)) fail("opening assessment identity conflicts with accepted content");
  } else if (source.id.startsWith(OPENING_SOURCE_PREFIX)) fail("missing opening assessment provenance");
  return normalized;
};

// Canonical state read boundary. Presence is explicit opt-in, not a source of
// money for a legacy save. Validation is fail-closed: never clip accounts,
// invent cash, normalize a foreign currency, or erase a malformed balance.
export const normalizeNationalTreasury = (raw, { resolveOwner = (owner) => owner, nonmonetary = false, projectFinance, projectFinanceNormalized = false } = {}) => {
  if (raw === undefined) return undefined;
  exactKeys(raw, ["version", "accountingUnit", "accounts"], ["settlement"]);
  if (raw.version !== NATIONAL_TREASURY_VERSION) fail("unsupported ledger version");
  if (raw.accountingUnit !== NATIONAL_TREASURY_UNIT) fail("unsupported accounting unit");
  if (!Array.isArray(raw.accounts) || raw.accounts.length > NATIONAL_TREASURY_ACCOUNT_LIMIT) {
    fail("account capacity exceeded");
  }
  if (nonmonetary && raw.accounts.length) fail("cash ledger in a non-monetary campaign");
  const owners = new Set();
  const accounts = raw.accounts.map((entry) => {
    const normalized = normalizeAccount(entry, resolveOwner);
    const key = nameKey(normalized.owner);
    if (!key || owners.has(key)) fail("duplicate or unresolved account owner");
    owners.add(key);
    return normalized;
  });
  const settlement=raw.settlement===undefined?undefined:normalizeNationalTreasurySettlement(accounts,raw.settlement,resolveOwner,projectFinance,{projectFinanceNormalized});
  const withComposition=accounts.map((account,i)=>own(raw.accounts[i],"budgetComposition")
    ?{...account,budgetComposition:normalizeBudgetComposition(account,settlement,raw.accounts[i].budgetComposition)}:account);
  return {
    version: NATIONAL_TREASURY_VERSION, accountingUnit: NATIONAL_TREASURY_UNIT, accounts:withComposition,
    ...(settlement===undefined?{}:{settlement}),
  };
};
