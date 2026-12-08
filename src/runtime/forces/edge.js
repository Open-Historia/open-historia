/*! Open Historia — forces: what the game's difficulty gives the countries fighting a player © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The land war is fought on even terms on Medium. Above it, a country nobody plays that is at war with a country a
// person plays is given an edge, the larger the harder the level; below it, it is held back. The edge is the old
// engine's own table (fronts/constants.js DIFFICULTY_EDGES, fronts/handicap.js), so a game reads one difficulty
// whichever engine fights its wars. The forces engine weighs all four of its figures (Game/AI/forcesTurn.js edgeFor,
// through the run's edgeOf: run.js): power on how hard its troops strike and are hurt, pace on their march, mend on
// their replacements, reserves on its army's size.
//
// Who is weighed, with any number of parties: a country nobody plays, at war with a country somebody plays, and on
// no side of any war beside one. Nobody is handicapped against another player, a war between countries nobody plays
// is fought fair on every level, and those who fight beside a person are given nothing either way.
//
// The war room says it (GameUI/forcesIntel.jsx), so that the edge is never a hidden one.
//
// Pure, and runs in bare node.

import { FAIR_EDGE, edgeOfDifficulty } from "../fronts/handicap.js";
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const live = (war) => String(war?.status ?? "").trim().toLowerCase() !== "ended";

// (owner) => the edge given to that country: { power, pace, reserves, mend }, FAIR_EDGE where it is given none.
//   difficulty   the game's (runtime/difficulty.js), "" for Medium
//   players      the countries (and groups) people play
//   wars         the war ledger
export const forcesEdgeOf = ({ difficulty = "", players = [], wars = [] } = {}) => {
  const edge = edgeOfDifficulty(difficulty);
  const played = new Set(list(players).map(nameKey).filter(Boolean));
  if (edge === FAIR_EDGE || played.size === 0) return () => FAIR_EDGE;
  const against = new Set();
  const beside = new Set();
  for (const war of list(wars)) {
    if (!live(war)) continue;
    const sides = [list(war.sideA).map(nameKey), list(war.sideB).map(nameKey)];
    sides.forEach((side, at) => {
      const other = sides[1 - at];
      const facesPlayer = other.some((key) => played.has(key));
      const withPlayer = side.some((key) => played.has(key));
      for (const key of side) {
        if (facesPlayer) against.add(key);
        if (withPlayer) beside.add(key);
      }
    });
  }
  return (owner) => {
    const key = nameKey(owner);
    return !played.has(key) && against.has(key) && !beside.has(key) ? edge : FAIR_EDGE;
  };
};

// The same edge as whole percentages, for the war room: { power } (100 on even terms), or null where it is none.
export const edgePercent = (edge) => (!edge || edge === FAIR_EDGE ? null : { power: Math.round(edge.power * 100) });
