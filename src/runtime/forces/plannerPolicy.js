/*! Open Historia — forces: what the commander has learnt © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What planner.js decides by: for each plan it knows, what that plan is worth in a situation, as a weight a
// feature of the situation (planner.js FEATURE_NAMES, in that order). tools/forces-arena/train.mjs writes this
// file from its league; until it has, the commander goes on as the plain staff would.
export const PLANNER_POLICY = Object.freeze({
  trained: "",
  margin: 0.5,
  plans: Object.freeze(["plain"]),
  weights: Object.freeze([Object.freeze([1])]),
});
