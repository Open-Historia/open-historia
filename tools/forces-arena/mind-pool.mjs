// Open Historia — the forces engine's arena: what the network commander's tools share.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// The theatres the network is trained on, checked on and measured on; the wars a commander is judged by; a pool
// of threads to fight them on (mind-worker.mjs); and the tables they are told in. Used by mind-train.mjs,
// mind-es.mjs and mind-measure.mjs.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { PAIRS, WON_BY } from "./arena.mjs";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const HABIT_NAMES = Object.freeze(["advance", "straight", "dig", "encircle", "plain"]);
// A war's armies: the learner's and the other's. Even, the larger, the smaller.
export const SIZES = Object.freeze([[12, 12], [16, 10], [10, 16]]);
export const SIZE_NAMES = Object.freeze(["even armies", "the larger army", "the smaller army"]);

// More neighbours of the built-in world map that make a theatre, for training only: none of them is a pair the
// arena keeps back for measuring, and none has a country of those pairs in it. (arena.mjs PAIRS is eight
// theatres to train on and twelve kept back; a network that is told a formation's own surroundings needs more
// kinds of country than eight to learn what holds everywhere.)
export const MORE_PAIRS = Object.freeze([
  ["Serbia", "Croatia"], ["Iran", "Afghanistan"], ["Algeria", "Morocco"], ["Colombia", "Venezuela"], ["Greece", "Bulgaria"],
  ["Iraq", "Syria"], ["Libya", "Chad"], ["Brazil", "Uruguay"], ["Croatia", "Slovenia"], ["Saudi Arabia", "Yemen"],
  ["DR Congo", "Angola"], ["Mexico", "Guatemala"], ["Czech Republic", "Slovakia"], ["Kazakhstan", "Uzbekistan"],
  ["Botswana", "Namibia"], ["Honduras", "Nicaragua"], ["Austria", "Switzerland"], ["India", "Bangladesh"],
  ["Mozambique", "Malawi"], ["Argentina", "Uruguay"], ["Afghanistan", "Pakistan"], ["North Korea", "South Korea"],
  ["Ghana", "Ivory Coast"], ["Dominican Republic", "Haiti"], ["Armenia", "Azerbaijan"], ["Chad", "Central African Republic"],
  ["Mali", "Burkina Faso"],
]);

// The theatres, by what they are for:
//   fit      fitted to, and tuned on
//   check    trained on like the rest but kept from the fitting: how well what was learnt holds on a country it
//            was not fitted to, and whether tuning made it better, is read from these (every sixth)
//   test     arena.mjs's own kept back: measured on once, at the end, and never looked at before
export const theatresFor = ({ arena = 8, more = MORE_PAIRS.length } = {}) => {
  const train = [...PAIRS.slice(0, arena), ...MORE_PAIRS.slice(0, more)];
  return {
    train,
    fit: train.filter((pair, at) => at % 6 !== 5),
    check: train.filter((pair, at) => at % 6 === 5),
    test: PAIRS.slice(arena),
    // (Which of `train` a theatre is: the number its records are marked with.)
    placeOf: new Map(train.map((pair, at) => [pair.join("|"), at])),
  };
};

export const lowPriority = () => {
  try {
    os.setPriority(os.constants.priority.PRIORITY_LOW);
  } catch { /* as it is */ }
};

// The arguments of a command line: --name value, and --name alone.
export const argsOf = (argv = process.argv.slice(2)) => ({
  value: (name, fallback) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 && argv[at + 1] !== undefined && !argv[at + 1].startsWith("--") ? argv[at + 1] : fallback;
  },
  has: (name) => argv.includes(`--${name}`),
});

// ---- a pool of threads -----------------------------------------------------------------

// Threads that each fight one war at a time. run(jobs, { done }) fights them all and gives their answers in the
// jobs' order; `done(answer, at)` is told each as it comes in (for keeping it, so that a run can be gone on
// with after it is stopped).
export const createPool = (count) => {
  const workers = Array.from({ length: Math.max(1, count) }, () => new Worker(new URL("./mind-worker.mjs", import.meta.url)));
  const run = (jobs, { done = null } = {}) => new Promise((resolve, reject) => {
    const results = new Array(jobs.length);
    let next = 0;
    let finished = 0;
    if (jobs.length === 0) {
      resolve(results);
      return;
    }
    const feed = (worker) => {
      if (next >= jobs.length) return;
      const id = next;
      next += 1;
      worker.postMessage({ ...jobs[id], id });
    };
    for (const worker of workers) {
      worker.removeAllListeners("message");
      worker.removeAllListeners("error");
      worker.on("error", reject);
      worker.on("message", (answer) => {
        if (answer.error) {
          reject(new Error(answer.error));
          return;
        }
        results[answer.id] = answer;
        if (typeof done === "function") done(answer, answer.id);
        finished += 1;
        if (finished === jobs.length) resolve(results);
        else feed(worker);
      });
      feed(worker);
    }
  });
  return { run, size: workers.length, close: () => Promise.all(workers.map((worker) => worker.terminate())) };
};

// ---- the wars ----------------------------------------------------------------------------

// Wars against every basic strategy on every theatre given: both countries of each (or, with `half`, one of
// them, which one taking turns), the sizes of the armies and the eras taking turns with `turn`.
export const habitWars = (pairs, { tag, turn = 0, half = false, days = 90, habits = HABIT_NAMES } = {}) => {
  const wars = [];
  pairs.forEach((pair, pairAt) => {
    habits.forEach((habit, habitAt) => {
      for (const learner of [0, 1]) {
        if (half && (pairAt + habitAt + turn) % 2 !== learner) continue;
        const pick = (pairAt + habitAt + learner + turn) % SIZES.length;
        wars.push({ pair, habit, learner, pick, sizes: learner === 0 ? SIZES[pick] : [SIZES[pick][1], SIZES[pick][0]], days, era: [3, 2][(pairAt + turn) % 2], seed: `${tag}|${pair.join("-")}|${habit}|${learner}` });
      }
    });
  });
  return wars;
};
// Wars against one other commander: every theatre, both countries, every size.
export const faceWars = (pairs, { tag, days = 90, name = "the plan picker" } = {}) => {
  const wars = [];
  pairs.forEach((pair, pairAt) => {
    for (const learner of [0, 1]) {
      for (let pick = 0; pick < SIZES.length; pick += 1) {
        wars.push({ pair, habit: name, learner, pick, sizes: learner === 0 ? SIZES[pick] : [SIZES[pick][1], SIZES[pick][0]], days, era: [3, 2][pairAt % 2], seed: `${tag}|${pair.join("-")}|${learner}|${pick}` });
      }
    }
  });
  return wars;
};

// ---- the tables ---------------------------------------------------------------------------

export const marginsOf = (results) => results.map((result) => (!result || result.skipped ? null : result.margin));
// Won, drawn and lost and the mean margin, by whatever `by` names a war (the basic strategy it was against).
export const rowsOf = (wars, margins, by = (war) => war.habit) => {
  const rows = new Map();
  wars.forEach((war, at) => {
    const margin = margins[at];
    if (margin === null || margin === undefined) return;
    const row = rows.get(by(war)) ?? { won: 0, drawn: 0, lost: 0, margin: 0, wars: 0 };
    row.wars += 1;
    row.margin += margin;
    if (margin > WON_BY) row.won += 1;
    else if (margin < -WON_BY) row.lost += 1;
    else row.drawn += 1;
    rows.set(by(war), row);
  });
  return [...rows].map(([name, row]) => ({ name, ...row, margin: row.margin / row.wars }));
};
export const signed = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
export const say = (title, rows, lead = "against ") => {
  console.log(title);
  for (const row of rows) console.log(`   ${lead}${String(row.name).padEnd(16)} won ${String(row.won).padStart(3)}  drawn ${String(row.drawn).padStart(3)}  lost ${String(row.lost).padStart(3)}  of ${String(row.wars).padStart(3)}   mean margin ${signed(row.margin)}`);
};
// Good against all of them: how it did against the worst for it, and against the lot together.
export const worthOf = (rows) => (rows.length > 0 ? Math.min(...rows.map((row) => row.margin)) + rows.reduce((sum, row) => sum + row.margin, 0) / rows.length : -Infinity);
export const sayWorth = (rows) => {
  if (rows.length === 0) return;
  const worst = Math.min(...rows.map((row) => row.margin));
  const mean = rows.reduce((sum, row) => sum + row.margin, 0) / rows.length;
  const count = (name) => rows.reduce((sum, row) => sum + row[name], 0);
  console.log(`   all of them: won ${count("won")}, drawn ${count("drawn")}, lost ${count("lost")} of ${count("wars")}; mean margin ${signed(mean)}; against the worst for it ${signed(worst)}`);
};
// How much better one came out than another in the same wars: the mean of the differences, and how sure that
// is (the mean give or take this much, were the wars fought over with other luck).
export const sayDifference = (title, wars, one, other, by = (war) => war.habit) => {
  console.log(title);
  const groups = new Map();
  const every = [];
  wars.forEach((war, at) => {
    if (one[at] === null || one[at] === undefined || other[at] === null || other[at] === undefined) return;
    const list = groups.get(by(war)) ?? [];
    list.push(one[at] - other[at]);
    groups.set(by(war), list);
    every.push(one[at] - other[at]);
  });
  if (every.length > 0) groups.set("all of them", every);
  const told = {};
  for (const [name, list] of groups) {
    const mean = list.reduce((sum, value) => sum + value, 0) / list.length;
    const spread = Math.sqrt(list.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / Math.max(1, list.length - 1));
    const sure = spread / Math.sqrt(list.length);
    console.log(`   ${String(name).padEnd(16)} ${signed(mean).padStart(7)} give or take ${sure.toFixed(1).padStart(4)}   (better in ${String(list.filter((value) => value > WON_BY).length).padStart(3)}, worse in ${String(list.filter((value) => value < -WON_BY).length).padStart(3)} of ${list.length})`);
    told[name] = { mean, sure, wars: list.length };
  }
  return told;
};

// ---- keeping what was done, so that a run can be gone on with ------------------------------------

export const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};
// (A war's records, with their rows of numbers as they are: kept whole in a file of its own.)
export const readKept = (file) => v8.deserialize(fs.readFileSync(file));
export const writeKept = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.part`, v8.serialize(value));
  fs.renameSync(`${file}.part`, file);
};
