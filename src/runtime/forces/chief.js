/*! Open Historia — joint orders for the player's chief of staff. AGPL-3.0-or-later (see LICENSE). */
import { armsOf } from "../unitTypeSets.js";
import { borderRelations } from "./activeFighting.js";
import { READY_LEAST, cutsSupply, inRange } from "./airWar.js";
import { armsReader, weaponOn } from "./arms.js";
import { acrossLink } from "./atlas.js";
import { borderSections, draftBorder, issueBorder } from "./borderPlan.js";
import { isWarship } from "./fleets.js";
import { kmBetween, pointBetween, wayKm } from "./globe.js";
import { fleetCourse, harboursHeldBy, keepsInRange, offshoreOf, portOf, withinReach } from "./naval.js";
import { OFFSHORE_KM } from "./sealanes.js";
import { applyForcesOp } from "./ops.js";
import { nameKey } from "./parties.js";
import { marches, normalizeForces } from "./state.js";

const live = order => order?.state === "standing" || order?.state === "under-way";
const here = unit => [unit.lng, unit.lat];
const ids = units => units.map(unit => unit.id);
const distance = (atlas, a, b) => kmBetween(...a, ...b, atlas.measure);

// Read only the player's own units. A transport awaiting embarkation reserves
// its passengers before their state actually changes to at-sea.
export const commandDesk = ({ world, game, ground, era = 2, navies = false, aircraft = false, replace = false }) => {
  const player = game.country;
  const replacing = replace === true;
  const forces = normalizeForces(world.forces);
  const own = row => nameKey(row.owner) === nameKey(player);
  const fleets = forces.fleets.filter(own);
  const reserved = new Set([
    ...fleets.flatMap(ship => [...(ship.cargo ?? []), ...(live(ship.order) ? ship.order.carry ?? [] : [])]),
    ...forces.drops.filter(own).flatMap(drop => drop.units),
    ...forces.parts.filter(own).flatMap(part => part.units),
  ]);
  // Reassignment is opt-in. Do not interrupt a withdrawal, a project,
  // transport, an embarked force or the escorts and aircraft covering it.
  const active = new Map(forces.orders.filter(live).map(order => [order.id, order]));
  const land = forces.formations.filter(unit => {
    if (!own(unit) || reserved.has(unit.id) || !marches(unit)) return false;
    const order = active.get(unit.order);
    if (!replacing) return unit.state === "ready" && !order;
    return ["ready", "moving"].includes(unit.state) && !unit.pocket && !order?.operation && order?.kind !== "withdraw";
  });
  const sea = navies ? fleets.filter(ship => {
    if (ship.cargo?.length || ship.refit || ["fighting", "refitting"].includes(ship.state)) return false;
    if (!live(ship.order)) return true;
    return replacing && !ship.order.landing && !ship.order.carry?.length && !["transport", "escort"].includes(ship.order.kind);
  }) : [];
  const unitTypes = armsOf(world, { era, date: game.gameDate }).unitTypes;
  const arms = armsReader(unitTypes);
  const drops = forces.drops.some(own);
  const air = aircraft ? forces.wings.filter(wing => {
    if (!own(wing) || wing.rebase || wing.board || (live(wing.mission) && (!replacing || wing.mission.landing))) return false;
    if (drops && (arms.of(wing.unitType) ?? arms.airRole(wing.kind, player))?.lift > 0) return false;
    return true;
  }) : [];
  const relations = borderRelations(world, ground);
  const borders = borderSections({ ground, player, era, relations });
  // Island opponents are legitimate naval targets even without a land front.
  const abroad = new Map();
  if (navies || aircraft) {
    for (const name of (world.wars ?? []).flatMap(war => [...(war.sideA ?? []), ...(war.sideB ?? [])])) {
      if (relations.hostile(player, name)) abroad.set(nameKey(name), name);
    }
    for (const border of borders) abroad.delete(nameKey(border.country));
  }
  const areas = [...borders, ...[...abroad.values()].map(country => ({ country, enemy: true }))];
  return { player, world, game, ground, relations, areas, land, sea, air, fleets, era, unitTypes,
    arms, active, replace: replacing, navies, armies: forces.armies.filter(own), sailing: forces.formations.filter(t => own(t) && t.state === "at-sea") };
};

// Only cross a shared edge into territory the rules already consider hostile.
// The normal border planner still checks the entire route, including bends.
const advanceFor = (desk, section, input, anchor) => {
  const { atlas, holders } = desk.ground;
  const near = [...section.lines.flat()].sort((a, b) => distance(atlas, anchor, a) - distance(atlas, anchor, b));
  const tried = new Set();
  for (const from of near) {
    const home = atlas.regionAt(...from);
    for (const idx of atlas.regions[home].links) {
      const link = atlas.links[idx];
      if (link.kind !== "land") continue;
      const beyond = acrossLink(link, home);
      if (nameKey(holders.holder(beyond)) !== nameKey(section.country) || tried.has(beyond)) continue;
      tried.add(beyond);
      const at = atlas.regions[beyond].at;
      const plan = draftBorder({ ...input, arrow: [from, at] });
      if (plan.ok) return { plan, at };
      if (tried.size >= 6) return null;
    }
  }
  return null;
};

// A harbour can lie on the water side of a polygon boundary. Shelling
// uses a point inside the actual enemy region, never the offshore station.
const shoreTarget = (atlas, harbour) => {
  const centre = atlas.regions[harbour.region].at;
  for (const share of [0, .02, .1, .5, 1]) {
    const at = pointBetween(harbour.lng, harbour.lat, ...centre, share, atlas.measure);
    if (atlas.regionAt(...at) === harbour.region) return at;
  }
  return null;
};

const addFleetOrders = (desk, area, task, add) => {
  const { player, ground, fleets, sea, arms, relations, sailing } = desk;
  const run = { atlas: ground.atlas, holders: ground.holders, relations };
  const course = (a, b) => fleetCourse(run.atlas, a, b);
  run.courseKm = (a, b) => {
    const way = course(a, b);
    return way ? wayKm(way, run.atlas.measure) : null;
  };
  const escorts = [...sailing, ...fleets.filter(f => f.cargo?.length || (live(f.order) && f.order.kind === "transport"))];
  const hostile = area?.enemy;
  const coasts = hostile && ["blockade", "attack", "hunt", "bombard"].includes(task)
    ? harboursHeldBy(run, area.country).map(harbour => ({
      at: offshoreOf(run.atlas, harbour, task === "blockade" ? OFFSHORE_KM * 3 : OFFSHORE_KM),
      target: task === "bombard" ? shoreTarget(run.atlas, harbour) : null,
    })) : [];
  for (const ship of sea) {
    const start = here(ship);
    if (task === "release") {
      if (desk.replace && live(ship.order)) add("sea", ship.id, null, start);
      continue;
    }
    const fig = arms.ship(ship);
    const reaches = to => withinReach(run, start, to) && (!(fig.range > 0) || keepsInRange(run, { ...ship, fig }, course(start, to)));
    const home = ["port", "auto", "patrol"].includes(task) ? portOf(run, ship) : null;
    if (task === "port") {
      if (home && (ship.state !== "in-port" || live(ship.order)) && reaches(home)) add("sea", ship.id, { kind: "port" }, home);
      continue;
    }
    if (!isWarship(ship) || !fig.armed) continue;
    if (task === "auto" || task === "escort") {
      const cover = escorts.filter(other => reaches(here(other)));
      if (cover.length) {
        add("sea", ship.id, { kind: "escort", cover: ids(cover) }, here(cover[0]));
        continue;
      }
    }
    if (task === "auto" || task === "patrol") {
      if (home && reaches(home)) add("sea", ship.id, { kind: "patrol", to: home }, home);
      continue;
    }
    if (!hostile || !coasts.length) continue;
    const gun = task === "bombard" && Math.max(weaponOn(fig, "troops")?.reach ?? -1, weaponOn(fig, "bases")?.reach ?? -1);
    const coast = coasts.sort((a, b) => distance(run.atlas, start, a.at) - distance(run.atlas, start, b.at)).slice(0, 5)
      .find(({ at, target }) => (task !== "bombard" || (gun >= 0 && target &&
        distance(run.atlas, at, target) <= Math.max(5, gun))) && reaches(at));
    if (!coast) continue;
    const { at, target } = coast;
    if (["attack", "hunt"].includes(task) && weaponOn(fig, "ships")) {
      add("sea", ship.id, { kind: task, to: at, against: area.country }, at);
    }
    if (task === "bombard") add("sea", ship.id, { kind: "bombard", to: target }, target);
    if (task === "blockade" && fig.blockade > 0 && relations.enemiesOf(player).includes(nameKey(area.country))) {
      add("sea", ship.id, { kind: "blockade", against: area.country }, at);
    }
  }
};

// Aim at a public region across the border, not the friendly station on
// our side of it. Islands have no common border. No enemy units are read.
const enemyPoints = (ground, area) => {
  const { atlas, holders } = ground;
  const key = nameKey(area.country);
  const regions = new Set();
  for (const point of area.lines?.flat() ?? []) {
    const home = atlas.regionAt(...point);
    for (const idx of atlas.regions[home]?.links ?? []) {
      const link = atlas.links[idx];
      if (link.kind !== "land") continue;
      const beyond = acrossLink(link, home);
      if (nameKey(holders.holder(beyond)) === key) regions.add(beyond);
    }
  }
  if (!regions.size) atlas.regions.forEach((_, i) => {
    if (nameKey(holders.holder(i)) === key) regions.add(i);
  });
  return [...regions].map(i => atlas.regions[i].at).filter(at => {
    const region = atlas.regionAt(...at);
    return region >= 0 && nameKey(holders.holder(region)) === key;
  });
};

const airTasks = { patrol: "aircraft", support: "troops", interdict: "troops", ships: "ships", hunt: "submarines" };
const addAirOrders = (desk, area, task, points, add) => {
  const { ground, air, fleets, arms } = desk;
  const decks = new Map(fleets.map(ship => [ship.id, here(ship)]));
  const maritime = task === "ships" || task === "hunt";
  if (maritime && !desk.navies) return;
  const coast = maritime && area?.enemy ? harboursHeldBy(ground, area.country).map(h => offshoreOf(ground.atlas, h)) : [];
  let inland;
  for (const wing of air) {
    const at = wing.deck ? decks.get(wing.deck) : wing.base;
    if (!at) continue;
    if (task === "release") {
      if (desk.replace && live(wing.mission)) add("air", wing.id, null, at);
      continue;
    }
    if (task === "grounded") {
      if (!live(wing.mission) || wing.mission.kind !== "grounded") add("air", wing.id, { kind: "grounded" }, at);
      continue;
    }
    const fig = arms.of(wing.unitType) ?? arms.airRole(wing.kind, wing.owner);
    if (fig?.base !== "air" || wing.ready < READY_LEAST) continue;
    const canFly = kind => {
      if (kind === "scout") return fig.seesAircraft || fig.seesShips || fig.seesSubmarines;
      if (kind === "strike" || kind === "supply") return cutsSupply(fig);
      return Object.hasOwn(airTasks, kind) && weaponOn(fig, airTasks[kind]);
    };
    const choices = area?.enemy ? ["patrol", "support", "scout"] : ["patrol", "scout"];
    const kind = task === "auto" ? choices.find(canFly) : task;
    const offensive = kind !== "patrol" && kind !== "scout";
    if (!kind || !canFly(kind) || (offensive && !area?.enemy)) continue;
    const targets = maritime ? coast : offensive || (area?.enemy && !points.length)
      ? (inland ??= enemyPoints(ground, area)) : points;
    let nearest = !area ? at : null, least = Infinity;
    for (const point of targets) {
      const km = distance(ground.atlas, at, point);
      if (km < least) { nearest = point; least = km; }
    }
    if (nearest && inRange(ground, { fig, baseLng: at[0], baseLat: at[1] }, nearest)) {
      add("air", wing.id, { kind, to: nearest }, nearest);
    }
  }
};

const selected = (list, filter) => {
  if (filter === undefined || filter === null) return list;
  const allowed = new Set(Array.isArray(filter) ? filter : []);
  return list.filter(unit => allowed.has(unit.id));
};

// Fingerprint just this unit's part of a prior plan. Repeating every
// other formation's route in each record would make this quadratic.
const previousTask = (desk, branch, unit) => {
  if (branch !== "land") {
    const task = branch === "sea" ? unit.order : unit.mission;
    return live(task) ? task : null;
  }
  const task = desk.active.get(unit.order);
  if (!task) return null;
  const { id, kind, by, issued, state, target, shapeAt } = task;
  return { id, kind, by, issued, state, target, shapeAt, to: task.slots?.[unit.id] ?? task.to, arrow: task.arrows?.[unit.id] };
};

// Group identical missions, so the review and the eventual write name the
// same units. The automatic preset is defensive even on an enemy border.
export const jointOrders = (desk, request) => {
  const { player, ground, world } = desk;
  const area = desk.areas.find(row => row.country === request.area);
  if (request.area && !area) return [];
  const rows = new Map();
  const add = (branch, id, order, at) => {
    const key = JSON.stringify([branch, order]);
    if (!rows.has(key)) rows.set(key, { branch, kind: order?.kind ?? "release", order, ids: [], at });
    rows.get(key).ids.push(id);
  };
  const troops = selected(desk.land, request.picked);
  const ships = selected(desk.sea, request.ships);
  const wings = selected(desk.air, request.wings);
  const units = ids(troops);
  let points = area?.lines?.flat() ?? [];
  if (request.land === "release" && desk.replace) {
    const assigned = troops.filter(unit => desk.active.has(unit.order));
    if (assigned.length) rows.set("land", { branch: "land", kind: "release", order: null, ids: ids(assigned), at: here(assigned[0]) });
  } else if (units.length && request.land === "stay") {
    rows.set("land", { branch: "land", kind: "stay", ids: units, at: here(troops[0]) });
  } else if (units.length && (request.land === "dig" || (!area && request.land === "auto"))) {
    rows.set("land", { branch: "land", kind: "dig", ids: units, at: here(troops[0]) });
  } else if (units.length && points.length && ["auto", "hold", "advance"].includes(request.land)) {
    const input = { section: area, player, ground, world, picked: units, allowPartial: true };
    const plan = draftBorder(input);
    if (plan.ok) {
      const at = plan.stations[plan.units[0]];
      const advance = request.land === "advance";
      const move = advance ? area.enemy && advanceFor(desk, area, input, at) : { plan, at };
      if (move) {
        rows.set("land", { branch: "land", kind: advance ? "advance" : "hold",
          ids: move.plan.units, at: move.at, plan: move.plan });
        points = Object.values(move.plan.stations);
      }
    }
  }
  if (request.sea && request.sea !== "off" && ships.length) addFleetOrders({ ...desk, sea: ships }, area, request.sea, add);
  if (request.air && request.air !== "off" && wings.length) addAirOrders({ ...desk, air: wings }, area, request.air, points, add);
  if (desk.replace) {
    const byId = list => new Map(list.map(unit => [unit.id, unit]));
    const units = { land: byId(troops), sea: byId(ships), air: byId(wings) };
    for (const row of rows.values()) {
      row.previous = row.ids.map(id => [id, previousTask(desk, row.branch, units[row.branch].get(id))]);
    }
  }
  return [...rows.values()];
};

// Results are built in memory and committed together. A fleet carrying
// troops is skipped by applyForcesOp, so verify every assignment as well.
export const issueJointOrders = (desk, rows) => {
  const { player, game, world, ground, relations, unitTypes, era } = desk;
  const context = { player, date: game.gameDate, era, unitTypes,
    atWar: name => relations.enemiesOf(player).includes(nameKey(name)) };
  let forces = world.forces;
  const available = new Map(["land", "sea", "air"].map(branch =>
    [branch, new Map(desk[branch].map(unit => [unit.id, unit]))]));
  for (const row of rows) {
    const { branch, order, ids, plan, kind } = row;
    const free = available.get(branch);
    const release = kind === "release";
    if (!free || !ids.length || (release && (!desk.replace || order !== null || plan))) throw new Error("stale");
    for (const [position, id] of ids.entries()) {
      // A unit must still be assignable and belong to just one order in
      // the entire batch, even when the requests refer to different fronts.
      if (!free.has(id)) throw new Error("stale");
      if (desk.replace) {
        const previous = previousTask(desk, branch, free.get(id));
        if ((release && !previous) || JSON.stringify(row.previous?.[position]) !== JSON.stringify([id, previous])) throw new Error("stale");
      }
      free.delete(id);
    }
    const op = branch === "land"
      ? release ? { op: "release", units: ids, defend: true } : { op: "order", units: ids, kind: kind === "stay" ? "hold" : "dig" }
      : branch === "sea" ? { op: "fleet", fleets: ids, order } : { op: "wing", wings: ids, mission: order };
    const result = plan ? issueBorder({ plan, ground, world: { ...world, forces }, game })
      : applyForcesOp(forces, op, { ...context, by: branch === "land" ? "general" : "player" });
    if (result.error) throw new Error(result.error);
    forces = result.forces;
    const selected = new Set(ids);
    const units = branch === "sea" ? forces.fleets : branch === "air" ? forces.wings : forces.formations;
    const applied = units.filter(unit => {
      if (!selected.has(unit.id) || nameKey(unit.owner) !== nameKey(player)) return false;
      if (branch === "land") return release ? !unit.order : unit.order === result.order?.id;
      const mission = branch === "sea" ? unit.order : unit.mission;
      return release ? !mission : live(mission) && mission.kind === order.kind;
    });
    if (applied.length !== ids.length) throw new Error("stale");
  }
  return forces;
};
