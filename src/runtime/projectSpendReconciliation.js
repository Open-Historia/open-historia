/*! Open Historia - Project spending / N010 financing reconciliation. AGPL-3.0-or-later. */
// Pure proposed accounting for a single accepted period. It never debits cash.
// The optional accepted national treasury writer separately validates its
// daily payment evidence before committing immutable fiscal receipts.
import { isCanonicalGameDate, gameDateDayNumber } from "./gameDates.js";
import { normalizeProjectFinance } from "./projectFinance.js";
import { projectOwnerOf } from "./projectEngine.js";
import { NATIONAL_TREASURY_UNIT } from "./nationalTreasury.js";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const fail = (message) => { throw new Error(`Treasury reconciliation: ${message}`); };
const exactMinor = (value) => (value <= MAX_SAFE ? Number(value) : value.toString());
const keyOf = (kind, fromDate, toDate, owner, id) =>
  JSON.stringify([kind, fromDate, toDate, owner, id]);

const paidCents = (project) => {
  const raw = project?.spent === undefined ? 0 : project.spent;
  // Project.spent is canonical USD with two decimals. Avoid Number() coercion
  // or unsafe double-to-integer rounding in any fiscal receipt proposal.
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    fail("invalid Project cumulative payment");
  }
  const cents = Math.round(raw * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(raw * 100 - cents) > 0.000001) {
    fail("unsafe or fractional Project cumulative cents");
  }
  return BigInt(cents);
};

const projectsById = (projects, host) => {
  if (!Array.isArray(projects)) fail("missing Project board");
  const byId = new Map();
  for (const project of projects) {
    const id = project?.id;
    if (typeof id !== "string" || !id || byId.has(id)) fail("missing or duplicate Project ID");
    const owner = projectOwnerOf(project, host);
    if (!owner) fail("Project owner is unresolved");
    byId.set(id, { owner, project, cents: paidCents(project) });
  }
  return byId;
};

// A period is (fromDate, toDate]. N010 cost receipts are already verified by
// the native loan ledger; only the newly appended suffix can contribute.
// The full preexisting prefix must remain byte-for-byte unchanged.
export const reconcileProjectSpending = ({
  projectsBefore, projectsAfter, financeBefore, financeAfter,
  fromDate, toDate, host = "",
} = {}) => {
  const start = gameDateDayNumber(fromDate), end = gameDateDayNumber(toDate);
  if (typeof fromDate !== "string" || typeof toDate !== "string"
    || fromDate !== fromDate.trim() || toDate !== toDate.trim()
    || !isCanonicalGameDate(fromDate) || !isCanonicalGameDate(toDate)
    || start === null || end === null || end < start) {
    fail("invalid accepted period");
  }
  const before = projectsById(projectsBefore, host);
  const after = projectsById(projectsAfter, host);
  if (before.size !== after.size) fail("Project board changed during the funding clock");

  const oldFinance = normalizeProjectFinance(financeBefore);
  const newFinance = normalizeProjectFinance(financeAfter);
  if (newFinance.receipts.length < oldFinance.receipts.length) fail("finance receipts were removed");
  for (let index = 0; index < oldFinance.receipts.length; index += 1) {
    if (JSON.stringify(oldFinance.receipts[index]) !== JSON.stringify(newFinance.receipts[index])) {
      fail("committed N010 receipt changed");
    }
  }

  const facilityOwners = new Map();
  for (const receipt of newFinance.receipts) {
    if (receipt.type === "authorize") facilityOwners.set(receipt.facilityId, receipt.borrower);
  }

  const loanById = new Map(), serviceByOwner = new Map();
  for (const receipt of newFinance.receipts.slice(oldFinance.receipts.length)) {
    if (receipt.type !== "cost" && receipt.type !== "service") {
      fail("non-engine finance receipt during the Project clock");
    }
    const day = gameDateDayNumber(receipt.date);
    if (!(day > start && day <= end)) fail("N010 charge outside accepted period");
    const owner = facilityOwners.get(receipt.facilityId);
    if (!owner) fail("N010 receipt without authorized borrower");
    if (receipt.type === "cost") {
      const project = before.get(receipt.projectId);
      if (!project || project.owner !== owner) fail("N010 cost not attributed to its Project owner");
      loanById.set(receipt.projectId, (loanById.get(receipt.projectId) ?? 0n) + BigInt(receipt.amountMinor));
    } else {
      const current = serviceByOwner.get(owner) ?? { interest: 0n, principal: 0n };
      current.interest += BigInt(receipt.interestMinor);
      current.principal += BigInt(receipt.principalMinor);
      serviceByOwner.set(owner, current);
    }
  }

  const projectCosts = [];
  for (const [projectId, prior] of before) {
    const current = after.get(projectId);
    if (!current || prior.owner !== current.owner) fail("Project identity changed during funding clock");
    const paidMinor = current.cents - prior.cents;
    const loanFundedMinor = loanById.get(projectId) ?? 0n;
    if (paidMinor < 0n || paidMinor < loanFundedMinor) {
      fail("Project booked payment does not cover N010 costs");
    }
    if (paidMinor || loanFundedMinor) {
      projectCosts.push({
        id: keyOf("project", fromDate, toDate, prior.owner, projectId),
        owner: prior.owner, projectId, fromDate, toDate,
        paidMinor: exactMinor(paidMinor),
        loanFundedMinor: exactMinor(loanFundedMinor),
        ordinaryMinor: exactMinor(paidMinor - loanFundedMinor),
      });
    }
  }

  const debtService = [...serviceByOwner].map(([owner, amounts]) => ({
    id: keyOf("service", fromDate, toDate, owner, ""),
    owner, fromDate, toDate,
    interestMinor: exactMinor(amounts.interest),
    principalMinor: exactMinor(amounts.principal),
  }));

  return { accountingUnit: NATIONAL_TREASURY_UNIT, fromDate, toDate, projectCosts, debtService };
};
