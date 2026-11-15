/*! Open Historia — forces: what a world keeps of its armies © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Everything the forces engine keeps between turns, as one record of the world
// (`world.forces`). There are no battlefields in it: a formation belongs to a
// country (or a group) and stands at a place on the world map, whatever wars
// its country is in, and in peace as in war.
//
//   forces = {
//     v: 1,
//     next        the number the next id is made from. Ids are never used twice.
//     formations  [{ id, owner, kind, unitType, name, lng, lat, strength, stock,
//                    tired, works, army, order, state, dry }]
//     armies      [{ id, owner, name, general }]: formations a commander keeps together
//     orders      [{ id, owner, by, issued, kind, units, army, to, regions, line,
//                    target, pace, engage, trespass, stand, state, reason, closed }]
//     lines       { regionId: 0..1 }: how far its holder's supply line is laid
//                 through a region, for every region where it is not laid in full
//     clock       the day the engine has reached in all, counted from its first
//     claims      { regionId: [[owner, lngA, latA, lngB, latB, km, day], ...] }:
//                 the ground taken inside each region, as bands (ground.js): the
//                 way a formation went on a day, how far to each side of it it
//                 took, whose it is and the day. The newest over a place holds it
//     callups     [{ owner, since, want, raised }]: formations a country is calling
//                 up, since when, how many in all and how many have come
//     mustered    [name, ...]: who has been given the army it keeps in peace
//                 (begin.js). Nobody is given one twice: an army that is
//                 destroyed is not there again the next turn
//   }
//
// A formation:
//   kind       infantry, armor, artillery or garrison
//   unitType   one of the scenario's own unit types (runtime/unitTypes.js), or ""
//   strength   0 to 100
//   stock      the days of supply it carries
//   tired      0 (fresh) to 1
//   works      the field works it has dug where it stands, 0 to FIELD_WORKS_MOST
//   spread     how far round it the ground it has taken reaches while it stands, in kilometres (taking.js)
//   army       the id of the army it is in, or ""
//   order      the id of the order it is under, or ""
//   state      what it was doing when the engine last ran: ready, moving,
//              fighting, falling-back, cut-off, at-sea
//   dry        the days it has had no supply at all
//
// An order is given to formations by whoever commands them: the player in the
// war room, the staff of a country nobody plays, or the story. It has a life:
// standing (given), under-way, done, or stopped with the reason. Moving and
// taking are different orders: only `take` changes who holds ground.
//   move       go to a place; `engage` whether to fight what bars the way
//   take       occupy these regions (clearing them of their defenders first)
//   attack     seek and fight the enemy's formations (in these regions, or
//              `target`'s wherever they are): no ground is taken
//   hold       stand (at a place, or where it is) and fight what comes
//   dig        stand and dig in as deep as field works go
//   man        man a fortified line
//   withdraw   break off and go to a place
//
// Pure, and runs in bare node.

import { ARMIES_MOST, FIELD_WORKS_MOST, FORMATIONS_MOST, FULL_STRENGTH, LAND_KINDS, ORDERS_MOST } from "./constants.js";

export const FORCES_VERSION = 1;
export const ORDER_KINDS = Object.freeze(["move", "take", "attack", "hold", "dig", "man", "withdraw"]);
export const ORDER_STATES = Object.freeze(["standing", "under-way", "done", "stopped"]);
export const ORDER_GIVERS = Object.freeze(["player", "staff", "story"]);
export const FORMATION_STATES = Object.freeze(["ready", "moving", "fighting", "falling-back", "cut-off", "at-sea"]);
// Closed orders are kept this long for the war room to show what became of them.
export const CLOSED_ORDERS_KEPT = 60;
const ORDER_UNITS_MOST = 600;
const ORDER_REGIONS_MOST = 200;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const numberIn = (value, least, most, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? (number < least ? least : number > most ? most : number) : fallback;
};
const round = (value, places) => Math.round(value * places) / places;
const pointOf = (value) => {
  const lng = Number(Array.isArray(value) ? value[0] : value?.lng);
  const lat = Number(Array.isArray(value) ? value[1] : value?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && lat >= -90 && lat <= 90 ? [round(lng, 1e5), round(lat, 1e5)] : null;
};

// The records this file has itself read through their bounds: one of them is not read again (a world is
// normalised on every read of it, and its forces may be thousands of formations).
const READ = new WeakSet();
const read = (forces) => {
  READ.add(forces);
  return forces;
};

export const emptyForces = () => read({ v: FORCES_VERSION, next: 1, formations: [], armies: [], orders: [], lines: {}, clock: 0, claims: {}, callups: [], mustered: [] });

export const formationRecord = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id, 40);
  const owner = clean(value.owner);
  const at = pointOf(value);
  if (!id || !owner || !at) return null;
  const kind = LAND_KINDS.includes(value.kind) ? value.kind : "infantry";
  const strength = numberIn(value.strength, 0, FULL_STRENGTH, FULL_STRENGTH);
  if (!(strength > 0)) return null;
  return {
    id,
    owner,
    kind,
    unitType: clean(value.unitType, 60),
    name: clean(value.name, 80),
    lng: at[0],
    lat: at[1],
    strength: round(strength, 100),
    stock: round(numberIn(value.stock, 0, 60, 0), 100),
    tired: round(numberIn(value.tired, 0, 1, 0), 1000),
    works: round(numberIn(value.works, 0, FIELD_WORKS_MOST, 0), 100),
    spread: round(numberIn(value.spread, 0, 200, 0), 10),
    army: clean(value.army, 40),
    order: clean(value.order, 40),
    state: FORMATION_STATES.includes(value.state) ? value.state : "ready",
    dry: Math.round(numberIn(value.dry, 0, 3650, 0)),
  };
};

const armyOf = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id, 40);
  const owner = clean(value.owner);
  if (!id || !owner) return null;
  return { id, owner, name: clean(value.name, 80), general: clean(value.general, 80) };
};

export const orderRecord = (value) => {
  if (!isRecord(value)) return null;
  const id = clean(value.id, 40);
  const owner = clean(value.owner);
  if (!id || !owner || !ORDER_KINDS.includes(value.kind)) return null;
  const units = [...new Set(list(value.units).map((unit) => clean(unit, 40)).filter(Boolean))].slice(0, ORDER_UNITS_MOST);
  const to = pointOf(value.to);
  const regions = [...new Set(list(value.regions).map((region) => clean(region)).filter(Boolean))].slice(0, ORDER_REGIONS_MOST);
  const state = ORDER_STATES.includes(value.state) ? value.state : "standing";
  return {
    id,
    owner,
    by: ORDER_GIVERS.includes(value.by) ? value.by : "player",
    issued: clean(value.issued, 40),
    kind: value.kind,
    units,
    army: clean(value.army, 40),
    ...(to ? { to } : {}),
    regions,
    line: clean(value.line, 64),
    target: clean(value.target),
    pace: value.pace === "forced" ? "forced" : "normal",
    engage: value.engage !== false,
    trespass: value.trespass === true,
    stand: value.stand === true,
    state,
    reason: clean(value.reason, 200),
    closed: clean(value.closed, 40),
  };
};

const linesOf = (value) => {
  const out = {};
  for (const [region, level] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region);
    const share = numberIn(level, 0, 1, null);
    if (id && share !== null && share < 1) out[id] = round(share, 1000);
  }
  return out;
};

// The bands of ground taken, a region's oldest first (ground.js reads them): what cannot be one is dropped.
const CLAIMS_MOST = 120000;
const claimsOf = (value) => {
  const out = {};
  let kept = 0;
  for (const [region, rows] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region);
    if (!id) continue;
    const bands = [];
    for (const row of list(rows)) {
      if (kept >= CLAIMS_MOST) break;
      const owner = clean(row?.[0]);
      const numbers = list(row).slice(1, 7).map(Number);
      if (!owner || numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0) || Math.abs(numbers[1]) > 90 || Math.abs(numbers[3]) > 90) continue;
      bands.push([owner, round(numbers[0], 1e5), round(numbers[1], 1e5), round(numbers[2], 1e5), round(numbers[3], 1e5), round(numbers[4], 100), Math.max(0, Math.round(numbers[5]))]);
      kept += 1;
    }
    if (bands.length > 0) out[id] = bands;
  }
  return out;
};

const callupsOf = (value) => {
  const out = [];
  const seen = new Set();
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const want = Math.round(numberIn(entry?.want, 0, FORMATIONS_MOST, 0));
    const raised = Math.round(numberIn(entry?.raised, 0, FORMATIONS_MOST, 0));
    if (!owner || seen.has(owner) || !(want > raised)) continue;
    seen.add(owner);
    out.push({ owner, since: clean(entry?.since, 40), want, raised });
  }
  return out;
};

// Who has been given its peacetime army: each name once, however it is spelled.
const MUSTERED_MOST = 4000;
const musteredOf = (value) => {
  const out = [];
  const seen = new Set();
  for (const entry of list(value)) {
    const name = clean(entry);
    const key = name.toLowerCase();
    if (!name || seen.has(key) || out.length >= MUSTERED_MOST) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};

// The forces of a world as they are kept: every part read through its bounds,
// a formation under an order that is gone under none, an army with nobody in
// it dropped. The same record back when nothing in it had to change is not
// promised: compare what matters.
export const normalizeForces = (value) => {
  if (!isRecord(value)) return emptyForces();
  if (READ.has(value)) return value;
  const seen = new Set();
  const formations = [];
  for (const entry of list(value.formations)) {
    const formation = formationRecord(entry);
    if (!formation || seen.has(formation.id) || formations.length >= FORMATIONS_MOST) continue;
    seen.add(formation.id);
    formations.push(formation);
  }
  const orderIds = new Set();
  const open = [];
  const closed = [];
  for (const entry of list(value.orders)) {
    const order = orderRecord(entry);
    if (!order || orderIds.has(order.id)) continue;
    orderIds.add(order.id);
    (order.state === "done" || order.state === "stopped" ? closed : open).push(order);
  }
  const orders = [...closed.slice(-CLOSED_ORDERS_KEPT), ...open].slice(-ORDERS_MOST);
  const live = new Set(orders.filter((order) => order.state === "standing" || order.state === "under-way").map((order) => order.id));
  const armyIds = new Set();
  const manned = new Set(formations.map((formation) => formation.army).filter(Boolean));
  const armies = [];
  for (const entry of list(value.armies)) {
    const army = armyOf(entry);
    if (!army || armyIds.has(army.id) || !manned.has(army.id) || armies.length >= ARMIES_MOST) continue;
    armyIds.add(army.id);
    armies.push(army);
  }
  for (const formation of formations) {
    if (formation.order && !live.has(formation.order)) formation.order = "";
    if (formation.army && !armyIds.has(formation.army)) formation.army = "";
  }
  let next = Math.round(numberIn(value.next, 1, Number.MAX_SAFE_INTEGER, 1));
  // (Never below a number an id already carries: an id is never used twice.)
  for (const id of [...seen, ...orderIds, ...armyIds]) {
    const number = Number(/(\d+)$/.exec(id)?.[1]);
    if (Number.isFinite(number) && number >= next) next = number + 1;
  }
  return read({ v: FORCES_VERSION, next, formations, armies, orders, lines: linesOf(value.lines), clock: Math.round(numberIn(value.clock, 0, 1e7, 0)), claims: claimsOf(value.claims), callups: callupsOf(value.callups), mustered: musteredOf(value.mustered) });
};

// A new id of a kind ("f" a formation, "a" an army, "o" an order), and the forces with the number spent.
const mint = (forces, letter) => {
  const id = `${letter}${forces.next}`;
  forces.next += 1;
  return id;
};

// The forces with a formation added: [forces, formation]. `forces` itself is left as it was.
export const withFormation = (forces, given) => {
  const next = { ...forces, formations: [...forces.formations] };
  const formation = formationRecord({ ...given, id: mint(next, "f") });
  if (!formation || next.formations.length >= FORMATIONS_MOST) return [forces, null];
  next.formations.push(formation);
  return [READ.has(forces) ? read(next) : next, formation];
};

// The forces with an army made of some of a country's formations: [forces, army].
export const withArmy = (forces, { owner, name = "", general = "", units = [] } = {}) => {
  const wanted = new Set(list(units));
  const mine = forces.formations.filter((formation) => wanted.has(formation.id) && formation.owner === clean(owner));
  if (mine.length === 0 || forces.armies.length >= ARMIES_MOST) return [forces, null];
  const next = { ...forces };
  const army = { id: mint(next, "a"), owner: clean(owner), name: clean(name, 80), general: clean(general, 80) };
  const taken = new Set(mine.map((formation) => formation.id));
  next.formations = forces.formations.map((formation) => (taken.has(formation.id) ? { ...formation, army: army.id } : formation));
  const manned = new Set(next.formations.map((formation) => formation.army));
  next.armies = [...forces.armies.filter((other) => manned.has(other.id)), army];
  return [READ.has(forces) ? read(next) : next, army];
};

// The forces with an order given: [forces, order]. The formations it names (those
// of an army, where it names one) come under it and leave whatever order they
// were under; an order left with nobody under it is closed as superseded.
export const withOrder = (forces, given, { date = "" } = {}) => {
  const owner = clean(given?.owner);
  const army = clean(given?.army, 40);
  const named = new Set(list(given?.units));
  const mine = forces.formations.filter((formation) => formation.owner === owner && (named.has(formation.id) || (army && formation.army === army)));
  if (mine.length === 0) return [forces, null];
  const next = { ...forces };
  const order = orderRecord({ ...given, id: mint(next, "o"), units: mine.map((formation) => formation.id), issued: given?.issued || date, state: "standing", reason: "", closed: "" });
  if (!order) return [forces, null];
  const taken = new Set(order.units);
  next.formations = forces.formations.map((formation) => (taken.has(formation.id) ? { ...formation, order: order.id } : formation));
  const followed = new Set(next.formations.map((formation) => formation.order).filter(Boolean));
  next.orders = [
    ...forces.orders.map((other) => ((other.state === "standing" || other.state === "under-way") && !followed.has(other.id)
      ? { ...other, state: "stopped", reason: "superseded by a later order", closed: date }
      : other)),
    order,
  ];
  return [READ.has(forces) ? read(next) : next, order];
};

// Many formations added at once (a new game's armies): [forces, formations].
export const withFormations = (forces, given) => {
  const next = { ...forces, formations: [...forces.formations] };
  const added = [];
  for (const entry of list(given)) {
    if (next.formations.length >= FORMATIONS_MOST) break;
    const formation = formationRecord({ ...entry, id: mint(next, "f") });
    if (!formation) continue;
    next.formations.push(formation);
    added.push(formation);
  }
  return [READ.has(forces) ? read(next) : next, added];
};

// The forces as one government may have them in a shared game. Formations are
// seen by everybody, as the units on the map are: where they stand, whose they
// are, how strong. What a country has ordered its own, what it is calling up
// and who commands its armies are its own.
export const forcesForViewer = (forces, viewer) => {
  const all = normalizeForces(forces);
  const mine = (owner) => clean(owner).toLowerCase() === clean(viewer).toLowerCase();
  return read({
    ...all,
    formations: all.formations.map((formation) => (mine(formation.owner) ? formation : { ...formation, order: "", army: "" })),
    armies: all.armies.filter((army) => mine(army.owner)),
    orders: all.orders.filter((order) => mine(order.owner)),
    callups: all.callups.filter((callup) => mine(callup.owner)),
  });
};

// The forces with a country or a group renamed: everything of the old name's is the new name's.
export const renameInForces = (forces, from, to) => {
  const all = normalizeForces(forces);
  const old = clean(from).toLowerCase();
  const name = clean(to);
  if (!old || !name) return all;
  const is = (owner) => clean(owner).toLowerCase() === old;
  const swap = (entry, field = "owner") => (is(entry[field]) ? { ...entry, [field]: name } : entry);
  const claims = {};
  for (const [region, bands] of Object.entries(all.claims)) claims[region] = bands.map((band) => (is(band[0]) ? [name, ...band.slice(1)] : band));
  return read({
    ...all,
    formations: all.formations.map((formation) => swap(formation)),
    armies: all.armies.map((army) => swap(army)),
    orders: all.orders.map((order) => swap(swap(order), "target")),
    callups: all.callups.map((callup) => swap(callup)),
    claims,
    mustered: musteredOf(all.mustered.map((entry) => (is(entry) ? name : entry))),
  });
};

// A country's formations, and those of one of its armies.
export const formationsOf = (forces, owner) => list(forces?.formations).filter((formation) => formation.owner === owner);
export const armyFormations = (forces, armyId) => list(forces?.formations).filter((formation) => formation.army === armyId);
