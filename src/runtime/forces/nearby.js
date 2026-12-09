/*! Open Historia — forces: the formations near a place, found by a sheet of squares © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so there are 4 times the troops again" (the owner, 2026-11-26). Every
// day the engine asks, for each formation, who stands near it: whom it links to
// in a line (lines.js), which enemy is nearest a place (lines.js enemyNearShape),
// who it is in contact with (march.js), how crowded its own side is (taking.js).
// It asked region by region: every formation of every region whose box came
// near the place, and a region of a base holds hundreds, most of them far from
// the place asked of. With armies sixteen times what they first were, that was
// most of what a commander's look at a war cost.
//
// Here the map is a sheet of squares, SQUARE_DEGREES a side, and each formation
// is kept in the square it stands in when the day's formations are filed (run.js
// index, with run.byRegion). Asked of a place and a distance, it gives every
// formation filed in a square that comes within that distance of the place:
// all that are, and few that are not: square by square, from the south-west,
// and in each in the order of the run's own list, the same on every machine.
//
// The squares are the engine's core in Rust (crates/forces-core sheet.rs), and
// the run's formations are handed to it as arrays to be filed (forces.rs). This
// file is the door: the core files numbers, and the things themselves (a
// formation, a ship, a harbour) are kept here and given back for them; a view
// of a country's enemies crosses as a table by owner.
//
// Only a globe drawn as it is (or a flat sheet) files the run's formations so: a
// world projection measures its kilometres its own way (globe.js metric), and is
// asked of region by region as before (null here).
//
// Pure, and runs in bare node.

import { forcesCore } from "./core/forcesCoreReady.js";
import { nameKey } from "./parties.js";

export const SQUARE_DEGREES = 0.25;

// When a sheet the core keeps is let go. A run's day is one long piece of work that never yields (nor does a skip), so
// nothing a FinalizationRegistry would let go is let go before it ends, and the module's memory grew by every sheet the
// day made: a sheet is let go when the work it was made in is done (inSheetScope: a run's day), or when its caller
// says so (release). One made for good (`lasting`: a map's harbours) is let go when nothing points at it any more. A
// sheet asked of after it was let go says so.
const letGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
const scopes = [];
export const inSheetScope = (work) => {
  const made = [];
  scopes.push(made);
  try {
    return work();
  } finally {
    scopes.pop();
    for (const sheet of made) sheet.release();
  }
};
const gone = () => {
  throw new Error("A sheet of squares was asked of after it was let go (nearby.js inSheetScope).");
};

// A sheet of squares that things standing on the map (each with lng and lat) are filed on one at a time:
// { add(thing), addSpan(thing, lngA, latA, lngB, latB), near(lng, lat, km) => [thing...], nearWhere, anyWhere,
// release() }: near gives the things filed in every square that comes within that distance of the place, in the order
// they were filed square by square. It files on any map: a world projection measured its own way by the fewest
// kilometres a degree of it is anywhere (and where even that cannot be told, everything filed is near everything, and
// nothing is filed along a span: addSpan null).
// (`degrees`: the side of its squares, SQUARE_DEGREES but for a sheet asked only of a few hundred metres round a place:
// what it gives of a place is everything within the distance asked, whatever the squares.)
// (`lasting`: made for good, and not let go with the work it was made in.)
export const sheetOf = (measure, was = null, degrees = SQUARE_DEGREES, { lasting = false } = {}) => sheetIn(forcesCore(), measure, degrees, null, lasting);
// (`filed`: { things, owners, forces }, the run's formations as the core was handed them, filed at once: fileForces.)

const sheetIn = (core, measure, degrees, filed = null, lasting = false) => {
  let sheet = core.sheet(measure, degrees);
  let freed = false;
  const free = () => {
    if (freed) return;
    freed = true;
    sheet.free();
    sheet = { add: gone, addSpan: gone, near: gone, nearWhere: gone, hasView: gone, setView: gone, setOwners: gone, file: gone };
  };
  const things = filed ? filed.things : [];
  // Each thing's owner as a number, by the name as it is compared: the run's numbers for the formations it filed
  // (`filed.owners`), else this sheet's own, made when a view is first asked for (and for each thing filed after).
  let owners = filed ? filed.owners : null;
  const ownerKeys = new Map();
  const ownerOfThing = (thing) => {
    const key = typeof thing?.key === "string" ? thing.key : nameKey(thing?.owner);
    let owner = ownerKeys.get(key);
    if (owner === undefined) {
      owner = ownerKeys.size + 1;
      ownerKeys.set(key, owner);
    }
    return owner;
  };
  if (filed) sheet.file(filed.forces);
  const add = (thing) => {
    if (!Number.isFinite(thing?.lng) || !Number.isFinite(thing?.lat)) return;
    const id = things.length;
    things.push(thing);
    const owner = owners ? ownerOfThing(thing) : 0;
    if (owners) owners.push(owner);
    sheet.add(id, thing.lng, thing.lat, owner);
  };
  const addSpan = sheet.everything ? null : (thing, lngA, latA, lngB, latB) => {
    if (![lngA, latA, lngB, latB].every(Number.isFinite)) return;
    const id = things.length;
    things.push(thing);
    const owner = owners ? ownerOfThing(thing) : 0;
    if (owners) owners.push(owner);
    sheet.addSpan(id, lngA, latA, lngB, latB, owner);
  };
  const near = (lng, lat, km) => sheet.near(lng, lat, km, things);
  // Of those near gives, only those `keep` keeps (in the same order): `view` names what it keeps. `keep` asks of a
  // thing's owner alone (a country's enemies, or its own side), and is asked once an owner a view: the core keeps of
  // each square those of the owners it said yes to, until anything more is filed. For asking again and again after the
  // few of a crowd that matter (a country's enemies among a base's hundreds of its own: lines.js foesNear).
  const views = new Map();
  const first = [];
  let firstsOf = 0;
  const viewOf = (view, keep) => {
    let id = views.get(view);
    if (id === undefined) {
      id = views.size + 1;
      views.set(view, id);
    }
    if (!sheet.hasView(id)) {
      // (What was filed before any view was asked for was filed without its owners: they are told now.)
      if (!owners) {
        owners = things.map(ownerOfThing);
        sheet.setOwners(owners);
      }
      // (Asked of the first thing filed of each owner.)
      for (; firstsOf < things.length; firstsOf += 1) if (first[owners[firstsOf]] === undefined) first[owners[firstsOf]] = things[firstsOf];
      const table = new Uint8Array(first.length);
      for (let owner = 1; owner < first.length; owner += 1) if (first[owner] !== undefined && keep(first[owner])) table[owner] = 1;
      sheet.setView(id, table);
    }
    return id;
  };
  const nearWhere = (lng, lat, km, view, keep) => sheet.nearWhere(lng, lat, km, viewOf(view, keep), things);
  // Whether any of those nearWhere gives passes `test`.
  const anyWhere = (lng, lat, km, view, keep, test) => nearWhere(lng, lat, km, view, keep).some(test);
  // (`handle`: the core's own sheet, for a part of the day worked out in the core to ask of: taking.js claimGround.)
  const made = { add, addSpan, near, nearWhere, anyWhere, release: free, core: () => (freed ? null : sheet.handle) };
  if (!lasting && scopes.length > 0) scopes[scopes.length - 1].push(made);
  else if (letGo) letGo.register(made, free);
  return made;
};

// The run's formations handed to the core and filed by the squares they stand in, each by its place in the run's list
// (run.js index): those not gone and on land. { near(lng, lat, km) => [troop...], nearWhere, anyWhere, kept }, or null
// where the map is measured its own way. `was`: what a checkpoint of a run kept of a filing (`kept`), filed again as it
// was.
// (The formations' owners are the run's numbers: its ground's, ground.js ownerOf.)
const staged = new WeakMap();
const stagedIn = (core) => {
  let forces = staged.get(core);
  if (!forces) {
    forces = core.forces();
    staged.set(core, forces);
  }
  return forces;
};
const ownerNumbers = new WeakMap();
export const fileForces = (run, was = null) => {
  const { measure } = run.atlas;
  if (measure?.metric) return null;
  const core = forcesCore();
  const forces = stagedIn(core);
  let kept = was;
  if (!kept) {
    const troops = run.troops.slice();
    const count = troops.length;
    let numbers = ownerNumbers.get(run.ground);
    if (!numbers) {
      numbers = new Map();
      ownerNumbers.set(run.ground, numbers);
    }
    kept = { things: troops, lng: new Float64Array(count), lat: new Float64Array(count), region: new Int32Array(count), owner: new Uint32Array(count), flags: new Uint8Array(count) };
    for (let at = 0; at < count; at += 1) {
      const troop = troops[at];
      kept.lng[at] = troop.lng;
      kept.lat[at] = troop.lat;
      kept.region[at] = troop.region >= 0 ? troop.region : -1;
      let owner = numbers.get(troop.key);
      if (owner === undefined) {
        owner = run.ground.ownerOf(troop.owner);
        numbers.set(troop.key, owner);
      }
      kept.owner[at] = owner;
      kept.flags[at] = troop.gone ? 1 : 0;
    }
  }
  const columns = forces.write(kept.things.length);
  columns.lng.set(kept.lng);
  columns.lat.set(kept.lat);
  columns.region.set(kept.region);
  columns.owner.set(kept.owner);
  columns.flags.set(kept.flags);
  // (Kept by the run until it files its formations again, and let go then: run.js index.)
  const sheet = sheetIn(core, measure, SQUARE_DEGREES, { things: kept.things, owners: Array.from(kept.owner), forces }, true);
  return { near: sheet.near, nearWhere: sheet.nearWhere, anyWhere: sheet.anyWhere, kept: () => kept, release: sheet.release, core: sheet.core };
};

// Things filed by place (each with lng and lat): { near, nearWhere, anyWhere, release }, or null where the map is
// measured its own way.
export const fileNearby = (things, measure) => {
  if (measure?.metric) return null;
  const sheet = sheetOf(measure);
  for (const thing of things) sheet.add(thing);
  return sheet;
};

// A country's enemies on the ground as the run stands now: a name for the view of them (nearWhere), the same while
// the run's relations and incursions are (run.incursionStamp), and changed when either is.
const relationsSeen = new WeakMap();
let relationsCounted = 0;
export const foeViewOf = (run, owner) => {
  let id = relationsSeen.get(run.relations);
  if (id === undefined) {
    relationsCounted += 1;
    id = relationsCounted;
    relationsSeen.set(run.relations, id);
  }
  return `${nameKey(owner)}\u0000${id}\u0000${typeof run.incursionStamp === "function" ? run.incursionStamp() : 0}`;
};
// The formations the run files (run.nearby) that are near a place and of a country hostile to `owner` (as near
// gives them, the rest left out: those gone or broken since they were filed are the caller's to pass over). A front
// asks of its every formation who of the enemy is near it, and most of those near are its own side's.
const foeTest = (run, owner) => (other) => run.relations.hostile(owner, other.owner);
export const foesNear = (run, owner, lng, lat, km) => run.nearby.nearWhere(lng, lat, km, foeViewOf(run, owner), foeTest(run, owner));
// Whether any of foesNear passes `test`.
export const anyFoeNear = (run, owner, lng, lat, km, test) => run.nearby.anyWhere(lng, lat, km, foeViewOf(run, owner), foeTest(run, owner), test);

// Every formation of the run of a country hostile to `owner`, in the order of the run's list (those gone or at sea
// with them: the caller's to pass over), kept while the run's list, relations and incursions are as they were. An
// attack's every order asked it of the whole list.
const foeLists = new WeakMap();
export const foeTroopsOf = (run, owner) => {
  let kept = foeLists.get(run.troops);
  if (!kept || kept.count !== run.troops.length) {
    kept = { count: run.troops.length, views: new Map() };
    foeLists.set(run.troops, kept);
  }
  const view = foeViewOf(run, owner);
  let found = kept.views.get(view);
  if (!found) {
    found = run.troops.filter((other) => run.relations.hostile(owner, other.owner));
    kept.views.set(view, found);
  }
  return found;
};
