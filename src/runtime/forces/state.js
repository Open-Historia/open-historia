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
//                    tired, works, mode, army, order, state, dry }]
//     armies      [{ id, owner, name, general }]: formations a commander keeps together
//     orders      [{ id, owner, by, issued, kind, units, army, to, via, passed, path, slots, arrows,
//                    bearing, lanes, regions, line, target, pace, trespass, stand, shape, shapeAt, state, reason, closed }]
//     lines       { regionId: 0..1 }: how far its holder's supply line is laid
//                 through a region, for every region where it is not laid in full
//     clock       the day the engine has reached in all, counted from its first
//     tree        the ground troops have taken, as the ground tree's painted
//                 leaves (ground.js writeTree, tree/painted.js): { v, names,
//                 regions: { regionId: { c, h, s } } }, each region's leaves in
//                 the tree's order, each a code and a depth, run by run a holder
//                 (an index into `names`), `s` the region's ground in the leaves
//                 of the regions beside it its border runs through. Where no
//                 leaf lies, the region's holder in the records holds it
//     days        the last run's days for the map (ground.js writeDays): the ground
//                 of each region it changed as its first day kept began, and each
//                 day the leaves whose holder changed (daysOf below)
//     claims      only a world written before the ground tree: its ground as
//                 the records it was then kept as (oldGround.js), read into the
//                 tree once when the game is next entered (Game/AI/forcesApply.js
//                 treeWorldForces) and let go
//     bases       { regionId: holder }: the holder in the records each region's
//                 ground was laid over; a region handed over whole since is
//                 all its new holder's (ground.js)
//     shares      { regionId: { holder: share } }: how much of each region with
//                 ground taken in it each holds, written with it: what the rest of the
//                 game reads who owns how much of a divided region from
//     spots       { regionId: { holder: [[lng, lat], ...] } }: of a region held
//                 in parts, a few places deep inside each holder's ground,
//                 where a thing put in that holder's part stands
//     callups     [{ owner, since, want, raised, unitType? }]: formations a country is calling
//                 up, since when, how many in all and how many have come; of one of
//                 the scenario's troop types (troopTypes.js) where it names one, by
//                 its id (a country's call-up of no type is raised as its mix is)
//     parts       [{ due, owner, by, units, order, marks, under }]: parts of formations laid out by a staff or
//                 the story that wait to step off (deploy.js; partsOf below)
//     staffs      [{ owner, looked, foes, struck, mobilised, last }]: what each staff of a country nobody plays last
//                 did (staff.js; staffsOf below), and how its war stood at its commander's last look (`last`: { home,
//                 taken, strength }, planner.js), read by its next look, in this turn or the next
//     mustered    [name, ...]: who has been given the army it keeps in peace
//                 (begin.js). Nobody is given one twice: an army that is
//                 destroyed is not there again the next turn
//     perPoint    the formations a point of a country's weight stood for when
//                 they were (muster.js FORMATIONS_PER_POINT). A save whose
//                 armies were raised at fewer has them made up once, by a
//                 call-up (begin.js)
//     guessed     [name, ...]: of those, the ones whose army was raised while
//                 nobody knew their people, on the middle weight of the others
//                 (runtime/countryWeight.js middleWeight). Each is put right once
//                 when its figures come (begin.js)
//     seated      SEATED once its formations have been kept apart (separation.js): a save from before they
//                 were, whose bases may stand many on one place, is re-seated once, its works kept; 0 until then
//     filled      what fell in the last run for being surrounded (filledOf below)
//     tracks      the way each formation went in the last run, made small (tracks.js), for the map's arrows
//     postures    [{ owner, posture, since }]: how a country's staff fights (defend, attack, all-out), standing from
//                 that date until an event changes it: the story leaning on it (Game/AI/forcesTurn.js), or a front
//                 of its scenario's standing it so from the game's first day (scenarioFronts.js). Dropped once its
//                 country is at war no more. A save's old `stances` map ({ country: posture }) is read into it
//     holdOff     [{ owner, regionId, since }]: where the story pulled a country's troops back from (a withdraw):
//                 its staff does not send them back there until the story sends them, or tells it to attack again
//     returned    [{ owner, strength }]: the formations stood down since the last turn, as their strength summed
//                 (100 a formation at full strength), whose men go home to their people when the turn is applied
//                 (Game/AI/forcesTurn.js runTurnForces); a run's forces carry none
//     sent        [projectId, ...]: the Board's operations under way whose troops have been sent (operations.js):
//                 each is sent once while it is under way
//     feints      [{ id, owner, way, troops, at }]: diversions a player drew to be stolen and never made (the war
//                 room's Diversion): a way, from his side toward where it ends, made to look like so many
//                 formations, and the day it was drawn. An agent of another country's that he has turned sends it
//                 home as his plan, and that country believes it (intel.js). A period passed over it is its end:
//                 the run keeps none (run.js result)
//     known       only in what one government of a shared game is sent of the forces (forcesForViewer): what its
//                 agents carried off of other countries' plans (intel.js knownPlans), since the orders themselves
//                 are not sent it. Never kept in a world
//     fleets      the fleets at sea and in port (fleets.js): kept beside the formations, never among them
//     navies      [name, ...]: who has been given the navy it keeps in peace (begin.js), as `mustered` is for armies
//     yards       [{ owner, kind, since, days, near? }]: ships a country is building, each a fleet launched `days`
//                 after `since` in its harbour nearest `near` (naval.js)
//     seas        what the last run's fleets did at sea, for the turn to keep and tell: its battles, the blockades
//                 it pressed and the water each side commanded (naval.js seaResult)
//     berthed     1 once its fleets have been looked over for any lying on land or in a gap of the map
//                 (begin.js berthFleets): a save from before a harbour had to open on real water is put right once
//     wings       the wings of the air forces, at their airfields and on their carriers (wings.js)
//     airs        [name, ...]: who has been given the air force it keeps in peace (begin.js), as `navies` for fleets
//     hangars     [{ owner, unitType, since, days, near? }]: aircraft a country is building, each a wing ready `days`
//                 after `since` at its airfield nearest `near` (airWar.js launchWings)
//     drops       [{ owner, units, region, at }]: formations a player asked flown into a region (ops.js airborne)
//     strikes     [{ by, ref, hits, power, day, place?, at?, km?, of?, units? }]: strikes from outside the countries' own
//                 forces (a mod's) waiting for time to pass, carried out by the run on their day (strikeOrders.js, where
//                 the format is written; strikeFire.js). Left out where there are none
//     sightings   { [name]: [fleet ids] }: the hidden fleets each country's side found on the last run's last day, or
//                 that are its side's own (sight.js hiddenSeen): another country's submarine is seen only so
//     mines       [{ id, owner, a, b, strength, since }]: the minefields on the sea lanes (mines.js)
//     paths       [{ d, date, k, o, v, f, t, r, n, w }] (`w`: the other countries whose side found what fired): the last run's fire between ships, shore and air, each from where it was
//                 fired to its target on its day, for the map to draw and replay (airWar.js addPath)
//   }
//
// A formation:
//   kind       infantry, armor, artillery or garrison
//   unitType   one of the scenario's own unit types (runtime/unitTypes.js), or ""
//   strength   0 to 100
//   stock      the days of supply it carries
//   tired      0 (fresh) to 1
//   works      the works it has dug where it stands, 0 to BASE_WORKS_MOST
//   mode       the general thing it is doing (MODES below). Left out of the
//              record where it is at ease
//   army       the id of the army it is in, or ""
//   order      the id of the order it is under, or ""
//   state      what it was doing when the engine last ran: ready, moving,
//              fighting, falling-back, cut-off, at-sea
//   dry        the days it has had no supply at all
//
// "there shuld be modes based on the general thing the troops are doing like
// conquor to take territory, station to build a base and stay there, and more
// general modes so the engine knows how to know if the troops are taking
// territory or peaceful" (the owner, 2026-11-15). A formation's mode is what
// the engine goes by, wherever the formation is and whatever order it is under:
//   ease      at ease: it goes where it is sent, takes nothing, starts no
//             fight, digs nothing. It defends itself where it is attacked
//   station   it builds a base where it stands (or where it is sent) and
//             stays: dug in as deep as a base goes, rested and kept up to
//             strength. In a friend's country that is a base abroad
//   defend    it holds: digs field works, stands in the line with its
//             neighbours, and fights what comes at it. It starts no fight
//   attack    it goes for the enemy's formations and fights them. No ground is taken
//   conquer   it takes the ground it covers, and fights what bars its way
// Only a formation that is conquering changes who holds ground.
//
// An order says where, and is given to formations by whoever commands them:
// the player in the war room, the staff of a country nobody plays, a general,
// or the story. It has a life: standing (given), under-way, done, or stopped
// with the reason.
//   move       go to a place (`to`), by way of the places on the way there in turn where the player drew the
//              way (`via`; how many of them each formation has got to is `passed`); or form up along a line
//              (`path`), each formation at its own place on it where the order gives it one (`slots`); or
//              advance, each formation along its own arrow (`arrows`) to its own place at the arrow's end (`slots`)
//   take       go through these regions and take all of them (conquering)
//   attack     seek and fight the enemy's formations (in these regions, round
//              a place, or `target`'s wherever they are)
//   hold       stand (at a place, along a line, or where it is)
//   dig        the same
//   man        man a fortified line
//   withdraw   break off and go to a place
// An order that only makes sense in one mode puts its formations in it
// (modeForOrder): to take is to conquer, to attack is to attack, to hold is to defend.
//
// Pure, and runs in bare node.

import { ARMIES_MOST, HANGARS_MOST, YARDS_MOST, BASE_WORKS_MOST, DAYS_NUMBERS_MOST, FORMATIONS_MOST, FORMATIONS_PER_OWNER_MOST, FULL_STRENGTH, LAND_KINDS, ORDERS_MOST } from "./constants.js";
import { roleOf } from "./arms.js";
import { formationKindOf } from "./formationNames.js";
import { FORMATIONS_PER_POINT, FORMATIONS_PER_POINT_FIRST } from "./muster.js";
import { readCells, writeCells } from "./tree/painted.js";
import { fleetRecord, fleetsOf } from "./fleets.js";
import { FULL_READY, wingRecord, wingsOf } from "./wings.js";
import { emptyTracks, tracksOf } from "./tracks.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { MODES, modeOf, modeForOrder, isBorderAdvance, marches, sendsAway, markArmyCommand, supersedeCommand, inheritOrders } from "./armyCommand.js";
export { MODES, modeOf, modeForOrder, modeFitsOrder, isBorderAdvance, marches, sendsAway } from "./armyCommand.js";
import { strikesOf } from "./strikeOrders.js";

export const FORCES_VERSION = 1;
export const isStaffOffensive = order => order?.by === "staff" && (order.kind === "attack" ||
  order.kind === "take" || (order.kind === "move" && order.shape === "encirclement"));
// A formation may have received a different order earlier the same day.
export const releaseTroop = (run, troop, order) => {
  if (troop.orderId !== order.id) return;
  if ((isBorderAdvance(order) || (isStaffOffensive(order) && !run.warRelations?.atWar(order.owner)) || order.kind === "withdraw")
      && (troop.mode === "attack" || troop.mode === "conquer")) troop.mode = "defend";
  troop.orderId = "";
};

export const ORDER_KINDS = Object.freeze(["move", "take", "attack", "hold", "dig", "man", "withdraw"]);
export const ORDER_STATES = Object.freeze(["standing", "under-way", "done", "stopped"]);
export const ORDER_GIVERS = Object.freeze(["player", "staff", "story", "general"]);
export const FORMATION_STATES = Object.freeze(["ready", "moving", "fighting", "falling-back", "cut-off", "at-sea", "flying"]);
// A saved sea leg may cross the mapped outline of a headland. Only a
// landing assigns a region, never the first frame after a reload.
export const formationRegion = (atlas, formation) => formation.state === "at-sea" || formation.state === "flying"
  ? -1 : atlas.regionAt(formation.lng, formation.lat);

// Closed orders are kept this long for the war room to show what became of them.
export const CLOSED_ORDERS_KEPT = 60;
// An order can be given to every formation one country fields.
export const ORDER_UNITS_MOST = FORMATIONS_PER_OWNER_MOST;
const ORDER_REGIONS_MOST = 200;
// The most countries one order makes an incursion on (orderRecord `against`).
const AGAINST_MOST = 24;
// The reasons an order keeps for what its formations did on the way (intent.js NOTES_MOST), and how long one may be.
const ORDER_NOTES_MOST = 8;
const NOTE_TEXT_MOST = 200;
// The most points a line to form up along is kept with.
export const PATH_POINTS_MOST = 32;
// The most points one formation's arrow in an advance is kept with.
export const ARROW_POINTS_MOST = 6;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const numberIn = (value, least, most, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? (number < least ? least : number > most ? most : number) : fallback;
};
const round = (value, places) => Math.round(value * places) / places;
export const pointOf = (value) => {
  const lng = Number(Array.isArray(value) ? value[0] : value?.lng);
  const lat = Number(Array.isArray(value) ? value[1] : value?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && lat >= -90 && lat <= 90 ? [round(lng, 1e5), round(lat, 1e5)] : null;
};
// A line drawn on the map: two points or more, each no place twice running. null where it is none.
export const pathOf = (value) => {
  const points = [];
  for (const entry of list(value)) {
    const point = pointOf(entry);
    const last = points[points.length - 1];
    if (!point || (last && last[0] === point[0] && last[1] === point[1])) continue;
    points.push(point);
    if (points.length >= PATH_POINTS_MOST) break;
  }
  return points.length >= 2 ? points : null;
};
// The places on the way to where an order sends its formations, in turn (the war room's Move, drawn on the map):
// one or more, each no place twice running, the place itself left out. null where there are none.
export const viaOf = (value, to = null) => {
  const end = pointOf(to);
  const points = [];
  for (const entry of list(value)) {
    const point = pointOf(entry);
    const last = points[points.length - 1];
    if (!point || (last && last[0] === point[0] && last[1] === point[1])) continue;
    points.push(point);
    if (points.length >= PATH_POINTS_MOST - 1) break;
  }
  // (The place itself is where the way ends, not a place on it.)
  while (end && points.length > 0 && points[points.length - 1][0] === end[0] && points[points.length - 1][1] === end[1]) points.pop();
  return points.length > 0 ? points : null;
};
// How many of the places on an order's way each of its formations has got to ({ unitId: count }), for the
// formations named and no others, none past the last. `most` is how many places there are on the way, or where each
// formation has a way of its own, (unitId) => how many on its own.
export const passedOf = (value, units, most) => {
  const mostOf = typeof most === "function" ? most : () => most;
  if (!isRecord(value) || (typeof most !== "function" && !(most > 0))) return null;
  const out = {};
  let count = 0;
  for (const unit of list(units)) {
    const own = mostOf(unit);
    if (!(own > 0)) continue;
    const got = Math.round(numberIn(value[unit], 0, own, 0));
    if (!(got > 0)) continue;
    out[unit] = got;
    count += 1;
  }
  return count > 0 ? out : null;
};
// Each formation's own place in a formation drawn on the map ({ unitId: [lng, lat] }), for the formations named
// (`units`) and no others. null where none of them has one.
export const slotsOf = (value, units) => {
  if (!isRecord(value)) return null;
  const out = {};
  let count = 0;
  for (const unit of list(units)) {
    if (!Object.prototype.hasOwnProperty.call(value, unit)) continue;
    const point = pointOf(value[unit]);
    if (!point) continue;
    out[unit] = point;
    count += 1;
  }
  return count > 0 ? out : null;
};
// How far across the way each formation of an order goes, in kilometres to the right of it ({ unitId: km }: the
// engine's, tasks.js abreast), for the formations named and no others. null where none of them has one.
const LANE_KM_MOST = 1000;
export const lanesOf = (value, units) => {
  if (!isRecord(value)) return null;
  const out = {};
  let count = 0;
  for (const unit of list(units)) {
    const km = Number(value[unit]);
    if (!Object.prototype.hasOwnProperty.call(value, unit) || !Number.isFinite(km)) continue;
    out[unit] = round(numberIn(km, -LANE_KM_MOST, LANE_KM_MOST, 0), 100);
    count += 1;
  }
  return count > 0 ? out : null;
};
// Each formation's own arrow in an advance drawn on the map ({ unitId: [[lng, lat]...] }: the war room's Advance,
// advance.js), for the formations named and no others: from where it stood, by each place it turns at, to its end.
// Two points or more, each no place twice running. null where none of them has one.
export const arrowsOf = (value, units) => {
  if (!isRecord(value)) return null;
  const out = {};
  let count = 0;
  for (const unit of list(units)) {
    if (!Object.prototype.hasOwnProperty.call(value, unit)) continue;
    const points = [];
    for (const entry of list(value[unit])) {
      const point = pointOf(entry);
      const last = points[points.length - 1];
      if (!point || (last && last[0] === point[0] && last[1] === point[1])) continue;
      points.push(point);
      if (points.length >= ARROW_POINTS_MOST) break;
    }
    if (points.length < 2) continue;
    out[unit] = points;
    count += 1;
  }
  return count > 0 ? out : null;
};

// The records this file has itself read through their bounds: one of them is not read again (a world is
// normalised on every read of it, and its forces may be thousands of formations).
const READ = new WeakSet();
const read = (forces) => {
  READ.add(forces);
  // (Written down, as a save or a shared game's message writes it, each formation is a row: writtenDown.)
  if (!Object.prototype.hasOwnProperty.call(forces, "toJSON")) Object.defineProperty(forces, "toJSON", { value: writtenDown, configurable: true });
  return forces;
};
// What was read from a record handed in that this file did not make (a world as a save or a shared game's message
// brings it): the same record read again is not read again, as the map reads it at every change of the world.
const READ_FROM = new WeakMap();

// A formation as it is written down: a row of its fields in this order, where a record would name every field of
// every formation. "make it so there are 4 times the troops again" (the owner, 2026-11-26): a world's forces are
// tens of thousands of formations, and written as records they were some 214 characters each, most of them the
// names of the fields; a world's forces passed seven megabytes at the start of a game, and a shared game sends every
// player its world. As a row, with the fields at the end that say nothing (no name, at ease, ready) left off, one is
// about a third of that. formationRecord reads a row as it reads a record, and every reader goes through it.
// The row is every field formationRecord reads and keeps, and nothing else: state.test.js holds the two together, so
// a field kept in memory cannot be dropped on disk (a beachhead's `beach` once was, and the formation starved after
// every save). Saves are rows in this order, so a new field only ever goes on the end.
export const FORMATION_ROW = Object.freeze(["id", "owner", "kind", "lng", "lat", "strength", "stock", "tired", "works", "mode", "army", "order", "state", "dry", "unitType", "name", "pocket", "beach", "stalled", "heldByEnemy", "awaiting", "airRoute"]);
const ROW_SAYS_NOTHING = Object.freeze({ mode: "ease", army: "", order: "", state: "ready", dry: 0, unitType: "", name: "", pocket: 0, beach: "", stalled: "", heldByEnemy: "", awaiting: false, airRoute: null });
export const formationRow = (formation) => {
  const row = FORMATION_ROW.map((field) => (field === "mode" ? modeOf(formation) : formation[field]));
  while (row.length > 0 && Object.prototype.hasOwnProperty.call(ROW_SAYS_NOTHING, FORMATION_ROW[row.length - 1]) && (row[row.length - 1] === undefined || row[row.length - 1] === ROW_SAYS_NOTHING[FORMATION_ROW[row.length - 1]])) row.pop();
  return row;
};
// A country view can read the entire saved roster. Avoid allocating pairs
// for every field of tens of thousands of divisions, including omitted ones.
const rowRecord = row => {
  const value = {};
  const length = Math.min(row.length, FORMATION_ROW.length);
  for (let i = 0; i < length; i++) {
    if (row[i] !== undefined) value[FORMATION_ROW[i]] = row[i];
  }
  return value;
};
// The forces as JSON writes them: as they are, but each formation a row (a record's toJSON, never called by hand).
function writtenDown() {
  return { ...this, formations: Array.isArray(this.formations) ? this.formations.map(formationRow) : [] };
}

// The forces' formations have been kept apart (separation.js seatForces): what `seated` is once they have.
export const SEATED = 1;
// (Forces with no formations have nobody to keep apart.)
const seatedOf = (value, formations) => (formations.length === 0 || Number(value) >= SEATED ? SEATED : 0);
export const emptyForces = () => read({ v: FORCES_VERSION, next: 1, formations: [], armies: [], orders: [], lines: {}, clock: 0, bases: {}, shares: {}, spots: {}, callups: [], parts: [], staffs: [], mustered: [], guessed: [], perPoint: FORMATIONS_PER_POINT, seated: SEATED, filled: [], tracks: emptyTracks(), returned: [], postures: [], holdOff: [], fleets: [], navies: [], yards: [], seas: null, wings: [], airs: [], hangars: [], drops: [], paths: [], sightings: {}, mines: [], berthed: 1 });

// What the story has told the staffs and stands until it says otherwise (`postures`, `holdOff`).
const STANDING_MOST = 2000;
const POSTURE_WORDS = Object.freeze(["defend", "attack", "all-out"]);
export const posturesOf = (value) => {
  const kept = new Map();
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    if (!owner || !POSTURE_WORDS.includes(entry?.posture) || (!kept.has(owner.toLowerCase()) && kept.size >= STANDING_MOST)) continue;
    // (The newest said stands; the name as it was first spelled.)
    kept.set(owner.toLowerCase(), { owner: kept.get(owner.toLowerCase())?.owner ?? owner, posture: entry.posture, since: clean(entry?.since, 40) });
  }
  return [...kept.values()];
};
export const holdOffOf = (value) => {
  const kept = new Map();
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const regionId = clean(entry?.regionId, 80);
    const key = `${owner.toLowerCase()}|${regionId}`;
    if (!owner || !regionId || (!kept.has(key) && kept.size >= STANDING_MOST)) continue;
    kept.set(key, { owner, regionId, since: clean(entry?.since, 40) });
  }
  return [...kept.values()];
};

// The formations stood down and not yet sent home (`returned`): a country once, its strength summed.
const RETURNED_MOST = 4000;
export const returnedOf = (value) => {
  const kept = new Map();
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const strength = Number(entry?.strength);
    if (!owner || !(strength > 0) || !Number.isFinite(strength)) continue;
    const key = owner.toLowerCase();
    if (!kept.has(key) && kept.size >= RETURNED_MOST) continue;
    const known = kept.get(key);
    kept.set(key, { owner: known?.owner ?? owner, strength: round((known?.strength ?? 0) + strength, 100) });
  }
  return [...kept.values()];
};

// The procurement desk and the running army use the same reported strength.
export const reportedStrength = value => round(value, 100);

// A formation read through its bounds, from a record or a row (formationRow); null where it is none.
const airRouteOf = (route) => {
  if (!isRecord(route)) return null;
  const wing = clean(route.wing, 40);
  const destination = clean(route.destination, 80);
  const to = pointOf(route.to);
  return wing && destination && to ? { wing, destination, to } : null;
};

export const formationRecord = (given) => {
  const value = Array.isArray(given) ? rowRecord(given) : given;
  if (!isRecord(value)) return null;
  const id = clean(value.id, 40);
  const owner = clean(value.owner);
  const at = pointOf(value);
  if (!id || !owner || !at) return null;
  const kind = LAND_KINDS.includes(value.kind) ? value.kind : "infantry";
  const strength = numberIn(value.strength, 0, FULL_STRENGTH, FULL_STRENGTH);
  if (!(strength > 0)) return null;
  const mode = modeOf(value);
  const airRoute = value.state === "flying" && airRouteOf(value.airRoute);
  return {
    ...(airRoute ? { airRoute } : {}),
    id,
    owner,
    kind,
    unitType: clean(value.unitType, 60),
    name: clean(value.name, 80),
    lng: at[0],
    lat: at[1],
    strength: reportedStrength(strength),
    stock: round(numberIn(value.stock, 0, 60, 0), 100),
    tired: round(numberIn(value.tired, 0, 1, 0), 1000),
    works: round(numberIn(value.works, 0, BASE_WORKS_MOST, 0), 100),
    ...(mode !== "ease" ? { mode } : {}),
    // Only a regular draft still waiting for its first assignment is eligible.
    ...(value.awaiting === true && !value.army && !value.order && { awaiting: true }),
    army: clean(value.army, 40),
    order: clean(value.order, 40),
    state: FORMATION_STATES.includes(value.state) ? value.state : "ready",
    ...(value.order && value.stalled === value.order ? { stalled: clean(value.order, 40) } : {}),
    ...(value.order && value.heldByEnemy === value.order ? { heldByEnemy: clean(value.order, 40) } : {}),
    dry: Math.round(numberIn(value.dry, 0, 3650, 0)),
    // The days it has been shut in a pocket (pockets.js), where it is.
    ...(Number(value.pocket) > 0 ? { pocket: Math.round(numberIn(value.pocket, 0, 3650, 0)) } : {}),
    // The region it came ashore in from the sea, while nothing reaches it by land (naval.js supplyOverBeach).
    ...(clean(value.beach, 80) ? { beach: clean(value.beach, 80) } : {}),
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
  const path = pathOf(value.path);
  const via = to ? viaOf(value.via, to) : null;
  const slots = slotsOf(value.slots, units);
  const arrows = arrowsOf(value.arrows, units);
  // (Along an arrow of its own, the places it turns at: those between where it stood and its end.)
  const passed = via ? passedOf(value.passed, units, via.length) : arrows ? passedOf(value.passed, units, (unit) => (arrows[unit]?.length ?? 2) - 2) : null;
  const bearing = Number(value.bearing);
  const lanes = lanesOf(value.lanes, units);
  const regions = [...new Set(list(value.regions).map((region) => clean(region)).filter(Boolean))].slice(0, ORDER_REGIONS_MOST);
  const notes = list(value.notes).map((entry) => ({ date: clean(entry?.date, 40), text: clean(entry?.text, NOTE_TEXT_MOST) })).filter((entry) => entry.text).slice(-ORDER_NOTES_MOST);
  const shape = formationKindOf(value.shape);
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
    // The way there, where the player drew it: its places in turn, and how many of them each formation has got to.
    ...(via ? { via } : {}),
    ...(passed ? { passed } : {}),
    // A line to form up along, in place of the one place.
    ...(path ? { path } : {}),
    // Each formation's own place, where the player drew the formation they are to stand in (the war room's
    // Formation tool: formationShape.js). Each goes to its own; one with none goes where the line puts it.
    ...(slots ? { slots } : {}),
    // Each formation's own arrow, where the player drew an advance (the war room's Advance: advance.js): it goes
    // along its own, by the places it turns at, to its own place (`slots`, the arrow's end).
    ...(arrows ? { arrows } : {}),
    // The way its formations face as they go (degrees from north): the engine's, kept so that a line keeps its order.
    ...(Number.isFinite(bearing) ? { bearing: round(((bearing % 360) + 360) % 360, 10) } : {}),
    // How far across that way each goes, where they go abreast: the engine's, kept so that nobody changes lanes.
    ...(lanes ? { lanes } : {}),
    regions,
    line: clean(value.line, 64),
    target: clean(value.target),
    pace: value.pace === "forced" ? "forced" : "normal",
    trespass: value.trespass === true,
    stand: value.stand === true,
    // The countries at peace with its owner it goes against, an incursion on each (parties.js incursionsOf): the
    // engine's own reading, kept from the morning it was first taken up (run.js markIncursions). Never the asker's.
    ...(Array.isArray(value.against) ? { against: [...new Set(value.against.map((name) => clean(name)).filter(Boolean))].slice(0, AGAINST_MOST) } : {}),
    // Why its formations left their way on the way, the newest last (intent.js): [{ date, text }], said by names.
    ...(notes.length > 0 ? { notes } : {}),
    // The formation it is part of, where a country nobody plays deployed its troops in one (deploy.js), and the place
    // it was laid out at, by its name: told in words (formationNames.js formationPhrase), never as it is kept.
    ...(shape ? { shape, shapeAt: clean(value.shapeAt, 80) } : {}),
    // The Board's operation it carries out, by the operation's id (operations.js), where it was given for one.
    ...(clean(value.operation, 160) ? { operation: clean(value.operation, 160) } : {}),
    state,
    reason: clean(value.reason, 200),
    closed: clean(value.closed, 40),
    ...(value.frontSelection === true && { frontSelection: true }),
    ...(Array.isArray(value.commands) ? { commands: [...new Set(value.commands.map(id => clean(id, 40)).filter(Boolean))].slice(0, ARMIES_MOST) } : {}),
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

// The ground as the tree's painted leaves (ground.js writeTree): what cannot be read is dropped. Past this many
// numbers in all, a region is left out whole, never cut inside.
const TREE_NUMBERS_MOST = 8000000;
const NAMES_MOST = 4000;
const wholeNumbers = (value, most = Infinity) => {
  const numbers = list(value).slice(0, most).map(Number);
  return numbers.every((number) => Number.isInteger(number) && number >= 0) && numbers.length % 2 === 0 ? numbers : null;
};
// A list of leaves as a world keeps it ({ c, h }: `c` made small, letters of a URL's Base64, or the numbers
// themselves: tree/painted.js packCells), or null.
const PACKED = /^[A-Za-z0-9_-]+$/;
const cellsRowOf = (row) => {
  const c = typeof row?.c === "string" ? (PACKED.test(row.c) ? row.c : null) : wholeNumbers(row?.c);
  const h = wholeNumbers(row?.h);
  return c && h && c.length > 0 && h.length > 0 ? { c, h } : null;
};
const treeOf = (value) => {
  if (!isRecord(value) || !isRecord(value.regions)) return null;
  const names = list(value.names).slice(0, NAMES_MOST).map((name) => clean(name));
  const regions = {};
  let kept = 0;
  for (const [region, row] of Object.entries(value.regions)) {
    const id = clean(region, 80);
    if (!id || !isRecord(row)) continue;
    const own = cellsRowOf(row);
    const side = isRecord(row.s) ? cellsRowOf(row.s) : null;
    if (!own && !side) continue;
    const numbers = (own ? own.c.length + own.h.length : 0) + (side ? side.c.length + side.h.length : 0);
    if (kept + numbers > TREE_NUMBERS_MOST) continue;
    kept += numbers;
    regions[id] = { ...(own ?? {}), ...(side ? { s: side } : {}) };
  }
  return { v: 1, names, regions };
};
// The last run's days (ground.js writeDays): { v, first, names, from: { regionId: { b, c, h } }, d: [{ regionId: { b?,
// c, h, f? } }, ...] }, or null. Kept within twice the most a run writes; past it, none.
const daysOf = (value) => {
  if (!isRecord(value) || !isRecord(value.from) || !Array.isArray(value.d)) return null;
  const names = list(value.names).slice(0, NAMES_MOST).map((name) => clean(name));
  let kept = 0;
  const from = {};
  for (const [region, row] of Object.entries(value.from)) {
    const id = clean(region, 80);
    const b = Math.round(Number(row?.b));
    if (!id || !(b >= 0)) continue;
    const cells = cellsRowOf(row);
    kept += cells ? cells.c.length + cells.h.length : 0;
    from[id] = { b, ...(cells ?? {}) };
  }
  const d = value.d.slice(0, 3660).map((day) => {
    const out = {};
    for (const [region, row] of Object.entries(isRecord(day) ? day : {})) {
      const id = clean(region, 80);
      if (!id || !from[id]) continue;
      const b = row?.b === undefined || row?.b === null ? -1 : Math.round(Number(row.b));
      const cells = cellsRowOf(row);
      const f = wholeNumbers(row?.f);
      if (!cells && !(b >= 0)) continue;
      kept += cells ? cells.c.length + cells.h.length : 0;
      out[id] = { ...(b >= 0 ? { b } : {}), ...(cells ?? {}), ...(f && cells ? { f } : {}) };
    }
    return out;
  });
  if (kept > 2 * DAYS_NUMBERS_MOST) return null;
  return { v: 1, first: Math.max(0, Math.round(Number(value.first) || 0)), names, from, d };
};
// Of a world written before the ground tree, its ground as it kept it then (oldGround.js reads it): each region's rows
// as they are, numbers and names, for the tree to read once. Past this many numbers in all, a region is left out
// whole.
const CLAIMS_NUMBERS_MOST = 8000000;
const plainOf = (value, depth = 0) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value) && depth < 6) return value.map((entry) => plainOf(entry, depth + 1));
  return null;
};
const countOf = (value) => (Array.isArray(value) ? value.reduce((sum, entry) => sum + countOf(entry), 0) : 1);
const claimsOf = (value) => {
  const out = {};
  let kept = 0;
  for (const [region, rows] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region, 80);
    if (!id || !Array.isArray(rows)) continue;
    const plain = rows.filter((row) => Array.isArray(row) && clean(row[0])).map((row) => plainOf(row));
    const numbers = countOf(plain);
    if (plain.length === 0 || kept + numbers > CLAIMS_NUMBERS_MOST) continue;
    kept += numbers;
    out[id] = plain;
  }
  return out;
};
// A pocket's shape as the map draws it (a MultiPolygon's coordinates, Game/Map/forcesFillShapes.js), rounded to about
// a metre and kept within so many corners, polygons and rings: what lies past them is left out. null where it
// cannot be one; an empty one is kept as [] (worked out, and nothing to draw).
const SHAPE_POINTS_MOST = 12000;
const SHAPE_POLYGONS_MOST = 200;
const SHAPE_RINGS_MOST = 64;
export const shapeOf = (value) => {
  if (!Array.isArray(value)) return null;
  const out = [];
  let points = 0;
  for (const polygon of value.slice(0, SHAPE_POLYGONS_MOST)) {
    const rings = [];
    for (const ring of list(polygon).slice(0, SHAPE_RINGS_MOST)) {
      const kept = [];
      for (const point of list(ring)) {
        const lng = Number(point?.[0]);
        const lat = Number(point?.[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
        kept.push([round(lng, 1e5), round(lat, 1e5)]);
      }
      if (kept.length < 4 || points + kept.length > SHAPE_POINTS_MOST) {
        if (rings.length === 0) break;
        continue;
      }
      points += kept.length;
      rings.push(kept);
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
};

// Each region's holder in the records its ground was laid over, and how much of it each holds: only for regions
// with ground taken in them.
const basesOf = (value, claims) => {
  const out = {};
  for (const [region, holder] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region);
    if (id && claims[id]) out[id] = clean(holder);
  }
  return out;
};
const SHARES_HOLDERS_MOST = 16;
const sharesOf = (value, claims) => {
  const out = {};
  for (const [region, split] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region);
    if (!id || !claims[id] || !isRecord(split)) continue;
    const each = {};
    for (const [name, share] of Object.entries(split).slice(0, SHARES_HOLDERS_MOST)) {
      const holder = clean(name);
      const amount = Number(share);
      if (holder && amount > 0 && amount <= 1) each[holder] = round(amount, 1e4);
    }
    if (Object.keys(each).length > 0) out[id] = each;
  }
  return out;
};

const SPOTS_MOST = 4;
const spotsOf = (value, claims) => {
  const out = {};
  for (const [region, split] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region);
    if (!id || !claims[id] || !isRecord(split)) continue;
    const each = {};
    for (const [name, spots] of Object.entries(split).slice(0, SHARES_HOLDERS_MOST)) {
      const holder = clean(name);
      const kept = list(spots).filter((spot) => Array.isArray(spot) && spot.length === 2 && spot.every(Number.isFinite)).slice(0, SPOTS_MOST).map(([lng, lat]) => [round(lng, 1e4), round(lat, 1e4)]);
      if (holder && kept.length > 0) each[holder] = kept;
    }
    if (Object.keys(each).length > 1) out[id] = each;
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
    // Keep distinct batches when the player chooses different destinations
    // or muster towns on the same day. Old drafts have no fixed destination.
    const unitType = clean(entry?.unitType, 60);
    const destination = clean(entry?.destination, 40);
    const near = pointOf(entry?.near);
    const key = JSON.stringify([owner, unitType, clean(entry?.since, 40), destination, near]);
    if (!owner || seen.has(key) || !(want > raised)) continue;
    seen.add(key);
    out.push({ owner, since: clean(entry?.since, 40), want, raised, ...(destination && { destination }), ...(near ? { near } : {}), ...(unitType ? { unitType } : {}) });
  }
  return out;
};

// The parts of formations a staff or the story laid out that wait to step off (deploy.js): [{ due, owner, by, units,
// order, marks, under }], the date each steps off on, whose and given by whom, the formations it is for, the order it
// gives them then (as an order is kept, without its id or its life), the formation it is part of ({ shape, shapeAt }),
// and the order each formation stands under while it waits ({ unitId: orderId }). Kept from turn to turn: a part whose
// day fell in the next turn was lost, and its formations stood at their jump-off for good.
const PARTS_MOST = 600;
// What a part waits on (formationKinds.js later; deploy.js): { kind: "ring", at }, { kind: "drawn", units }, or
// { kind: "advanced", units, from, km }; null for none.
const partWhenOf = (value) => {
  if (!isRecord(value)) return null;
  if (value.kind === "ring") {
    const at = pointOf(value.at);
    return at ? { kind: "ring", at } : null;
  }
  if (value.kind !== "advanced" && value.kind !== "drawn") return null;
  const units = [...new Set(list(value.units).map((unit) => clean(unit, 40)).filter(Boolean))].slice(0, ORDER_UNITS_MOST);
  if (units.length === 0) return null;
  if (value.kind === "drawn") return { kind: "drawn", units };
  return { kind: "advanced", units, from: units.map((_, at) => pointOf(list(value.from)[at])), km: round(numberIn(value.km, 0, 10000, 0), 100) };
};
const PART_ORDER_FIELDS = Object.freeze(["kind", "to", "via", "path", "slots", "arrows", "regions", "line", "target", "pace", "trespass", "stand"]);
const partsOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    if (out.length >= PARTS_MOST) break;
    const owner = clean(entry?.owner);
    const units = [...new Set(list(entry?.units).map((unit) => clean(unit, 40)).filter(Boolean))].slice(0, ORDER_UNITS_MOST);
    const record = orderRecord({ ...(isRecord(entry?.order) ? entry.order : {}), id: "part", owner, units });
    if (!owner || units.length === 0 || !record) continue;
    const order = Object.fromEntries(PART_ORDER_FIELDS.filter((field) => record[field] !== undefined).map((field) => [field, record[field]]));
    const shape = formationKindOf(entry?.marks?.shape);
    const under = {};
    for (const unit of units) {
      const id = clean(entry?.under?.[unit], 40);
      if (id) under[unit] = id;
    }
    // (`after`: how many days off it is, where a copy of the war trying a plan is told so: planner.js. Never saved.)
    const after = Number(entry?.after);
    out.push({ due: clean(entry?.due, 40), ...(Number.isFinite(after) && after >= 0 ? { after: Math.round(after) } : {}), owner, by: ORDER_GIVERS.includes(entry?.by) ? entry.by : "staff", units, order, marks: shape ? { shape, shapeAt: clean(entry?.marks?.shapeAt, 80) } : {}, under, ...(partWhenOf(entry?.when) ? { when: partWhenOf(entry.when) } : {}) });
  }
  return out;
};

// What each staff of a country nobody plays last did (staff.js), kept from turn to turn: [{ owner, looked, foes,
// struck, mobilised }], the date it last looked at its war, whom it was fighting then and who was making an incursion
// on it (each their names as compared, joined by "|"), and the date it last called men up beyond what it keeps (a
// mobilisation, staff.js). Each turn's run began with every staff looking on its first day, whenever it had looked
// last: what a staff had just decided (a withdrawal, a line) was decided again, often otherwise.
const STAFFS_MOST = 4000;
// (What a commander's look reads of how the war moved since the last: planner.js LAST_LOOK_NAMES. Named here too, so
// this file imports nothing of the commander's.)
const LAST_LOOK = Object.freeze(["home", "taken", "strength"]);
// (And the joint plan its commander gave, which stands until it next looks: jointStaff.js JOINT_PLAN_NAMES, named here
// too. { plan, at }: `at` the region it is aimed at, by its id, where it is aimed at one.)
const JOINT_PLANS = Object.freeze(["landing", "blockade", "air-thrust", "interdict", "sea-battle", "cut-supply"]);
const staffsOf = (value) => {
  const out = [];
  const seen = new Set();
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const key = owner.toLowerCase();
    if (!owner || seen.has(key) || out.length >= STAFFS_MOST) continue;
    seen.add(key);
    const record = { owner, looked: clean(entry?.looked, 40), foes: clean(entry?.foes, 2000), struck: clean(entry?.struck, 2000) };
    const mobilised = clean(entry?.mobilised, 40);
    // (How its war stood at its commander's last look, each a share from 0 to 1: all of them, or none.)
    const last = isRecord(entry?.last) && LAST_LOOK.every((name) => Number.isFinite(Number(entry.last[name])))
      ? Object.fromEntries(LAST_LOOK.map((name) => [name, Math.max(0, Math.min(1, Number(entry.last[name])))]))
      : null;
    const joint = isRecord(entry?.joint) && JOINT_PLANS.includes(entry.joint.plan) ? { plan: entry.joint.plan, ...(clean(entry.joint.at, 80) ? { at: clean(entry.joint.at, 80) } : {}) } : null;
    out.push({ ...record, ...(mobilised ? { mobilised } : {}), ...(last ? { last } : {}), ...(joint ? { joint } : {}) });
  }
  return out;
};

// What fell in the last turn for being surrounded (taking.js fillSurrounded), a pocket each: [{ at, from, to,
// regions, whole, shape? }], the date it fell, who lost it and who took it, the regions it took in and of those
// the ones it took wholly, and the shape of all of it as the map draws it (forcesFillShapes.js, a MultiPolygon's
// coordinates). Only the last turn's are kept: the map shows each closing in once (Game/Map/ForcesLayers.jsx).
const FILLED_MOST = 200;
const FILLED_REGIONS_MOST = 64;
const filledOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    const at = clean(entry?.at, 40);
    const from = clean(entry?.from);
    const to = clean(entry?.to);
    const regions = [...new Set(list(entry?.regions).map((id) => clean(id, 80)).filter(Boolean))].slice(0, FILLED_REGIONS_MOST);
    if (!to || regions.length === 0 || out.length >= FILLED_MOST) continue;
    const whole = [...new Set(list(entry?.whole).map((id) => clean(id, 80)))].filter((id) => regions.includes(id));
    const shape = shapeOf(entry?.shape);
    out.push({ at, from, to, regions, whole, ...(shape ? { shape } : {}) });
  }
  return out;
};
// Who has been given its peacetime army (and whose was raised on a guess): each name once, however it is spelled.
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
// What a point of weight stood for when the armies of the world were raised: as written, else, where there are
// armies already (somebody given one, or formations standing), what it was before it was written (muster.js
// FORMATIONS_PER_POINT_FIRST); where there are none, the game's own.
const perPointOf = (value, mustered, formations) => {
  const written = Number(value);
  if (Number.isFinite(written) && written > 0) return Math.min(written, 1000);
  return mustered.length > 0 || formations.length > 0 ? FORMATIONS_PER_POINT_FIRST : FORMATIONS_PER_POINT;
};

// The forces of a world as they are kept: every part read through its bounds,
// a formation under an order that is gone under none, an army with nobody in
// it dropped. The same record back when nothing in it had to change is not
// promised: compare what matters.
export const normalizeForces = (value) => {
  if (!isRecord(value)) return emptyForces();
  if (READ.has(value)) return value;
  if (READ_FROM.has(value)) return READ_FROM.get(value);
  const done = readForces(value);
  READ_FROM.set(value, done);
  return done;
};
const readForces = (value) => {
  const seen = new Set();
  const formations = [];
  // (Forces raised when a point stood for more formations than it does now are read whole: they are brought down to
  // what they would be given now by begin.js, those idle at home first, and cut at the most a world keeps here they
  // lost whoever came last in the list, in the field or not.)
  const most = Number(value.perPoint) > FORMATIONS_PER_POINT ? Infinity : FORMATIONS_MOST;
  for (const entry of list(value.formations)) {
    const formation = formationRecord(entry);
    if (!formation || seen.has(formation.id) || formations.length >= most) continue;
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
  const receiving = new Set();
  const manned = new Set(formations.map((formation) => formation.army).filter(Boolean));
  const armies = [];
  for (const entry of list(value.armies)) {
    const army = armyOf(entry);
    if (!army || armyIds.has(army.id) || !manned.has(army.id) || armies.length >= ARMIES_MOST) continue;
    if (entry.reinforce === true && !receiving.has(army.owner.toLowerCase())) {
      receiving.add(army.owner.toLowerCase());
      army.reinforce = true;
    }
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
  const fleets = fleetsOf(value.fleets, seen);
  // (A fleet's id is never used again either.)
  for (const fleet of fleets) {
    const number = Number(/(\d+)$/.exec(fleet.id)?.[1]);
    if (Number.isFinite(number) && number >= next) next = number + 1;
  }
  // (The ground as the tree keeps it; a world written before keeps its records until they are read into the tree.)
  const tree = treeOf(value.tree);
  const claims = tree ? {} : claimsOf(value.claims);
  const days = tree ? daysOf(value.days) : null;
  const ofGround = tree ? Object.fromEntries(Object.keys(tree.regions).map((id) => [id, true])) : claims;
  const mustered = musteredOf(value.mustered);
  const guessed = musteredOf(value.guessed);
  const known = knownOf(value.known);
  const sent = [...new Set(list(value.sent).map((id) => clean(id, 160)).filter(Boolean))].slice(0, SENT_MOST);
  const feints = feintsOf(value.feints);
  for (const feint of feints) {
    const number = Number(/(\d+)$/.exec(feint.id)?.[1]);
    if (Number.isFinite(number) && number >= next) next = number + 1;
  }
  const wings = wingsOf(value.wings, new Set(fleets.map((fleet) => fleet.id)));
  for (const wing of wings) {
    const number = Number(/(\d+)$/.exec(wing.id)?.[1]);
    if (Number.isFinite(number) && number >= next) next = number + 1;
  }
  // (The ways of the fleets are kept with those of the formations.)
  const tracked = new Set([...seen, ...fleets.map((fleet) => fleet.id)]);
  return read({ v: FORCES_VERSION, next, formations, armies, orders, lines: linesOf(value.lines), clock: Math.round(numberIn(value.clock, 0, 1e7, 0)), ...(tree ? { tree } : {}), ...(Object.keys(claims).length > 0 ? { claims } : {}), ...(days ? { days } : {}), bases: basesOf(value.bases, ofGround), shares: sharesOf(value.shares, ofGround), spots: spotsOf(value.spots, ofGround), callups: callupsOf(value.callups), parts: partsOf(value.parts), staffs: staffsOf(value.staffs), mustered, guessed, perPoint: perPointOf(value.perPoint, mustered, formations), seated: seatedOf(value.seated, formations), filled: filledOf(value.filled), tracks: tracksOf(value.tracks, tracked), returned: returnedOf(value.returned), postures: posturesOf([...stancesOf(value.stances), ...staffStancesOf(value.staffs), ...list(value.postures)]), holdOff: holdOffOf(value.holdOff), fleets, navies: musteredOf(value.navies), yards: yardsOf(value.yards), seas: seasOf(value.seas), wings, airs: musteredOf(value.airs), hangars: hangarsOf(value.hangars), drops: dropsOf(value.drops, seen), paths: pathsOf(value.paths), sightings: sightingsOf(value.sightings, new Set(fleets.map((fleet) => fleet.id))), mines: minesOf(value.mines), berthed: fleets.length === 0 || Number(value.berthed) >= 1 ? 1 : 0, ...(sent.length > 0 ? { sent } : {}), ...(feints.length > 0 ? { feints } : {}), ...(known.length > 0 ? { known } : {}), ...strikesKept(value.strikes, seen, fleets) });
};
// The Board's operations kept as sent: as many as the Boards hold.
const SENT_MOST = 240;
// A save's stances from before they were postures (`stances`, { country: posture }: a scenario's fronts stood them),
// read as postures standing from the game's first day: [{ owner, posture, since: "" }]. Postures of the same
// country written after them stand over them (posturesOf).
const stancesOf = (value) => Object.entries(isRecord(value) ? value : {}).map(([owner, posture]) => ({ owner, posture, since: "" }));
// (And a staff's record from when it kept the stance it was told itself (`staffs[].stance`): read as a posture the same
// way. What the story told a staff is kept in one place, `postures`.)
const staffStancesOf = (value) => list(value).filter((entry) => clean(entry?.owner) && entry?.stance).map((entry) => ({ owner: entry.owner, posture: entry.stance, since: "" }));

// The diversions drawn to be stolen, read through their bounds: so many a country at most.
export const FEINTS_PER_OWNER_MOST = 6;
const FEINTS_MOST = 120;
const feintsOf = (value) => {
  const out = [];
  const ids = new Set();
  const count = new Map();
  for (const entry of list(value)) {
    const id = clean(entry?.id, 40);
    const owner = clean(entry?.owner);
    const way = pathOf(entry?.way);
    const key = owner.toLowerCase();
    if (!id || !owner || !way || ids.has(id) || (count.get(key) ?? 0) >= FEINTS_PER_OWNER_MOST || out.length >= FEINTS_MOST) continue;
    ids.add(id);
    count.set(key, (count.get(key) ?? 0) + 1);
    out.push({ id, owner, way, troops: Math.round(numberIn(entry?.troops, 1, ORDER_UNITS_MOST, 1)), at: clean(entry?.at, 40) });
  }
  return out;
};

// The forces with a diversion drawn for a country: [forces, feint], the forces as they were where it has no way or
// no room for another.
export const withFeint = (forces, { owner, way, troops = 1, at = "" } = {}) => {
  const all = normalizeForces(forces);
  const name = clean(owner);
  const drawn = pathOf(way);
  const own = list(all.feints).filter((feint) => feint.owner.toLowerCase() === name.toLowerCase());
  if (!name || !drawn || own.length >= FEINTS_PER_OWNER_MOST) return [forces, null];
  const next = { ...all };
  const feint = { id: mint(next, "d"), owner: name, way: drawn, troops: Math.round(numberIn(troops, 1, ORDER_UNITS_MOST, 1)), at: clean(at, 40) };
  next.feints = [...list(all.feints), feint];
  return [normalizeForces(next), feint];
};

// The forces without one of a country's diversions.
export const withoutFeint = (forces, owner, id) => {
  const all = normalizeForces(forces);
  const mine = (feint) => feint.owner.toLowerCase() === clean(owner).toLowerCase() && feint.id === clean(id, 40);
  if (!list(all.feints).some(mine)) return forces;
  const { feints: _feints, ...rest } = all;
  const left = list(all.feints).filter((feint) => !mine(feint));
  return normalizeForces(left.length > 0 ? { ...rest, feints: left } : rest);
};

// Other countries' plans as a government's agents carried them off (intel.js knownPlans), read through their bounds:
// [{ id, owner, kind, by, shape, shapeAt, regions, target, troops, ways }].
const KNOWN_MOST = 120;
const KNOWN_WAYS_MOST = 4;
const knownOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    if (out.length >= KNOWN_MOST) break;
    const owner = clean(entry?.owner);
    const kind = ORDER_KINDS.includes(entry?.kind) ? entry.kind : "";
    if (!owner || !kind) continue;
    const ways = list(entry.ways).map(pathOf).filter(Boolean).slice(0, KNOWN_WAYS_MOST);
    out.push({
      id: clean(entry.id, 40) || `known:${out.length}`,
      owner,
      kind,
      by: ORDER_GIVERS.includes(entry.by) ? entry.by : "staff",
      shape: formationKindOf(entry.shape),
      shapeAt: clean(entry.shapeAt, 80),
      regions: [...new Set(list(entry.regions).map((region) => clean(region)).filter(Boolean))].slice(0, ORDER_REGIONS_MOST),
      target: clean(entry.target),
      troops: Math.round(numberIn(entry.troops, 0, ORDER_UNITS_MOST, 0)),
      ways,
    });
  }
  return out;
};

// The forces as one government is sent them, with what its agents carried off of other countries' plans.
export const withKnownPlans = (forces, plans) => {
  const known = knownOf(plans);
  const { known: _before, ...rest } = normalizeForces(forces);
  return read(known.length > 0 ? { ...rest, known } : rest);
};

// Ships a country is building: [{ owner, kind, unitType?, since, days, near? }] (`kind` its role, `unitType` its type), each launched as a fleet `days` after `since`.
// Only Modern Day contracts carry paid work. Older saves convert their
// elapsed time once when the first industrial morning is settled.
const progressOf = entry => Number.isSafeInteger(entry.work) && entry.work >= 0 && entry.work <= 3650000
  ? { work: entry.work, ...(entry.paused === true && { paused: true }) } : {};

const yardsOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const kind = roleOf(entry?.kind);
    const unitType = clean(entry?.unitType, 60);
    const days = Math.round(numberIn(entry?.days, 0, 3650, -1));
    if (!owner || !kind || days < 0 || out.length >= YARDS_MOST) continue;
    const near = pointOf(entry?.near);
    out.push({ owner, kind, ...(unitType ? { unitType } : {}), since: clean(entry?.since, 40), days, ...progressOf(entry), ...(near ? { near } : {}) });
  }
  return out;
};

// What the last run's fleets did at sea (naval.js seaResult): its battles, the blockades pressed and the water each
// side commanded at its end, for the turn to keep and tell and the map to draw. null where nothing was fought at sea.
const SEA_BATTLES_MOST = 40;
const BLOCKADED_MOST = 40;
const seasOf = (value) => {
  if (!isRecord(value)) return null;
  const battles = list(value.battles).filter(isRecord).slice(-SEA_BATTLES_MOST);
  const blockades = list(value.blockades).filter((entry) => isRecord(entry) && clean(entry.country)).slice(0, BLOCKADED_MOST);
  // (The water each warship commanded was kept here for the map's discs: drawn no more, kept no more.)
  // (Fleets a save kept on land, moved or struck off as it was first read and not yet told: begin.js berthFleets. The
  // run that next fights tells them, dated; told, they are kept no more.)
  const log = list(value.log).filter((entry) => isRecord(entry) && (entry.k === "berthed" || entry.k === "struck") && !clean(entry.date) && clean(entry.owner))
    .slice(0, BERTH_NOTES_MOST).map((entry) => ({ k: entry.k, owner: clean(entry.owner), name: clean(entry.name, 80), kind: clean(entry.kind, 40) }));
  return { battles, blockades, ...(log.length > 0 ? { log } : {}) };
};
const BERTH_NOTES_MOST = 60;

// The strikes from outside the countries' own forces that wait for time to pass (strikeOrders.js): kept only where
// there are any, those naming units only while they are there.
const strikesKept = (value, formations, fleets) => {
  if (!Array.isArray(value) || value.length === 0) return {};
  const strikes = strikesOf(value, new Set([...formations, ...fleets.map((fleet) => fleet.id)]));
  return strikes.length > 0 ? { strikes } : {};
};

// Formations a player asked flown into a region as time next passes (ops.js airborne): [{ owner, units, region, at }],
// those of formations still kept (`formations`, a Set of ids).
const DROPS_MOST = 60;
const dropsOf = (value, formations) => {
  const out = [];
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const units = list(entry?.units).map((id) => clean(id, 40)).filter((id) => id && (!formations || formations.has(id)));
    const region = clean(entry?.region, 80);
    const at = pointOf(entry?.at);
    if (!owner || units.length === 0 || !region || !at || out.length >= DROPS_MOST) continue;
    out.push({ owner, units, region, at });
  }
  return out;
};

// The hidden fleets (submarines) each country may see, as the last run left them (sight.js hiddenSeen): { [name]: [ids] },
// only ids still afloat.
const sightingsOf = (value, fleets) => {
  const out = {};
  if (!isRecord(value)) return out;
  for (const [name, ids] of Object.entries(value).slice(0, 400)) {
    const kept = list(ids).map((id) => clean(id, 40)).filter((id) => fleets.has(id));
    if (clean(name) && kept.length > 0) out[clean(name)] = [...new Set(kept)];
  }
  return out;
};

// The minefields on the sea lanes (mines.js): [{ id, owner, a, b, strength, since }].
const minesOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    const a = pointOf(entry?.a);
    const b = pointOf(entry?.b);
    const strength = Math.round(numberIn(entry?.strength, 0, 100, 0));
    if (!clean(entry?.id, 40) || !clean(entry?.owner) || !a || !b || !(strength > 0) || out.length >= 200) continue;
    out.push({ id: clean(entry.id, 40), owner: clean(entry.owner), a, b, strength, since: clean(entry.since, 40) });
  }
  return out;
};

// Aircraft a country is building: [{ owner, unitType, since, days, near? }].
const hangarsOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const unitType = clean(entry?.unitType, 60);
    const days = Math.round(numberIn(entry?.days, 0, 3650, -1));
    if (!owner || !unitType || days < 0 || out.length >= HANGARS_MOST) continue;
    const near = pointOf(entry?.near);
    out.push({ owner, unitType, since: clean(entry?.since, 40), days, ...progressOf(entry), ...(near ? { near } : {}) });
  }
  return out;
};

// The last run's fire between ships, shore and air: each from where it was fired to its target, on its day, and what came
// of it (airWar.js addPath). (Where the wings circled was kept here once, as `skies`, for the map's rings: drawn no
// more, kept no more.)
export const PATHS_MOST = 1200;
const PATH_KINDS = Object.freeze(["patrol", "support", "strike", "interdict", "supply", "ships", "hunt", "scout", "bombard", "coast", "airlift"]);
const pathsOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    if (!isRecord(entry) || !PATH_KINDS.includes(entry.k) || out.length >= PATHS_MOST) continue;
    const from = pointOf(entry.f);
    const to = pointOf(entry.t);
    if (!from || !to || !clean(entry.o)) continue;
    out.push({ d: Math.round(numberIn(entry.d, 0, 3650, 0)), ...(clean(entry.date, 40) ? { date: clean(entry.date, 40) } : {}), k: entry.k, o: clean(entry.o), ...(clean(entry.v) ? { v: clean(entry.v) } : {}), f: from, t: to, r: clean(entry.r, 20), n: Math.round(numberIn(entry.n, 1, 999, 1)), ...(clean(entry.by, 60) ? { by: clean(entry.by, 60) } : {}), ...(clean(entry.p) ? { p: clean(entry.p) } : {}), ...(list(entry.w).length > 0 ? { w: [...new Set(list(entry.w).map((name) => clean(name)).filter(Boolean))].slice(0, 24) } : {}) });
  }
  return out;
};

// A new id of a kind ("f" a formation, "a" an army, "o" an order), and the forces with the number spent.
const mint = (forces, letter) => {
  const id = `${letter}${forces.next}`;
  forces.next += 1;
  return id;
};

// Only newly raised formations go to the designated army. Explicit assignments
// and the place of muster always win.
export const reinforcingArmies = (armies) => new Map(armies.filter((army) => army.reinforce).map((army) => [army.owner.toLowerCase(), army.id]));

// The forces with a formation added: [forces, formation]. `forces` itself is left as it was.
export const withFormation = (forces, given, context) => {
  const [next, added] = withFormations(forces, [given], context);
  return added.length ? [next, added[0]] : [forces, null];
};

// The forces with an army made of some of a country's formations: [forces, army].
export const withArmy = (forces, { owner, name = "", general = "", units = [] } = {}, context) => {
  const wanted = new Set(list(units));
  const mine = forces.formations.filter((formation) => wanted.has(formation.id) && formation.owner === clean(owner));
  if (mine.length === 0 || forces.armies.length >= ARMIES_MOST) return [forces, null];
  const next = { ...forces };
  const army = { id: mint(next, "a"), owner: clean(owner), name: clean(name, 80), general: clean(general, 80) };
  const taken = new Set(mine.map((formation) => formation.id));
  next.formations = forces.formations.map((formation) => (taken.has(formation.id) ? formationRecord({ ...formation, army: army.id }) : formation));
  const manned = new Set(next.formations.map((formation) => formation.army));
  next.armies = [...forces.armies.filter((other) => manned.has(other.id)), army];
  inheritOrders(forces, next, taken, context);
  return [READ.has(forces) ? read(next) : next, army];
};

// The forces with an order given: [forces, order]. The formations it names (those
// of an army, where it names one) come under it and leave whatever order they
// were under; an order left with nobody under it is closed as superseded. (Those that do not march are left out of
// an order that sends them anywhere: marches.)
export const withOrder = (forces, given, { date = "" } = {}) => {
  const owner = clean(given?.owner);
  const army = clean(given?.army, 40);
  const named = new Set(list(given?.units));
  const away = sendsAway(given);
  const mine = forces.formations.filter((formation) => formation.owner === owner && (named.has(formation.id) || (army && formation.army === army)) && (!away || marches(formation)));
  if (mine.length === 0) return [forces, null];
  const next = { ...forces };
  const order = orderRecord({ ...given, id: mint(next, "o"), units: mine.map((formation) => formation.id), issued: given?.issued || date, state: "standing", reason: "", closed: "" });
  if (!order) return [forces, null];
  markArmyCommand(order, forces.formations);
  const taken = new Set(order.units);
  // (Under it they are in the mode it calls for: to take is to conquer, to attack is to attack, to hold is to defend.)
  next.formations = forces.formations.map((formation) => (taken.has(formation.id) ? formationRecord({ ...formation, order: order.id, mode: modeForOrder(order.kind, modeOf(formation)) }) : formation));
  const followed = new Set(next.formations.map((formation) => formation.order).filter(Boolean));
  next.orders = [
    ...forces.orders.map((other) => ((other.state === "standing" || other.state === "under-way") && !followed.has(other.id)
      ? { ...other, state: "stopped", reason: ORDER_REASON_TEXTS.superseded, closed: date }
      : supersedeCommand(other, order))),
    order,
  ];
  return [READ.has(forces) ? read(next) : next, order];
};

// The forces with fleets added (a navy raised, an old save's fleets carried over): [forces, fleets].
export const withFleets = (forces, given) => {
  const next = { ...forces, fleets: [...list(forces.fleets)] };
  const added = [];
  for (const entry of list(given)) {
    const fleet = fleetRecord({ state: "in-port", ...entry, id: mint(next, "f") });
    if (!fleet) continue;
    next.fleets.push(fleet);
    added.push(fleet);
  }
  return [READ.has(forces) ? read(next) : next, added];
};

// Wings added (a peacetime air force, an old save's air units carried over): [forces, wings].
export const withWings = (forces, given) => {
  const next = { ...forces, wings: [...list(forces.wings)] };
  const added = [];
  for (const entry of list(given)) {
    const wing = wingRecord({ ...entry, id: mint(next, "w") });
    if (!wing) continue;
    next.wings.push(wing);
    added.push(wing);
  }
  return [READ.has(forces) ? read(next) : next, added];
};

// Many formations added at once (a new game's armies): [forces, formations].
export const withFormations = (forces, given, context) => {
  const next = { ...forces, formations: [...forces.formations] };
  const receiving = reinforcingArmies(next.armies);
  const added = [];
  for (const entry of list(given)) {
    if (next.formations.length >= FORMATIONS_MOST) break;
    const formation = formationRecord({ ...entry, id: mint(next, "f") });
    if (!formation) continue;
    if (!formation.army) formation.army = receiving.get(formation.owner.toLowerCase()) ?? "";
    if (formation.army) delete formation.awaiting;
    next.formations.push(formation);
    added.push(formation);
  }
  if (added.some(f => f.army)) {
    inheritOrders(forces, next, new Set(added.map(f => f.id)), context);
    return [READ.has(forces) ? read(next) : next, next.formations.slice(forces.formations.length)];
  }
  return [READ.has(forces) ? read(next) : next, added];
};

// The forces as one government may have them in a shared game. Formations are
// seen by everybody, as the units on the map are: where they stand, whose they
// are, how strong. What a country has ordered its own, what it is calling up
// and who commands its armies are its own.
export const forcesForViewer = (forces, viewer) => {
  // (What another government was told its agents carried off is its own: withKnownPlans gives each its own.)
  // (Which of the Boards' operations have been sent names other countries' operations: the host's alone.)
  // (And how other countries' staffs were told to fight, and where they were told to keep out of, are theirs.)
  const { known: _known, sent: _sent, feints = [], ...all } = normalizeForces(forces);
  const mine = (owner) => clean(owner).toLowerCase() === clean(viewer).toLowerCase();
  const sightedBy = new Set(Object.entries(all.sightings).filter(([name]) => mine(name)).flatMap(([, ids]) => ids));
  return read({
    ...all,
    formations: all.formations.map((formation) => (mine(formation.owner) ? formation : { ...formation, order: "", army: "", stalled: "", heldByEnemy: "", ...(formation.awaiting && { awaiting: false }) })),
    armies: all.armies.filter((army) => mine(army.owner)),
    orders: all.orders.filter((order) => mine(order.owner)),
    callups: all.callups.filter((callup) => mine(callup.owner)),
    parts: all.parts.filter((part) => mine(part.owner)),
    staffs: all.staffs.filter((entry) => mine(entry.owner)),
    postures: all.postures.filter((entry) => mine(entry.owner)),
    holdOff: all.holdOff.filter((entry) => mine(entry.owner)),
    // (A diversion is seen by its maker, and by another only as its plan, through an agent it was fed to: known.)
    ...(feints.some((feint) => mine(feint.owner)) ? { feints: feints.filter((feint) => mine(feint.owner)) } : {}),
    // (A fleet is seen as a formation is; what it was told to do, and what it carries, are its country's. One hidden
    // until hunted, a submarine, is seen only where the viewer's side found it, or is its own side's.)
    fleets: all.fleets.filter((fleet) => mine(fleet.owner) || !fleet.hidden || sightedBy.has(fleet.id)).map((fleet) => {
      if (mine(fleet.owner)) return fleet;
      const { cargo: _cargo, ...seen } = fleet;
      return { ...seen, order: null };
    }),
    yards: all.yards.filter((entry) => mine(entry.owner)),
    // (A wing is seen at its base as a fleet in port is; its mission, its readiness and what it was asked to move to
    // are its country's, and so are the aircraft a country is building.)
    wings: all.wings.map((wing) => {
      if (mine(wing.owner)) return wing;
      const { rebase: _rebase, board: _board, ...seen } = wing;
      return { ...seen, mission: null, ready: FULL_READY };
    }),
    hangars: all.hangars.filter((entry) => mine(entry.owner)),
    drops: all.drops.filter((entry) => mine(entry.owner)),
    // (A strike waiting to land is its striker's to know of.)
    ...(all.strikes ? { strikes: all.strikes.filter((entry) => entry.by && mine(entry.by)) } : {}),
    // (A path of fire is seen by the one who fired it, the one it fell on, and those whose side found what fired it.)
    paths: all.paths.filter((path) => mine(path.o) || mine(path.v) || list(path.w).some(mine)),
    // (A minefield is seen by its layer alone.)
    mines: all.mines.filter((field) => mine(field.owner)),
    // (What it found is its own.)
    sightings: Object.fromEntries(Object.entries(all.sightings).filter(([name]) => mine(name))),
  });
};

// A world's tree with each region's leaves run through `change(regionId, cells)` (cells as tree/painted.js reads them,
// { codes, depths, names }), which gives them back changed, or null to leave the region out: written again.
const treeChanged = (tree, change) => {
  if (!tree) return { tree: null, regions: new Set() };
  const names = [];
  const table = new Map();
  const regions = {};
  for (const [id, row] of Object.entries(tree.regions)) {
    const own = change(id, readCells(row, tree.names), true);
    const side = row.s ? change(id, readCells(row.s, tree.names), false) : null;
    const ownRow = own ? writeCells(own, table, names) : null;
    const sideRow = side ? writeCells(side, table, names) : null;
    if (ownRow || sideRow) regions[id] = { ...(ownRow ?? {}), ...(sideRow ? { s: sideRow } : {}) };
  }
  return { tree: { v: 1, names, regions }, regions: new Set(Object.keys(regions)) };
};
// Leaves named again (`to(name)`: the new name, or "" to let the leaf go), and those of `holder` let go (its ground
// is the region's holder in the records').
const renamedCells = (cells, to, holder = "") => {
  const out = { codes: [], depths: [], names: [] };
  const base = clean(holder).toLowerCase();
  for (let at = 0; at < cells.codes.length; at += 1) {
    const name = clean(to(cells.names[at]));
    if (!name || (base && name.toLowerCase() === base)) continue;
    out.codes.push(cells.codes[at]);
    out.depths.push(cells.depths[at]);
    out.names.push(name);
  }
  return out.codes.length > 0 ? out : null;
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
  const bases = Object.fromEntries(Object.entries(all.bases).map(([region, holder]) => [region, is(holder) ? name : holder]));
  const shares = {};
  for (const [region, split] of Object.entries(all.shares)) {
    shares[region] = {};
    for (const [holder, share] of Object.entries(split)) shares[region][is(holder) ? name : holder] = (shares[region][is(holder) ? name : holder] ?? 0) + share;
  }
  const spots = {};
  for (const [region, split] of Object.entries(all.spots)) {
    spots[region] = {};
    for (const [holder, points] of Object.entries(split)) spots[region][is(holder) ? name : holder] = [...(spots[region][is(holder) ? name : holder] ?? []), ...points];
  }
  const renamed = (band) => {
    const owned = is(band[0]) ? [name, ...band.slice(1)] : band;
    // (A fill names those it was taken from as well.)
    return owned[1] === "fill" && Array.isArray(owned[3]) && owned[3].some(is) ? [...owned.slice(0, 3), [...new Set(owned[3].map((other) => (is(other) ? name : other)))], ...owned.slice(4)] : owned;
  };
  for (const [region, bands] of Object.entries(all.claims ?? {})) claims[region] = bands.map(renamed);
  // (The tree's and the days' holders are names in their tables: renamed there.)
  const tree = all.tree ? { ...all.tree, names: all.tree.names.map((entry) => (is(entry) ? name : entry)) } : null;
  const days = all.days ? { ...all.days, names: all.days.names.map((entry) => (is(entry) ? name : entry)) } : null;
  return read({
    ...all,
    formations: all.formations.map((formation) => swap(formation)),
    armies: all.armies.map((army) => swap(army)),
    orders: all.orders.map((order) => swap(swap(order), "target")),
    callups: all.callups.map((callup) => swap(callup)),
    parts: all.parts.map((part) => ({ ...swap(part), order: swap(part.order, "target") })),
    staffs: all.staffs.map((entry) => swap(entry)),
    ...(tree ? { tree } : {}),
    ...(days ? { days } : {}),
    ...(Object.keys(claims).length > 0 ? { claims } : {}),
    bases,
    shares,
    spots,
    mustered: musteredOf(all.mustered.map((entry) => (is(entry) ? name : entry))),
    filled: all.filled.map((entry) => swap(swap(entry, "from"), "to")),
    postures: all.postures.map((entry) => swap(entry)),
    holdOff: all.holdOff.map((entry) => swap(entry)),
    returned: all.returned.map((entry) => swap(entry)),
    ...(all.feints ? { feints: all.feints.map((entry) => swap(entry)) } : {}),
    fleets: all.fleets.map((fleet) => {
      const owned = swap(fleet);
      return owned.order && is(owned.order.against) ? { ...owned, order: { ...owned.order, against: name } } : owned;
    }),
    navies: musteredOf(all.navies.map((entry) => (is(entry) ? name : entry))),
    yards: all.yards.map((entry) => swap(entry)),
    wings: all.wings.map(wing => swap(wing)),
    airs: musteredOf(all.airs.map(entry => is(entry) ? name : entry)),
    hangars: all.hangars.map(entry => swap(entry)),
    drops: all.drops.map(entry => swap(entry)),
  });
};

// The forces once a country or a group has ended (gameState.js dissolvePolity, the one door a polity leaves by: an
// event's dissolve, a state dissolved in defeat). Its formations, armies, orders and call-ups leave the map with it.
// Its ground, region by region, is its heir's there (`heirOf(regionId)`: the power its land in that region went
// to, "" for none), else its holder's in the records now (`holderOf(regionId)`, read after its land was settled):
// ground it held in another's region goes back to that region's holder. A region of its that went to an heir keeps
// the parts others hold in it: its ground is laid over the heir from now on (bases), not handed over whole.
export const withoutPolityInForces = (forces, code, { heirOf = () => "", holderOf = () => "" } = {}) => {
  const all = normalizeForces(forces);
  const gone = clean(code).toLowerCase();
  if (!gone) return all;
  const is = (owner) => clean(owner).toLowerCase() === gone;
  const bases = {};
  const shares = {};
  const spots = {};
  // Its own ground: its heir's, or the region's holder's (where nobody is named at all, there is nobody for it to be).
  // Kept as that one's: ground of the region's holder in the records is the region's own again.
  const { tree, regions } = treeChanged(all.tree, (region, cells) => {
    const holder = clean(holderOf(region));
    const to = clean(heirOf(region)) || holder;
    return renamedCells(cells, (owner) => (is(owner) ? to : owner), holder);
  });
  for (const region of regions) {
    const holder = clean(holderOf(region));
    const to = clean(heirOf(region)) || holder;
    bases[region] = is(all.bases[region]) ? holder : all.bases[region];
    if (all.shares[region]) {
      shares[region] = {};
      for (const [name, share] of Object.entries(all.shares[region])) {
        const into = is(name) ? to || holder : name;
        if (into) shares[region][into] = (shares[region][into] ?? 0) + share;
      }
    }
    if (all.spots[region]) {
      spots[region] = {};
      for (const [name, points] of Object.entries(all.spots[region])) {
        // (Its places are still deep inside that ground, whoever holds it now.)
        if (is(name) && !to) continue;
        const into = is(name) ? to : name;
        spots[region][into] = [...(spots[region][into] ?? []), ...points];
      }
    }
  }
  return read({
    ...all,
    formations: all.formations.filter((formation) => !is(formation.owner)),
    armies: all.armies.filter((army) => !is(army.owner)),
    orders: all.orders.filter((order) => !is(order.owner)),
    callups: all.callups.filter((callup) => !is(callup.owner)),
    parts: all.parts.filter((part) => !is(part.owner)),
    staffs: all.staffs.filter((entry) => !is(entry.owner)),
    ...(tree ? { tree } : {}),
    bases,
    shares,
    spots,
    mustered: all.mustered.filter((entry) => !is(entry)),
    // (Its fleets go down with it, and what they carried with them; a fleet sent against it has nobody to go against.)
    fleets: all.fleets.filter((fleet) => !is(fleet.owner)).map((fleet) => (fleet.order && is(fleet.order.against) ? { ...fleet, order: null } : fleet)),
    navies: all.navies.filter((entry) => !is(entry)),
    yards: all.yards.filter((entry) => !is(entry.owner)),
    wings: all.wings.filter(wing => !is(wing.owner)),
    airs: all.airs.filter(entry => !is(entry)),
    hangars: all.hangars.filter(entry => !is(entry.owner)),
    drops: all.drops.filter(entry => !is(entry.owner)),
  });
};

// The forces once one holder's part of a region held in parts is another's (gameState.js, the one door a hand-over
// of a part goes through: an event's control or transfer entry with `heldBy`, a peace's, a treaty's cession). Its
// ground there, its share and its places are the receiver's; the rest of the region is as it was. `holder`: who
// holds the region in the records once the hand-over is applied; the ground is laid over it from now on (bases),
// and a region that is all its holder's is whole again. Nothing changes where the giver has no ground there (as when
// the forces engine already moved it in its run: forces/director.js).
export const withPartHandedOver = (forces, regionId, from, to, { holder = "" } = {}) => {
  const all = normalizeForces(forces);
  const region = clean(regionId);
  const giver = clean(from).toLowerCase();
  const name = clean(to);
  if (!region || !giver || !name || giver === name.toLowerCase() || !all.tree?.regions?.[region]) return all;
  const is = (owner) => clean(owner).toLowerCase() === giver;
  const row = all.tree.regions[region];
  const held = [...readCells(row, all.tree.names).names, ...readCells(row.s, all.tree.names).names];
  if (!held.some(is) && !(all.shares[region] && Object.keys(all.shares[region]).some(is))) return all;
  const now = clean(holder) || clean(all.bases[region]);
  const { tree, regions } = treeChanged(all.tree, (id, cells) => (id === region ? renamedCells(cells, (owner) => (is(owner) ? name : owner), now) : cells));
  const bases = { ...all.bases };
  const shares = { ...all.shares };
  const spots = { ...all.spots };
  if (!regions.has(region)) {
    delete bases[region];
    delete shares[region];
    delete spots[region];
    return read({ ...all, tree, bases, shares, spots });
  }
  if (now) bases[region] = now;
  if (all.shares[region]) {
    shares[region] = {};
    for (const [owner, share] of Object.entries(all.shares[region])) {
      const into = is(owner) ? name : owner;
      shares[region][into] = (shares[region][into] ?? 0) + share;
    }
  }
  if (all.spots[region]) {
    spots[region] = {};
    for (const [owner, points] of Object.entries(all.spots[region])) {
      const into = is(owner) ? name : owner;
      spots[region][into] = [...(spots[region][into] ?? []), ...points];
    }
  }
  return read({ ...all, tree, bases, shares, spots });
};

// A country's formations, and those of one of its armies.
export const formationsOf =(forces, owner) => list(forces?.formations).filter((formation) => formation.owner === owner);
export const armyFormations = (forces, armyId) => list(forces?.formations).filter((formation) => formation.army === armyId);
