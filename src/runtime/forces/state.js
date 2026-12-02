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
//     claims      { regionId: [[owner, lngA, latA, lngB, latB, km, day, ...], ...] }:
//                 the ground taken inside each region, as bands (ground.js): the
//                 way a formation went on a day, how far to each side of it it
//                 took, whose it is and the day; where a line of formations swept
//                 ground, the further corners of what it swept follow the day
//                 (lng, lat each). Ground a ring closed round is a fill:
//                 [taker, "fill", day, [taken from...], [lng, lat, ...the places
//                 it took], shape?], the shape as the map draws it, a
//                 MultiPolygon's coordinates (forcesFillShapes.js). A region
//                 settled (taking.js settleRegion) keeps each holder's ground
//                 but its holder's in the records as a part: [owner, "part",
//                 day, shape]. A war's run lays each day's strokes down as what
//                 they came to, a day's taking a holder (ground.js layDown):
//                 [holder, "day", day, shape, odd, ways], `odd` the region's
//                 places (their indices, atlas.js samplesOf) it holds outside
//                 its outline or does not hold inside it, `ways` [lng, lat, ...]
//                 places of the ways its strokes went. The newest that holds a
//                 place holds it
//     bases       { regionId: holder }: the holder in the records each region's
//                 claims were laid over; a region handed over whole since is
//                 all its new holder's (ground.js)
//     shares      { regionId: { holder: share } }: how much of each region with
//                 claims each holds, written with them: what the rest of the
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
//     staffs      [{ owner, looked, foes, struck, mobilised }]: what each staff of a country nobody plays last did
//                 (staff.js; staffsOf below)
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
//     gone        what the last run let go of a region's ground while it ran, for the map to play the days before
//                 from: { regionId: [[to, base, [[since, row], ...]], ...] } (goneOf below; null where the run that
//                 wrote the forces kept no such record)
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
//     skies       [[owner, lng, lat, wings, mission], ...]: where the last run's wings circled, a row an area a
//                 country, for the map to draw (air.js airResult); null where none flew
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

import { ARMIES_MOST, BASE_WORKS_MOST, FORMATIONS_MOST, FORMATIONS_PER_OWNER_MOST, FULL_STRENGTH, GONE_ROOM_SHARE, GROUND_ROOM_MOST, LAND_KINDS, NAVAL_KINDS, ORDERS_MOST, SHAPE_MOST, SHAPE_POINTS_MOST, SHAPE_POLYGONS_MOST, SHAPE_RINGS_MOST } from "./constants.js";
import { KM_PER_DEGREE, cosineOfDegrees } from "./globe.js";
import { formationKindOf } from "./formationNames.js";
import { FORMATIONS_PER_POINT, FORMATIONS_PER_POINT_FIRST } from "./muster.js";
import { outlineWithin, packOutline, unpackOutline } from "./outline.js";
import { fleetRecord, fleetsOf } from "./fleets.js";
import { emptyTracks, tracksOf } from "./tracks.js";

export const FORCES_VERSION = 1;
export const MODES = Object.freeze(["ease", "station", "defend", "attack", "conquer"]);
export const modeOf = (formation) => (MODES.includes(formation?.mode) ? formation.mode : "ease");
// The mode an order of a kind puts a formation in, from the one it is in.
export const modeForOrder = (kind, mode) => {
  if (kind === "take") return "conquer";
  if (kind === "attack") return mode === "conquer" ? "conquer" : "attack";
  if (kind === "hold" || kind === "dig" || kind === "man") return mode === "station" ? "station" : "defend";
  return mode;
};
// Whether a formation in a mode can stay under an order of a kind (one whose mode is changed leaves an order it no longer fits).
export const modeFitsOrder = (mode, kind) => {
  if (kind === "take") return mode === "conquer";
  if (kind === "attack") return mode === "attack" || mode === "conquer";
  return true;
};
export const ORDER_KINDS = Object.freeze(["move", "take", "attack", "hold", "dig", "man", "withdraw"]);
export const ORDER_STATES = Object.freeze(["standing", "under-way", "done", "stopped"]);
export const ORDER_GIVERS = Object.freeze(["player", "staff", "story", "general"]);
export const FORMATION_STATES = Object.freeze(["ready", "moving", "fighting", "falling-back", "cut-off", "at-sea", "flying"]);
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
export const FORMATION_ROW = Object.freeze(["id", "owner", "kind", "lng", "lat", "strength", "stock", "tired", "works", "mode", "army", "order", "state", "dry", "unitType", "name", "pocket"]);
const ROW_SAYS_NOTHING = Object.freeze({ mode: "ease", army: "", order: "", state: "ready", dry: 0, unitType: "", name: "", pocket: 0 });
export const formationRow = (formation) => {
  const row = FORMATION_ROW.map((field) => (field === "mode" ? modeOf(formation) : formation[field]));
  while (row.length > 0 && Object.prototype.hasOwnProperty.call(ROW_SAYS_NOTHING, FORMATION_ROW[row.length - 1]) && (row[row.length - 1] === undefined || row[row.length - 1] === ROW_SAYS_NOTHING[FORMATION_ROW[row.length - 1]])) row.pop();
  return row;
};
const rowRecord = (row) => Object.fromEntries(FORMATION_ROW.map((field, at) => [field, row[at]]).filter(([, value]) => value !== undefined));
// The forces as JSON writes them: as they are, but each formation a row (a record's toJSON, never called by hand).
function writtenDown() {
  return { ...this, formations: Array.isArray(this.formations) ? this.formations.map(formationRow) : [] };
}

// The forces' formations have been kept apart (separation.js seatForces): what `seated` is once they have.
export const SEATED = 1;
// (Forces with no formations have nobody to keep apart.)
const seatedOf = (value, formations) => (formations.length === 0 || Number(value) >= SEATED ? SEATED : 0);
export const emptyForces = () => read({ v: FORCES_VERSION, next: 1, formations: [], armies: [], orders: [], lines: {}, clock: 0, claims: {}, bases: {}, shares: {}, spots: {}, callups: [], parts: [], staffs: [], mustered: [], guessed: [], perPoint: FORMATIONS_PER_POINT, seated: SEATED, filled: [], gone: null, tracks: emptyTracks(), returned: [], postures: [], holdOff: [], fleets: [], navies: [], yards: [], seas: null, skies: null });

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

// A formation read through its bounds, from a record or a row (formationRow); null where it is none.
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
    works: round(numberIn(value.works, 0, BASE_WORKS_MOST, 0), 100),
    ...(mode !== "ease" ? { mode } : {}),
    army: clean(value.army, 40),
    order: clean(value.order, 40),
    state: FORMATION_STATES.includes(value.state) ? value.state : "ready",
    dry: Math.round(numberIn(value.dry, 0, 3650, 0)),
    // The days it has been shut in a pocket (pockets.js), where it is.
    ...(Number(value.pocket) > 0 ? { pocket: Math.round(numberIn(value.pocket, 0, 3650, 0)) } : {}),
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

// The bands of ground taken, a region's oldest first (ground.js reads them): what cannot be one is dropped. A war's
// run keeps what it writes of the ground within a room (constants.js GROUND_ROOM_*, ground.js keepWithin), laying its
// oldest days down together past it: what a world keeps is read whole. Past this many numbers in all (four times the
// most a run keeps: a world no run wrote), a region is left out whole, never cut inside: cut at a count of rows, a long
// war's newest ground was let go, and every region after it.
const CLAIMS_NUMBERS_MOST = 4 * GROUND_ROOM_MOST;
// How many corners a band may have beyond its first two.
const CLAIM_CORNERS_MORE = 30;
// A fill: how many of a region's places it may have taken (a region is measured at 300 at most), and the names it
// was taken from.
const FILL_PLACES_MOST = 400;
const FILL_FROM_MOST = 8;
// A shape as the map draws it (a MultiPolygon's coordinates): its points in all, its polygons, a polygon's rings
// (constants.js SHAPE_MOST). One past them is made simpler, and its smallest pieces let go, never the whole of it
// (outline.js outlineWithin): let go, a settled part of a region, or a day's taking, went with it. Read no further than
// this many times them (a world no run wrote).
const SHAPE_READ_TIMES = 16;
// Kilometres to a degree across and up about an outline, for making it simpler (globe.js, no trigonometry).
const scaleOf = (shape) => {
  let lat = 0;
  let count = 0;
  for (const polygon of shape) for (const point of polygon[0] ?? []) {
    lat += point[1];
    count += 1;
  }
  const ky = KM_PER_DEGREE;
  return { kx: Math.max(0.05, cosineOfDegrees(count > 0 ? lat / count : 0)) * ky, ky };
};
const fitted = (shape) => outlineWithin(shape, SHAPE_MOST, scaleOf(shape));
// A drawn shape kept whole and rounded (to about a metre), or null where it cannot be one. An empty one is kept
// as []: worked out, and nothing to draw.
export const shapeOf = (value) => {
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const polygon of value.slice(0, SHAPE_READ_TIMES * SHAPE_POLYGONS_MOST)) {
    const rings = [];
    for (const ring of list(polygon).slice(0, SHAPE_READ_TIMES * SHAPE_RINGS_MOST)) {
      const kept = [];
      for (const point of list(ring).slice(0, SHAPE_READ_TIMES * SHAPE_POINTS_MOST)) {
        const lng = Number(point?.[0]);
        const lat = Number(point?.[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
        kept.push([round(lng, 1e5), round(lat, 1e5)]);
      }
      if (kept.length < 4) {
        if (rings.length === 0) break;
        continue;
      }
      rings.push(kept);
    }
    if (rings.length > 0) out.push(rings);
  }
  const fit = fitted(out);
  return fit === out ? out : fit.map((polygon) => polygon.map((ring) => ring.map(([lng, lat]) => [round(lng, 1e5), round(lat, 1e5)])));
};
const fillRowOf = (owner, row) => {
  const from = [...new Set(list(row?.[3]).map((name) => clean(name)).filter(Boolean))].slice(0, FILL_FROM_MOST);
  const at = list(row?.[4]).slice(0, 2 * FILL_PLACES_MOST).map(Number);
  const places = [];
  for (let index = 0; index + 1 < at.length; index += 2) {
    if (Number.isFinite(at[index]) && Number.isFinite(at[index + 1]) && Math.abs(at[index + 1]) <= 90) places.push(round(at[index], 1e5), round(at[index + 1], 1e5));
  }
  const shape = row?.length > 5 ? shapeOf(row[5]) : null;
  // (Narrow ground may hold none of its region's places: its outline holds it. taking.js closeNarrow)
  if (!owner || from.length === 0 || (places.length === 0 && !(shape?.length > 0))) return null;
  return [owner, "fill", Math.max(0, Math.round(Number(row?.[2]) || 0)), from, places, ...(shape ? [shape] : [])];
};
// A day's taking (ground.js DAY): its outline made small (outline.js packOutline: whole numbers, a ring of them each),
// the places it holds the other way about from it (a region is measured at 300 at most), and places of the ways its
// strokes went, made small the same way.
const DAY_ODD_MOST = 400;
const DAY_WAYS_MOST = 4000;
const wholeNumbers = (value, most) => {
  const numbers = list(value).slice(0, most).map(Number);
  return numbers.every(Number.isInteger) && numbers.length % 2 === 0 ? numbers : null;
};
const packedOf = (value) => {
  // (Kept as it is where it is whole: the engine reads it once for all the copies of a war made from it, ground.js.)
  if (Array.isArray(value) && value.length <= SHAPE_POLYGONS_MOST) {
    let points = 0;
    const whole = value.every((polygon) => Array.isArray(polygon) && polygon.length > 0 && polygon.length <= SHAPE_RINGS_MOST && polygon.every((ring) => {
      points += Array.isArray(ring) ? ring.length / 2 : 0;
      return Array.isArray(ring) && ring.length >= 6 && ring.length % 2 === 0 && ring.every(Number.isInteger);
    }));
    if (whole && points <= SHAPE_POINTS_MOST) return value;
  }
  const out = [];
  let points = 0;
  for (const polygon of list(value).slice(0, SHAPE_READ_TIMES * SHAPE_POLYGONS_MOST)) {
    const rings = [];
    for (const ring of list(polygon).slice(0, SHAPE_READ_TIMES * SHAPE_RINGS_MOST)) {
      const numbers = wholeNumbers(ring, 2 * SHAPE_READ_TIMES * SHAPE_POINTS_MOST);
      if (!numbers || numbers.length < 6) {
        if (rings.length === 0) break;
        continue;
      }
      points += numbers.length / 2;
      rings.push(numbers);
    }
    if (rings.length > 0) out.push(rings);
  }
  if (out.length <= SHAPE_POLYGONS_MOST && out.every((polygon) => polygon.length <= SHAPE_RINGS_MOST) && points <= SHAPE_POINTS_MOST) return out;
  // (Past the most, written out, kept within it and made small again. A run keeps its days' takings within it: this is
  // a world no run wrote, and the places such a one holds by its outline may be read a little otherwise near its edge.)
  return packOutline(fitted(unpackOutline(out)));
};
const dayRowOf = (owner, row) => {
  const shape = packedOf(row?.[3]);
  const odd = [...new Set(list(row?.[4]).map(Number).filter((place) => Number.isInteger(place) && place >= 0 && place < 100000))].slice(0, DAY_ODD_MOST);
  if (!owner || !shape || (shape.length === 0 && odd.length === 0)) return null;
  return [owner, "day", Math.max(0, Math.round(Number(row?.[2]) || 0)), shape, odd, wholeNumbers(row?.[5], 2 * DAY_WAYS_MOST) ?? []];
};
// A row of a region's ground (claimsOf), or null where it cannot be one.
const claimRowOf = (row) => claimsOf({ one: [row] }, Infinity).one?.[0] ?? null;
// How many numbers a world keeps of a row as claimsOf reads it (ground.js costOf).
const pointsIn = (shape) => list(shape).reduce((sum, polygon) => sum + list(polygon).reduce((count, ring) => count + list(ring).length, 0), 0);
const numbersOfRow = (row) => (row[1] === "part"
  ? 2 * pointsIn(row[3])
  : row[1] === "fill"
    ? row[3].length + row[4].length + 2 * pointsIn(row[5])
    : row[1] === "day"
      ? pointsIn(row[3]) + row[4].length + row[5].length
      : row.length - 1);
const claimsOf = (value, most = CLAIMS_NUMBERS_MOST) => {
  const out = {};
  let kept = 0;
  for (const [region, rows] of Object.entries(isRecord(value) ? value : {})) {
    const id = clean(region);
    if (!id) continue;
    const bands = [];
    for (const row of list(rows)) {
      const owner = clean(row?.[0]);
      if (row?.[1] === "part") {
        const shape = shapeOf(row?.[3]);
        if (owner && shape && shape.length > 0) bands.push([owner, "part", Math.max(0, Math.round(Number(row?.[2]) || 0)), shape]);
        continue;
      }
      if (row?.[1] === "fill") {
        const made = fillRowOf(owner, row);
        if (made) bands.push(made);
        continue;
      }
      if (row?.[1] === "day") {
        const made = dayRowOf(owner, row);
        if (made) bands.push(made);
        continue;
      }
      const numbers = list(row).slice(1, 7).map(Number);
      if (!owner || numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0) || Math.abs(numbers[1]) > 90 || Math.abs(numbers[3]) > 90) continue;
      // (The further corners of a band that has more than two: whole pairs, a few at most.)
      const more = list(row).slice(7, 7 + 2 * CLAIM_CORNERS_MORE).map(Number);
      const corners = more.length >= 2 && more.length % 2 === 0 && more.every((value, at) => Number.isFinite(value) && (at % 2 === 0 || Math.abs(value) <= 90)) ? more.map((value) => round(value, 1e5)) : [];
      bands.push([owner, round(numbers[0], 1e5), round(numbers[1], 1e5), round(numbers[2], 1e5), round(numbers[3], 1e5), round(numbers[4], 100), Math.max(0, Math.round(numbers[5])), ...corners]);
    }
    if (bands.length === 0) continue;
    const numbers = bands.reduce((sum, row) => sum + numbersOfRow(row), 0);
    if (kept + numbers > most) continue;
    kept += numbers;
    out[id] = bands;
  }
  return out;
};

// Each region's holder in the records its claims were laid over, and how much of it each holds: only for regions
// with claims.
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
    // (One call-up a country, a troop type and a day it began: those of no type are one, each type's another, and men
    // asked for again later come in on their own days. run.js callUp.)
    const unitType = clean(entry?.unitType, 60);
    const key = `${owner}|${unitType}|${clean(entry?.since, 40)}`;
    if (!owner || seen.has(key) || !(want > raised)) continue;
    seen.add(key);
    // (Where the story said they are to form up: its towns nearest there first. run.js callUp.)
    const near = pointOf(entry?.near);
    out.push({ owner, since: clean(entry?.since, 40), want, raised, ...(near ? { near } : {}), ...(unitType ? { unitType } : {}) });
  }
  return out;
};

// What the last run let go of a region's ground while it ran (ground.js gone), for the map to play the days before
// it went from: { regionId: [[to, base, [[since, row], ...]], ...] }, each the region's rows as they stood when they
// went, the day they went, the holder in the records they were laid over, and the day each had stood as it was since.
// null where none was kept (forces written before runs kept it): the map then plays the run from the claims alone.
// A run keeps what it lets go within a room too (ground.js keepGone); past four times that in all, a region's eras are
// left out whole, never cut inside one.
const GONE_NUMBERS_MOST = 4 * GONE_ROOM_SHARE * GROUND_ROOM_MOST;
const goneOf = (value) => {
  if (!isRecord(value)) return null;
  const out = {};
  let kept = 0;
  for (const [region, entries] of Object.entries(value)) {
    const id = clean(region, 80);
    if (!id) continue;
    const eras = [];
    let numbers = 0;
    for (const entry of list(entries)) {
      const to = Math.round(Number(entry?.[0]));
      if (!Number.isFinite(to) || to < 0) continue;
      const rows = [];
      for (const pair of list(entry?.[2])) {
        const since = Math.round(Number(pair?.[0]));
        const row = claimRowOf(pair?.[1]);
        if (!Number.isFinite(since) || !row) continue;
        rows.push([since, row]);
        numbers += numbersOfRow(row);
      }
      eras.push([to, clean(entry?.[1]), rows]);
    }
    if (eras.length === 0 || kept + numbers > GONE_NUMBERS_MOST) continue;
    kept += numbers;
    out[id] = eras;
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
    out.push({ ...record, ...(mobilised ? { mobilised } : {}) });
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
  const fleets = fleetsOf(value.fleets, seen);
  // (A fleet's id is never used again either.)
  for (const fleet of fleets) {
    const number = Number(/(\d+)$/.exec(fleet.id)?.[1]);
    if (Number.isFinite(number) && number >= next) next = number + 1;
  }
  const claims = claimsOf(value.claims);
  // (The ground kept as a tree, tree/treeGround.js writeTree: its regions are those its bases, shares and spots are of.)
  const tree = isRecord(value.tree) && isRecord(value.tree.regions) ? value.tree : null;
  const ofGround = tree ? { ...claims, ...Object.fromEntries(Object.keys(tree.regions).map((id) => [id, true])) } : claims;
  const mustered = musteredOf(value.mustered);
  const guessed = musteredOf(value.guessed);
  const known = knownOf(value.known);
  const sent = [...new Set(list(value.sent).map((id) => clean(id, 160)).filter(Boolean))].slice(0, SENT_MOST);
  const feints = feintsOf(value.feints);
  for (const feint of feints) {
    const number = Number(/(\d+)$/.exec(feint.id)?.[1]);
    if (Number.isFinite(number) && number >= next) next = number + 1;
  }
  // (The ways of the fleets are kept with those of the formations.)
  const tracked = new Set([...seen, ...fleets.map((fleet) => fleet.id)]);
  return read({ v: FORCES_VERSION, next, formations, armies, orders, lines: linesOf(value.lines), clock: Math.round(numberIn(value.clock, 0, 1e7, 0)), claims, ...(tree ? { tree } : {}), bases: basesOf(value.bases, ofGround), shares: sharesOf(value.shares, ofGround), spots: spotsOf(value.spots, ofGround), callups: callupsOf(value.callups), parts: partsOf(value.parts), staffs: staffsOf(value.staffs), mustered, guessed, perPoint: perPointOf(value.perPoint, mustered, formations), seated: seatedOf(value.seated, formations), filled: filledOf(value.filled), gone: goneOf(value.gone), tracks: tracksOf(value.tracks, tracked), returned: returnedOf(value.returned), postures: posturesOf([...stancesOf(value.stances), ...staffStancesOf(value.staffs), ...list(value.postures)]), holdOff: holdOffOf(value.holdOff), fleets, navies: musteredOf(value.navies), yards: yardsOf(value.yards), seas: seasOf(value.seas), skies: skiesOf(value.skies), ...(sent.length > 0 ? { sent } : {}), ...(feints.length > 0 ? { feints } : {}), ...(known.length > 0 ? { known } : {}) });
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

// Ships a country is building: [{ owner, kind, since, days, near? }], each launched as a fleet `days` after `since`.
const YARDS_MOST = 600;
const yardsOf = (value) => {
  const out = [];
  for (const entry of list(value)) {
    const owner = clean(entry?.owner);
    const kind = NAVAL_KINDS.includes(entry?.kind) ? entry.kind : "";
    const days = Math.round(numberIn(entry?.days, 0, 3650, -1));
    if (!owner || !kind || days < 0 || out.length >= YARDS_MOST) continue;
    const near = pointOf(entry?.near);
    out.push({ owner, kind, since: clean(entry?.since, 40), days, ...(near ? { near } : {}) });
  }
  return out;
};

// What the last run's fleets did at sea (naval.js seaResult): its battles, the blockades pressed and the water each
// side commanded at its end, for the turn to keep and tell and the map to draw. null where nothing was fought at sea.
const SEA_BATTLES_MOST = 40;
const BLOCKADED_MOST = 40;
const COMMAND_MOST = 2000;
const seasOf = (value) => {
  if (!isRecord(value)) return null;
  const battles = list(value.battles).filter(isRecord).slice(-SEA_BATTLES_MOST);
  const blockades = list(value.blockades).filter((entry) => isRecord(entry) && clean(entry.country)).slice(0, BLOCKADED_MOST);
  const command = [];
  for (const row of list(value.command)) {
    const owner = clean(row?.[0]);
    const [lng, lat, km] = [Number(row?.[1]), Number(row?.[2]), Number(row?.[3])];
    if (!owner || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || !(km > 0) || command.length >= COMMAND_MOST) continue;
    command.push([owner, round(lng, 1e4), round(lat, 1e4), Math.round(km)]);
  }
  return { battles, blockades, command };
};

// Where the last run's wings circled: a row an area a country, its wings and what they were mostly sent to do.
const SKIES_MOST = 600;
const skiesOf = (value) => {
  if (!Array.isArray(value)) return null;
  const rows = [];
  for (const row of value) {
    const owner = clean(row?.[0]);
    const [lng, lat, wings] = [Number(row?.[1]), Number(row?.[2]), Math.round(Number(row?.[3]))];
    if (!owner || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || !(wings >= 1) || rows.length >= SKIES_MOST) continue;
    rows.push([owner, round(lng, 1e4), round(lat, 1e4), Math.min(99, wings), AIR_MISSION_WORDS.includes(row?.[4]) ? row[4] : "support"]);
  }
  return rows.length > 0 ? rows : null;
};
const AIR_MISSION_WORDS = Object.freeze(["support", "strike", "hunt", "grounded"]);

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
  // (Under it they are in the mode it calls for: to take is to conquer, to attack is to attack, to hold is to defend.)
  next.formations = forces.formations.map((formation) => (taken.has(formation.id) ? formationRecord({ ...formation, order: order.id, mode: modeForOrder(order.kind, modeOf(formation)) }) : formation));
  const followed = new Set(next.formations.map((formation) => formation.order).filter(Boolean));
  next.orders = [
    ...forces.orders.map((other) => ((other.state === "standing" || other.state === "under-way") && !followed.has(other.id)
      ? { ...other, state: "stopped", reason: "superseded by a later order", closed: date }
      : other)),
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
  // (What another government was told its agents carried off is its own: withKnownPlans gives each its own.)
  // (Which of the Boards' operations have been sent names other countries' operations: the host's alone.)
  // (And how other countries' staffs were told to fight, and where they were told to keep out of, are theirs.)
  const { known: _known, sent: _sent, feints = [], ...all } = normalizeForces(forces);
  const mine = (owner) => clean(owner).toLowerCase() === clean(viewer).toLowerCase();
  return read({
    ...all,
    formations: all.formations.map((formation) => (mine(formation.owner) ? formation : { ...formation, order: "", army: "" })),
    armies: all.armies.filter((army) => mine(army.owner)),
    orders: all.orders.filter((order) => mine(order.owner)),
    callups: all.callups.filter((callup) => mine(callup.owner)),
    parts: all.parts.filter((part) => mine(part.owner)),
    staffs: all.staffs.filter((entry) => mine(entry.owner)),
    postures: all.postures.filter((entry) => mine(entry.owner)),
    holdOff: all.holdOff.filter((entry) => mine(entry.owner)),
    // (A diversion is seen by its maker, and by another only as its plan, through an agent it was fed to: known.)
    ...(feints.some((feint) => mine(feint.owner)) ? { feints: feints.filter((feint) => mine(feint.owner)) } : {}),
    // (A fleet is seen as a formation is; what it was told to do, and what it carries, are its country's.)
    fleets: all.fleets.map((fleet) => {
      if (mine(fleet.owner)) return fleet;
      const { cargo: _cargo, ...seen } = fleet;
      return { ...seen, order: null };
    }),
    yards: all.yards.filter((entry) => mine(entry.owner)),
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
    return owned[1] === "fill" && owned[3].some(is) ? [...owned.slice(0, 3), [...new Set(owned[3].map((other) => (is(other) ? name : other)))], ...owned.slice(4)] : owned;
  };
  for (const [region, bands] of Object.entries(all.claims)) claims[region] = bands.map(renamed);
  // (And what the last run let go, which the map plays its days before from.)
  const gone = all.gone ? Object.fromEntries(Object.entries(all.gone).map(([region, eras]) => [region, eras.map(([to, base, rows]) => [to, is(base) ? name : base, rows.map(([since, row]) => [since, renamed(row)])])])) : all.gone;
  return read({
    ...all,
    formations: all.formations.map((formation) => swap(formation)),
    armies: all.armies.map((army) => swap(army)),
    orders: all.orders.map((order) => swap(swap(order), "target")),
    callups: all.callups.map((callup) => swap(callup)),
    parts: all.parts.map((part) => ({ ...swap(part), order: swap(part.order, "target") })),
    staffs: all.staffs.map((entry) => swap(entry)),
    claims,
    gone,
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
  const claims = {};
  const bases = {};
  const shares = {};
  const spots = {};
  for (const [region, rows] of Object.entries(all.claims)) {
    const holder = clean(holderOf(region));
    const to = clean(heirOf(region)) || holder;
    const kept = [];
    for (const row of rows) {
      // Its own ground: its heir's, or the region's holder's. Kept as that one's, not let go: a row lies over the older
      // rows of the region, and let go, a third holder's ground it had taken would show through it again as that
      // holder's. (Where nobody is named at all, there is nobody for it to be.)
      if (is(row[0]) && !to) continue;
      const owned = is(row[0]) ? [to, ...row.slice(1)] : row;
      // (A fill names those it was taken from as well.)
      kept.push(owned[1] === "fill" && owned[3].some(is) ? [...owned.slice(0, 3), [...new Set(owned[3].map((other) => (is(other) ? to || holder : other)).filter(Boolean))], ...owned.slice(4)] : owned);
    }
    if (kept.length === 0 || kept.every((row) => holder && clean(row[0]).toLowerCase() === holder.toLowerCase())) continue;
    claims[region] = kept;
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
    claims,
    bases,
    shares,
    spots,
    mustered: all.mustered.filter((entry) => !is(entry)),
    // (Its fleets go down with it, and what they carried with them; a fleet sent against it has nobody to go against.)
    fleets: all.fleets.filter((fleet) => !is(fleet.owner)).map((fleet) => (fleet.order && is(fleet.order.against) ? { ...fleet, order: null } : fleet)),
    navies: all.navies.filter((entry) => !is(entry)),
    yards: all.yards.filter((entry) => !is(entry.owner)),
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
  const rows = all.claims[region];
  if (!region || !giver || !name || giver === name.toLowerCase() || !Array.isArray(rows)) return all;
  const is = (owner) => clean(owner).toLowerCase() === giver;
  if (!rows.some((row) => is(row[0])) && !(all.shares[region] && Object.keys(all.shares[region]).some(is))) return all;
  const kept = rows.map((row) => {
    const owned = is(row[0]) ? [name, ...row.slice(1)] : row;
    // (A fill names those it was taken from as well.)
    return owned[1] === "fill" && owned[3].some(is) ? [...owned.slice(0, 3), [...new Set(owned[3].map((other) => (is(other) ? name : other)))], ...owned.slice(4)] : owned;
  });
  const claims = { ...all.claims };
  const bases = { ...all.bases };
  const shares = { ...all.shares };
  const spots = { ...all.spots };
  const now = clean(holder) || clean(all.bases[region]);
  if (now && kept.every((row) => clean(row[0]).toLowerCase() === now.toLowerCase())) {
    delete claims[region];
    delete bases[region];
    delete shares[region];
    delete spots[region];
    return read({ ...all, claims, bases, shares, spots });
  }
  claims[region] = kept;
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
  return read({ ...all, claims, bases, shares, spots });
};

// A country's formations, and those of one of its armies.
export const formationsOf =(forces, owner) => list(forces?.formations).filter((formation) => formation.owner === owner);
export const armyFormations = (forces, armyId) => list(forces?.formations).filter((formation) => formation.army === armyId);
