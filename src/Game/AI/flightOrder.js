/*! Open Historia — issuing and verifying personal air orders. AGPL-3.0-or-later. */
import { manualBranches, takingCommand } from "../../runtime/commandTransfer.js";
import { borderRelations } from "../../runtime/forces/activeFighting.js";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { readGround } from "../../runtime/forces/report.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { assignedFlight } from "../../runtime/nuclearFlight.js";
import { coverage } from "../GameUI/theaterData.js";
import { operationalMap } from "../GameUI/theaterAreas.js";
import { airDesk, warOpponents } from "../GameUI/strategicAir.js";

// Recompute with the current campaign and the ordinary region scale.
// A country-wide overview cannot substitute for an individual zone.
export function flightPicture(world, game, setting, service = "air") {
  if ((service === "air" && !setting?.air) || (service === "sea" && !setting?.navies) || !setting?.atlas || !setting.readers || !world.forces) return null;
  const { atlas, readers, cities, access, unitTypes: types } = setting;
  const player = game.country;
  const forces = normalizeForces(world.forces);
  const view = { atlas, landOf: id => readers.controllerOf(id), sovereignOf: id => readers.sovereignOf(id) };
  const ground = readGround({ atlas, cities, forces, controllerOf: view.landOf, sovereignOf: view.sovereignOf,
    capitalOf: readers.capitalOf, groupOf: id => readers.groupAreas?.[id] || "", isGroup: readers.isGroup });
  const relations = borderRelations(world, { ...ground, access, kinOf: readers.groupOwnerOf });
  const enemies = warOpponents(world.wars, player).filter(name => relations.hostile(player, name));
  const chart = operationalMap(view);
  const { zones } = service === "air" ? coverage({ domain: "air", forces, player, types, enemies, measure: atlas.measure, chart,
    battles: world.seaBattles, gameDate: game.gameDate }) : { zones: [] };
  return airDesk({ forces, player, enemies, types, view, zones, chart, ground, navies: setting.navies, air: !!setting.air });
}

export function dispatchFlight(world, game, choice, setting) {
  const { flight, actor, date, target } = choice;
  const op = { op: "wing", wings: [flight.id], mission: { kind: "scout", to: flight.to } };
  const result = applyForcesOp(world.forces, op, { player: actor, date, era: setting.era, unitTypes: setting.unitTypes });
  if (result.error) return null;
  const wings = result.forces.wings.map(wing => wing.id !== flight.id ? wing :
    { ...wing, mission: { ...wing.mission, against: target, once: true, clearance: flight.clearance } });
  const next = { ...world, forces: normalizeForces({ ...result.forces, wings }) };
  if (assignedFlight(next, actor)?.id !== flight.id) return null;
  return { world: next, ...takingCommand(game, manualBranches(op)) };
}

export function clearFlight(world, actor, target = "") {
  const wing = assignedFlight(world, actor);
  if (!wing || (target && wing.mission.against !== target)) return world;
  const wings = world.forces.wings.map(row => row.id === wing.id ? { ...row, mission: null } : row);
  return { ...world, forces: { ...world.forces, wings } };
}
