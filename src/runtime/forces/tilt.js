/*! Open Historia — forces: what the story's word is worth in a fight © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// How many times as hard troops with the story behind them strike, and how many times less they are struck
// (director.js sends them; combat.js weighs it). Kept by itself so that the two files do not ask each other.
export const DRIVE_TILT = 3;

// What a country's troops are given besides what they are: an EDGE of four figures, each 1 where nothing tilts them.
//   power      how hard they fight, in attack and in defence
//   pace       how fast they march
//   reserves   how many more formations it can field than its weight says (its call-ups: run.js reserveOf)
//   mend       how fast they are brought back up to strength at rest
// Two things give one: the game's difficulty, to the countries that fight a person (DIFFICULTY_EDGES: "Medium" is the
// fight as it is, the same for both sides; above it they have an edge, on Impossible a huge one; below it they are
// held back), and being SHORT (shortEdge): cut off from the sea by a blockade, weary of the war, or out of war
// resources. The figures are the old battlefields' (runtime/fronts/constants.js), so a level means what it meant.
export const FAIR_EDGE = Object.freeze({ power: 1, pace: 1, reserves: 1, mend: 1 });
export const DIFFICULTY_EDGES = Object.freeze({
  "very-easy": Object.freeze({ power: 0.85, pace: 0.9, reserves: 0.7, mend: 0.75 }),
  easy: Object.freeze({ power: 0.93, pace: 0.95, reserves: 0.85, mend: 0.9 }),
  medium: FAIR_EDGE,
  hard: Object.freeze({ power: 1.15, pace: 1.1, reserves: 1.3, mend: 1.25 }),
  "very-hard": Object.freeze({ power: 1.35, pace: 1.2, reserves: 1.75, mend: 1.6 }),
  impossible: Object.freeze({ power: 1.75, pace: 1.4, reserves: 3, mend: 2.5 }),
});
// What a country loses of each at a shortage of 1 (and its share of it below that).
export const SHORTAGE_EDGE = Object.freeze({ power: 0.15, pace: 0.15, reserves: 0.5, mend: 0.5 });

const foldId = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// The edge of a difficulty, by its id (runtime/difficulty.js): Medium's for one the game does not know.
export const edgeOfDifficulty = (difficulty) => {
  const id = foldId(difficulty);
  return Object.hasOwn(DIFFICULTY_EDGES, id) ? DIFFICULTY_EDGES[id] : FAIR_EDGE;
};

// An edge with what a country is short of taken off it (shortage 0 to 1): the edge itself where it is short of nothing.
export const shortEdge = (edge, shortage) => {
  const short = Number(shortage);
  if (!(short > 0)) return edge;
  const by = short > 1 ? 1 : short;
  return {
    power: edge.power * (1 - SHORTAGE_EDGE.power * by),
    pace: edge.pace * (1 - SHORTAGE_EDGE.pace * by),
    reserves: edge.reserves * (1 - SHORTAGE_EDGE.reserves * by),
    mend: edge.mend * (1 - SHORTAGE_EDGE.mend * by),
  };
};

// An edge as a run reads it: each figure a number above nothing, else 1.
export const readEdge = (edge) => {
  const figure = (value) => (Number(value) > 0 ? Number(value) : 1);
  return { power: figure(edge?.power), pace: figure(edge?.pace), reserves: figure(edge?.reserves), mend: figure(edge?.mend) };
};
