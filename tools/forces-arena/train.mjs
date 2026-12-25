// Open Historia — the forces engine's arena: training the commander.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/train.mjs [--rounds 4] [--pairs 8] [--days 90] [--workers N] [--run name] [--write]
//
// "for the training you can make it test multiple stratagies, but for the released model ... it should decide
// the best stratagy" (the owner, 2026-11-15). A round:
//
//   1. the commander fights every basic strategy (arena.mjs HABITS) on the training theatres, from both
//      countries, with armies even and uneven. At every look a teacher tries every plan on a copy of the war
//      (planner.js rehearsePlans) and what each was worth there is written down beside the situation;
//   2. the commander's judgement is fitted to all that has been written down so far: for each plan, what it is
//      worth more than leaving things as they are, as a weight a feature of the situation (least squares);
//   3. the commander, deciding by that alone and trying nothing, fights the basic strategies again on theatres
//      and seeds it was not trained on, and the table is printed.
//
// In the first round the commander gives what the teacher finds best; after it, what it decides itself, so
// that what is written down is of the wars it really gets into. With --write the last round's policy is
// written to src/runtime/forces/plannerPolicy.js, which is what a game reads.
//
// It runs at low priority on some of the machine's threads: the game is played on the same machine.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { FEATURE_NAMES, PAIRS, PLANS, REPO, WON_BY } from "./arena.mjs";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined && !args[at + 1].startsWith("--") ? args[at + 1] : fallback;
};
const ROUNDS = Number(arg("rounds", 4));
const TRAIN_PAIRS = Number(arg("pairs", 8));
const DAYS = Number(arg("days", 90));
const WORKERS = Math.max(1, Number(arg("workers", Math.min(10, Math.max(1, os.availableParallelism() - 3)))));
const RUN = arg("run", "run-1");
const WRITE = args.includes("--write");
const HABIT_NAMES = ["advance", "straight", "dig", "encircle", "plain"];
const SIZES = [[12, 12], [16, 10], [10, 16]];
const RIDGE = 0.5;
const MARGINS = [0, 0.05, 0.1, 0.2, 0.4];

try {
  os.setPriority(os.constants.priority.PRIORITY_LOW);
} catch { /* as it is */ }

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "runs", RUN);
fs.mkdirSync(out, { recursive: true });

// ---- a pool of threads -----------------------------------------------------------------
const workers = Array.from({ length: WORKERS }, () => new Worker(new URL("./worker.mjs", import.meta.url)));
const runJobs = (jobs) => new Promise((resolve, reject) => {
  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  if (jobs.length === 0) resolve(results);
  const feed = (worker) => {
    if (next >= jobs.length) return;
    const id = next;
    next += 1;
    worker.postMessage({ ...jobs[id], id });
  };
  for (const worker of workers) {
    worker.removeAllListeners("message");
    worker.on("message", (answer) => {
      if (answer.error) {
        reject(new Error(answer.error));
        return;
      }
      results[answer.id] = answer;
      done += 1;
      if (done === jobs.length) resolve(results);
      else feed(worker);
    });
    feed(worker);
  }
});

// ---- fitting -----------------------------------------------------------------------------
// The weights w that make Xw nearest y, with a little weight on being small: (X'X + ridge) w = X'y.
const fit = (rows, targets) => {
  const size = FEATURE_NAMES.length;
  const a = Array.from({ length: size }, (_, row) => Array.from({ length: size + 1 }, (_, col) => (row === col ? RIDGE : 0)));
  rows.forEach((x, at) => {
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) a[row][col] += x[row] * x[col];
      a[row][size] += x[row] * targets[at];
    }
  });
  for (let col = 0; col < size; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < size; row += 1) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const lead = a[col][col];
    if (Math.abs(lead) < 1e-12) continue;
    for (let at = col; at <= size; at += 1) a[col][at] /= lead;
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (factor === 0) continue;
      for (let at = col; at <= size; at += 1) a[row][at] -= factor * a[col][at];
    }
  }
  return a.map((row) => Math.round(row[size] * 1e4) / 1e4);
};
const policyFrom = (records, margin) => {
  const names = PLANS.map((plan) => plan.name).filter((name) => name !== "keep");
  const weights = names.map((name) => {
    const rows = [];
    const targets = [];
    for (const record of records) {
      const keep = record.values.find((entry) => entry.name === "keep");
      const own = record.values.find((entry) => entry.name === name);
      if (!keep || !own) continue;
      rows.push(record.features);
      targets.push(own.value - keep.value);
    }
    return rows.length > 0 ? fit(rows, targets) : FEATURE_NAMES.map(() => 0);
  });
  return { trained: `${RUN}: ${records.length} looks`, margin, plans: names, weights };
};

// ---- the rounds ------------------------------------------------------------------------
const trainPairs = PAIRS.slice(0, TRAIN_PAIRS);
const testPairs = PAIRS.slice(TRAIN_PAIRS);
const jobsFor = (pairs, { round, policy, teacher = null, follow = "policy", sizes = SIZES, eras = [3, 2] }) => {
  const jobs = [];
  pairs.forEach((pair, pairAt) => {
    HABIT_NAMES.forEach((habit, habitAt) => {
      for (const learner of [0, 1]) {
        // (Not every size and era with every pair each round: they take turns, so a round stays an afternoon's work.)
        const pick = (pairAt + habitAt + learner + round) % sizes.length;
        const size = learner === 0 ? sizes[pick] : [sizes[pick][1], sizes[pick][0]];
        jobs.push({ pair, habit, learner, sizes: size, days: DAYS, era: eras[(pairAt + round) % eras.length], seed: `${RUN}|${round}|${pair.join("-")}|${habit}|${learner}`, policy, teacher, follow });
      }
    });
  });
  return jobs;
};
const table = (jobs, results) => {
  const rows = new Map();
  jobs.forEach((job, at) => {
    const result = results[at];
    if (!result || result.skipped) return;
    const row = rows.get(job.habit) ?? { won: 0, drawn: 0, lost: 0, margin: 0, wars: 0 };
    row.wars += 1;
    row.margin += result.margin;
    if (result.margin > WON_BY) row.won += 1;
    else if (result.margin < -WON_BY) row.lost += 1;
    else row.drawn += 1;
    rows.set(job.habit, row);
  });
  return [...rows].map(([habit, row]) => ({ habit, ...row, margin: Math.round((row.margin / row.wars) * 10) / 10 }));
};
const say = (title, rows) => {
  console.log(title);
  for (const row of rows) console.log(`   against ${row.habit.padEnd(9)} won ${String(row.won).padStart(3)}  drawn ${String(row.drawn).padStart(3)}  lost ${String(row.lost).padStart(3)}  of ${row.wars}   mean margin ${row.margin >= 0 ? "+" : ""}${row.margin}`);
};

const started = Date.now();
console.log(`training ${RUN}: ${ROUNDS} rounds, ${trainPairs.length} training theatres, ${testPairs.length} kept back, ${DAYS} days a war, ${WORKERS} threads`);
let policy = { trained: "", margin: 0.5, plans: ["plain"], weights: [[1]] };
const records = [];
const log = [];
for (let round = 0; round < ROUNDS; round += 1) {
  const follow = round === 0 ? "teacher" : "policy";
  const collect = jobsFor(trainPairs, { round, policy, teacher: {}, follow });
  const collected = await runJobs(collect);
  for (const result of collected) if (result?.records) records.push(...result.records);
  if (round === 0) say(`round 0: the teacher itself (every plan tried at every look), ${Math.round((Date.now() - started) / 1000)} s`, table(collect, collected));
  // The margin a plan must be worth to be given in place of going on: the one that does best on the training theatres.
  let best = null;
  for (const margin of MARGINS) {
    const candidate = policyFrom(records, margin);
    const jobs = jobsFor(trainPairs, { round: 100 + round, policy: candidate });
    const rows = table(jobs, await runJobs(jobs));
    const worst = Math.min(...rows.map((row) => row.margin));
    const mean = rows.reduce((sum, row) => sum + row.margin, 0) / rows.length;
    // (Good against all of them: the worst of its opponents counts as much as the lot.)
    const score = worst + mean;
    if (!best || score > best.score) best = { candidate, score, rows };
  }
  policy = best.candidate;
  const tested = jobsFor(testPairs, { round: 200 + round, policy });
  const rows = table(tested, await runJobs(tested));
  say(`round ${round + 1}: deciding alone, on theatres kept back (${records.length} looks learnt from, margin ${policy.margin}, ${Math.round((Date.now() - started) / 1000)} s)`, rows);
  log.push({ round: round + 1, looks: records.length, margin: policy.margin, trained: best.rows, tested: rows });
  fs.writeFileSync(path.join(out, `policy-${round + 1}.json`), JSON.stringify(policy));
  fs.writeFileSync(path.join(out, "log.json"), JSON.stringify(log, null, 1));
}
fs.writeFileSync(path.join(out, "records.json"), JSON.stringify(records));

if (WRITE) {
  const text = `/*! Open Historia — forces: what the commander has learnt © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What planner.js decides by: for each plan it knows, what that plan is worth in a situation, as a weight a
// feature of the situation (planner.js FEATURE_NAMES, in that order). Written by tools/forces-arena/train.mjs
// from its league: do not edit by hand.
export const PLANNER_POLICY = Object.freeze(${JSON.stringify(policy, null, 2)});
`;
  fs.writeFileSync(path.join(REPO, "src/runtime/forces/plannerPolicy.js"), text);
  console.log("written: src/runtime/forces/plannerPolicy.js");
}
await Promise.all(workers.map((worker) => worker.terminate()));
console.log(`done in ${Math.round((Date.now() - started) / 1000)} s`);
