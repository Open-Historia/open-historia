/*! Open Historia — ground taken in peace © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "annexing a region or taking territory shouldnt by default start war, that
// should be something the ai is asked if they declare war because of it" (the
// owner, 2026-11-26).
//
// Ground one country takes from another it is at peace with begins no war. It
// is kept here, and the next time skip's story is asked, for each country the
// ground was taken from, whether it goes to war over it
// (Game/AI/incursionsPrompt.js). A war that comes of it is begun as every war
// is, by the story's own war records (Game/AI/nativeWarLedger.js).
//
// world.incursions: [{ by, on, how, regions, taken, date, round }]
//   by       who took it
//   on       whose it was
//   how      "troops": troops went conquering or attacking on it (the forces
//            engine's incursion: runtime/forces/parties.js); "annexed": it was
//            handed over by the turn's own events (an action, the story, the
//            Game Master), with no troops
//   regions  the regions it was about, by name
//   taken    those of them that changed hands whole, by name
//   date     the day it began
//   round    the turn it was recorded in: the next skip tells it
//
// Pure, and loads in plain Node.

export const INCURSIONS_KEPT = 40;
export const INCURSION_HOWS = Object.freeze(["troops", "annexed"]);
const REGIONS_MOST = 24;

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const names = (value) => [...new Set(list(value).map((name) => clean(name)).filter(Boolean))].slice(0, REGIONS_MOST);

export const normalizeIncursion = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const by = clean(raw.by);
  const on = clean(raw.on);
  if (!by || !on || fold(by) === fold(on)) return null;
  const round = Math.round(Number(raw.round));
  return {
    by,
    on,
    how: INCURSION_HOWS.includes(raw.how) ? raw.how : "troops",
    regions: names(raw.regions),
    taken: names(raw.taken),
    date: clean(raw.date, 40),
    round: Number.isFinite(round) && round > 0 ? round : 0,
  };
};

export const normalizeIncursions = (value) => list(value).map(normalizeIncursion).filter(Boolean).slice(-INCURSIONS_KEPT);

// Whether two are on opposite sides of a war that is not over: what passes between them is the war's.
export const atWarIn = (wars, a, b) => list(wars).some((war) => {
  if (!["active", "ceasefire"].includes(fold(war?.status || "active"))) return false;
  const sideA = list(war?.sideA).map(fold);
  const sideB = list(war?.sideB).map(fold);
  return (sideA.includes(fold(a)) && sideB.includes(fold(b))) || (sideA.includes(fold(b)) && sideB.includes(fold(a)));
});

// The incursions a forces run made (runtime/forces/run.js result.incursions), as records of a turn.
export const incursionsFromForces = (made, { round = 0 } = {}) => list(made)
  .map((entry) => normalizeIncursion({ ...entry, how: "troops", round }))
  .filter(Boolean);

// The hand-overs a turn's events made by consent, not by force: a regionTransfers or regionControlOps entry whose
// basis (runtime/territoryBasis.js) is a treaty (agreed, sold, ceded, or imposed by a peace), a unification (polities
// merging of their own will) or independence (a new state governing it). Annexation and occupation are taken by
// force, and so is an entry that gives no basis. { regions: Set of region ids, pairs: Set of "to|from" (folded) for an
// entry that hands a whole country }: annexationsOf counts none of them.
export const PEACEFUL_BASES = Object.freeze(["treaty", "unification", "independence"]);
export const peacefulHandOvers = (events) => {
  const regions = new Set();
  const pairs = new Set();
  for (const event of list(events)) {
    const impacts = event?.impacts && typeof event.impacts === "object" ? event.impacts : {};
    for (const entry of [...list(impacts.regionTransfers), ...list(impacts.regionControlOps)]) {
      const basis = fold(entry?.basis).replace(/[\s-]+/g, "_");
      if (!PEACEFUL_BASES.includes(basis)) continue;
      if (entry?.wholeCountry === true) {
        if (clean(entry?.toCode) && clean(entry?.fromCode)) pairs.add(`${fold(entry.toCode)}|${fold(entry.fromCode)}`);
      } else if (clean(entry?.regionId)) regions.add(clean(entry.regionId));
    }
  }
  return { regions, pairs };
};

// The regions a turn's own events handed from one country to another it is at peace with, by force: an annexation.
//   regions   the map's regions: [{ id, name }]
//   before    (region) => who held it as the turn began
//   after     (region) => who holds it as the turn ends
//   wars      the wars that were not over as the turn began, and as it ends: what passes between two at war is the war's
//   skip      the ids of regions the forces engine moved this turn (its own incursions are told as such, its war's are the war's)
//   peaceful  what the turn handed over by consent (peacefulHandOvers): a treaty, a sale or a union is no annexation
// One record for each taker and loser, with the regions by name. A region that went to a country that held nothing
// as the turn began (one founded by it, a breakaway) is no annexation.
export const annexationsOf = ({ regions = [], before = () => "", after = () => "", wars = [], skip = new Set(), peaceful = null, date = "", round = 0 } = {}) => {
  const held = new Set();
  for (const region of list(regions)) {
    const owner = fold(before(region));
    if (owner) held.add(owner);
  }
  const found = new Map();
  for (const region of list(regions)) {
    if (skip.has(clean(region?.id))) continue;
    const from = clean(before(region));
    const to = clean(after(region));
    // (Told by its name, never its id: a region the map names nothing is left out.)
    const name = clean(region?.name);
    if (!name || !from || !to || fold(from) === fold(to) || !held.has(fold(to)) || atWarIn(wars, from, to)) continue;
    if (peaceful && (peaceful.regions?.has(clean(region?.id)) || peaceful.pairs?.has(`${fold(to)}|${fold(from)}`))) continue;
    const key = `${fold(to)}|${fold(from)}`;
    if (!found.has(key)) found.set(key, { by: to, on: from, how: "annexed", regions: [], taken: [], date, round });
    found.get(key).regions.push(name);
    found.get(key).taken.push(name);
  }
  return [...found.values()].map(normalizeIncursion).filter(Boolean);
};

// A world with a turn's incursions kept beside those already on it.
export const withIncursions = (world, entries) => {
  const added = list(entries).map(normalizeIncursion).filter(Boolean);
  if (added.length === 0) return world;
  return { ...world, incursions: normalizeIncursions([...list(world?.incursions), ...added]) };
};

// What the skip after a turn is told: the incursions that turn recorded, between two still at peace.
//   round   the turn last applied (game.round)
export const incursionsToTell = (world, { round = 0 } = {}) => {
  const turn = Math.round(Number(round));
  if (!(turn > 0)) return [];
  return normalizeIncursions(world?.incursions).filter((entry) => entry.round === turn && !atWarIn(world?.wars, entry.by, entry.on));
};
