/*! Open Historia — forces: the run's formations in the engine's core © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One store of a run's formations in the engine's core (forces.rs Forces), a row for each formation in the order of
// the run's list (run.troops, which only grows), kept across the run's days. Every part of the day the core works out
// on the run's formations reads it there (docs/forces-rust-core.md, stage 5 step 7):
//   - where each stands, whose it is and whether it is gone or broken: the formations' own state through the day.
//     Written whole each morning (run.js index: anything may have changed the formations between days, a story, a save
//     read, a test) and for rows added (the call-up's), and else kept as the day changes it: the parts the core works
//     out move the store's own (the march, ground given: march.rs, fight.rs lend), and every part of the day in
//     JavaScript that moves a formation, or finds it gone or broken, writes it here as it does (`place`: air.js,
//     naval.js, separation.js, march.js's thaw, run.js finish and the rally, combat.js's breaking, director.js). The
//     run's filing by place (nearby.js fileForces) is made from it;
//   - what the day's taking reads of each (taking.js claimGround), written as it begins;
//   - what each keeps through the run for its taking (the way it faces, where it stood and how broadly, the clock it
//     last laid at, where its parts ended the day): the core's alone, written by the core and kept here from day to
//     day. Nothing in JavaScript reads it; a checkpoint of the run copies it out (kept) and a run gone on with puts it
//     back (put).
// A copy of the war trying a plan (planner.js) is a run of its own, with a store of its own. Let go with the run
// (run.release), or when nothing points at the run any more.

import { forcesCore } from "./core/forcesCoreReady.js";
import { idOf } from "./taking.js";

// Its flags: gone, broken (falling back) (forces.rs GONE, OUT).
const GONE = 1;
const OUT = 2;
// (FORCES_STORE_CHECK=1: every time the store is read as the formations' state it is held to them, and a part that
// moved one without writing it here is found at once. For tests and the equality runs.)
const CHECK = typeof process === "object" && process?.env?.FORCES_STORE_CHECK === "1";
const placeOf = (troop) => [troop.lng, troop.lat, troop.region >= 0 ? troop.region : -1, (troop.gone ? GONE : 0) | (troop.out ? OUT : 0), troop.strength];

const letGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
// (What lets a store go, made here and not beside the store's own ways: made there it pointed at all they point at, the
// store itself and the run's ground with it, so nothing ever stopped pointing at either and neither was ever let go.
// Every turn left its whole war behind in the engine's core, tens of megabytes a turn, until the game ran out of
// memory.)
const freeing = (forces) => {
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    forces.free();
  };
};

export const createStore = () => {
  const forces = forcesCore().forces();
  // (How many rows the columns of where each stands were last written for, and how many the taking's have room for:
  // what a checkpoint copies.)
  let count = 0;
  let rows = 0;
  const free = freeing(forces);
  // (Each owner's number as the run's ground numbers him, by the name as compared: ground.js ownerOf.)
  let numbers = new Map();
  let numbered = null;
  const ownerNumber = (run, troop) => {
    if (numbered !== run.ground) {
      numbered = run.ground;
      numbers = new Map();
    }
    let owner = numbers.get(troop.key);
    if (owner === undefined) {
      owner = run.ground.ownerOf(troop.owner);
      numbers.set(troop.key, owner);
    }
    return owner;
  };
  const store = {
    forces,
    // The formations' state written whole from the run's list (`whole`: the morning, a run gone on with), or only where
    // the list has grown since (the call-up's): the rest is kept as the day moves it (`place`). True where written.
    sync: (run, whole = false) => {
      const { troops } = run;
      if (!whole && count === troops.length) {
        if (CHECK) store.check(run);
        return false;
      }
      // (Each owner's and id's number first: telling the core one may grow its memory, and leave the columns' views
      // behind.)
      const owners = new Uint32Array(troops.length);
      const ids = new Uint32Array(troops.length);
      for (let at = 0; at < troops.length; at += 1) {
        owners[at] = ownerNumber(run, troops[at]);
        ids[at] = idOf(run, troops[at].id);
      }
      const c = store.write(troops.length);
      for (let at = 0; at < troops.length; at += 1) {
        const [lng, lat, region, flags, strength] = placeOf(troops[at]);
        c.lng[at] = lng;
        c.lat[at] = lat;
        c.region[at] = region;
        c.flags[at] = flags;
        c.strength[at] = strength;
      }
      c.owner.set(owners);
      c.id.set(ids);
      return true;
    },
    // Where one formation now stands, whether it is gone or broken, and its strength, as a part of the day in JavaScript
    // changed it.
    place: (troop) => {
      if (troop.at < count) forces.place(troop.at, ...placeOf(troop));
    },
    // (Held to the formations: FORCES_STORE_CHECK.)
    check: (run) => {
      const { troops } = run;
      if (count !== troops.length) throw new Error(`The run's store has ${count} formations and its list ${troops.length}.`);
      const owners = troops.map((troop) => ownerNumber(run, troop));
      const ids = troops.map((troop) => idOf(run, troop.id));
      const c = forces.write(count);
      for (let at = 0; at < count; at += 1) {
        const troop = troops[at];
        const [lng, lat, region, flags, strength] = placeOf(troop);
        if (!Object.is(c.lng[at], Number(lng)) || !Object.is(c.lat[at], Number(lat)) || c.region[at] !== region || (c.flags[at] & (GONE | OUT)) !== flags || !Object.is(c.strength[at], Number(strength)) || c.owner[at] !== owners[at] || c.id[at] !== ids[at]) {
          throw new Error(`The run's store is not its formations: ${troop.id} (${at}) stands at ${[lng, lat, region, flags, strength, owners[at], ids[at]]} and the store has ${[c.lng[at], c.lat[at], c.region[at], c.flags[at] & (GONE | OUT), c.strength[at], c.owner[at], c.id[at]]} (day ${run.day}).`);
        }
      }
    },
    // Room for so many formations in the columns of where each stands, to be written in place (nearby.js fileForces).
    write: (length) => {
      count = length;
      return forces.write(length);
    },
    // ...and in every column, those the taking reads with them; what each keeps through the run stays as it was.
    writeAll: (length) => {
      count = length;
      rows = Math.max(rows, length);
      return forces.writeAll(length);
    },
    count: () => count,
    // The columns of the formations' state as they are ({ lng, lat, region, owner, flags, strength, id }), good until the
    // next call into the core.
    view: () => forces.write(count),
    // What each formation keeps through the run for its taking, copied out of the core: for a checkpoint (run.js).
    kept: () => {
      if (rows === 0) return null;
      const c = forces.readAll(rows);
      return { rows, flags2: c.flags2.slice(), facing: c.facing.slice(), stood: c.stood.slice(), laidOn: c.laidOn.slice(), partDay: c.partDay.slice(), partCount: c.partCount.slice(), partEnds: c.partEnds.slice() };
    },
    // ...and put back, for a run gone on with from it.
    put: (kept) => {
      if (!kept) return;
      const c = store.writeAll(kept.rows);
      c.flags2.set(kept.flags2);
      c.facing.set(kept.facing);
      c.stood.set(kept.stood);
      c.laidOn.set(kept.laidOn);
      c.partDay.set(kept.partDay);
      c.partCount.set(kept.partCount);
      c.partEnds.set(kept.partEnds);
    },
    release: () => {
      if (letGo) letGo.unregister(store);
      free();
    },
  };
  if (letGo) letGo.register(store, free, store);
  return store;
};
