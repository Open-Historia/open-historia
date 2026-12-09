/*! Open Historia — forces: the run's formations in the engine's core © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One store of a run's formations in the engine's core (forces.rs Forces), a row for each formation in the order of
// the run's list (run.troops, which only grows), kept across the run's days. Every part of the day the core works out
// on the run's formations reads it there (docs/forces-rust-core.md, stage 5 step 7):
//   - where each stands, whose it is and whether it is gone, written whenever the run files its formations (run.js
//     index: the morning, after the call-up, after the march), which its filing by place (nearby.js fileForces) is
//     made from;
//   - what the day's taking reads of each (taking.js claimGround), written as it begins;
//   - what each keeps through the run for its taking (the way it faces, where it stood and how broadly, the clock it
//     last laid at, where its parts ended the day): the core's alone, written by the core and kept here from day to
//     day. Nothing in JavaScript reads it; a checkpoint of the run copies it out (kept) and a run gone on with puts it
//     back (put).
// A copy of the war trying a plan (planner.js) is a run of its own, with a store of its own. Let go with the run
// (run.release), or when nothing points at the run any more.

import { forcesCore } from "./core/forcesCoreReady.js";

const letGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;

export const createStore = () => {
  const forces = forcesCore().forces();
  // (How many rows the columns of where each stands were last written for, and how many the taking's have room for:
  // what a checkpoint copies.)
  let count = 0;
  let rows = 0;
  let freed = false;
  const free = () => {
    if (freed) return;
    freed = true;
    forces.free();
  };
  const store = {
    forces,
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
