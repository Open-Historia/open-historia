/*! Open Historia - native Project Finance world and debt ownership. AGPL-3.0-or-later. */
import { appendProjectFinanceCommand, normalizeProjectFinance, projectFinanceSnapshot } from "./projectFinance.js";
import { mergeCountryStatPatch } from "./countryStats.js";
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { appendMarketTreasuryDraw, fiscalCashBalances } from "./nationalTreasurySettlement.js";
import { findExactGovernmentSource } from "./recordedGovernmentSource.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { projectFundingMode, projectOwnerOf } from "./projectEngine.js";
import { isBelief, isProjectOpen } from "./projects.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "./polityIdentity.js";
import COUNTRY_NAMES from "./generated/countryNames.js";

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const fail = (message) => {
  throw new Error(`Project Finance: ${message}`);
};

const own = (value, key) => Object.hasOwn(value ?? {}, key);

const parseMinorBigInt = (value) => {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) fail("unsafe accounting amount");
    return BigInt(value);
  }
  if (typeof value === "string" && /^(?:0|[1-9]\d{0,30})$/.test(value)) {
    return BigInt(value);
  }
  fail("unsafe accounting amount");
};

const serializeMinor = (value) => (value <= MAX_SAFE_BIGINT ? Number(value) : value.toString());

const lastReceiptDate = (ledger) => ledger?.receipts?.at(-1)?.date;

const principalByOwner = (ledger) => {
  const totals = new Map();
  const latestDate = lastReceiptDate(ledger);
  if (!latestDate) return totals;
  for (const facility of projectFinanceSnapshot(ledger, latestDate)) {
    if (facility.drawnMinor > 0) {
      const prior = totals.get(facility.terms.borrower) ?? 0n;
      totals.set(facility.terms.borrower, prior + BigInt(facility.outstandingMinor));
    }
  }
  return totals;
};

const baselineGDP = (sheet) => {
  const gdp = sheet?.economy?.gdp;
  if (typeof gdp !== "number" || !Number.isFinite(gdp) || gdp <= 0) {
    fail("a known positive GDP is required for fiscal settlement");
  }
  return gdp;
};

// Compute aggregate debt in cents using BigInt so large economies (>$90T
// aggregate debt) never overflow Number.MAX_SAFE_INTEGER when stored or summed.
// Note: `gdp * rate` is evaluated in IEEE-754 float64 (~15-17 significant digits),
// which is already more precise than assessed macro GDP/debt-ratio estimates.
const assessedPrincipalBigInt = (sheet) => {
  const gdp = baselineGDP(sheet);
  const rate = sheet?.economy?.publicDebt;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 1000) {
    fail("a known aggregate public debt baseline is required");
  }
  const product = Math.round(gdp * rate);
  if (!Number.isFinite(product) || product < 0) {
    fail("missing or invalid assessed fiscal baseline");
  }
  return BigInt(Math.trunc(product));
};

const derivedSheet = (sheet, otherMinorBig, nativeMinorBig) => {
  const gdp = baselineGDP(sheet);
  const totalMinorBig = otherMinorBig + nativeMinorBig;
  // GDP is in dollars and principal in cents, so % GDP = cents / GDP.
  const ratio = Number(totalMinorBig) / gdp;
  if (!Number.isFinite(ratio) || ratio > 1000) {
    fail("tracked aggregate debt exceeds the supported Stats range");
  }
  return { ...sheet, economy: { ...sheet.economy, publicDebt: ratio } };
};

export const financeLenderOptions = (world, actor = "") => {
  const resolve = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const actorKey = actor ? resolve(actor) : "";
  const polityMap = new Map();
  const isDissolved = (key) => String(world?.polityOverrides?.[key]?.status ?? "").toLowerCase() === "dissolved";

  for (const [rawKey, override] of Object.entries(world?.polityOverrides ?? {})) {
    const resolved = resolve(rawKey);
    if (resolved && !isDissolved(resolved)) {
      polityMap.set(resolved, override?.name || world?.polityOverrides?.[resolved]?.name || resolved);
    }
  }
  for (const key of Object.keys(world?.countryStats ?? {})) {
    const resolved = resolve(key);
    if (resolved && !isDissolved(resolved)) {
      polityMap.set(resolved, world?.polityOverrides?.[resolved]?.name || resolved);
    }
  }
  const identity = buildPolityIdentityIndex(world ?? {});
  for (const key of identity.ownershipCounts?.keys?.() ?? []) {
    const resolved = resolve(toCountryName(key));
    if (resolved && !isDissolved(resolved)) {
      polityMap.set(resolved, world?.polityOverrides?.[resolved]?.name || resolved);
    }
  }
  if (!world?.customRegions) {
    for (const key of new Set(Object.values(COUNTRY_NAMES))) {
      const result = resolvePolityIdentity(key, world ?? {}, {
        identityIndex: identity,
        requireActive: true,
        allowUnknown: false,
        allowStockBase: true,
      });
      if (result.resolved && !isDissolved(result.resolved)) {
        polityMap.set(result.resolved, world?.polityOverrides?.[result.resolved]?.name || result.resolved);
      }
    }
  }
  if (actorKey) polityMap.delete(actorKey);

  const polities = [...polityMap]
    .map(([id, label]) => ({ kind: "polity", id, label }))
    .sort((left, right) => left.label.localeCompare(right.label));

  const institutionsById = world?.institutions?.byId ?? world?.institutions ?? {};
  const institutions = Object.entries(institutionsById)
    .filter(([, row]) => row && typeof row === "object" && !Array.isArray(row) && typeof row.name === "string" && row.name.trim() && String(row.status ?? "").toLowerCase() !== "dissolved")
    .map(([id, row]) => ({ kind: "institution", id: row.id || id, label: row.name.trim() }))
    .sort((left, right) => left.label.localeCompare(right.label));

  return { polities, institutions };
};

// Read boundary. Never reconstruct a residual from a displayed ratio on load:
// it must have been explicitly established when the first draw was booked.
export const financeWorldFields = (world) => {
  if (!own(world, "projectFinance")) {
    if (own(world, "projectFinanceDebt")) fail("debt baseline without receipt journal");
    return {};
  }
  const ledger = normalizeProjectFinance(world.projectFinance);
  if (ledger.receipts.some(row=>row.type==="authorize"&&row.repaymentSource==="treasury")&&!world.nationalTreasury?.settlement) fail("sovereign financing requires a settled Treasury");
  if (projectFundingMode(world) === "nonmonetary" && ledger.receipts.length) {
    fail("monetary financing in a non-monetary campaign");
  }
  const principals = principalByOwner(ledger);
  const rows = world.projectFinanceDebt;
  if (!Array.isArray(rows) || rows.length !== principals.size) {
    fail("missing or inconsistent residual debt ledger");
  }
  const seen = new Set();
  const countryStats = { ...world.countryStats };
  const debt = rows.map((row) => {
    if (
      !row || typeof row !== "object" || Object.keys(row).length !== 2
      || typeof row.owner !== "string" || !principals.has(row.owner) || seen.has(row.owner)
    ) {
      fail("unresolved or duplicate borrower debt baseline");
    }
    seen.add(row.owner);
    const otherMinorBig = parseMinorBigInt(row.otherMinor);
    // A defeated polity can lose its economic sheet; its recorded claim
    // survives. No fabricated GDP or ratio when the denominator is lost.
    if (own(countryStats, row.owner) && typeof countryStats[row.owner]?.economy?.gdp === "number" && countryStats[row.owner].economy.gdp > 0) {
      countryStats[row.owner] = derivedSheet(countryStats[row.owner], otherMinorBig, principals.get(row.owner));
    }
    return { owner: row.owner, otherMinor: serializeMinor(otherMinorBig) };
  });
  return { projectFinance: ledger, projectFinanceDebt: debt, countryStats };
};

// Only a genuine changed aggregate estimate reconciles other debt. The exact
// native principal is never replaced by an estimate. An unchanged value from a
// complete Stats response does not rebase principal as GDP drifts. GDP-only
// growth/refresh changes the denominator, not this monetary liability.
// If an external estimate (AI stats, peace treaty, agreement, cheat) drops
// below recorded native principal, floor residual other-debt at 0 instead of
// aborting the turn — native loan principal remains fully intact in publicDebt.
export const mergeFinanceAwareCountryStat = (world, country, patch, options = {}) => {
  const prior = world.countryStats?.[country];
  const next = mergeCountryStatPatch(prior, patch, options);
  if (!next || !own(world, "projectFinance")) return next;
  const row = world.projectFinanceDebt?.find((entry) => entry.owner === country);
  if (!row) return next;
  const nativePrincipal = principalByOwner(world.projectFinance).get(country);
  if (nativePrincipal === undefined) fail("missing tracked principal");

  let otherMinorBig = parseMinorBigInt(row.otherMinor);
  if (!(next.economy?.gdp > 0)) {
    if (own(patch?.economy, "publicDebt") && next.economy?.publicDebt !== prior?.economy?.publicDebt) {
      fail("cannot reconcile debt without assessed GDP");
    }
    return next;
  }
  if (own(patch?.economy, "publicDebt") && next.economy?.publicDebt !== prior?.economy?.publicDebt) {
    const assessedTotal = assessedPrincipalBigInt(next);
    otherMinorBig = assessedTotal > nativePrincipal ? assessedTotal - nativePrincipal : 0n;
  }
  const sheet = derivedSheet(next, otherMinorBig, nativePrincipal);
  const serializedOther = serializeMinor(otherMinorBig);
  world.projectFinanceDebt = world.projectFinanceDebt.map((entry) => (
    entry === row ? { owner: country, otherMinor: serializedOther } : entry
  ));
  return sheet;
};

export const refreshFinanceDebtRatios = (world) => {
  if (own(world, "projectFinance")) {
    Object.assign(world, financeWorldFields(world));
  }
  return world;
};

// Rekey current party references only. Contract denominations, receipt IDs,
// exact source IDs, original dates and accounting amounts are not changed.
export const resolveFinanceParties = (ledger, resolve) => {
  if (ledger === undefined) return undefined;
  const clean = normalizeProjectFinance(ledger);
  return normalizeProjectFinance({
    ...clean,
    receipts: clean.receipts.map((receipt) => (
      receipt.type !== "authorize"
        ? receipt
        : {
          ...receipt,
          borrower: resolve(receipt.borrower),
          lenderId: receipt.lenderKind === "polity" ? resolve(receipt.lenderId) : receipt.lenderId,
        }
    )),
  });
};

// The accepted turn may rename polities, but must not replace the finance base
// with an unrelated journal. A1 books only explicit approvals BETWEEN turns;
// same-turn AI proposals are not receipts. Clock results are merged atomically
// with the advanced board and existing residual (not a second aggregate delta).
export const settleFinanceClockWorld = (base, after, result) => {
  if (!result) {
    if (own(after, "projectFinance") !== own(base, "projectFinance")) {
      fail("finance changed during the turn");
    }
    return after;
  }
  const resolve = createOwnerResolver(buildOwnerAliasMap(after.polityOverrides));
  const rebased = resolveFinanceParties(base.projectFinance, resolve);
  if (JSON.stringify(rebased) !== JSON.stringify(after.projectFinance)) {
    fail("finance changed during the turn");
  }
  return refreshFinanceDebtRatios({
    ...after,
    projectFinance: resolveFinanceParties(result.ledger, resolve),
  });
};

export const financeReviewStamp = (world, game) => {
  const resolve = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor = resolve(toCountryName(game.country));
  const economy = world.countryStats?.[actor]?.economy;
  return {
    country: game.country,
    round: game.round,
    date: game.gameDate,
    actorRevision: game.playerControl?.revision ?? 0,
    ledger: JSON.stringify(world.projectFinance ?? null),
    treasury: JSON.stringify(world.nationalTreasury ?? null),
    baseline: JSON.stringify([economy?.gdp, economy?.publicDebt, world.projectFinanceDebt ?? []]),
  };
};

export { governmentSourceText as financeSourceText, eligibleGovernmentSource as eligibleFinanceSource } from "./recordedGovernmentSource.js";

const requireOwnedPaidProject = (world, projectId, actor) => {
  const rows = (world.projects ?? []).filter(
    (project) => project.id === projectId && projectOwnerOf(project, actor) === actor,
  );
  if (rows.length !== 1 || isBelief(rows[0]) || !isProjectOpen(rows[0]) || !(rows[0].plan?.monthlyCost > 0)) {
    fail("select an existing paid project belonging to your government");
  }
  return rows[0];
};

const requireExactSource = (input) => {
  const event = findExactGovernmentSource(input);
  if (!event) fail("source event is unavailable, changed or not a recorded event of your government");
  return event;
};

export const recordedGovernmentLoanFacilityId = sourceId => buildReceiptId("facility",sourceId);

const buildReceiptId = (type, sourceId) => {
  if (typeof sourceId !== "string" || sourceId.length > 180) {
    fail("source identity too long");
  }
  return `finance:${type}:${sourceId}`;
};

const validateLender = (world, lenderKind, party, actor, resolve) => {
  const options = financeLenderOptions(world, actor);
  if (lenderKind === "institution") {
    const match = options.institutions.find((row) => row.id === party);
    if (!match) fail("select a registered foreign lender");
    return { lenderKind: "institution", lenderId: match.id };
  }
  const lender = resolve(party);
  if (!lender || lender === actor || !options.polities.some((row) => row.id === lender)) {
    fail("select a registered foreign lender");
  }
  return { lenderKind: "polity", lenderId: lender };
};

const appendAuthorizedReceipt = (ledger, receipt) => appendProjectFinanceCommand(ledger, receipt, {
  // This door is called ONLY from an explicit player confirmation against a
  // freshly read campaign and exact source. The model cannot call this door.
  authorize: (candidate) => (
    Object.keys(receipt).length === Object.keys(candidate).length
    && Object.entries(receipt).every(([key, value]) => JSON.stringify(value) === JSON.stringify(candidate[key]))
  ),
});

// Explicit manual reconciliation of an already recorded agreement or tranche.
// The human confirms the selected source establishes consent and exact terms;
// this is not a prose parser that can author a new loan. One signature and one
// disbursement per source event in V1 (separate identities, no double booking).
export const bookProjectFinance = ({ world, game, events, command, expected, shared = false, unseen = false } = {}) => {
  if (shared || unseen || world.activeInteractive || projectFundingMode(world) !== "gdp-proxy") {
    fail("finance changes require a fully revealed single-player campaign outside a scene");
  }
  const resolve = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor = resolve(toCountryName(game.country));
  const currentDate = game.gameDate;
  if (!actor || !currentDate || !expected || Object.entries(financeReviewStamp(world, game)).some(([key, value]) => expected[key] !== value)) {
    fail("campaign or financing record changed; reopen the review");
  }
  if (!command || command.confirmed !== true) {
    fail("explicit government authorization is required");
  }

  let ledger = world.projectFinance;
  const debt = (world.projectFinanceDebt ?? []).map((row) => ({ ...row }));
  const principalBefore = principalByOwner(ledger).get(actor) ?? 0n;

  const requireUnbookedSource = () => {
    const sourceEvent = requireExactSource({
      events,
      sourceId: command.sourceId,
      expectedSource: command.expectedSource,
      currentDate,
      actor,
      resolve,
    });
    if (world.projectFinance?.receipts?.some((receipt) => receipt.sourceEventId === sourceEvent.id && (receipt.type === command.type || receipt.contractDate || receipt.recordedLoan || receipt.type==="restrictedExpense" || command.type==="restrictedExpense"))) {
      fail("this source has already been booked");
    }
    return sourceEvent;
  };

  if (command.type === "recordGovernmentLoan") {
    return bookRecordedGovernmentLoan({world,game,events,command,actor,resolve});
  }
  if (command.type === "authorize") {
    const event = requireUnbookedSource();
    const facilityId = buildReceiptId("facility", event.id);
    if (!Array.isArray(command.projectIds) || !command.projectIds.length) {
      fail("select eligible projects");
    }
    for (const projectId of command.projectIds) {
      requireOwnedPaidProject(world, projectId, actor);
    }
    if (compareGameDates(command.maturity, currentDate) <= 0) {
      fail("past-maturity reconciliation needs a separately reviewed repayment history");
    }
    const { lenderKind, lenderId } = validateLender(
      world,
      command.lenderKind === "institution" ? "institution" : "polity",
      command.lenderId,
      actor,
      resolve,
    );
    // Stamp booking receipts with currentDate (matching allocate/release/return
    // and eligibleFrom) so booking an earlier event after a time skip or
    // allocation never violates chronological receipt ordering.
    const receipt = {
      id: buildReceiptId("authorize", event.id),
      type: "authorize",
      facilityId,
      date: currentDate,
      mandateId: buildReceiptId("mandate-authorize", event.id),
      sourceEventId: event.id,
      borrower: actor,
      lenderKind,
      lenderId,
      currency: command.currency,
      minorDigits: command.minorDigits,
      originalLimitMinor: command.originalLimitMinor,
      limitMinor: command.limitMinor,
      equivalenceBasis: command.equivalenceBasis,
      annualRateBps: command.annualRateBps,
      maturity: command.maturity,
      repaymentSource: "projectAllowance",
      projectIds: command.projectIds,
    };
    ledger = appendAuthorizedReceipt(ledger, receipt);
  } else if (command.type === "draw") {
    const event = requireUnbookedSource();
    const facility = projectFinanceSnapshot(ledger, currentDate).find(
      (entry) => entry.terms.facilityId === command.facilityId && entry.terms.borrower === actor && entry.terms.repaymentSource === "projectAllowance",
    );
    if (!facility) fail("facility not owned by the current government");
    const projectId = command.projectId;
    if (projectId !== null) requireOwnedPaidProject(world, projectId, actor);
    if (!["alreadyIncluded", "additional"].includes(command.debtTreatment)) {
      fail("explicit aggregate-debt reconciliation is required");
    }
    const receipt = {
      id: buildReceiptId("draw", event.id),
      type: "draw",
      facilityId: facility.terms.facilityId,
      date: currentDate,
      mandateId: buildReceiptId("mandate-draw", event.id),
      sourceEventId: event.id,
      originalMinor: command.originalMinor,
      amountMinor: command.amountMinor,
      eligibleFrom: addGameDays(currentDate, 1),
      supplierId: command.supplierId,
      projectId,
    };
    ledger = appendAuthorizedReceipt(ledger, receipt);
    const principalAfter = principalByOwner(ledger).get(actor) ?? 0n;
    const delta = principalAfter - principalBefore;
    const existingRow = debt.find((row) => row.owner === actor);
    let otherMinorBig = existingRow
      ? parseMinorBigInt(existingRow.otherMinor)
      : assessedPrincipalBigInt(world.countryStats?.[actor]);
    if (command.debtTreatment === "alreadyIncluded") {
      if (delta > otherMinorBig) {
        fail("confirmed included principal exceeds the untracked aggregate debt");
      }
      otherMinorBig -= delta;
    }
    const serializedOther = serializeMinor(otherMinorBig);
    if (existingRow) existingRow.otherMinor = serializedOther;
    else debt.push({ owner: actor, otherMinor: serializedOther });
  } else if(["extendEligibility","restrictedExpense"].includes(command.type)){
    const facility=projectFinanceSnapshot(ledger,currentDate).find(row=>row.terms.facilityId===command.facilityId&&row.terms.borrower===actor&&row.terms.contractDate&&row.terms.earmark);
    if(!facility)fail("select a recorded restricted sovereign loan");
    const treasury=normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:world.projectFinance});
    const balances=fiscalCashBalances(treasury);
    if(!treasury?.settlement||!treasury.accounts.some(row=>row.owner===actor)||!balances?.length||balances.some(row=>row.asOfDate!==currentDate))fail("recorded expenditure requires a current settled Treasury");
    if(command.type==="extendEligibility"){
      const event=requireExactSource({events,sourceId:facility.terms.sourceEventId,expectedSource:command.expectedSource,currentDate,actor,resolve});
      if(!event.description.includes(facility.terms.earmark)||command.fitsEarmark!==true)fail("confirm new Project fits the recorded restriction");
      requireOwnedPaidProject(world,command.projectId,actor);
      const id="finance:eligibility:"+marketHash([facility.terms.facilityId,command.projectId]);
      if(facility.terms.projectIds.includes(command.projectId))fail("Project already eligible");
      ledger=appendAuthorizedReceipt(ledger,{id,type:"extendEligibility",facilityId:facility.terms.facilityId,date:currentDate,mandateId:id,projectId:command.projectId});
    }else{
      const event=requireUnbookedSource();
      if(command.notPreviouslyPaid!==true||command.fitsEarmark!==true||typeof command.sourceEvidence!=="string"||!command.sourceEvidence.trim()||command.sourceEvidence.length>1000||!event.description.includes(command.sourceEvidence)
        ||typeof command.expensePurpose!=="string"||!command.expensePurpose.trim()||!command.sourceEvidence.includes(command.expensePurpose))fail("confirm actual unbooked expenditure within the recorded restriction and exact source evidence");
      const id=buildReceiptId("restrictedExpense",event.id);
      ledger=appendAuthorizedReceipt(ledger,{id,type:"restrictedExpense",facilityId:facility.terms.facilityId,date:currentDate,mandateId:id,
        sourceEventId:event.id,sourceDate:event.date,bucketId:command.bucketId,amountMinor:command.amountMinor,expensePurpose:command.expensePurpose,sourceEvidence:command.sourceEvidence});
    }
    // A restricted expenditure must not reuse an event already credited or
    // debited by the Treasury. Validate the existing cash history with the
    // candidate ledger before permitting this independent reserve movement.
    normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:ledger});
  } else if (["allocate", "release", "return"].includes(command.type)) {
    const facility = projectFinanceSnapshot(ledger, currentDate).find(
      (entry) => entry.terms.facilityId === command.facilityId && entry.terms.borrower === actor && (entry.terms.repaymentSource === "projectAllowance" || (entry.terms.earmark && command.type!=="return")),
    );
    if (!facility) fail("facility not owned by the current government");
    const bucket = facility.buckets.find((entry) => entry.id === command.bucketId);
    if (!bucket) fail("unknown funding bucket");
    const id = command.type === "return" ? buildReceiptId("return", requireUnbookedSource().id) : command.id;
    if (typeof id !== "string" || !id.startsWith("finance:")) {
      fail("invalid native confirmation identity");
    }
    const receipt = {
      id,
      type: command.type,
      facilityId: facility.terms.facilityId,
      date: currentDate,
      mandateId: id,
      bucketId: bucket.id,
      amountMinor: command.amountMinor,
    };
    if (command.type === "allocate") {
      requireOwnedPaidProject(world, command.projectId, actor);
      receipt.projectId = command.projectId;
    }
    if (command.type === "return") {
      receipt.sourceEventId = command.sourceId;
    }
    ledger = appendAuthorizedReceipt(ledger, receipt);
  } else {
    fail("unsupported financing command");
  }

  return refreshFinanceDebtRatios({ ...world, projectFinance: ledger, projectFinanceDebt: debt });
};

// The source review is deliberately human-confirmed. The exact accepted event
// establishes provenance, not a license to infer missing financial terms.
// This path is for an issued, fully disbursed loan whose full principal remains
// outstanding and whose proceeds and payments have not already been booked.
const bookRecordedGovernmentLoan = ({world,game,events,command,actor,resolve})=>{
  const date=game.gameDate;
  const event=requireExactSource({events,sourceId:command.sourceId,expectedSource:command.expectedSource,currentDate:date,actor,resolve});
  if(command.fullUnspentOutstanding!==true||command.annualCouponConfirmed!==true
    ||!["alreadyIncluded","additional"].includes(command.debtTreatment))fail("confirm full unspent proceeds, outstanding principal, annual coupon terms and debt treatment");
  if(world.projectFinance?.receipts?.some(row=>row.sourceEventId===event.id))fail("this source has already been booked");
  const treasury=normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:world.projectFinance});
  const balances=fiscalCashBalances(treasury);
  if(!treasury?.settlement||!treasury.accounts.some(row=>row.owner===actor)||!balances?.length||balances.some(row=>row.asOfDate!==date))fail("recorded loan requires a current settled Treasury");
  if(treasury.settlement.receipts.some(row=>row.exceptionalTransactions?.some(tx=>tx.sourceEventId===event.id)))fail("this source already has a Treasury cash transaction");
  if(typeof command.sourceEvidence!=="string"||!command.sourceEvidence.trim()||command.sourceEvidence.length>1000||!event.description.includes(command.sourceEvidence))fail("select exact evidence of disbursement and terms from the source");
  if(!["restricted","unrestricted"].includes(command.proceedsScope))fail("confirm whether proceeds are restricted");
  const restricted=command.proceedsScope==="restricted";
  if(restricted ? typeof command.earmark!=="string"||!command.earmark.trim()||command.earmark.length>1000||!event.description.includes(command.earmark) : command.earmark!==null)fail("record the exact earmark, or explicitly confirm unrestricted proceeds");
  if(!Array.isArray(command.projectIds)||(!restricted&&command.projectIds.length))fail("unrestricted proceeds have no Project earmarks");
  for(const projectId of command.projectIds)requireOwnedPaidProject(world,projectId,actor);
  if(!isCanonicalGameDate(command.contractDate)||compareGameDates(command.contractDate,event.date)>0||!isCanonicalGameDate(command.maturity)||compareGameDates(command.maturity,date)<=0)fail("confirm original contract date and future maturity; past-maturity loans require separate review");
  if(!Number.isSafeInteger(command.limitMinor)||command.limitMinor<=0||!Number.isSafeInteger(command.annualRateBps)||command.annualRateBps<0||command.annualRateBps>10000)fail("invalid principal or interest");
  const days=diffGameDays(command.contractDate,command.maturity);
  if(!Number.isSafeInteger(days)||days<=0||BigInt(command.limitMinor)*(3650000n+BigInt(command.annualRateBps)*BigInt(days))>MAX_SAFE_BIGINT*3650000n)fail("loan exceeds supported accounting range");
  const lender=command.lenderKind==="market"&&["domestic","international"].includes(command.lenderId)
    ? {lenderKind:"market",lenderId:command.lenderId}
    : ["polity","institution"].includes(command.lenderKind)?validateLender(world,command.lenderKind,command.lenderId,actor,resolve):fail("select recorded lender");
  const facilityId=buildReceiptId("facility",event.id);
  const terms={id:buildReceiptId("authorize",event.id),type:"authorize",facilityId,date,mandateId:buildReceiptId("mandate-authorize",event.id),
    sourceEventId:event.id,borrower:actor,...lender,currency:command.currency,minorDigits:command.minorDigits,originalLimitMinor:command.originalLimitMinor,
    limitMinor:command.limitMinor,equivalenceBasis:command.equivalenceBasis,annualRateBps:command.annualRateBps,maturity:command.maturity,
    repaymentSource:"treasury",projectIds:command.projectIds,contractDate:command.contractDate,sourceEvidence:command.sourceEvidence,earmark:restricted?command.earmark:null};
  const draw={id:buildReceiptId("draw",event.id),type:"draw",facilityId,date,mandateId:buildReceiptId("mandate-draw",event.id),
    sourceEventId:event.id,originalMinor:terms.originalLimitMinor,amountMinor:terms.limitMinor,eligibleFrom:addGameDays(date,1),supplierId:null,projectId:null,recordedLoan:true};
  let ledger=appendAuthorizedReceipt(world.projectFinance,terms);
  ledger=appendAuthorizedReceipt(ledger,draw);
  // Validate accumulated historical interest now; accepted settlement receipts
  // and the original cash opening remain immutable.
  projectFinanceSnapshot(ledger,date);
  const nextTreasury=restricted?normalizeNationalTreasury(treasury,{resolveOwner:resolve,projectFinance:ledger}):
    appendMarketTreasuryDraw(treasury,{gameDate:date,financeBefore:world.projectFinance,financeAfter:ledger,resolveOwner:resolve,
      authorize:entry=>entry.terms.id===terms.id&&entry.draw.id===draw.id&&entry.entry.amountMinor===draw.amountMinor});
  const debt=(world.projectFinanceDebt??[]).map(row=>({...row}));
  const row=debt.find(item=>item.owner===actor);
  let residual=row?parseMinorBigInt(row.otherMinor):assessedPrincipalBigInt(world.countryStats?.[actor]);
  if(command.debtTreatment==="alreadyIncluded"){
    if(residual<BigInt(draw.amountMinor))fail("confirmed included principal exceeds the untracked aggregate debt");
    residual-=BigInt(draw.amountMinor);
  }
  if(row)row.otherMinor=serializeMinor(residual);else debt.push({owner:actor,otherMinor:serializeMinor(residual)});
  return refreshFinanceDebtRatios({...world,nationalTreasury:nextTreasury,projectFinance:ledger,projectFinanceDebt:debt});
};

// Market credit is a native simulation policy, not an AI promise of consent.
// Only modeled capital markets can offer loans here. Named governments and
// institutions continue to require explicit negotiated/source-linked consent.
export const ACCEPT_MARKET_OFFER = "accept-market-offer-v1";
const marketHash = value => Array.from(sha256(new TextEncoder().encode(JSON.stringify(value))),byte=>byte.toString(16).padStart(2,"0")).join("");
const smaller = (a,b) => a<b?a:b;
const nonnegative = n => n>0n?n:0n;
export const previewMarketLoan = ({world,game,request,shared=false,unseen=false}={}) => {
  if(!world||!game||shared||unseen||world.activeInteractive||projectFundingMode(world)!=="gdp-proxy")fail("market borrowing requires a fully revealed single-player monetary campaign outside a scene");
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const actor=resolve(toCountryName(game.country)),date=game.gameDate;
  if(!actor||!isCanonicalGameDate(date)||!Number.isSafeInteger(game.round)||game.round<0)fail("missing current government or fiscal clock");
  const treasury=normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:world.projectFinance});
  const account=treasury?.accounts.find(row=>row.owner===actor);
  const balances=fiscalCashBalances(treasury);
  if(!account||!balances?.length||balances.some(row=>row.asOfDate!==date))fail("market borrowing requires a current settled Treasury");
  if(!request||Object.keys(request).length!==3||!["domestic","international"].includes(request.market)
    ||!Number.isSafeInteger(request.amountMinor)||request.amountMinor<=0||!Number.isSafeInteger(request.years)||request.years<1||request.years>30)fail("invalid market borrowing request");
  const sheet=world.countryStats?.[actor],gdp=baselineGDP(sheet);
  const residual=world.projectFinanceDebt?.find(row=>row.owner===actor);
  const debt=residual?parseMinorBigInt(residual.otherMinor)+(principalByOwner(world.projectFinance).get(actor)??0n):assessedPrincipalBigInt(sheet);
  const gdpMinor=Number.isInteger(gdp)?BigInt(gdp)*100n:Number.isSafeInteger(Math.round(gdp*100))?BigInt(Math.round(gdp*100)):0n;
  if(gdpMinor<=0n||gdpMinor>=10n**30n)fail("GDP outside supported financial range");
  const activeRate=(treasury.settlement.rateAmendments??[]).filter(row=>row.owner===actor&&compareGameDates(row.effectiveDate,date)<=0).at(-1);
  const rates=activeRate?.monthlyCashFlows??account.monthlyCashFlows;
  const revenue=parseMinorBigInt(rates.revenueMinor),ordinary=parseMinorBigInt(rates.ordinaryExpenditureMinor);
  const annualRevenue=revenue*12n;
  const last=treasury.settlement.receipts.findLast(row=>row.owner===actor);
  const arrears=parseMinorBigInt(last?.closingOrdinaryArrearsMinor??0);
  const facilities=projectFinanceSnapshot(world.projectFinance,date).filter(row=>row.terms.borrower===actor);
  const existingCoupon=facilities.reduce((sum,row)=>sum+(BigInt(row.outstandingMinor)*BigInt(row.terms.annualRateBps)+9999n)/10000n,0n);
  const overdue=facilities.reduce((sum,row)=>sum+BigInt(row.arrearsInterestMinor)+BigInt(row.arrearsPrincipalMinor),0n);
  // Transparent first-pass credit model: exposure and recurring servicing
  // capacity, rather than a cooldown or a per-click money cap. These are
  // simulation tuning coefficients, not claimed historical market rates.
  const domestic=request.market==="domestic";
  const debtBps=Number(smaller(debt*10000n/gdpMinor,100000n));
  const deficitBps=revenue===0n?10000:Number(smaller(nonnegative(ordinary-revenue)*10000n/revenue,10000n));
  const rateBps=Math.min(2500,(domestic?250:350)+Math.floor(debtBps/40)+Math.floor(deficitBps/20)+(arrears>0n?150:0)+request.years*5);
  const debtCeiling=smaller(gdpMinor*(domestic?150n:120n)/100n,annualRevenue*(domestic?5n:4n));
  const exposureHeadroom=nonnegative(debtCeiling-debt);
  const couponHeadroom=nonnegative(annualRevenue/10n-existingCoupon);
  const serviceHeadroom=couponHeadroom*10000n/BigInt(rateBps);
  // Existing overdue loan service blocks new modeled market credit; ordinary
  // arrears increase the rate, but do not prevent legitimate emergency credit.
  const accountingHeadroom=BigInt(Number.MAX_SAFE_INTEGER)*10000n/(10000n+BigInt(rateBps)*BigInt(request.years));
  const capacity=overdue>0n?0n:smaller(smaller(exposureHeadroom,serviceHeadroom),accountingHeadroom);
  const amount=smaller(BigInt(request.amountMinor),capacity);
  const maturity=addGameDays(date,365*request.years);
  if(!isCanonicalGameDate(maturity)||compareGameDates(maturity,date)<=0)fail("invalid market loan maturity");
  const stamp={...financeReviewStamp(world,game),treasury:JSON.stringify(treasury),revision:game.playerControl?.revision??0};
  const offer={market:request.market,requestedMinor:request.amountMinor,principalMinor:Number(amount),annualRateBps:rateBps,
    annualInterestMinor:serializeMinor(amount*BigInt(rateBps)/10000n),maturity,years:request.years,
    capacityMinor:serializeMinor(capacity),reason:amount===0n?(overdue>0n?"overdue-loan-service":"insufficient-credit-capacity"):amount<BigInt(request.amountMinor)?"reduced-by-credit-capacity":null};
  const id="market-offer-v1:"+marketHash([stamp,offer]);
  return {version:1,id,request:{...request},offer,stamp,actor};
};

export const acceptMarketLoan = ({world,game,review,approval,shared=false,unseen=false}={}) => {
  if(approval!==ACCEPT_MARKET_OFFER||review?.version!==1)fail("explicit market loan acceptance required");
  const current=previewMarketLoan({world,game,request:review.request,shared,unseen});
  if(JSON.stringify(current)!==JSON.stringify(review))fail("campaign or offer changed; request a fresh financing offer");
  const {offer,actor,id}=current;
  if(!offer.principalMinor)fail("market did not offer credit");
  const common={facilityId:id,date:game.gameDate,marketOfferId:id};
  const terms={...common,id:id+":authorize",type:"authorize",mandateId:id+":authorize",borrower:actor,lenderKind:"market",lenderId:offer.market,
    currency:"USD",minorDigits:2,originalLimitMinor:offer.principalMinor,limitMinor:offer.principalMinor,equivalenceBasis:"Native modeled 2026 USD capital-market offer",
    annualRateBps:offer.annualRateBps,maturity:offer.maturity,repaymentSource:"treasury",projectIds:[]};
  const draw={...common,id:id+":draw",type:"draw",mandateId:id+":draw",originalMinor:offer.principalMinor,amountMinor:offer.principalMinor,
    eligibleFrom:game.gameDate,supplierId:null,projectId:null};
  let ledger=appendAuthorizedReceipt(world.projectFinance,terms);
  ledger=appendAuthorizedReceipt(ledger,draw);
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const treasury=appendMarketTreasuryDraw(normalizeNationalTreasury(world.nationalTreasury,{resolveOwner:resolve,projectFinance:world.projectFinance}),{
    gameDate:game.gameDate,financeBefore:world.projectFinance,financeAfter:ledger,resolveOwner:resolve,
    authorize:entry=>entry.terms.id===terms.id&&entry.draw.id===draw.id&&entry.entry.drawId===draw.id&&entry.entry.amountMinor===offer.principalMinor,
  });
  const debt=(world.projectFinanceDebt??[]).map(row=>({...row}));
  if(!debt.some(row=>row.owner===actor))debt.push({owner:actor,otherMinor:serializeMinor(assessedPrincipalBigInt(world.countryStats?.[actor]))});
  return refreshFinanceDebtRatios({...world,nationalTreasury:treasury,projectFinance:ledger,projectFinanceDebt:debt});
};

// A model may suggest terms but these records remain a player's explicit
// reconciliation. Show public debt as an aggregate including tracked principal.
export const projectFinancePrompt = (ledger) => {
  if (!lastReceiptDate(ledger)) return "";
  const totals = principalByOwner(ledger);
  if (!totals.size) return "";
  return (
    "Native Project Finance tracks exact loan principal separately. Public debt estimates are aggregate, INCLUDING outstanding native principal: "
    + [...totals].map(([owner, minor]) => `${owner} ${Number(minor) / 100} constant 2026 USD`).join("; ")
    + ". Do not narrate or apply a second draw, repayment, loan-funded cost or debt change for a settlement already owned by this native clock. This period's automatic repayments are applied by the engine after event estimates; do not anticipate them in publicDebt updates."
  );
};
