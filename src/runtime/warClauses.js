/*! Open Historia — the conflict named by a bilateral treaty. AGPL-3.0-or-later. */
const list = value => Array.isArray(value) ? value : [];
const name = value => String(value ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
const field = value => typeof value === "string" ? value.trim() : "";

export const hasWarClause = deal => ["onSign", "onBreak", "onEnd"].some(phase =>
  list(deal?.effects?.[phase]).some(effect => effect?.type === "war"));

// This treaty effect covers a bilateral war only. A wider war needs
// the ordinary peace table, with both coalitions and all players checked.
export function bilateralWars(wars, first, second) {
  const pair = new Set([name(first), name(second)]);
  if (pair.size !== 2 || pair.has("")) return [];
  return list(wars).filter(war => {
    if (!war?.id || !["active", "ceasefire"].includes(name(war.status || "active"))) return false;
    const a = list(war.sideA), b = list(war.sideB);
    return a.length === 1 && b.length === 1 && name(a[0]) !== name(b[0]) && pair.has(name(a[0])) && pair.has(name(b[0]));
  });
}

// Keep which war was meant even after signing. The war may be paused
// and resumed by the agreement itself. A future war, even with the
// very same parties, does not inherit these clauses.
export function warReferences(wars, a, b) {
  return bilateralWars(wars, a, b).map(war => ({
    id: field(war.id), start: field(war.startedDate), status: name(war.status || "active"), until: field(war.ceasefireUntil),
  }));
}

export function keptWarReferences(value) {
  return list(value).filter(row => field(row?.id)).map(row => ({
    id: field(row.id), start: field(row.start), status: name(row.status), until: field(row.until),
  }));
}

// Withdrawing or ending one of the wars changes what signing would do.
// Do not collect any other effects or payments against a stale draft.
export function matchesWarOffer(offer, wars) {
  if (!offer?.drafted || !hasWarClause(offer)) return true;
  const prior = keptWarReferences(offer.warReferences);
  const now = warReferences(wars, offer.from, offer.to);
  return prior.length > 0 && prior.length === now.length && now.every(war => prior.some(old =>
    old.id === war.id && old.start === war.start && old.status === war.status && old.until === war.until));
}
