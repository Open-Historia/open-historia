/*! Open Historia - fresh-scenario national cash intake policy. AGPL-3.0-or-later. */
// Shared by the packaged desktop server and the browser/Android store.
// The full fiscal schema/replay validator remains normalizeNationalTreasury
// in the runtime; the server cannot import src/ (it is absent in desktop apps).
// This guard enforces the separate *fresh-seed* history and clock policy.
const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value ?? {}, key);

export const assertFreshScenarioTreasurySeed = (world, gameDate) => {
  if(Array.isArray(world?.reparations)&&world.reparations.some(row=>own(row,"cashOutstanding")))fail("native reparation arrears cannot seed a fresh scenario or campaign");
  if (!own(world, "nationalTreasury")) return;
  const treasury = world.nationalTreasury;
  if (!record(treasury) || !Array.isArray(treasury.accounts)) {
    fail("malformed scenario cash opening");
  }
  if (treasury.accounts.some(account => own(account, "openingAssessment")
    || (typeof account?.source?.id === "string" && account.source.id.startsWith("opening-v1:")))) {
    fail("a runtime opening assessment cannot seed a fresh scenario or campaign");
  }
  if(treasury.accounts.some(account=>own(account,"budgetComposition")&&account.budgetComposition?.kind!=="scenario"))
    fail("runtime budget composition cannot seed a fresh scenario or campaign");
  // No existing fiscal journal may masquerade as a new campaign's opening,
  // including when an old scenario has no other runtime-snapshot markers.
  if (!own(treasury, "settlement")) return;
  const settlement = treasury.settlement;
  if (!record(settlement) || settlement.version !== 1 || own(settlement, "ordinaryArrearsSince")
    || !Array.isArray(settlement.receipts)) {
    fail("malformed fresh fiscal settlement");
  }
  if (own(settlement,"marketDraws")) fail("market financing history cannot seed a fresh scenario or campaign");
  if (own(settlement,"accountEnrollments")) fail("runtime account enrollment cannot seed a fresh scenario or campaign");
  if (own(settlement, "agreementBoundaries")||own(settlement,"agreementPeriods")) fail("Agreement payment history cannot seed a fresh scenario or campaign");
  if (own(settlement, "reparationPeriods")) {
    fail("reparation history cannot seed a fresh scenario or campaign");
  }
  if (settlement.receipts.length) {
    fail("settlement receipt history cannot seed a fresh scenario or campaign");
  }
  if (own(settlement, "rateAmendments")
    && (!Array.isArray(settlement.rateAmendments) || settlement.rateAmendments.length)) {
    fail("rate amendment history cannot seed a fresh scenario or campaign");
  }
  if (!treasury.accounts.length || typeof gameDate !== "string" || !gameDate
    || treasury.accounts.some((account) => !record(account)
      || account.cashAsOfDate !== gameDate || !record(account.monthlyCashFlows))) {
    fail("settlement opening date and flow pair must match the fresh campaign game date");
  }
};