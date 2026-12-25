/*! Open Historia — forces: what the story's word is worth in a fight © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// How many times as hard troops with the story behind them strike, and how many times less they are struck
// (director.js sends them; combat.js weighs it). Kept by itself so that the two files do not ask each other.
export const DRIVE_TILT = 3;

// What a country's troops are given besides what they are: an EDGE of four figures, each 1 where nothing tilts them.
//   power      how hard they fight, in attack and in defence
//   pace       how fast they march
//   reserves   how many more formations it can field than its weight says (its call-ups: run.js reserveOf)
//   mend       how fast they are brought back up to strength at rest
// Two things give one: the game's difficulty, to the countries that fight a person (edge.js forcesEdgeOf, the old
// engine's own table: one difficulty whichever engine fights a game's wars), and being SHORT (shortEdge): cut off
// from the sea by a blockade, weary of the war, or out of war resources. The figures and the shortage are the old
// battlefields' (runtime/fronts/handicap.js), read from there so that there is one table of them.
export { FAIR_EDGE, edgeOfDifficulty, shortEdge } from "../fronts/handicap.js";
export { DIFFICULTY_EDGES, SHORTAGE_EDGE } from "../fronts/constants.js";

// An edge as a run reads it: each figure a number above nothing, else 1.
export const readEdge = (edge) => {
  const figure = (value) => (Number(value) > 0 ? Number(value) : 1);
  return { power: figure(edge?.power), pace: figure(edge?.pace), reserves: figure(edge?.reserves), mend: figure(edge?.mend) };
};
