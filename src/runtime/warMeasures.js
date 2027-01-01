/*! Open Historia — public responses tied to a war. AGPL-3.0-or-later. */
import { isCanonicalGameDate } from "./gameDates.js";
import { LIVE_WAR_STATUSES, warSideOf } from "./warRecord.js";

const rows = value => Array.isArray(value) ? value : [];
const known = new Set(["all", "industry", "metals", "energy", "none"]);

export const publicRecord = row => row && !row.secret && !row.private && !row.confidential && row.public !== false &&
  (row.audience == null || (Array.isArray(row.audience) && !row.audience.length)) &&
  (!row.visibility || row.visibility === "public");

// A protest or restriction is a decision by a particular government.
// The war ledger alone determines if there is still a conflict. An ally
// taking over leadership does not inherit the original attacker's blame.
export function currentResponses(world) {
  const saved = rows(world.modernDayTrade?.responses);
  if (!saved.length) return saved;
  const wars = new Map(rows(world.wars).filter(w => publicRecord(w) && w.id && LIVE_WAR_STATUSES.has(w.status))
    .map(w => [w.id, w]));
  const live = [];
  let changed = false;
  for (const entry of saved) {
    const war = wars.get(entry?.warId);
    if (!war || !publicRecord(entry) || !isCanonicalGameDate(entry.date) || !isCanonicalGameDate(entry.reviewed) ||
        entry.date > entry.reviewed || !Array.isArray(entry.decisions) ||
        warSideOf(war, entry.target) !== "A" || warSideOf(war, entry.opponent) !== "B") continue;
    const valid = entry.decisions.filter(r => publicRecord(r) && typeof r.from === "string" && r.from &&
      known.has(r.sector) && !warSideOf(war, r.from));
    if (valid.length === entry.decisions.length) live.push(entry);
    else {
      changed = true;
      live.push({ ...entry, decisions: valid });
    }
  }
  return !changed && live.length === saved.length ? saved : live;
}

// Sanctions covering the same route must never charge it twice. Keep
// each reason in its own war so peace in one cannot end another's terms.
// Explicit decisions, including temporary emergency restrictions, take
// precedence. This projection is for readers, never for saving as an order.
export function withWarMeasures(world, explicit, listed) {
  if (!world.modernDayTrade?.responses?.length) return explicit;
  const combined = new Map();
  for (const entry of currentResponses(world)) {
    const { target, opponent, warId, date } = entry;
    if (!listed(world, target)) continue;
    for (const choice of entry.decisions) {
      const { from, sector } = choice;
      if (sector === "none" || !listed(world, from)) continue;
      const key = from + "|" + target;
      const measures = combined.get(key) || [];
      if (measures.some(m => m.sector === "all" || m.sector === sector)) continue;
      const row = { from, target, sector, date: choice.since || date, origin: "war",
        automatic: true, warId, opponent };
      combined.set(key, sector === "all" ? [row] : [...measures, row]);
    }
  }
  for (const row of explicit) combined.set(row.from + "|" + row.target, [row]);
  return [...combined.values()].flat();
}

// A player taking over an issuer may change a policy or lift it. Remove
// just their standing decision in each applicable conflict.
export function supersedeResponse(trade, from, target) {
  if (!Array.isArray(trade?.responses)) return trade;
  return { ...trade, responses: trade.responses.map(r => r?.target === target && Array.isArray(r.decisions)
    ? { ...r, decisions: r.decisions.filter(view => view?.from !== from) } : r) };
}
