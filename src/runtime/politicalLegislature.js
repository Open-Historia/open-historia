/*! Open Historia - canonical legislature accounting (no polling-to-seat inference). */
export const LEGISLATIVE_EXTRA_SEAT_FIELDS = Object.freeze(["legislatureVacancies", "legislatureIndependentSeats"]);

export const seatInteger = value => {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

// A known allocation is a lower bound. Independents already represented by a
// party row must NOT be counted here; these are unaffiliated seats not in rows.
// Absence is unknown, never a zero or an inferred vacancy.
export const assessPoliticalLegislativeCoverage = actor => {
  const capacity = seatInteger(actor?.government?.legislatureSeats);
  if (!capacity) return { status: "unknown", capacity: null, recorded: null, unaccounted: null, unknownPartyIds: [] };
  const parties = Array.isArray(actor?.parties) ? actor.parties : [];
  const unknownPartyIds = parties.filter(party => seatInteger(party?.seats) === null).map(party => String(party?.id ?? "").trim());
  const partySeats = parties.reduce((sum, party) => sum + (seatInteger(party?.seats) ?? 0), 0);
  const vacantSeats = seatInteger(actor?.government?.legislatureVacancies);
  const independentSeats = seatInteger(actor?.government?.legislatureIndependentSeats);
  const recorded = partySeats + (vacantSeats ?? 0) + (independentSeats ?? 0);
  return {
    status: recorded > capacity ? "overallocated" : recorded === capacity ? "accounted" : "unaccounted",
    capacity, recorded, unaccounted: Math.max(0, capacity - recorded), unknownPartyIds,
    ...(vacantSeats !== null || independentSeats !== null ? { partySeats, vacantSeats, independentSeats } : {}),
  };
};

export const hasExplicitLegislativeExtras = actor =>
  LEGISLATIVE_EXTRA_SEAT_FIELDS.some(key => seatInteger(actor?.government?.[key]) !== null);

export const legislativeCapacityError = (before, after) => {
  const old = assessPoliticalLegislativeCoverage(before);
  const next = assessPoliticalLegislativeCoverage(after);
  if (next.status === "overallocated" &&
    (old.status !== "overallocated" || next.recorded - next.capacity > old.recorded - old.capacity)) {
    return `Known legislative allocations (${next.recorded}) exceed legislature capacity (${next.capacity})`;
  }
  return "";
};

// An event is the transaction boundary: sequential transfers may temporarily
// exceed the chamber. Legacy events without the new explicit categories keep
// their existing replay behavior.
export const validateExplicitLegislativeEvent = (before, after) =>
  hasExplicitLegislativeExtras(before) || hasExplicitLegislativeExtras(after)
    ? legislativeCapacityError(before, after) : "";
