/*! Open Historia — the record of a border settled in place. AGPL-3.0-or-later. */
import { sharesHeld } from "./dividedRegions.js";
import { compareGameDates, isGameDate } from "./gameDates.js";
import { TERRITORY_AS_HELD } from "./peaceTerms.js";
import { nameKey, relationsOf } from "./forces/parties.js";

const list = value => Array.isArray(value) ? value : [];
const parties = sides => [0, 1].map(i => new Set(list(sides?.[i]).map(nameKey)));
const opposite = ([a, b], x, y) => (a.has(x) && b.has(y)) || (a.has(y) && b.has(x));

// A separate peace covers only the participants who left and their former
// opponents. A later war or a different settlement supersedes the old one.
export function heldByTreaty(world) {
  const treaties = list(world?.peaceTreaties).filter(t => isGameDate(t?.date)).map(t => ({
    sides: parties(t.sides), left: new Set(list(t.left).map(nameKey)),
    date: t.date, held: t.terms?.territory === TERRITORY_AS_HELD,
  })).reverse().sort((a, b) => compareGameDates(b.date, a.date));
  if (!treaties.length) return null;
  const wars = list(world.wars);
  const relations = relationsOf({ wars });
  const closed = wars.filter(w => w.status === "ended" || w.status === "ceasefire")
    .map(w => ({ sides: parties([w.sideA, w.sideB]), date: w.endedDate || w.lastUpdatedDate }));
  return (a, b, date = "") => {
    const x = nameKey(a), y = nameKey(b);
    if (!x || !y || x === y || relations.hostile(x, y)) return false;
    const treaty = treaties.find(t => opposite(t.sides, x, y) && (!t.left.size || t.left.has(x) || t.left.has(y)));
    if (!treaty?.held || (date && treaty.date !== date)) return false;
    return !closed.some(w => opposite(w.sides, x, y) && isGameDate(w.date) && compareGameDates(w.date, treaty.date) > 0);
  };
}

// After an "as held" peace the engine pins the actual pieces in place and
// records the largest holder on the first quiet morning (taking.settleRegion).
// This is administration, not a capture. Keep it separate before making news,
// war logs, forecasts or events. Never infer a treaty from a ceasefire alone.
export function separatePeaceBorders(result, world, date) {
  if (!date || !result.flips?.some(f => f.how === "settled")) return;
  const held = heldByTreaty(world);
  if (!held) return;
  const borders = [], changes = [];
  for (const flip of result.flips) {
    const { regionId: id, from, to } = flip;
    const holder = world.regionOwnershipOverrides?.[id] || from;
    const split = sharesHeld(world, id, holder);
    if (flip.kind === "control" && flip.how === "settled" && flip.day === 0 &&
        !world.groupAreas?.[id] && !world.regionSovereigntyOverrides?.[id] &&
        nameKey(holder) === nameKey(from) && held(from, to, date) &&
        split && Object.entries(split).some(([p, share]) => nameKey(p) === nameKey(to) && share > 0)) {
      borders.push({ regionId: id, from, to });
    } else changes.push(flip);
  }
  if (borders.length) {
    result.peaceBorders = borders;
    result.flips = changes;
  }
}
