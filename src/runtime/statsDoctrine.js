/*! Open Historia - shared national-statistics semantic contract. AGPL-3.0-or-later. */
// These describe the existing native accounting fields, not new mutation
// permissions. Keep them shared by prompt builders and schemas.
export const BUDGET_BALANCE_DEFINITION = "Annual government revenue minus expenditure, expressed as a percentage of annual GDP; negative is deficit, positive is surplus. This is not a Treasury cash balance.";
export const PUBLIC_DEBT_DEFINITION = "Outstanding government debt as a percentage of annual GDP, not undrawn credit or the government's liquid cash.";

export const STATS_CORE_DOCTRINE = [
  "Use the campaign's canonical date, territorial scope, established values and accepted developments. Historical knowledge seeds unresolved initial conditions only within the shared-history frontier; never import later real-world outcomes over alternate history.",
  "Native GDP is full absolute annual nominal output in constant 2026 USD, not PPP, domestic currency, shorthand billions or modern productivity. Population is a count; GDP per capita is derived from the same GDP and population. Do not count a territory twice within one ledger.",
  "GDP growth is an annual real percentage; net population growth is an annual percentage including migration. Native progression already advances supported rates over elapsed game time. Do not apply that same elapsed growth again as an event or reassessment.",
  `budgetBalance: ${BUDGET_BALANCE_DEFINITION}`,
  `publicDebt: ${PUBLIC_DEBT_DEFINITION}`,
  "Treasury liquid cash is a separate dated stock in the native fiscal ledger. Estimated project allowance is spending capacity, not cash. Credit authorization is not disbursement; restricted loan funds are not unrestricted Treasury cash. Do not write, reset or infer Treasury balances through Stats patches.",
  "Unknown and zero are distinct. Estimate unresolved applicable fields only within the requested contract; omit optional unsupported values. Respect nonmonetary scenarios and creator-defined units, meanings and independent keys; never create duplicate writable copies of native-bound readings.",
].join("\n");

export const statsDoctrineForTask = (taskKey) => [
  "[National statistics doctrine - live native semantics]",
  STATS_CORE_DOCTRINE,
  taskKey === "countryStatSheet"
    ? "Initial assessment establishes applicable missing baseline values. Reassessment starts from the persistent sheet, changes only what new evidence or an explicitly authorized native reconstruction warrants, and returns the fields required by the active schema."
    : taskKey === "gameMaster"
      ? "Only explicitly requested direct administrative corrections may replace a baseline. Simulated consequences belong to dated event impacts; native validators and ownership remain authoritative."
      : "For simulation, record only material changes established by the event, as absolute values at that event date. Do not restate unchanged fields or apply the same effect in multiple events. Preserve the native map and ledger ownership.",
].join("\n");
