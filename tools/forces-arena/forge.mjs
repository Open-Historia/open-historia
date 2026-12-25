// Open Historia — the forces engine's arena: the commander's ladder, generation after generation, unattended.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/forge.mjs --run forge-1 [--gens 8] [--pairs 8] [--days 60] [--size 12] [--workers 8]
//        [--look-days 8] [--replies none|plain,advance,straight,dig,encircle] [--robust 0.5] [--write]
//
// "do automated training runs to basically make an incredibly strategically intelligent stockfish level ai"
// (the owner, 2026-11-18). Stockfish is a search and a judgement of where the search ends. The released commander
// may not search ("for the released model ... it should decide the best stratagy so it doesnt take forever", the
// owner, 2026-11-15), so it learns to decide as the search would, and is only as good as that search and how
// closely it follows it. So:
//
//   the search   (the teacher, planner.js rehearsePlans) tries every plan on a copy of the war, the enemy fighting
//                the plain way; or, with --replies, against each way he may answer (the basic strategies), a plan
//                worth `robust` of its worst outcome and the rest of the mean: one that holds whatever he does.
//                Slow: training's only. On fair matches (2026-11-18, twelve theatres it was never fitted to) the
//                plain search beat every basic strategy: 58% to 75%, every mean ahead; the robust one costs about
//                eight times as much a war
//   the student  (the commander as a game has it, planner.js createCommander with plannerPolicy.js) decides from
//                its reading of the war alone, by what it has learnt
//
// A generation:
//   1. wars on the training theatres, the armies even, every theatre from both countries, against every basic
//      strategy and against the champion itself. The first generation the search leads; after it, the champion,
//      with the search looking on at every look and saying what each plan would have been worth there, so that
//      what is learnt from is the wars the student really gets into (each generation's looks are kept, all of them
//      learnt from)
//   2. students fitted to every look so far (planner.js FEATURE_NAMES -> each plan's worth over going on),
//      at several margins (what a plan must be worth over going on to be given)
//   3. each fought against every basic strategy on the training theatres: the one whose worst opponent and mean
//      over all of them come out best goes on
//   4. the gate, on the theatres training never sees, in fair matches (strength.mjs): against every basic
//      strategy and against the champion. It becomes the champion only if it beats the champion head to head and
//      is no worse than the champion against any basic strategy (beyond what a fair match's luck gives)
//
// Stopped, the same command goes on from the last generation finished (runs/<run>/state.json). With --write, the
// champion is written to src/runtime/forces/plannerPolicy.js once it has beaten the plain staff and every basic
// strategy at the gate. It runs at low priority: the game is played on the same machine.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURE_NAMES, PLANS, REPO } from "./arena.mjs";
import { argsOf, lowPriority, theatresFor } from "./mind-pool.mjs";
import { createStrengthPool, matchJobs, matchTable, sayTable } from "./strength.mjs";
import { Worker } from "node:worker_threads";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = argsOf();
lowPriority();
const RUN = args.value("run", "forge-1");
const GENS = Number(args.value("gens", 8));
const DAYS = Number(args.value("days", 60));
const SIZE = Number(args.value("size", 12));
const WORKERS = Number(args.value("workers", Math.min(8, Math.max(1, os.availableParallelism() - 6))));
const HABIT_NAMES = ["advance", "straight", "dig", "encircle", "plain"];
const replies = args.value("replies", "none");
const TEACHER = { days: Number(args.value("look-days", 8)), replies: replies === "none" ? null : replies.split(",").map((name) => name.trim()).filter(Boolean), robust: Number(args.value("robust", 0.5)) };
const searchSays = () => (TEACHER.replies ? `against ${TEACHER.replies.join(", ")} (robust ${TEACHER.robust})` : "against the plain way");
const MARGINS = [0, 0.05, 0.1, 0.2, 0.4, 0.8];
const RIDGE = 0.5;
// How far below the champion against a basic strategy a challenger may come out and still be promoted: a fair
// match's luck, on twelve theatres.
const SLACK = 0.1;
const WRITE = args.has("write");

const sets = theatresFor();
const TRAIN = sets.fit.slice(0, Number(args.value("pairs", 8)));
const SCREEN = TRAIN;
const GATE = sets.test;
const out = path.join(here, "runs", RUN);
fs.mkdirSync(out, { recursive: true });
const statePath = path.join(out, "state.json");
const recordsPath = path.join(out, "records.jsonl");
const logPath = path.join(out, "log.txt");
const say = (line) => {
  console.log(line);
  fs.appendFileSync(logPath, `${line}\n`);
};
const PLAIN = { trained: "", margin: 0.5, plans: ["plain"], weights: [[1]] };
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { gen: 0, champion: PLAIN, championGen: -1, history: [] };
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 1));

// ---- the wars the search looks on at (worker.mjs) ---------------------------------------
const collectPool = (size) => {
  const workers = Array.from({ length: size }, () => new Worker(new URL("./worker.mjs", import.meta.url)));
  const run = (jobs, onEach) => new Promise((resolve, reject) => {
    const results = new Array(jobs.length);
    let next = 0;
    let done = 0;
    const feed = (worker) => {
      if (next >= jobs.length) return;
      const at = next;
      next += 1;
      worker.once("message", (answer) => {
        if (answer.error) {
          reject(new Error(answer.error));
          return;
        }
        results[at] = answer;
        done += 1;
        onEach?.(done, jobs.length, answer);
        if (done === jobs.length) resolve(results);
        else feed(worker);
      });
      worker.postMessage({ ...jobs[at], id: at });
    };
    if (jobs.length === 0) resolve(results);
    for (const worker of workers) feed(worker);
  });
  return { run, close: () => Promise.all(workers.map((worker) => worker.terminate())) };
};

const collectJobs = (gen, champion) => {
  const jobs = [];
  const rivals = [...HABIT_NAMES, ...(state.championGen >= 0 ? ["champion"] : [])];
  TRAIN.forEach((pair, pairAt) => {
    for (const rival of rivals) {
      for (const learner of [0, 1]) {
        jobs.push({
          pair, learner, habit: rival === "champion" ? "plain" : rival, rival: rival === "champion" ? champion : null,
          sizes: [SIZE, SIZE], days: DAYS, era: [3, 2][(pairAt + gen) % 2], seed: `${RUN}|collect|${gen}|${pair.join("-")}|${rival}`,
          policy: champion, teacher: TEACHER, follow: gen === 0 ? "teacher" : "policy",
        });
      }
    }
  });
  return jobs;
};

// ---- fitting the student ----------------------------------------------------------------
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
const readRecords = () => (fs.existsSync(recordsPath) ? fs.readFileSync(recordsPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const studentFrom = (records, margin, gen) => {
  const names = PLANS.map((plan) => plan.name).filter((name) => name !== "keep");
  const weights = names.map((name) => {
    const rows = [];
    const targets = [];
    for (const record of records) {
      if (!(name in record.v) || !("keep" in record.v)) continue;
      rows.push(record.f);
      targets.push(record.v[name] - record.v.keep);
    }
    return rows.length > 0 ? fit(rows, targets) : FEATURE_NAMES.map(() => 0);
  });
  return { trained: `${RUN} generation ${gen}: ${records.length} looks, the search ${searchSays()}, ${TEACHER.days} days ahead`, margin, plans: names, weights };
};

// ---- a generation -----------------------------------------------------------------------
const started = Date.now();
const since = () => `${Math.round((Date.now() - started) / 60000)} min`;
say(`${RUN}: from generation ${state.gen}, ${GENS} in all; training on ${TRAIN.length} theatres, gated on ${GATE.length} it never sees; ${DAYS} days a war, ${SIZE} formations a side; the search looks ${TEACHER.days} days ahead ${searchSays()}; ${WORKERS} threads`);
const strength = createStrengthPool(WORKERS);
const collector = collectPool(WORKERS);
// A fair match's table (strength.mjs). The gate's wars are fought on the same seeds for every challenger and the
// champion, so that two of them are told apart by what they do and not by their luck.
const fairTable = async (pairs, who, rivals, extra, tag) => {
  const jobs = matchJobs({ who, rivals, pairs, days: DAYS, size: SIZE, tag, ...extra });
  return matchTable(jobs, await strength.run(jobs));
};

for (; state.gen < GENS; ) {
  const gen = state.gen;
  const champion = state.champion;
  // 1. the wars the search looks on at (a generation stopped half way is looked on at again, from its start)
  if (fs.existsSync(recordsPath)) {
    const kept = fs.readFileSync(recordsPath, "utf8").split("\n").filter((line) => line && JSON.parse(line).g !== gen);
    fs.writeFileSync(recordsPath, kept.length ? `${kept.join("\n")}\n` : "");
  }
  const jobs = collectJobs(gen, champion);
  let looks = 0;
  const collected = await collector.run(jobs, (done, all, answer) => {
    for (const record of answer.records ?? []) {
      if (!record.values) continue;
      const v = {};
      for (const entry of record.values) v[entry.name] = Math.round(entry.value * 1e4) / 1e4;
      fs.appendFileSync(recordsPath, `${JSON.stringify({ g: gen, f: record.features, v })}\n`);
      looks += 1;
    }
    if (done % Math.max(1, Math.round(all / 8)) === 0 || done === all) say(`   generation ${gen}: ${done} of ${all} wars looked on at, ${looks} looks (${since()})`);
  });
  if (gen === 0) {
    // (The search leading: what the student can at best learn to be.)
    const rows = new Map();
    jobs.forEach((job, at) => {
      const key = `${job.habit}`;
      const row = rows.get(key) ?? [];
      row.push(collected[at]?.margin ?? 0);
      rows.set(key, row);
    });
    say(`   the search itself, leading: ${[...rows].map(([habit, margins]) => `${habit} ${(margins.reduce((a, b) => a + b, 0) / margins.length).toFixed(1)}`).join(", ")} (mean margin a war)`);
  }
  // 2. and 3. students fitted, and the best against the basic strategies on the training theatres
  const records = readRecords();
  let best = null;
  for (const margin of MARGINS) {
    const student = studentFrom(records, margin, gen);
    const table = await fairTable(SCREEN, "policy", HABIT_NAMES, { policy: student }, `${RUN}|screen|${gen}`);
    const worst = Math.min(...table.map((row) => row.mean));
    const mean = table.reduce((sum, row) => sum + row.mean, 0) / table.length;
    say(`   margin ${margin}: worst ${worst.toFixed(1)}, mean ${mean.toFixed(1)} over the basic strategies (${since()})`);
    if (!best || worst + mean > best.score) best = { student, score: worst + mean };
  }
  // 4. the gate
  const challenger = best.student;
  const versus = await fairTable(GATE, "policy", [...HABIT_NAMES], { policy: challenger }, `${RUN}|gate`);
  const head = (await fairTable(GATE, "policy", ["policy"], { policy: challenger, rivalPolicy: champion }, `${RUN}|head|${gen}`))[0];
  const reference = state.championTable ?? (await fairTable(GATE, "policy", [...HABIT_NAMES], { policy: champion }, `${RUN}|gate`));
  state.championTable = reference;
  sayTable(`generation ${gen}: the challenger (margin ${challenger.margin}) on the theatres training never sees (${since()})`, versus);
  sayTable("   head to head with the champion", [{ ...head, rival: "champion" }]);
  const scoreOf = (table, rival) => table.find((row) => row.rival === rival)?.score ?? 0;
  const noWorse = HABIT_NAMES.every((name) => scoreOf(versus, name) >= scoreOf(reference, name) - SLACK);
  const promoted = head.score > 0.5 && head.mean > 0 && noWorse;
  say(`   ${promoted ? "PROMOTED: the champion now" : "not promoted"} (head to head ${(100 * head.score).toFixed(0)}%, mean ${head.mean.toFixed(1)}; against every basic strategy no worse than the champion: ${noWorse ? "yes" : "no"})`);
  fs.writeFileSync(path.join(out, `challenger-${gen}.json`), JSON.stringify(challenger));
  state.history.push({ gen, looks: records.length, margin: challenger.margin, versus, head, promoted, minutes: Math.round((Date.now() - started) / 60000) });
  if (promoted) {
    state.champion = challenger;
    state.championGen = gen;
    state.championTable = versus;
    fs.writeFileSync(path.join(out, "champion.json"), JSON.stringify(challenger));
  }
  state.gen = gen + 1;
  save();
}

// The champion into the game, where it has beaten the plain staff and every basic strategy at the gate.
if (WRITE && state.championGen >= 0) {
  const table = state.championTable ?? [];
  const beatsAll = HABIT_NAMES.every((name) => (table.find((row) => row.rival === name)?.score ?? 0) > 0.5);
  if (beatsAll) {
    const text = `/*! Open Historia — forces: what the commander has learnt © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What planner.js decides by: for each plan it knows, what that plan is worth in a situation, as a weight a
// feature of the situation (planner.js FEATURE_NAMES, in that order). Written by tools/forces-arena/forge.mjs,
// the champion of its ladder (${RUN}, generation ${state.championGen}): do not edit by hand.
export const PLANNER_POLICY = Object.freeze(${JSON.stringify(state.champion, null, 2)});
`;
    fs.writeFileSync(path.join(REPO, "src/runtime/forces/plannerPolicy.js"), text);
    say("written: src/runtime/forces/plannerPolicy.js");
  } else say("the champion does not yet beat every basic strategy at the gate: plannerPolicy.js left as it is");
}
await Promise.all([strength.close(), collector.close()]);
say(`done in ${since()}`);
