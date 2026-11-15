/*! Open Historia — forces: what the commander weighs a plan's outcome by © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The weights of planner.js valueOf, in the order of WEIGHT_NAMES: home, taken, ownTowns, foeTowns, capital,
// foeCapital, strength, numbers, ownCut, foeCut. These are the ones the commander starts from, set by hand: its
// own ground and capital first, then the armies, then what it takes. tools/forces-arena/train.mjs writes the
// champion of its league over them.
export const PLANNER_WEIGHTS = Object.freeze([60, 30, 25, 15, 40, 40, 80, 20, -30, 20]);
