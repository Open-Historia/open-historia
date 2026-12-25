/*! Open Historia — forces: the lines a staff asked for, built © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A staff outmatched in its war asks for a fortified line behind its most threatened border (staff.js askForLine): the
// run hands the asking out with its result (`fortify`: [{ owner, points, before }]: the place it stands before, by name). Here the turn has each built, as the
// old engine's lab engineer did (fronts/engineer.js), by the very op a person's war room sends (fronts/fortifyOps.js
// applyFortifyOp): on the country's own ground, every kilometre of it, or not at all; at the highest level up to
// ENGINEER_LEVEL_MOST whose building its treasury and men see through within ENGINEER_DAYS_MOST (fortifyCost.js), and
// where no level would, the line shortened about its middle, down to ENGINEER_KM_LEAST. Nobody is building two.
//
// Pure: the same world and askings, the same lines.

import { fortifyCostReckoner } from "../fortifyCost.js";
import { applyFortifyOp } from "../fronts/fortifyOps.js";
import { standsOn } from "../fronts/walls.js";
import { normalizeFortifications } from "../warGeography.js";
import { ENGINEER_DAYS_MOST, ENGINEER_KM_LEAST, ENGINEER_LEVEL_MOST } from "./constants.js";
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// The world with the lines asked for begun: { world, built: [{ owner, before, level, km, days }] }.
//   asked    the run's `fortify`
//   players  the countries people play: a line of theirs is theirs to draw
//   date     the game's date: the day building begins
//   chart    the map's chart (runtime/warRoomChart.js), as a war room's op is checked with; null builds nothing
export const buildStaffLines = (world, asked, { players = [], date = "", chart = null } = {}) => {
  const played = new Set(list(players).map(nameKey));
  const built = [];
  let next = world;
  const building = (owner) => normalizeFortifications(next?.fortifications).some((line) => nameKey(line.owner) === nameKey(owner) && line.building && !standsOn(line, date));
  for (const entry of list(asked)) {
    const owner = clean(entry?.owner);
    let points = list(entry?.points).filter((point) => Array.isArray(point) && point.length >= 2);
    if (!owner || played.has(nameKey(owner)) || points.length < 2 || !chart || building(owner)) continue;
    const costOf = fortifyCostReckoner(next, owner);
    while (points.length >= 2) {
      let level = 0;
      for (let tried = ENGINEER_LEVEL_MOST; tried >= 3; tried -= 1) {
        if (costOf(points, tried).days <= ENGINEER_DAYS_MOST) {
          level = tried;
          break;
        }
      }
      if (level === 0) {
        // (Too long to build in time at any level: shorter, about the same middle.)
        if (points.length <= 2 || costOf(points, 3).km <= ENGINEER_KM_LEAST) break;
        points = points.slice(1, -1);
        continue;
      }
      const done = applyFortifyOp(next, { op: "fortify", points, level, before: clean(entry?.before) }, { player: owner, date, chart });
      if (!done.error) {
        next = done.world;
        built.push({ owner, before: clean(entry?.before), level, km: Math.round(costOf(points, level).km), days: done.days });
      }
      break;
    }
  }
  return { world: next, built };
};
