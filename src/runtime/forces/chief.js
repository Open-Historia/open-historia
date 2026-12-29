/*! Open Historia — joint orders for the player's chief of staff. AGPL-3.0-or-later (see LICENSE). */
import { armsOf } from "../unitTypeSets.js";
import { borderRelations } from "./activeFighting.js";
import { READY_LEAST, inRange } from "./airWar.js";
import { armsReader, weaponOn } from "./arms.js";
import { acrossLink } from "./atlas.js";
import { borderSections, draftBorder, issueBorder } from "./borderPlan.js";
import { isWarship } from "./fleets.js";
import { kmBetween, wayKm } from "./globe.js";
import { fleetCourse, harboursHeldBy, keepsInRange, offshoreOf, portOf, withinReach } from "./naval.js";
import { applyForcesOp } from "./ops.js";
import { nameKey } from "./parties.js";
import { marches, normalizeForces } from "./state.js";

const live = order => order?.state === "standing" || order?.state === "under-way";
const here = unit => [unit.lng, unit.lat];
const ids = units => units.map(unit => unit.id);
const distance = (atlas, a, b) => kmBetween(...a, ...b, atlas.measure);

// Read only the player's own units. A transport awaiting embarkation reserves
// its passengers before their state actually changes to at-sea.
export const commandDesk = ({ world, game, ground, era = 2, navies = false, aircraft = false }) => {
  const player = game.country;
  const forces = normalizeForces(world.forces);
  const own = row => nameKey(row.owner) === nameKey(player);
  const fleets = forces.fleets.filter(own);
  const reserved = new Set([
    ...fleets.flatMap(ship => [...(ship.cargo ?? []), ...(live(ship.order) ? ship.order.carry ?? [] : [])]),
    ...forces.drops.filter(own).flatMap(drop => drop.units),
    ...forces.parts.filter(own).flatMap(part => part.units),
  ]);
  const active = new Set(ids(forces.orders.filter(live)));
  const land = forces.formations.filter(unit => own(unit) && !active.has(unit.order) && !reserved.has(unit.id)
    && marches(unit) && unit.state === "ready");
  const sea = navies ? fleets.filter(ship => !live(ship.order) && !ship.cargo?.length && !ship.refit
    && ship.state !== "fighting" && ship.state !== "refitting") : [];
  const air = aircraft ? forces.wings.filter(wing => own(wing) && !live(wing.mission) && !wing.rebase && !wing.board) : [];
  const relations = borderRelations(world, ground);
  const borders = borderSections({ ground, player, era, relations });
  // Island opponents are legitimate naval targets even without a land front.
  const abroad = new Map();
  if (navies) {
    for (const name of (world.wars ?? []).flatMap(war => [...(war.sideA ?? []), ...(war.sideB ?? [])])) {
      if (relations.hostile(player, name)) abroad.set(nameKey(name), name);
    }
    for (const border of borders) abroad.delete(nameKey(border.country));
  }
  const areas = [...borders, ...[...abroad.values()].map(country => ({ country, enemy: true }))];
  const unitTypes = armsOf(world, { era, date: game.gameDate }).unitTypes;
  return { player, world, game, ground, relations, areas, land, sea, air, fleets, era, unitTypes,
    arms: armsReader(unitTypes), armies: forces.armies.filter(own), sailing: forces.formations.filter(t => own(t) && t.state === "at-sea") };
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
  const coasts = hostile && ["blockade", "attack"].includes(task)
    ? harboursHeldBy(run, area.country).map(harbour => offshoreOf(run.atlas, harbour)) : [];
  for (const ship of sea) {
    const start = here(ship);
    const fig = arms.ship(ship);
    const reaches = to => withinReach(run, start, to) && (!(fig.range > 0) || keepsInRange(run, { ...ship, fig }, course(start, to)));
    const home = ["port", "auto", "patrol"].includes(task) ? portOf(run, ship) : null;
    if (task === "port") {
      if (home && ship.state !== "in-port" && reaches(home)) add("sea", ship.id, { kind: "port" }, home);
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
    const at = coasts.sort((a, b) => distance(run.atlas, start, a) - distance(run.atlas, start, b)).slice(0, 5).find(reaches);
    if (!at) continue;
    if (task === "attack" && weaponOn(fig, "ships")) add("sea", ship.id, { kind: "attack", to: at }, at);
    if (task === "blockade" && fig.blockade > 0 && relations.enemiesOf(player).includes(nameKey(area.country))) {
      add("sea", ship.id, { kind: "blockade", against: area.country }, at);
    }
  }
};

const airTasks = { patrol: "aircraft", support: "troops", interdict: "troops" };
const addAirOrders = (desk, area, task, points, add) => {
  const { ground, air, fleets, arms } = desk;
  const decks = new Map(fleets.map(ship => [ship.id, here(ship)]));
  for (const wing of air) {
    const fig = arms.of(wing.unitType) ?? arms.airRole(wing.kind, wing.owner);
    const at = wing.deck ? decks.get(wing.deck) : wing.base;
    if (!at || fig?.base !== "air") continue;
    if (task === "grounded") {
      add("air", wing.id, { kind: "grounded" }, at);
      continue;
    }
    if (wing.ready < READY_LEAST) continue;
    const canFly = kind => kind === "scout" ? fig.seesAircraft || fig.seesShips || fig.seesSubmarines
      : airTasks[kind] && weaponOn(fig, airTasks[kind]);
    const choices = area?.enemy ? ["patrol", "support", "scout"] : ["patrol", "scout"];
    const kind = task === "auto" ? choices.find(canFly) : task;
    if (!kind || !canFly(kind) || (!area?.enemy && ["support", "interdict"].includes(kind))) continue;
    let nearest = !area ? at : null, least = Infinity;
    for (const point of points) {
      const km = distance(ground.atlas, at, point);
      if (km < least) { nearest = point; least = km; }
    }
    if (nearest && inRange(ground, { fig, baseLng: at[0], baseLat: at[1] }, nearest)) {
      add("air", wing.id, { kind, to: nearest }, nearest);
    }
  }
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
    if (!rows.has(key)) rows.set(key, { branch, kind: order.kind, order, ids: [], at });
    rows.get(key).ids.push(id);
  };
  const pick = request.picked ? new Set(request.picked) : null;
  const troops = desk.land.filter(unit => !pick || pick.has(unit.id));
  const units = ids(troops);
  let points = area?.lines?.flat() ?? [];
  if (units.length && (request.land === "dig" || (!area && request.land === "auto"))) {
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
  if (request.sea !== "off" && desk.sea.length) addFleetOrders(desk, area, request.sea, add);
  if (request.air !== "off" && desk.air.length) addAirOrders(desk, area, request.air, points, add);
  return [...rows.values()];
};

// Results are built in memory and committed together. A fleet carrying
// troops is skipped by applyForcesOp, so verify every assignment as well.
export const issueJointOrders = (desk, rows) => {
  const { player, game, world, ground, relations, unitTypes, era } = desk;
  const context = { player, date: game.gameDate, era, unitTypes,
    atWar: name => relations.enemiesOf(player).includes(nameKey(name)) };
  let forces = world.forces;
  for (const row of rows) {
    const { branch, order, ids, plan } = row;
    const op = branch === "land" ? { op: "order", units: ids, kind: "dig" }
      : branch === "sea" ? { op: "fleet", fleets: ids, order } : { op: "wing", wings: ids, mission: order };
    const result = plan ? issueBorder({ plan, ground, world: { ...world, forces }, game })
      : applyForcesOp(forces, op, { ...context, by: branch === "land" ? "general" : "player" });
    if (result.error) throw new Error(result.error);
    forces = result.forces;
    const selected = new Set(ids);
    const units = branch === "sea" ? forces.fleets : branch === "air" ? forces.wings : forces.formations;
    const applied = units.filter(unit => {
      if (!selected.has(unit.id) || nameKey(unit.owner) !== nameKey(player)) return false;
      if (branch === "land") return unit.order === result.order?.id;
      const mission = branch === "sea" ? unit.order : unit.mission;
      return live(mission) && mission.kind === order.kind;
    });
    if (applied.length !== ids.length) throw new Error("stale");
  }
  return forces;
};
