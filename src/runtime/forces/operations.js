/*! Open Historia — forces: the Board's operations, carried out by the armies © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An OPERATION on a country's Projects Board (runtime/projects.js, kind
// "operation") that happens at a place on the map (its `focus`) is a military
// one: when it is under way, the country's formations nearest it are sent, as
// the old engine sent them on a battlefield (fronts/plans.js
// withOperationOrders). Whose ever Board it is on, the player's, a country
// nobody plays, or one the story opened for it, it is the same:
//
//   on the enemy's ground    an operation to take the region at its focus:
//                            enough of the country's formations to have the
//                            odds a staff attacks at, laid out as its
//                            `approach` asks (a blitzkrieg, a wedge, a pincer,
//                            an echelon) where the place allows it, else as
//                            the place calls for (deploy.js)
//   on its own or a friend's an operation to hold it: the border there with
//                            the enemy held as the border calls for, or the
//                            place held all round
//
// Nothing of the operation's name or summary is read for where or how: they are
// written in the game's language ("no keywording anywhere", the owner,
// 2026-11-13). Where is its focus, and how is its approach, both fields of the
// entry.
//
// They go through the same door as every other order (state.js orders): a
// country nobody plays has them given as the story's are, so its staff does not
// take those formations back for its own plans while the order stands; a
// player's are his own orders, and he may change them in the war room as any
// other. Each order is marked with the operation it carries out (`operation`).
// An operation is carried out ONCE while it is under way (the forces keep which
// were sent: `sent`); one that is no longer under way (paused, ended, called
// off) has the orders it gave stopped, and is sent again if it is taken up again.
//
// An operation run by an agent is espionage's (projects.js spyOperationOps), and
// a belief planted on a turned agent is nobody's work: neither sends anybody.
//
// Pure, the same on every machine, and runs in bare node.

import { STAFF_ATTACK_ODDS } from "./constants.js";
import { deployAttack, deployDefence } from "./deploy.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { borderLine, lineWants, readWar } from "./staff.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const LIVE = new Set(["standing", "under-way"]);

// How an operation's approach is laid out (runtime/fronts/constants.js OPERATION_APPROACHES): "" leaves it to the place.
export const APPROACH_FORMATIONS = Object.freeze({ advance: "", blitz: "blitzkrieg", spearhead: "wedge", flank: "echelon-right", encircle: "pincer" });
// An operation takes a third of its country's formations at most, and two at least.
export const OPERATION_SHARE = 1 / 3;
export const OPERATION_LEAST = 2;
// Of a place held all round, so many formations.
const HOLD_PLACE = 3;

// The Board's operations that move troops, read from the Boards' entries: [{ id, owner, name, focus: [lng, lat],
// approach }], each under way, with a place on the map, run by no agent and believed by nobody.
//   entries   every Board's entries, each with its owner (AI/frontPlans.js boardsOf)
export const readOperations = (entries) => {
  const found = [];
  const seen = new Set();
  for (const entry of list(entries)) {
    if (!entry || entry.kind !== "operation" || entry.status !== "active" || entry.belief === true) continue;
    if (list(entry.linkedSpyIds).length > 0) continue;
    const owner = clean(entry.ownerCode);
    const id = clean(entry.id);
    const lng = Number(entry.focus?.lng);
    const lat = Number(entry.focus?.lat);
    if (!owner || !id || seen.has(id) || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    seen.add(id);
    found.push({ id, owner, name: clean(entry.name), focus: [lng, lat], approach: Object.hasOwn(APPROACH_FORMATIONS, entry.approach) ? entry.approach : "advance" });
  }
  return found.sort((one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0));
};

// The formations of a country an operation may send, nearest a place first: of a country nobody plays, those its
// staff has free (staff.js readWar); of a player's, those under no order he or a general gave.
const sendable = (run, owner, place, played) => {
  const key = nameKey(owner);
  let pool;
  if (played) {
    const givers = new Map(run.orders.filter((order) => LIVE.has(order.state)).map((order) => [order.id, order.by]));
    pool = run.troops.filter((troop) => !troop.gone && troop.key === key && !troop.out && troop.kind !== "garrison" && troop.region >= 0
      && !["player", "general"].includes(givers.get(troop.orderId)));
  } else pool = readWar(run, owner).free.slice();
  return pool
    .map((troop) => [troop, kmBetween(troop.lng, troop.lat, place[0], place[1], run.atlas.measure)])
    .sort((one, other) => one[1] - other[1] || (one[0].id < other[0].id ? -1 : 1))
    .map(([troop]) => troop);
};

// One operation carried out today: the orders given ([] where none could be).
const carryOut = (run, operation, played) => {
  const { atlas, holders, relations } = run;
  const owner = operation.owner;
  const region = atlas.regionAt(operation.focus[0], operation.focus[1]);
  if (region < 0) return [];
  const by = played ? "player" : "story";
  const ownCount = run.troops.filter((troop) => !troop.gone && troop.key === nameKey(owner)).length;
  const most = Math.max(OPERATION_LEAST, Math.ceil(ownCount * OPERATION_SHARE));
  const holder = holders.holder(region);
  const theirs = Boolean(holder) && (relations.hostile(owner, holder) || relations.hostile(owner, holders.land(region)));
  if (theirs) {
    let foe = 0;
    for (const troop of run.troops) if (!troop.gone && troop.region === region && relations.hostile(owner, troop.owner)) foe += troop.strength / 100;
    const wanted = Math.min(most, Math.max(OPERATION_LEAST, Math.ceil(foe * STAFF_ATTACK_ODDS)));
    const troops = sendable(run, owner, atlas.regions[region].at, played).slice(0, wanted);
    const given = deployAttack(run, owner, { regions: [region], troops, by, wanted: APPROACH_FORMATIONS[operation.approach] });
    return given ? given.orders : [];
  }
  // (Its own ground, or a friend's: held.)
  const enemys = (other) => {
    const at = holders.holder(other);
    return Boolean(at) && (relations.hostile(owner, at) || relations.hostile(owner, holders.land(other)));
  };
  const line = nameKey(holder) === nameKey(owner) ? borderLine(run, region, enemys) : null;
  const wanted = Math.min(most, line ? lineWants(run, line.km) : HOLD_PLACE);
  const troops = sendable(run, owner, line ? line.path[Math.floor(line.path.length / 2)] : operation.focus, played).slice(0, wanted);
  const given = line
    ? deployDefence(run, owner, { entry: { region, path: line.path, km: line.km, threat: 0 }, troops, by })
    : deployDefence(run, owner, { place: { region, at: operation.focus }, troops, by });
  return given ? given.orders : [];
};

// The Board's operations carried out on a run's first day, and the orders of those no longer under way stopped.
//   operations   readOperations's
//   sent         the ids of the operations sent before (the forces' `sent`): those are not sent again
//   played       the names of the countries people play, as compared
// Returns the ids of the operations sent, before and now, that are still under way: what the forces keep.
export const carryOutOperations = (run, operations, { sent = [], played = new Set() } = {}) => {
  const under = new Set(list(operations).map((operation) => operation.id));
  // (One no longer under way: what it gave is called off.)
  for (const order of run.orders) {
    if (!order.operation || under.has(order.operation) || !LIVE.has(order.state)) continue;
    order.state = "stopped";
    order.reason = ORDER_REASON_TEXTS.operationCalledOff;
    order.closed = run.dateOf(run.day);
    for (const troop of order.troops) if (troop.orderId === order.id) troop.orderId = "";
  }
  const before = new Set(list(sent).filter((id) => under.has(id)));
  for (const operation of list(operations)) {
    if (before.has(operation.id)) continue;
    const orders = carryOut(run, operation, played.has(nameKey(operation.owner)));
    for (const order of orders) order.operation = operation.id;
    if (orders.length > 0) before.add(operation.id);
  }
  return [...before].sort();
};
