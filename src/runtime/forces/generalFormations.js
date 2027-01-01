/*! Open Historia — forces: a general's orders laid out in a formation © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A general of the player's (Game/AI/armyGeneral.js) gives orders by the names of things: take these regions,
// attack the enemy in them, hold at this town. Where he gives one to several formations, they are laid out as a
// country nobody plays would deploy them there (deploy.js, formationKinds.js): the formation the place calls for is
// chosen, and his one order becomes its parts, each an op the war room sends as it sends its own (ops.js), marked with
// the formation and the place it was laid out at. His requested formation is used where the scene allows it, otherwise the engine chooses.
//
// There is no run here: the scene is read from the world as it stands (readingOf). Nothing waits either: a part that
// in a staff's formation would step off a day or two later is given at once, as an op is all he gives.
//
// The player's own tools are not touched by this: what he orders in the war room is laid out as he draws it.
//
// Pure, and runs in bare node.

import { askedLayout, deployScene } from "./deploy.js";
import { chooseFormation, layOutFormation } from "./formationKinds.js";
import { holdersOf, nameKey, relationsOf } from "./parties.js";
import { borderLine } from "./staff.js";
import { formationRegion, marches, normalizeForces } from "./state.js";

// A general's order to so many formations or more is laid out in a formation; fewer go as he gave it.
export const GENERAL_FORMATION_LEAST = 3;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// The world read as a run would read it, for a scene (deploy.js): the map, who holds what, who is whose enemy, and
// every formation where it stands.
//   atlas, era, cities, forces, wars   the game's (Game/AI/forcesApply.js forcesSetting)
//   controllerOf, sovereignOf, groupOf, isGroup, kinOf   who holds what by the records
export const readingOf = ({ atlas, era = 2, cities = [], forces = null, wars = [], controllerOf = null, sovereignOf = null, groupOf = null, isGroup = null, kinOf = null } = {}) => {
  const towns = new Map();
  for (const city of list(cities)) {
    const region = atlas.regionAt(Number(city?.lng), Number(city?.lat));
    if (region < 0 || !clean(city?.name)) continue;
    (towns.get(region) ?? towns.set(region, []).get(region)).push(city);
  }
  for (const found of towns.values()) found.sort((one, other) => (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || (Number(other.population) || 0) - (Number(one.population) || 0) || (clean(one.name) < clean(other.name) ? -1 : 1));
  return {
    atlas,
    era,
    holders: holdersOf(atlas, { controllerOf, sovereignOf, groupOf, isGroup }),
    relations: relationsOf({ wars, kinOf }),
    terrain: null,
    townsOf: (region) => (towns.get(region) ?? []).slice(0, 3).map((city) => clean(city.name)),
    troops: normalizeForces(forces).formations.map((formation) => ({
      ...formation,
      key: nameKey(formation.owner),
      region: formationRegion(atlas, formation),
      attack: 1,
      quality: 1,
      stock: Number(formation.stock) || 0,
      tired: Number(formation.tired) || 0,
      out: formation.state === "falling-back",
      gone: false,
    })),
  };
};

// The ops of a layout's parts, the first told as his order and the rest with it.
const opsOfLayout = (layout, { shown, place, trespass }) => {
  const ops = [];
  const all = layout.parts.reduce((sum, part) => sum + part.units.length, 0);
  layout.parts.forEach((part, at) => {
    const marks = { shape: layout.kind, shapeAt: place };
    // (His order is told once, for all its formations: the parts after the first go with it.)
    const told = { ...shown, count: at === 0 ? all : part.units.length, formation: layout.kind, formationAt: place };
    if (part.mode) ops.push({ op: { op: "mode", units: part.units, mode: part.mode }, shown: { ...told, what: "mode only", mode: part.mode }, quiet: true });
    ops.push({ op: { op: "order", ...part.order, units: part.units, ...marks, ...trespass }, shown: told, quiet: at > 0 });
  });
  return ops;
};

// His answer (armyGeneral.js readGeneralAnswer: { say, ops, notes }) with each order of his to several formations laid
// out in the formation the place calls for. `reading` is readingOf the world; `owner` the player's country.
export const layOutGeneralOps = (answer, reading, owner) => {
  if (!answer || !reading) return answer;
  const ops = [];
  const byId = new Map(reading.troops.filter((troop) => nameKey(troop.owner) === nameKey(owner)).map((troop) => [troop.id, troop]));
  for (const entry of list(answer.ops)) {
    const { op, shown } = entry;
    const troops = list(op?.units).map((id) => byId.get(id)).filter((troop) => troop && troop.region >= 0 && marches(troop));
    const laid = op?.op === "order" && troops.length >= GENERAL_FORMATION_LEAST ? layOut(reading, owner, op, troops, entry.wanted) : null;
    if (!laid) {
      ops.push(entry);
      continue;
    }
    ops.push(...opsOfLayout(laid.layout, { shown, place: laid.place, trespass: op.trespass ? { trespass: true } : {} }));
  }
  return { ...answer, ops };
};

// One order of his laid out: { layout, place }, or null where it is one a formation does not lay out (a move, a fall
// back, an attack on a country's troops, a hold with no place) or nothing could be laid out.
const layOut = (reading, owner, op, troops, wanted) => {
  const { atlas } = reading;
  if ((op.kind === "take" || op.kind === "attack") && list(op.regions).length > 0) {
    const regions = op.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined);
    const scene = deployScene(reading, owner, { aim: op.kind === "take" ? "attack" : "strike", regions, troops });
    if (!scene) return null;
    // A formation may split the given order, never silently extend it to a new region.
    // The autonomous staff normally looks beyond the front for follow-on objectives.
    scene.deeper = () => scene.rest;
    scene.behind = () => null;
    return laidIn(reading, scene, wanted);
  }
  if (op.kind === "hold" && op.to && !op.path) {
    const region = atlas.regionAt(op.to[0], op.to[1]);
    if (region < 0) return null;
    // (A place on a border with the enemy is held along that border; else all round.)
    const enemys = (other) => {
      const holder = reading.holders.holder(other);
      return Boolean(holder) && (reading.relations.hostile(owner, holder) || reading.relations.hostile(owner, reading.holders.land(other)));
    };
    const line = nameKey(reading.holders.holder(region)) === nameKey(owner) ? borderLine(reading, region, enemys) : null;
    const scene = line
      ? deployScene(reading, owner, { aim: "defend", entry: { region, path: line.path, km: line.km, threat: 0 }, troops })
      : deployScene(reading, owner, { aim: "defend", place: { region, at: op.to }, troops });
    return scene ? laidIn(reading, scene, wanted) : null;
  }
  return null;
};

const laidIn = (reading, scene, wanted) => {
  const layout = askedLayout(scene, wanted) ?? layOutFormation(scene, chooseFormation(scene).kind);
  if (!layout) return null;
  const region = layout.at ?? scene.named;
  const place = region >= 0 ? reading.townsOf(region)[0] || reading.atlas.regions[region].name : "";
  return { layout, place };
};
