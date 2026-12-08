/*! Open Historia — sea battles and blockades as the map marks them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the map draws of the war at sea.
//
// SEA BATTLES (runtime/naval/record.js): a mark where each of the last turns'
// battles was fought, who fought it and when, in the colour of how it went
// for whoever looks at the map. The newest turn's stand out; the turn
// before's are fainter, and then they go.
//
// BLOCKADES (runtime/naval/blockade.js): round each fleet that is blockading,
// the water it closes (a ring at the reach of its age), and under the fleet
// the countries it presses on with how much of each one's trade is cut.
//
// Pure: geometry out of records. The layers are SeaBattleLayers.jsx.


const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const collection = (features) => ({ type: "FeatureCollection", features });
export const EMPTY_SEA_BATTLE_FEATURES = Object.freeze(collection([]));

// How a battle went, to whoever looks at the map: "own" when the side the
// viewer fought on had the better of it, "enemy" when the other side had, and
// "other" when neither had or the viewer was no part of it.
export const seaBattleTone = (battle, viewer) => {
  if (!fold(viewer) || (battle?.winner !== 0 && battle?.winner !== 1)) return "other";
  const mine = [0, 1].find((side) => list(battle?.sides?.[side]).some((name) => fold(name) === fold(viewer)));
  if (mine === undefined) return "other";
  return battle.winner === mine ? "own" : "enemy";
};

//   battles   world.seaBattles
//   viewer    the country the player plays
// Returns a feature collection of points: { id, tone, label, fresh }.
export const seaBattleFeatures = ({ battles = [], viewer = "" } = {}) => {
  const kept = list(battles).filter((battle) => battle && clean(battle.id) && Number.isFinite(Number(battle.lng)) && Number.isFinite(Number(battle.lat)));
  const newest = kept.reduce((most, battle) => Math.max(most, Number(battle.round) || 0), 0);
  return collection(kept.map((battle) => {
    const sides = [0, 1].map((side) => list(battle.sides?.[side]).map(clean).filter(Boolean).join(", "));
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: [Number(battle.lng), Number(battle.lat)] },
      properties: {
        id: clean(battle.id),
        tone: seaBattleTone(battle, viewer),
        // (Names and a date: nothing here is the interface's own wording.)
        label: [sides.filter(Boolean).join(" – "), clean(battle.date)].filter(Boolean).join("\n"),
        fresh: (Number(battle.round) || 0) >= newest,
      },
    };
  }));
};

// ---- blockades --------------------------------------------------------------------------

// Whose a blockade is, to whoever looks at the map: "own" where the viewer is
// one of those laying it, "enemy" where the viewer is under it, else "other".
export const blockadeTone = (blockades, viewer) => {
  const me = fold(viewer);
  if (!me) return "other";
  if (list(blockades).some((blockade) => fold(blockade.country) === me)) return "enemy";
  return list(blockades).some((blockade) => list(blockade.by).some((name) => fold(name) === me)) ? "own" : "other";
};

//   blockades   world.blockades
//   fleets      the forces' fleets (runtime/forces/fleets.js): those blockading lay them
//   viewer      the country the player plays
// Returns { labels }: a mark and its figure at each station. No ring of how far a fleet closes the water is drawn (a
// range is never drawn: the owner, 2026-12-07).
export const blockadeFeatures = ({ blockades = [], fleets = [], viewer = "" } = {}) => {
  const laid = list(blockades).filter((blockade) => blockade && clean(blockade.country) && Number(blockade.pressure) > 0);
  if (laid.length === 0) return { labels: collection([]) };
  const labels = [];
  const told = new Set();
  for (const fleet of list(fleets)) {
    if (!fleet || fleet.order?.kind !== "blockade" || !["standing", "under-way"].includes(fleet.order.state)) continue;
    const lng = Number(fleet.lng);
    const lat = Number(fleet.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    // The blockades this fleet's country is one of those laying.
    const mine = laid.filter((blockade) => fold(blockade.country) === fold(fleet.order.against) && list(blockade.by).some((name) => fold(name) === fold(fleet.owner)));
    if (mine.length === 0) continue;
    const tone = blockadeTone(mine, viewer);
    const id = clean(fleet.id) || `${fold(fleet.owner)}:${lng}:${lat}`;
    const untold = mine.filter((blockade) => !told.has(fold(blockade.country)));
    if (untold.length === 0) continue;
    for (const blockade of untold) told.add(fold(blockade.country));
    labels.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat] },
      // (A country's name and a figure: nothing here is the interface's own wording.)
      properties: { id, tone, label: untold.map((blockade) => `${clean(blockade.country)} ${Math.round(Number(blockade.pressure) * 100)}%`).join("\n") },
    });
  }
  return { labels: collection(labels) };
};
