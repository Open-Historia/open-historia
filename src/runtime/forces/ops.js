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
//   rally      send the army's idle divisions to an approved standing order
//   reinforce  choose the one army that receives new formations, or stop sending them to it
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
//   fleet      an order for fleets picked out (`fleets`), or their order called off (`order` null): patrol a place at
//              sea, blockade a country the player is at war with, attack the enemy's fleets (about a place, or
//              anywhere), escort what it names (its transports, its troops at sea), or put into port (fleets.js)
//   landing    the formations picked out landed in a region across the sea (`region`): the player's free transports
//              nearest them carry as many as they lift, the rest go by whatever shipping there is, all under an order
//              to take the region; the fleets picked out (`fleets`) escort them. Where they go aboard is the engine's
//              to find when time next passes (naval.js)
//              JOINT: with `at` (the place clicked), the fleets in `bombard` shell it from the water off it, and the
//              wings in `cover` hold the sky over it, all from the same order (fires.js, airWar.js)
//   airborne   the formations picked out flown to a region (`region`, at `at`) by the player's wings that carry troops,
//              landing there and taking it, the wings in `cover` holding the sky over it (air.js airlift): flown as
//              time next passes
//   build      so many ships of a kind laid down in the player's yards, nearest `near` where a place is named,
//              launched when their type's days are done. `kind` is the sea type to build, by its id or its name
//              (runtime/unitTypes.js), or a role
//   wing       a mission for wings picked out (`wings`), or their mission called off (`mission` null): hold the sky
//              over a place, support the army there, strike, interdict, strike shipping, hunt submarines, scout, or
//              stand down (wings.js). Flown when time next passes, if the place is within the wing's range
//   rebase     wings picked out moved to the player's airfield nearest a place (`to`), or aboard a carrier of the
//              player's (`deck`), as time next passes (airWar.js rebaseWing)
//   buildwing  so many aircraft of an air type (`kind`, its id or its name) laid down, ready when their type's days
//              are done
//
// Nothing moves for an op: the engine puts orders to the formations when time
// next passes (run.js).
//
// Pure, and runs in bare node.

import { FLEETS_MOST, HANGARS_MOST, YARDS_MOST } from "./constants.js";
import { rallyIdle, receiveDrafts, recoverFront, samePosting } from "./reinforcement.js";
import { inheritOrders } from "./armyCommand.js";
import { armsReader, roleOf } from "./arms.js";
import { landService } from "./service.js";
import { FLEET_ORDERS, fleetOrderOf, isWarship, liftOf } from "./fleets.js";
import { WINGS_MOST, WING_MISSIONS, wingMissionOf } from "./wings.js";
import { formationKindOf } from "./formationNames.js";
import { nameKey } from "./parties.js";
import { troopTypeOf, troopTypesOf } from "./troopTypes.js";
import { findUnitType, mayFieldUnitType } from "../unitTypes.js";
import { MODES, ORDER_KINDS, ORDER_UNITS_MOST, arrowsOf, formationRecord, isBorderAdvance, marches, modeFitsOrder, modeOf, normalizeForces, orderRecord, pathOf, sendsAway, slotsOf, viaOf, withArmy, withFeint, withOrder, withoutFeint } from "./state.js";
import { ORDER_REASON_TEXTS, ORDER_REFUSAL_TEXTS } from "./orderWords.js";

export const FORCES_OPS = Object.freeze(["order", "mode", "release", "cancel", "army", "reinforce", "rally", "disperse", "name", "callup", "standdown", "feint", "unfeint", "fleet", "landing", "build", "wing", "rebase", "buildwing", "airborne"]);
// What a player may tell a fleet himself (a transport is sent by a landing).
const FLEET_OPS_ORDERS = Object.freeze(FLEET_ORDERS.filter((kind) => kind !== "transport"));
const BUILD_MOST = 24;
// An order may name every formation a country fields (state.js), so that "all of them" is never cut short.
const UNITS_MOST = ORDER_UNITS_MOST;
const REGIONS_MOST = 200;
const CALLUP_MOST = 2000;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const square = (value) => value * value;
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
  if (op.op === "release" || op.op === "standdown") return units.length > 0
    ? { op: op.op, units, ...(op.op === "release" && op.defend === true ? { defend: true } : {}) } : null;
  if (op.op === "cancel") return clean(op.order, 40) ? { op: "cancel", order: clean(op.order, 40) } : null;
  if (op.op === "army") {
    const army = clean(op.army, 40);
    if (units.length === 0 && !army) return null;
    return { op: "army", units, ...(army ? { army } : {}), name: clean(op.name, 80), general: clean(op.general, 80) };
  }
  if (op.op === "rally") {
    const army = clean(op.army, 40), order = clean(op.order, 40);
    return army && order && units.length ? { op: "rally", army, order, units } : null;
  }
  if (op.op === "reinforce") {
    const army = clean(op.army, 40);
    return army && typeof op.enabled === "boolean" ? { op: "reinforce", army, enabled: op.enabled } : null;
  }
  if (op.op === "disperse") return clean(op.army, 40) ? { op: "disperse", army: clean(op.army, 40) } : null;
  if (op.op === "name") return clean(op.unit, 40) ? { op: "name", unit: clean(op.unit, 40), name: clean(op.name, 80) } : null;
  if (op.op === "callup") {
    const count = Math.round(Number(op.count));
    const near = pointOf(op.near);
    const unitType = clean(op.unitType, 64);
    if (op.destination != null && (typeof op.destination !== "string" || op.destination.length > 40)) return null;
    const destination = clean(op.destination, 40);
    return Number.isFinite(count) && count > 0 ? { op: "callup", count: Math.min(count, CALLUP_MOST), ...(destination && { destination }), ...(near ? { near } : {}), ...(unitType ? { unitType } : {}) } : null;
  }
  if (op.op === "feint") {
    const way = pathOf(op.way);
    const troops = Math.round(Number(op.troops));
    return way ? { op: "feint", way, troops: Number.isFinite(troops) && troops > 0 ? Math.min(troops, UNITS_MOST) : 1 } : null;
  }
  if (op.op === "unfeint") return clean(op.feint, 40) ? { op: "unfeint", feint: clean(op.feint, 40) } : null;
  const fleets = ids(op.fleets, UNITS_MOST);
  if (op.op === "fleet") {
    if (fleets.length === 0) return null;
    if (op.order === null) return { op: "fleet", fleets, order: null };
    const order = isRecord(op.order) && FLEET_OPS_ORDERS.includes(op.order.kind) ? fleetOrderOf({ ...op.order, by: "player", state: "standing" }) : null;
    return order ? { op: "fleet", fleets, order: { kind: order.kind, ...(order.to ? { to: order.to } : {}), ...(order.against ? { against: order.against } : {}), ...(order.cover ? { cover: order.cover } : {}), ...(order.sea ? { sea: order.sea } : {}) } } : null;
  }
  const wings = ids(op.wings, UNITS_MOST);
  if (op.op === "wing") {
    if (wings.length === 0) return null;
    if (op.mission === null) return { op: "wing", wings, mission: null };
    const mission = isRecord(op.mission) && WING_MISSIONS.includes(op.mission.kind) ? wingMissionOf({ ...op.mission, by: "player", state: "standing" }) : null;
    return mission ? { op: "wing", wings, mission: { kind: mission.kind, ...(mission.to ? { to: mission.to } : {}) } } : null;
  }
  if (op.op === "rebase") {
    const to = pointOf(op.to);
    const deck = clean(op.deck, 40);
    return wings.length > 0 && (to || deck) ? { op: "rebase", wings, ...(deck ? { deck } : { to }) } : null;
  }
  if (op.op === "buildwing") {
    const count = Math.round(Number(op.count));
    const kind = clean(op.kind, 64);
    return kind && Number.isFinite(count) && count > 0 ? { op: "buildwing", kind, count: Math.min(count, BUILD_MOST) } : null;
  }
  if (op.op === "landing" || op.op === "airborne") {
    const region = clean(op.region, 80);
    const at = pointOf(op.at);
    const bombard = ids(op.bombard, UNITS_MOST);
    const cover = ids(op.cover, UNITS_MOST);
    if (units.length === 0 || !region || (op.op === "airborne" && !at)) return null;
    return { op: op.op, units, region, ...(fleets.length > 0 ? { fleets } : {}), ...(at ? { at } : {}), ...(at && bombard.length > 0 ? { bombard } : {}), ...(at && cover.length > 0 ? { cover } : {}) };
  }
  if (op.op === "build") {
    const count = Math.round(Number(op.count));
    const near = pointOf(op.near);
    const kind = clean(op.kind, 64);
    return kind && Number.isFinite(count) && count > 0 ? { op: "build", kind, count: Math.min(count, BUILD_MOST), ...(near ? { near } : {}) } : null;
  }
  return null;
};

// The rest of a joint order: its own warships picked out to shell the place (`bombard`), its own wings picked out to hold
// the sky over it (`cover`), each told the landing it serves: they act from the day before it (naval.js landingDue).
const joined = (forces, sent) => {
  if (!sent.at || (!sent.bombard && !sent.cover)) return forces;
  const key = nameKey(forces.formations.find((formation) => sent.units.includes(formation.id))?.owner ?? "");
  const shelling = new Set(list(sent.bombard));
  const covering = new Set(list(sent.cover));
  const fleets = forces.fleets.map((fleet) => (shelling.has(fleet.id) && nameKey(fleet.owner) === key && isWarship(fleet) && !(fleet.cargo?.length > 0) ? { ...fleet, order: fleetOrderOf({ kind: "bombard", to: sent.at, ...(sent.op === "landing" ? { landing: sent.region } : {}), by: "player", state: "standing" }) } : fleet));
  const wings = forces.wings.map((wing) => (covering.has(wing.id) && nameKey(wing.owner) === key ? { ...wing, mission: wingMissionOf({ kind: "patrol", to: sent.at, landing: sent.region, by: "player", state: "standing" }) } : wing));
  return normalizeForces({ ...forces, fleets, wings });
};

// Whether a country is at war with another, by the world's wars: what a fleet's blockade asks (applyForcesOp `atWar`).
export const atWarWith = (wars, player) => (name, fighting = false) => list(wars).some((war) => {
  if (clean(war?.status) === "ended" || (fighting && war?.status !== "active")) return false;
  const one = list(war?.sideA).map(nameKey);
  const other = list(war?.sideB).map(nameKey);
  if (fighting && !name) return one.includes(nameKey(player)) || other.includes(nameKey(player));
  return (one.includes(nameKey(player)) && other.includes(nameKey(name))) || (other.includes(nameKey(player)) && one.includes(nameKey(name)));
});

// How many more formations a country could still call up: all it can field, less those under arms and those coming,
// and never more than its people can give, as a run calls up (run.js reserveOf): `men`, all the men its people can give
// under arms (Game/AI/forcesTurn.js menOfPeople; Infinity where nobody counts), less those under arms (by their
// strength) and those its call-ups still to come have claimed, a formation's worth (MEN_PER_FORMATION of `era`) each.
export const reserveLeft = (forces, owner, fieldable, { men = Infinity, era = 2 } = {}) =>
  landService(normalizeForces(forces), owner, { men, era, fieldable: fieldable ?? 0 }).reserve;

// An op applied for a player: { forces } as it leaves them, or { error } with a reason a person can read.
//   player     the country that asks: the formations are its own or nobody's
//   date       the game's date, for an order's day of issue and a call-up's first day
//   fieldable  how many formations the country can field in all (runtime/forces/muster.js armySizeOf of its weight)
//   by         "general" where one of the country's generals gives the order for it (it is told as his)
//   unitTypes  the scenario's own unit types (world.unitTypes): those a call-up may name
//   unitTypes  the scenario's unit types, an old save's carried-over set among them (runtime/unitTypeSets.js armsOf):
//              what a transport lifts and the days a ship takes to build are its type's
//   atWar      (name) => whether the player is at war with that country, for a blockade
//   men        all the men the country's people can give under arms, for a call-up (reserveLeft): Infinity where nobody
//              counts them
export const applyForcesOp = (forces, op, { player = "", date = "", fieldable = 0, by = "player", unitTypes = [], era = 2, atWar = null, men = Infinity, separateBatches = false } = {}) => {
  const sent = cleanForcesOp(op);
  if (!sent) return { error: "Nothing was asked." };
  const owner = clean(player);
  if (!owner) return { error: "Nobody is in command." };
  const all = normalizeForces(forces);
  const arms = armsReader(unitTypes);
  const key = nameKey(owner);
  const mine = (formation) => nameKey(formation.owner) === key;
  const own = new Set(all.formations.filter(mine).map((formation) => formation.id));
  const picked = list(sent.units).filter((id) => own.has(id));
  // The name its formations carry, as the record spells it (an op is told the country as the game's record has it).
  const spelled = all.formations.find(mine)?.owner ?? owner;
  // The player's own fleets among those the op names.
  const ownFleets = new Set(all.fleets.filter((fleet) => nameKey(fleet.owner) === key).map((fleet) => fleet.id));
  const pickedFleets = list(sent.fleets).filter((id) => ownFleets.has(id));

  if (sent.op === "order") {
    const army = sent.army ? all.armies.find((entry) => entry.id === sent.army && nameKey(entry.owner) === key) : null;
    if (picked.length === 0 && !army) return { error: "None of your formations was picked out." };
    if ((sent.kind === "move" || sent.kind === "withdraw") && !sent.to && !sent.path && !sent.slots) return { error: "That order needs a place to go to." };
    if (sent.kind === "take" && sent.regions.length === 0) return { error: "That order needs ground to take." };
    if (sent.kind === "attack" && !sent.to && sent.regions.length === 0 && !sent.target) return { error: "That order needs somebody to attack." };
    if (sent.kind === "man" && !sent.line) return { error: "That order needs a line to man." };
    // (What does not march is left out of an order that sends it anywhere: state.js marches. All of them so, it is refused.)
    const under = all.formations.filter((formation) => mine(formation) && (picked.includes(formation.id) || (army && formation.army === army.id)));
    if (sendsAway(sent) && under.length > 0 && !under.some(marches)) return { error: ORDER_REFUSAL_TEXTS.garrison };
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
      ? formationRecord({ ...formation, awaiting: false, mode: sent.mode, order: formation.order && !modeFitsOrder(sent.mode, kindOf.get(formation.order)) ? "" : formation.order })
      : formation));
    const followed = new Set(formations.map((formation) => formation.order).filter(Boolean));
    const orders = all.orders.map((order) => ((order.state === "standing" || order.state === "under-way") && !followed.has(order.id)
      ? { ...order, state: "stopped", reason: ORDER_REASON_TEXTS.calledOff, closed: date }
      : order));
    return { forces: normalizeForces({ ...all, formations, orders }), changed: formations.filter((formation, at) => modeOf(formation) !== modeOf(all.formations[at])).length };
  }

  if (sent.op === "release") {
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    const freed = new Set(picked);
    const advances = new Set(all.orders.filter(isBorderAdvance).map(order => order.id));
    const formations = all.formations.map(formation => {
      if (!freed.has(formation.id)) return formation;
      const halt = advances.has(formation.order) || (sent.defend && ["conquer", "attack"].includes(formation.mode));
      return formation.order || halt || formation.awaiting ? { ...formation, awaiting: false, order: "", ...(halt ? { mode: "defend" } : {}) } : formation;
    });
    const followed = new Set(formations.map((formation) => formation.order).filter(Boolean));
    const orders = all.orders.map((order) => ((order.state === "standing" || order.state === "under-way") && !followed.has(order.id)
      ? { ...order, state: "stopped", reason: ORDER_REASON_TEXTS.calledOff, closed: date }
      : order));
    return { forces: normalizeForces({ ...all, formations, orders }) };
  }

  if (sent.op === "cancel") {
    const order = all.orders.find((entry) => entry.id === sent.order && nameKey(entry.owner) === key);
    if (!order || order.state === "done" || order.state === "stopped") return { error: "That order is not standing." };
    const formations = all.formations.map(formation => formation.order === order.id
      ? { ...formation, order: "", ...(isBorderAdvance(order) ? { mode: "defend" } : {}) }
      : formation);
    const orders = all.orders.map((entry) => (entry.id === order.id ? orderRecord({ ...entry, state: "stopped", reason: ORDER_REASON_TEXTS.calledOff, closed: date }) : entry));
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
      const next = { ...all, formations, armies };
      inheritOrders(all, next, joining, { date, atWar });
      return { forces: normalizeForces(next) };
    }
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    const [next, army] = withArmy(all, { owner: spelled, name: sent.name, general: sent.general, units: picked }, { date, atWar });
    return army ? { forces: normalizeForces(next), army } : { error: "That army could not be made." };
  }

  if (sent.op === "rally") {
    const army = all.armies.find(entry => entry.id === sent.army && mine(entry));
    const next = army && rallyIdle(all, army, sent, { date, atWar });
    return next ? { forces: normalizeForces(next) } : { error: "The army has changed. Review it again." };
  }

  if (sent.op === "disperse" || sent.op === "reinforce") {
    const army = all.armies.find((entry) => entry.id === sent.army && nameKey(entry.owner) === key);
    if (!army) return { error: "That army is not yours." };
    if (sent.op === "reinforce") {
      const armies = all.armies.map((entry) => {
        if (entry === army) return { ...entry, reinforce: sent.enabled };
        // A delayed "off" for the previous army must not clear the new selection.
        if (sent.enabled && entry.reinforce && mine(entry)) return { ...entry, reinforce: false };
        return entry;
      });
      let next = { ...all, armies };
      if (sent.enabled) {
        const receiver = armies.find(a => a.id === army.id);
        if (atWar) next = recoverFront(next, receiver, atWar);
        next = receiveDrafts(next, receiver, { date, atWar });
      }
      return { forces: normalizeForces(next) };
    }
    const formations = all.formations.map((formation) => (formation.army === army.id ? { ...formation, army: "" } : formation));
    return { forces: normalizeForces({ ...all, formations, armies: all.armies.filter((entry) => entry.id !== army.id) }) };
  }

  if (sent.op === "name") {
    // (A fleet of the player's is named as a formation is.)
    if (ownFleets.has(sent.unit)) return { forces: normalizeForces({ ...all, fleets: all.fleets.map((fleet) => (fleet.id === sent.unit ? { ...fleet, name: sent.name } : fleet)) }) };
    if (!own.has(sent.unit)) return { error: "That formation is not yours." };
    return { forces: normalizeForces({ ...all, formations: all.formations.map((formation) => (formation.id === sent.unit ? { ...formation, name: sent.name } : formation)) }) };
  }

  if (sent.op === "callup") {
    // (Of one of the scenario's troop types, where it names one: one its country may field.)
    const type = sent.unitType ? troopTypeOf(troopTypesOf(unitTypes), sent.unitType) : null;
    if (sent.unitType && !type) return { error: "There is no such unit type." };
    if (type && !mayFieldUnitType(type, owner)) return { error: "Your country may not field that unit type." };
    if (sent.destination && sent.destination !== "reserve" &&
        !all.armies.some(a => a.id === sent.destination && mine(a))) return { error: "That army is not yours." };
    const more = Math.min(sent.count, reserveLeft(all, owner, fieldable, { men, era }));
    if (!(more > 0)) return { error: "Your country has nobody left to call up." };
    const typeId = type?.id ?? "";
    const known = all.callups.find((callup) => nameKey(callup.owner) === key && (callup.unitType ?? "") === typeId &&
      (!separateBatches || callup.since === clean(date, 40)) && samePosting(callup, sent.destination, sent.near));
    // (A town named is where those still to come form up nearest, as the story's call-up names one: run.js callUp.)
    const near = sent.near ? { near: sent.near } : {};
    const callups = known
      ? all.callups.map((callup) => (callup === known ? { ...callup, want: callup.want + more, ...near } : callup))
      : [...all.callups, { owner: spelled, since: clean(date, 40), want: more, raised: 0, ...near, ...(sent.destination && { destination: sent.destination }), ...(typeId ? { unitType: typeId } : {}) }];
    return { forces: normalizeForces({ ...all, callups }), called: more };
  }

  if (sent.op === "fleet") {
    if (pickedFleets.length === 0) return { error: "None of your fleets was picked out." };
    if (sent.order?.kind === "blockade" && typeof atWar === "function" && !atWar(sent.order.against)) return { error: "You are at war with no such country." };
    const chosen = new Set(pickedFleets);
    const order = sent.order ? fleetOrderOf({ ...sent.order, by: by === "general" ? "staff" : "player", issued: date, state: "standing" }) : null;
    if (sent.order && !order) return { error: "That order could not be given." };
    const fleets = all.fleets.map((fleet) => {
      if (!chosen.has(fleet.id)) return fleet;
      // (A transport carrying troops goes on carrying them: it takes no other order till they are ashore.)
      if (fleet.cargo?.length > 0) return fleet;
      return { ...fleet, order };
    });
    return { forces: normalizeForces({ ...all, fleets }) };
  }

  if (sent.op === "landing") {
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    // Its free transports, nearest the middle of those to be carried first, each as many as it lifts.
    const troops = all.formations.filter((formation) => picked.includes(formation.id));
    const mid = troops.reduce((sum, troop) => [sum[0] + troop.lng / troops.length, sum[1] + troop.lat / troops.length], [0, 0]);
    const free = all.fleets.filter((fleet) => nameKey(fleet.owner) === key && liftOf(fleet, arms) > 0 && !(fleet.cargo?.length > 0) && !(fleet.order?.kind === "transport" && (fleet.order.state === "standing" || fleet.order.state === "under-way")))
      .sort((one, other) => square(one.lng - mid[0]) + square(one.lat - mid[1]) - (square(other.lng - mid[0]) + square(other.lat - mid[1])) || (one.id < other.id ? -1 : 1));
    let left = [...picked];
    const carriers = new Map();
    for (const fleet of free) {
      if (left.length === 0) break;
      const lift = liftOf(fleet, arms);
      carriers.set(fleet.id, left.slice(0, lift));
      left = left.slice(lift);
    }
    let fleets = all.fleets.map((fleet) => (carriers.has(fleet.id) ? { ...fleet, order: fleetOrderOf({ kind: "transport", by: "player", issued: date, landing: sent.region, carry: carriers.get(fleet.id), state: "standing" }) } : fleet));
    let next = normalizeForces({ ...all, fleets });
    // Those no transport could take sail by whatever shipping there is, to take the region where they land.
    if (left.length > 0) [next] = withOrder(next, { owner: spelled, by: by === "general" ? "general" : "player", kind: "take", units: left, regions: [sent.region] }, { date });
    // The warships picked out escort them.
    const cover = [...carriers.keys(), ...left];
    const guards = list(sent.fleets).filter((id) => ownFleets.has(id) && isWarship(all.fleets.find((fleet) => fleet.id === id)));
    if (guards.length > 0) {
      const guarded = new Set(guards);
      fleets = next.fleets.map((fleet) => (guarded.has(fleet.id) ? { ...fleet, order: fleetOrderOf({ kind: "escort", by: "player", issued: date, cover, state: "standing" }) } : fleet));
      next = normalizeForces({ ...next, fleets });
    }
    next = joined(next, sent);
    return { forces: next, carried: picked.length - left.length, sailing: left.length };
  }

  if (sent.op === "airborne") {
    if (picked.length === 0) return { error: "None of your formations was picked out." };
    const lift = all.wings.filter((wing) => nameKey(wing.owner) === key).reduce((sum, wing) => sum + (arms.of(wing.unitType)?.lift ?? 0), 0);
    if (!(lift > 0)) return { error: "You have no aircraft that carry troops." };
    const drops = [...all.drops.filter((drop) => nameKey(drop.owner) !== key), { owner: spelled, units: picked, region: sent.region, at: sent.at }];
    return { forces: joined(normalizeForces({ ...all, drops }), sent), flown: picked.length };
  }

  if (sent.op === "build") {
    // (The type asked for, by its id or its name, else the type of that role the country may field.)
    const named = findUnitType(list(unitTypes).filter((entry) => entry?.base === "naval"), sent.kind);
    const type = (named ? arms.of(named.id) : null) ?? arms.seaRole(roleOf(sent.kind), spelled);
    if (!type) return { error: "Your country builds no such ship." };
    if (named && !mayFieldUnitType(named, spelled)) return { error: "Your country cannot build that." };
    if (all.yards.length + sent.count > Math.min(YARDS_MOST, FLEETS_MOST - all.fleets.length))
      return { error: "Order unavailable. Check quantity and queue space." };
    const yards = [...all.yards, ...Array.from({ length: sent.count }, () => ({ owner: spelled, kind: type.role, unitType: type.id, since: clean(date, 40), days: type.days, ...(sent.near ? { near: sent.near } : {}) }))];
    return { forces: normalizeForces({ ...all, yards }), laid: sent.count };
  }

  if (sent.op === "wing" || sent.op === "rebase") {
    const own = new Set(all.wings.filter((wing) => nameKey(wing.owner) === key).map((wing) => wing.id));
    const chosen = new Set(list(sent.wings).filter((id) => own.has(id)));
    if (chosen.size === 0) return { error: "None of your wings was picked out." };
    if (sent.op === "rebase" && sent.deck && !all.fleets.some((fleet) => fleet.id === sent.deck && nameKey(fleet.owner) === key && (arms.ship(fleet)?.deck ?? 0) > 0)) return { error: "That is no carrier of yours." };
    const mission = sent.op === "wing" && sent.mission ? wingMissionOf({ ...sent.mission, by: by === "general" ? "staff" : "player", issued: date, state: "standing" }) : null;
    const wings = all.wings.map((wing) => {
      if (!chosen.has(wing.id)) return wing;
      if (sent.op === "wing") return { ...wing, mission };
      const { rebase: _rebase, board: _board, ...rest } = wing;
      if (rest.mission?.clearance) rest.mission = null;
      return sent.deck ? { ...rest, board: sent.deck } : { ...rest, rebase: sent.to };
    });
    return { forces: normalizeForces({ ...all, wings }) };
  }

  if (sent.op === "buildwing") {
    const named = findUnitType(list(unitTypes).filter((entry) => entry?.base === "air"), sent.kind);
    if (!named) return { error: "Your country builds no such aircraft." };
    if (!mayFieldUnitType(named, spelled)) return { error: "Your country cannot build that." };
    const type = arms.of(named.id);
    if (all.hangars.length + sent.count > Math.min(HANGARS_MOST, WINGS_MOST - all.wings.length))
      return { error: "Order unavailable. Check quantity and queue space." };
    const hangars = [...all.hangars, ...Array.from({ length: sent.count }, () => ({ owner: spelled, unitType: type.id, since: clean(date, 40), days: type.days }))];
    return { forces: normalizeForces({ ...all, hangars }), laid: sent.count };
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
      ? { ...order, state: "stopped", reason: ORDER_REASON_TEXTS.stoodDown, closed: date }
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
