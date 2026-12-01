/*! Open Historia — forces: what a player does with his army, as ops © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Everything the war room changes of a country's forces is one of these ops,
// applied to the world's forces (state.js) for the country that asks. Whose
// the formations are is the asker's and nothing the op says: an op that names
// another country's formation moves nobody.
//
//   order      an order for formations picked out (or for an army): move, take,
//              attack, hold, dig, man or withdraw, with where and what: a place
//              (`to`), a line to form up along (`path`), each formation's own
//              place on it (`slots`), each formation's own arrow to its place
//              in an advance (`arrows`), regions, a target
//   mode       the formations picked out put in a mode (state.js MODES): at
//              ease, stationed, defending, attacking or conquering. One under
//              an order its new mode does not fit leaves that order
//   release    the formations picked out leave whatever order they are under
//   cancel     an order is called off: its formations are under none
//   army       an army made of the formations picked out, with a name and a
//              general; or (with `army`) one that exists renamed
//   disperse   an army broken up: its formations stay, under no army
//   name       a formation named
//   callup     so many formations more called up, from today (as many of them
//              as the country has left to call: `fieldable` in all, less those
//              under arms and those coming), forming up in its own towns, those
//              nearest `near` first where a place is named. New formations: none
//              of those it has is moved. All of one of the scenario's troop types
//              where it names one (`unitType`, its id: troopTypes.js), which the
//              country must be one that may field; else as its army is raised
//   standdown  the formations picked out stood down: they go home and are no more, and their men go back to their
//              people when the turn is applied (state.js `returned`)
//   feint      a diversion drawn to be stolen (`way`, made to look like `troops` formations): moves nobody, and
//              an agent of another country's the player has turned sends it home as his plan (intel.js)
//   unfeint    one of them taken off (`feint`, its id)
//
// Nothing moves for an op: the engine puts orders to the formations when time
// next passes (run.js).
//
// Pure, and runs in bare node.

import { formationKindOf } from "./formationNames.js";
import { nameKey } from "./parties.js";
import { troopTypeOf, troopTypesOf } from "./troopTypes.js";
import { mayFieldUnitType } from "../unitTypes.js";
import { MODES, ORDER_KINDS, ORDER_UNITS_MOST, arrowsOf, formationRecord, modeFitsOrder, modeOf, normalizeForces, orderRecord, pathOf, slotsOf, viaOf, withArmy, withFeint, withOrder, withoutFeint } from "./state.js";

export const FORCES_OPS = Object.freeze(["order", "mode", "release", "cancel", "army", "disperse", "name", "callup", "standdown", "feint", "unfeint"]);
// An order may name every formation a country fields (state.js), so that "all of them" is never cut short.
const UNITS_MOST = ORDER_UNITS_MOST;
const REGIONS_MOST = 200;
const CALLUP_MOST = 2000;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const ids = (value, most) => [...new Set(list(value).map((id) => clean(id, 64)).filter(Boolean))].slice(0, most);
const pointOf = (value) => {
  const lng = Number(Array.isArray(value) ? value[0] : value?.lng);
  const lat = Number(Array.isArray(value) ? value[1] : value?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && lat >= -90 && lat <= 90 && lng >= -540 && lng <= 540 ? [lng, lat] : null;
};

// An op cut to its own fields and sizes, or null where it is none. (What comes over the wire in a shared game is
// read through this before a word of it is used.)
export const cleanForcesOp = (op) => {
  if (!isRecord(op) || !FORCES_OPS.includes(op.op)) return null;
  const units = ids(op.units, UNITS_MOST);
  if (op.op === "order") {
    if (!ORDER_KINDS.includes(op.kind)) return null;
    const army = clean(op.army, 40);
    if (units.length === 0 && !army) return null;
    const to = pointOf(op.to);
    const path = pathOf(op.path);
    // (The way there, where the player drew it: the places on it in turn, before the place it ends at.)
    const via = to ? viaOf(op.via, to) : null;
    // (Each formation's own place in a formation drawn: only for the formations the op names.)
    const slots = slotsOf(op.slots, units);
    // (Each formation's own arrow in an advance drawn, to its own place: only for the formations the op names.)
    const arrows = arrowsOf(op.arrows, units);
    // (The formation it is part of, where a general's order was laid out in one: generalFormations.js.)
    const shape = formationKindOf(op.shape);
    return {
      op: "order",
      kind: op.kind,
      units,
      ...(army ? { army } : {}),
      ...(to ? { to } : {}),
      ...(via ? { via } : {}),
      ...(path ? { path } : {}),
      ...(slots ? { slots } : {}),
      ...(arrows ? { arrows } : {}),
      regions: ids(op.regions, REGIONS_MOST),
      line: clean(op.line, 64),
      target: clean(op.target),
      pace: op.pace === "forced" ? "forced" : "normal",
      trespass: op.trespass === true,
      ...(shape ? { shape, shapeAt: clean(op.shapeAt, 80) } : {}),
    };
  }
  if (op.op === "mode") {
    const army = clean(op.army, 40);
    return MODES.includes(op.mode) && (units.length > 0 || army) ? { op: "mode", mode: op.mode, units, ...(army ? { army } : {}) } : null;
  }
  if (op.op === "release" || op.op === "standdown") return units.length > 0 ? { op: op.op, units } : null;
  if (op.op === "cancel") return clean(op.order, 40) ? { op: "cancel", order: clean(op.order, 40) } : null;
  if (op.op === "army") {
    const army = clean(op.army, 40);
    if (units.length === 0 && !army) return null;
    return { op: "army", units, ...(army ? { army } : {}), name: clean(op.name, 80), general: clean(op.general, 80) };
  }
  if (op.op === "disperse") return clean(op.army, 40) ? { op: "disperse", army: clean(op.army, 40) } : null;
  if (op.op === "name") return clean(op.unit, 40) ? { op: "name", unit: clean(op.unit, 40), name: clean(op.name, 80) } : null;
  if (op.op === "callup") {
    const count = Math.round(Number(op.count));
    const near = pointOf(op.near);
    const unitType = clean(op.unitType, 64);
    return Number.isFinite(count) && count > 0 ? { op: "callup", count: Math.min(count, CALLUP_MOST), ...(near ? { near } : {}), ...(unitType ? { unitType } : {}) } : null;
  }
  if (op.op === "feint") {
    const way = pathOf(op.way);
    const troops = Math.round(Number(op.troops));
    return way ? { op: "feint", way, troops: Number.isFinite(troops) && troops > 0 ? Math.min(troops, UNITS_MOST) : 1 } : null;
  }
  if (op.op === "unfeint") return clean(op.feint, 40) ? { op: "unfeint", feint: clean(op.feint, 40) } : null;
  return null;
};

// How many more formations a country could still call up: all it can field, less those under arms and those coming.
export const reserveLeft = (forces, owner, fieldable) => {
  const key = nameKey(owner);
  const all = normalizeForces(forces);
  const under = all.formations.reduce((count, formation) => count + (nameKey(formation.owner) === key ? 1 : 0), 0);
  const coming = all.callups.reduce((count, callup) => count + (nameKey(callup.owner) === key ? callup.want - callup.raised : 0), 0);
  return Math.max(0, Math.floor((Number(fieldable) || 0) - under - coming));
};

// An op applied for a player: { forces } as it leaves them, or { error } with a reason a person can read.
//   player     the country that asks: the formations are its own or nobody's
//   date       the game's date, for an order's day of issue and a call-up's first day
//   fieldable  how many formations the country can field in all (runtime/forces/muster.js armySizeOf of its weight)
//   by         "general" where one of the country's generals gives the order for it (it is told as his)
//   unitTypes  the scenario's own unit types (world.unitTypes): those a call-up may name
export const applyForcesOp = (forces, op, { player = "", date = "", fieldable = 0, by = "player", unitTypes = [] } = {}) => {
  const sent = cleanForcesOp(op);
  if (!sent) return { error: "Nothing was asked." };
  const owner = clean(player);
  if (!owner) return { error: "Nobody is in command." };
  const all = normalizeForces(forces);
  const key = nameKey(owner);
  const mine = (formation) => nameKey(formation.owner) === key;
  const own = new Set(all.formations.filter(mine).map((formation) => formation.id));
  const picked = list(sent.units).filter((id) => own.has(id));
  // The name its formations carry, as the record spells it (an op is told the country as the game's record has it).
  const spelled = all.formations.find(mine)?.owner ?? owner;

  if (sent.op === "order") {
    const army = sent.army ? all.armies.find((entry) => entry.id === sent.army && nameKey(entry.owner) === key) : null;
    if (picked.length === 0 && !army) return { error: "None of your formations was picked out." };
    if ((sent.kind === "move" || sent.kind === "withdraw") && !sent.to && !sent.path && !sent.slots) return { error: "That order needs a place to go to." };
    if (sent.kind === "take" && sent.regions.length === 0) return { error: "That order needs ground to take." };
    if (sent.kind === "attack" && !sent.to && sent.regions.length === 0 && !sent.target) return { error: "That order needs somebody to attack." };
    if (sent.kind === "man" && !sent.line) return { error: "That order needs a line to man." };
    const [next, order] = withOrder(all, { ...sent, owner: spelled, by: by === "general" ? "general" : "player", units: picked, army: army?.id ?? "" }, { date });
    return order ? { forces: next, order } : { error: "That order could not be given." };
  }

  if (sent.op === "mode") {
    const army = sent.army ? all.armies.find((entry) => entry.id === sent.army && nameKey(entry.owner) === key) : null;
    const chosen = new Set(picked);
    const wanted = (formation) => mine(formation) && (chosen.has(formation.id) || (army && formation.army === army.id));
    if (!all.formations.some(wanted)) return { error: "None of your formations was picked out." };
    const kindOf = new Map(all.orders.map((order) => [order.id, order.kind]));
    // One under an order its new mode does not fit leaves it: troops told to stop conquering stop taking that region.
    const formations = all.formations.map((formation) => (wanted(formation)
      ? formationRecord({ ...formation, mode: sent.mode, order: formation.order && !modeFitsOrder(sent.mode, kindOf.get(formation.order)) ? "" : formation.order })
      : formation));
    const followed = new Set(formations.map((formation) => formation.order).filter(Boolean));
    const orders = all.orders.map((order) => ((order.state === "standing" || order.state === "under-way") && !followed.has(order.id)
      ? { ...order, state: "stopped", reason: "called off", closed: date }
      : order));
    return { forces: normalizeForces({ ...all, formations, orders }), changed: formations.filter((formation, at) => modeOf(formation) !== modeOf(all.formations[at])).length };
  }

  if (sent.op === "release") {
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    const freed = new Set(picked);
    const formations = all.formations.map((formation) => (freed.has(formation.id) && formation.order ? { ...formation, order: "" } : formation));
    const followed = new Set(formations.map((formation) => formation.order).filter(Boolean));
    const orders = all.orders.map((order) => ((order.state === "standing" || order.state === "under-way") && !followed.has(order.id)
      ? { ...order, state: "stopped", reason: "called off", closed: date }
      : order));
    return { forces: normalizeForces({ ...all, formations, orders }) };
  }

  if (sent.op === "cancel") {
    const order = all.orders.find((entry) => entry.id === sent.order && nameKey(entry.owner) === key);
    if (!order || order.state === "done" || order.state === "stopped") return { error: "That order is not standing." };
    const formations = all.formations.map((formation) => (formation.order === order.id ? { ...formation, order: "" } : formation));
    const orders = all.orders.map((entry) => (entry.id === order.id ? orderRecord({ ...entry, state: "stopped", reason: "called off", closed: date }) : entry));
    return { forces: normalizeForces({ ...all, formations, orders }) };
  }

  if (sent.op === "army") {
    if (sent.army) {
      const army = all.armies.find((entry) => entry.id === sent.army && nameKey(entry.owner) === key);
      if (!army) return { error: "That army is not yours." };
      // (Renamed; and with formations picked out, they join it.)
      const joining = new Set(picked);
      const formations = all.formations.map((formation) => (joining.has(formation.id) ? { ...formation, army: army.id } : formation));
      const armies = all.armies.map((entry) => (entry.id === army.id ? { ...entry, name: sent.name || entry.name, general: sent.general || entry.general } : entry));
      return { forces: normalizeForces({ ...all, formations, armies }) };
    }
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    const [next, army] = withArmy(all, { owner: spelled, name: sent.name, general: sent.general, units: picked });
    return army ? { forces: normalizeForces(next), army } : { error: "That army could not be made." };
  }

  if (sent.op === "disperse") {
    const army = all.armies.find((entry) => entry.id === sent.army && nameKey(entry.owner) === key);
    if (!army) return { error: "That army is not yours." };
    const formations = all.formations.map((formation) => (formation.army === army.id ? { ...formation, army: "" } : formation));
    return { forces: normalizeForces({ ...all, formations, armies: all.armies.filter((entry) => entry.id !== army.id) }) };
  }

  if (sent.op === "name") {
    if (!own.has(sent.unit)) return { error: "That formation is not yours." };
    return { forces: normalizeForces({ ...all, formations: all.formations.map((formation) => (formation.id === sent.unit ? { ...formation, name: sent.name } : formation)) }) };
  }

  if (sent.op === "callup") {
    // (Of one of the scenario's troop types, where it names one: one its country may field.)
    const type = sent.unitType ? troopTypeOf(troopTypesOf(unitTypes), sent.unitType) : null;
    if (sent.unitType && !type) return { error: "There is no such unit type." };
    if (type && !mayFieldUnitType(type, owner)) return { error: "Your country may not field that unit type." };
    const more = Math.min(sent.count, reserveLeft(all, owner, fieldable));
    if (!(more > 0)) return { error: "Your country has nobody left to call up." };
    const typeId = type?.id ?? "";
    const known = all.callups.find((callup) => nameKey(callup.owner) === key && (callup.unitType ?? "") === typeId);
    // (A town named is where those still to come form up nearest, as the story's call-up names one: run.js callUp.)
    const near = sent.near ? { near: sent.near } : {};
    const callups = known
      ? all.callups.map((callup) => (callup === known ? { ...callup, want: callup.want + more, ...near } : callup))
      : [...all.callups, { owner: spelled, since: clean(date, 40), want: more, raised: 0, ...near, ...(typeId ? { unitType: typeId } : {}) }];
    return { forces: normalizeForces({ ...all, callups }), called: more };
  }

  if (sent.op === "standdown") {
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    const gone = new Set(picked);
    const formations = all.formations.filter((formation) => !gone.has(formation.id));
    // (What they were, kept for the turn to send their men home: state.js `returned`.)
    const home = all.formations.filter((formation) => gone.has(formation.id)).reduce((sum, formation) => sum + formation.strength, 0);
    const returned = home > 0 ? [...all.returned, { owner: spelled, strength: home }] : all.returned;
    const followed = new Set(formations.map((formation) => formation.order).filter(Boolean));
    const orders = all.orders.map((order) => ((order.state === "standing" || order.state === "under-way") && !followed.has(order.id)
      ? { ...order, state: "stopped", reason: "its formations were stood down", closed: date }
      : order));
    return { forces: normalizeForces({ ...all, formations, orders, returned }) };
  }

  if (sent.op === "feint") {
    const [next, feint] = withFeint(all, { owner: spelled, way: sent.way, troops: sent.troops, at: date });
    return feint ? { forces: next, feint } : { error: "No more diversions can be drawn until time passes." };
  }

  if (sent.op === "unfeint") {
    const next = withoutFeint(all, owner, sent.feint);
    return next === all ? { error: "That diversion is not yours." } : { forces: next };
  }

  return { error: "Nothing was asked." };
};
