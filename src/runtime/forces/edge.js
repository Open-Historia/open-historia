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
import { STAFF_EVERY_DAYS } from "./constants.js";
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const live = (war) => String(war?.status ?? "").trim().toLowerCase() !== "ended";

// (owner) => the edge given to that country: { power, pace, reserves, mend }, FAIR_EDGE where it is given none.
//   difficulty   the game's (runtime/difficulty.js), "" for Medium
//   players      the countries (and groups) people play
//   wars         the war ledger
export const forcesEdgeOf = ({ difficulty = "", players = [], wars = [] } = {}) => {
  const edge = edgeOfDifficulty(difficulty);
  if (edge === FAIR_EDGE) return () => FAIR_EDGE;
  const weighed = weighedOf({ players, wars });
  return (owner) => (weighed(owner) ? edge : FAIR_EDGE);
};

// (owner) => whether the difficulty weighs that country: nobody a person plays, at war with a country a person plays,
// and on no side of any war beside one.
const weighedOf = ({ players = [], wars = [] } = {}) => {
  const played = new Set(list(players).map(nameKey).filter(Boolean));
  if (played.size === 0) return () => false;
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
    return !played.has(key) && against.has(key) && !beside.has(key);
  };
};

// THE COMMANDER'S PACE. "On lower difficulty the commander re-thinks its plan less often, so it is slower to answer.
// This applies only to commanders fighting a human player; AI-vs-AI wars play at full strength" (the owner,
// 2026-12-09). How many days a commander leading a country the difficulty weighs (above) lets pass between its looks
// at its war (staff.js `every`), by level; every other country's staff looks every STAFF_EVERY_DAYS, as on Hard and
// above. A war begun, joined or ended is looked at the same day on every level. It stacks on the edge.
//
// Every level at the staff's own pace, for now: measured in the arena (docs/forces-rust-core.md, stage 6, phase C,
// "The difficulty's pace"), the game's commander as it stands (forge-3 generation 1) is NOT weaker for looking less
// often: against itself at full pace it scored 51% looking every 8 days, 56% every 12, 55% every 20 and 58% every 30
// (63 theatres, land and joint). Slowing it would make the lower levels a little harder, the opposite of what they are
// for. The days per level wait for the owner's word, and for a commander whose re-thinking is worth something.
export const RETHINK_DAYS = Object.freeze({ "very-easy": STAFF_EVERY_DAYS, easy: STAFF_EVERY_DAYS, medium: STAFF_EVERY_DAYS, hard: STAFF_EVERY_DAYS, "very-hard": STAFF_EVERY_DAYS, impossible: STAFF_EVERY_DAYS });
// (owner) => the days between its looks, for a staff's `every`; STAFF_EVERY_DAYS itself where nobody is slowed.
//   difficulty, players, wars   as forcesEdgeOf's; "" (no level) as Hard and above
//   except                      name keys of countries not led by the commander (a scenario's meant losers, led by the
//                               plain staff: Game/AI/forcesTurn.js gameCommander): never slowed
//   table                       the days by level (RETHINK_DAYS)
export const forcesRethinkOf = ({ difficulty = "", players = [], wars = [], except = new Set(), table = RETHINK_DAYS } = {}) => {
  const id = String(difficulty ?? "").trim().toLowerCase();
  const days = Object.hasOwn(table, id) ? table[id] : STAFF_EVERY_DAYS;
  if (days === STAFF_EVERY_DAYS) return STAFF_EVERY_DAYS;
  const weighed = weighedOf({ players, wars });
  return (owner) => (weighed(owner) && !except.has(nameKey(owner)) ? days : STAFF_EVERY_DAYS);
};

// The same edge as whole percentages, for the war room: { power } (100 on even terms), or null where it is none.
export const edgePercent = (edge) => (!edge || edge === FAIR_EDGE ? null : { power: Math.round(edge.power * 100) });
