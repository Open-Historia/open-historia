/*! Open Historia — a player's decision after an uncontested conquest. AGPL-3.0-or-later. */
import { isCanonicalGameDate } from "./gameDates.js";
import { landShares } from "./dividedRegions.js";

// Ordinary peace talks require a live opponent. A decisive conquest has
// already ended combat. Only a sole victor with every lawful region under
// its control can set terms, and only while that same defeat still stands.
function territory(world, war, winner) {
  if (!winner || !war?.id || war.status !== "ended" || !isCanonicalGameDate(war.endedDate) ||
      war.sideA?.length !== 1 || war.sideB?.length !== 1 || world.customRegions !== true) return null;
  const loser = war.sideA[0] === winner ? war.sideB[0] : war.sideB[0] === winner ? war.sideA[0] : "";
  if (!loser || winner === loser || [winner, loser].some(name => world.groups?.[name] ||
    world.defunctGroups?.[name] || world.polityOverrides?.[name]?.status !== "active")) return null;
  if (world.peaceTreaties?.some(t => t.warId === war.id && !t.left?.length)) return null;
  if (world.wars?.some(other => other.id !== war.id &&
      (other.sideA?.includes(loser) || other.sideB?.includes(loser)) &&
      (other.status !== "ended" || other.endedDate > war.endedDate || other.renews === war.id))) return null;
  const owners = world.regionOwnershipOverrides ?? {}, titles = world.regionSovereigntyOverrides ?? {};
  const regions = [];
  for (const [id, owner] of Object.entries(owners)) {
    if (owner === loser) return null;
    if (titles[id] === loser) {
      if (owner !== winner || world.groupAreas?.[id]) return null;
      regions.push(id);
    }
  }
  if (!regions.length || Object.keys(titles).some(id => titles[id] === loser && !owners[id])) return null;
  const shares = landShares(world, id => world.groupAreas?.[id] || owners[id]);
  for (const [id, parts] of shares) {
    if (titles[id] === loser || parts.some(p => p.name === loser)) return null;
  }
  const stamp = JSON.stringify([war.id, war.startedDate, war.endedDate, winner, loser, regions.sort()]);
  return { winner, loser, stamp, count: regions.length };
}

export function pendingVictory(world, war, winner) {
  if (war?.outcome?.settlement !== "pending" || war.outcome.date !== war.endedDate) return null;
  const decision = territory(world, war, winner);
  return decision && war.outcome.lost?.[0] === decision.loser ? decision : null;
}

// Record the result in the war's own ledger. No new war, running clock
// or narrative decision is needed. A duplicate war may not offer a second
// settlement. A renewed war supersedes an unconfirmed decision.
export function recordVictories(world, ended, winner) {
  let changed = false;
  const taken = new Set();
  const wars = world.wars.map(war => {
    if (war.outcome?.settlement === "pending") {
      const victor = war.sideA[0] === war.outcome.lost[0] ? war.sideB[0] : war.sideA[0];
      if (pendingVictory(world, war, victor)) {
        taken.add(war.outcome.lost[0]);
        return war;
      }
      changed = true;
      const outcome = { ...war.outcome };
      delete outcome.settlement;
      return { ...war, outcome };
    }
    if (!winner || war.outcome || !ended.has(war.id)) return war;
    const decision = territory(world, war, winner);
    if (!decision) return war;
    changed = true;
    const settlement = taken.has(decision.loser) ? {} : { settlement: "pending" };
    taken.add(decision.loser);
    return { ...war, outcome: { lost: [decision.loser], dissolved: [], date: war.endedDate, ...settlement } };
  });
  return changed ? { ...world, wars } : world;
}

// A later decision has its own signature date. Keep the date combat
// stopped, including in the after-action report and in old campaign logs.
export function closingSettlement(war, treaty) {
  if (!war || war.id !== treaty?.warId || war.status !== "ended" || !!treaty.left?.length) return false;
  if (war.endedDate === treaty.date) return true;
  return treaty.by === "settled" && war.outcome?.settlement === "confirmed" &&
    treaty.date === war.outcome.date && war.endedDate < treaty.date &&
    war.outcome.lost?.[0] === treaty.to;
}
