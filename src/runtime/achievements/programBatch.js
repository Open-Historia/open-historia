/*! Open Historia — one batch of triggers, for every engine that runs programs © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The achievements' engine (engine.js) and the engine of scripted events and
// mods (language/programEngine.js) run the same kind of program against the
// same triggers. What a batch IS they share, here, so a bound given to one is
// given to both:
//
//   - the batch's budget: on top of each run's own step budget, a program may
//     spend only its share of a batch, and the programs of one pool (a
//     scenario's achievements; a game's mods; its scripted events) only the
//     pool's. Past either, a program hears nothing more in the batch and is
//     named once in `overBudget`. A sloppy program heard on every figure of a
//     busy turn would otherwise run thousands of times, on the page's thread;
//   - the queue of triggers: each fired in order, a turn adding the dates it
//     passed, with a bound on what a batch adds to what it was given;
//   - the scripts a trigger starts;
//   - every waiting thread looked at again, once the world has changed.
//
// Pure, and loads in plain Node.

import { gameDateDayNumber } from "../gameDates.js";
import { StepBudgetError, releaseWait, reviewWait, startThread, truthy } from "./interpreter.js";

// Triggers a batch may add (date_reached, achievement_unlocked) on top of what it was given.
export const MAX_ADDED_TRIGGERS = 256;

// --- The budget --------------------------------------------------------------------

// What a batch has cost so far: steps by pool and by program, and the programs
// stopped. One tally may be carried through several calls of an engine (the
// rounds of what a batch's own actions set off are one batch).
export const createBatchTally = () => ({ pools: new Map(), used: new Map(), stopped: new Set() });

const counter = (map, key) => {
  if (!map.has(key)) map.set(key, { steps: 0 });
  return map.get(key);
};

// `limitsOf(key)` → null (a program held to nothing but its runs' own budgets)
// or { pool, poolSteps, programSteps }.
export const createBatchBudget = (limitsOf) => {
  let tally = createBatchTally();
  return {
    // A new batch: its own tally, or the one the caller carries through its rounds.
    begin(carried = null) {
      tally = carried && carried.pools instanceof Map && carried.used instanceof Map && carried.stopped instanceof Set ? carried : createBatchTally();
      return tally;
    },
    // The step counter of one run of `key`: `perRun` (which throws past the
    // run's budget), counted into the program's share and its pool as well.
    spendFor(key, perRun) {
      const limits = limitsOf(key);
      if (!limits) return perRun;
      const own = counter(tally.used, key);
      const pool = counter(tally.pools, limits.pool);
      return () => {
        perRun();
        own.steps += 1;
        pool.steps += 1;
      };
    },
    // Whether a program has spent its part of the batch; said once in `overBudget`.
    spent(key, overBudget) {
      const limits = limitsOf(key);
      if (!limits) return false;
      if (tally.stopped.has(key)) return true;
      if (counter(tally.used, key).steps < limits.programSteps && counter(tally.pools, limits.pool).steps < limits.poolSteps) return false;
      tally.stopped.add(key);
      if (!overBudget.includes(key)) overBudget.push(key);
      return true;
    },
  };
};

// A value read for a yes or no, where a run past its budget is a no.
export const holds = (node, env) => {
  try {
    return truthy(node, env);
  } catch (error) {
    if (!(error instanceof StepBudgetError)) throw error;
    return false;
  }
};

// --- The triggers ------------------------------------------------------------------

// The triggers of one batch, fired in order. `fire(event)` runs one;
// `watchedDates()` → the dates scripts start on or wait for (a turn says which
// it passed). → { add(event), drain(afterEach?) }: `drain` fires what has not
// been fired yet, so a caller may add triggers and drain again.
export const createTriggerQueue = (triggers, { fire, watchedDates }) => {
  const queue = [...(Array.isArray(triggers) ? triggers : [])];
  let added = 0;
  let next = 0;
  const add = (event) => {
    if (added >= MAX_ADDED_TRIGGERS) return false;
    added += 1;
    queue.push(event);
    return true;
  };
  return {
    add,
    drain(afterEach = null) {
      for (; next < queue.length; next += 1) {
        const event = queue[next];
        fire(event);
        // A turn passes the dates it crossed.
        if (event.type === "turn") {
          const fromDay = gameDateDayNumber(event.payload?.fromDate);
          const toDay = gameDateDayNumber(event.payload?.toDate);
          for (const date of watchedDates()) {
            const day = gameDateDayNumber(date);
            if (day === null || fromDay === null || toDay === null || !(fromDay < day && day <= toDay)) continue;
            add({ type: "date_reached", date, payload: { fromDate: event.payload.fromDate, toDate: event.payload.toDate } });
          }
        }
        afterEach?.(event);
      }
    },
  };
};

// The dates a set of programs watches: `programs` yields { program, threads }.
export const datesWatched = (programs) => {
  const dates = new Set();
  for (const { program, threads } of programs) {
    for (const script of program.scripts) if (script.when.trigger === "date_reached") dates.add(script.when.date);
    for (const thread of Object.values(threads)) {
      if (thread.wait?.kind === "event" && thread.wait.trigger === "date_reached") dates.add(thread.wait.date);
    }
  }
  return dates;
};

// The scripts a trigger starts. `hats`: [{ key, scriptIndex }] for the
// trigger's type; `entryOf(key)` → the entry, or null when it is not to hear
// this trigger (unlocked, not the one it targets, out of budget);
// `programOf(entry)`, `threadsOf(entry)`; `envOf(entry, payload)` → the env its
// filter is read in; `run(entry, thread)`.
export const startScripts = (event, hats, { entryOf, programOf, threadsOf, envOf, run }) => {
  for (const { key, scriptIndex } of hats ?? []) {
    const entry = entryOf(key);
    if (!entry) continue;
    // One thread a script: while it runs or waits, its trigger starts no second.
    if (threadsOf(entry)[scriptIndex]) continue;
    const script = programOf(entry).scripts[scriptIndex];
    if (event.type === "date_reached" && script.when.date !== event.date) continue;
    if (script.when.filter && !holds(script.when.filter, envOf(entry, event.payload))) continue;
    run(entry, startThread(scriptIndex, event.type, event.payload));
  }
};

// Every waiting thread, looked at once the world has changed. `entries`
// yields the entries to look at; `skips(entry, thread)` → true for a thread
// left as it is (its program stopped, a question waiting for its answer);
// `envOf(entry, thread)`; `run(entry, thread)`; `result.changed` is set when a
// thread's wait moved or a thread ended.
export const reviewWaitingThreads = (entries, { programOf, threadsOf, skips, envOf, run, result }) => {
  for (const entry of entries) {
    const program = programOf(entry);
    const threads = threadsOf(entry);
    for (const thread of Object.values(threads)) {
      if (!thread.wait || skips(entry, thread)) continue;
      const env = envOf(entry, thread);
      let outcome = "wait";
      const sinceBefore = thread.wait.since;
      try {
        outcome = reviewWait(program, thread, env);
      } catch (error) {
        if (!(error instanceof StepBudgetError)) throw error;
        outcome = "broken";
      }
      if (thread.wait && thread.wait.since !== sinceBefore) result.changed = true;
      if (outcome === "wait") continue;
      releaseWait(program, thread, outcome);
      if (thread.stack.length === 0) {
        delete threads[thread.script];
        result.changed = true;
        continue;
      }
      run(entry, thread);
    }
  }
};
