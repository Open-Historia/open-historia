// Open Historia — the forces engine's arena: the commander's ladder, with the detailed reading and a game's search.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/forge2.mjs --run forge-2 [--gens 8] [--pairs 8] [--days 60] [--size 12] [--workers 8]
//        [--shortlist 3] [--search-days 4] [--look-days 8] [--replies plain,straight] [--robust 0.5] [--gate 24]
//
// forge.mjs taught a commander that reads the war as twenty sums. It followed the search at fewer than one look in
// five on wars it had not seen (plan-net-check.mjs, 2026-11-18): the sums do not hold what the search sees. Asked
// which way to go, the owner chose both ways at once (2026-11-18): the commander reads the war in detail
// (planner.js detailOf), decides with a small network (planner.js worthOf, kind "net"; plan-net.mjs teaches it),
// and in a game tries the few plans its network puts first on a copy of the war before it gives one (planner.js
// createCommander `search`).
//
// A generation:
//   1. wars on the training theatres, the armies even, every theatre from both countries, against every basic
//      strategy and against the champion. The first generation the full search leads; after it, the champion as a
//      game has it (its network and its small search), with the full search looking on at every look and saying
//      what each plan would have been worth there. Every look is kept, with the reading in detail, and all of them
//      are learnt from
//   2. networks taught on every look but those of a sixth of the wars, kept out; of a few sizes and tempers, the one
//      that gives up least on the wars kept out is taught again on all of them
//   3. the gate, on the theatres training never sees, in fair matches (strength.mjs), on the same seeds every
//      generation: the challenger as a game has it against every basic strategy and against the champion. It
//      becomes the champion only if it beats the champion head to head and is no worse than the champion against
//      any basic strategy (beyond what a fair match's luck gives). The network alone, trying nothing, is measured
//      against the basic strategies too, for what it has learnt by itself
//
// Stopped, the same command goes on from the last generation finished (runs/<run>/state.json). It never writes the
// game's files: the champion (runs/<run>/champion.json) is put into plannerPolicy.js by hand. Low priority.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { PLANS } from "./arena.mjs";
import { argsOf, lowPriority, theatresFor } from "./mind-pool.mjs";
import { looksOf, netChooser, scoreChooser, trainNet } from "./plan-net.mjs";
import { createStrengthPool, matchJobs, matchTable, sayTable } from "./strength.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = argsOf();
lowPriority();
const RUN = args.value("run", "forge-2");
const GENS = Number(args.value("gens", 8));
const DAYS = Number(args.value("days", 60));
const SIZE = Number(args.value("size", 12));
const WORKERS = Number(args.value("workers", Math.min(8, Math.max(1, os.availableParallelism() - 6))));
const HABIT_NAMES = ["advance", "straight", "dig", "encircle", "plain"];
// The full search: with --replies, each plan tried against each of those ways the enemy may answer (a path straight
// into its capital is the one the plain search does not see coming: it broke even against it, forge-3 generation 0).
const replies = args.value("replies", "none");
const TEACHER = { days: Number(args.value("look-days", 8)), ...(replies === "none" ? {} : { replies: replies.split(",").map((name) => name.trim()).filter(Boolean), robust: Number(args.value("robust", 0.5)) }) };
const SEARCH = { shortlist: Number(args.value("shortlist", 3)), days: Number(args.value("search-days", 4)) };
const SETTINGS = [{ hidden: 32, temper: 0.3 }, { hidden: 64, temper: 0.3 }, { hidden: 32, temper: 0.1 }, { hidden: 16, temper: 0.5 }];
const EPOCHS = Number(args.value("epochs", 200));
// How far below the champion against a basic strategy a challenger may come out and still be promoted.
const SLACK = 0.1;
const PLAN_NAMES = PLANS.map((plan) => plan.name);

const sets = theatresFor();
const TRAIN = sets.fit.slice(0, Number(args.value("pairs", 8)));
// The gate: the theatres the arena keeps back, and as many more of those training does not use. On twelve, the same
// commander scored 63% against the plain staff in one table and 46% in another on other seeds (forge-3,
// generation 0): too few to tell two commanders apart by.
const trained = new Set(TRAIN.map((pair) => pair.join("|")));
const GATE = [...sets.test, ...sets.train.filter((pair) => !trained.has(pair.join("|")))].slice(0, Number(args.value("gate", 24)));
const GATE_KEY = GATE.map((pair) => pair.join("|")).join(",");
const out = path.join(here, "runs", RUN);
fs.mkdirSync(out, { recursive: true });
const statePath = path.join(out, "state.json");
const recordsPath = path.join(out, "records.jsonl");
const logPath = path.join(out, "log.txt");
const say = (line) => {
  console.log(line);
  fs.appendFileSync(logPath, `${line}\n`);
};
const sayRows = (title, table) => {
  sayTable(title, table);
  fs.appendFileSync(logPath, `${title}\n${table.map((row) => `   against ${row.rival.padEnd(10)} won ${row.won} drawn ${row.drawn} lost ${row.lost} of ${row.theatres}   score ${(100 * row.score).toFixed(0)}%   mean ${row.mean.toFixed(1)} give or take ${row.within.toFixed(1)}`).join("\n")}\n`);
};
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { gen: 0, champion: null, championGen: -1, history: [] };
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
        onEach?.(done, jobs.length, answer, at);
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
  const rivals = [...HABIT_NAMES, ...(champion ? ["champion"] : [])];
  TRAIN.forEach((pair, pairAt) => {
    for (const rival of rivals) {
      for (const learner of [0, 1]) {
        jobs.push({
          pair, learner, habit: rival === "champion" ? "plain" : rival, rival: rival === "champion" ? champion : null,
          sizes: [SIZE, SIZE], days: DAYS, era: [3, 2][(pairAt + gen) % 2], seed: `${RUN}|collect|${gen}|${pair.join("-")}|${rival}`,
          policy: champion ?? undefined, search: champion ? SEARCH : null, rivalSearch: SEARCH,
          teacher: TEACHER, follow: champion ? "policy" : "teacher",
        });
      }
    }
  });
  return jobs;
};

const readRecords = () => (fs.existsSync(recordsPath) ? fs.readFileSync(recordsPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
// The looks as the network learns from them: the summary and the detail together.
const looksFrom = (records) => looksOf(records.map((record) => ({ ...record, f: [...record.f, ...record.d] })), PLAN_NAMES);

// ---- a generation -----------------------------------------------------------------------
const started = Date.now();
const since = () => `${Math.round((Date.now() - started) / 60000)} min`;
// (A gate of other theatres than the champion was measured on: measured again.)
if (state.gateKey !== GATE_KEY) {
  state.gateKey = GATE_KEY;
  delete state.championTable;
}
say(`${RUN}: from generation ${state.gen}, ${GENS} in all; training on ${TRAIN.length} theatres, gated on ${GATE.length} it never sees; ${DAYS} days a war, ${SIZE} formations a side; the full search looks ${TEACHER.days} days ahead${TEACHER.replies ? ` against ${TEACHER.replies.join(", ")} (robust ${TEACHER.robust})` : ""}; in a game, the network's ${SEARCH.shortlist} first plans tried ${SEARCH.days} days ahead; ${WORKERS} threads`);
const strength = createStrengthPool(WORKERS);
const collector = collectPool(WORKERS);
// A fair match's table (strength.mjs), the gate's wars on the same seeds every generation.
const fairTable = async (pairs, rivals, extra, tag) => {
  const jobs = matchJobs({ who: "policy", rivals, pairs, days: DAYS, size: SIZE, tag, ...extra });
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
  const collected = await collector.run(jobs, (done, all, answer, at) => {
    for (const record of answer.records ?? []) {
      if (!record.values || !record.detail) continue;
      const v = {};
      for (const entry of record.values) v[entry.name] = Math.round(entry.value * 1e4) / 1e4;
      fs.appendFileSync(recordsPath, `${JSON.stringify({ g: gen, w: `${gen}|${at}`, f: record.features, d: record.detail.map((value) => Math.round(value * 1e5) / 1e5), v, c: record.chosen })}\n`);
      looks += 1;
    }
    if (done % Math.max(1, Math.round(all / 8)) === 0 || done === all) say(`   generation ${gen}: ${done} of ${all} wars looked on at, ${looks} looks (${since()})`);
  });
  if (!champion) {
    const rows = new Map();
    jobs.forEach((job, at) => rows.set(job.habit, [...(rows.get(job.habit) ?? []), collected[at]?.margin ?? 0]));
    say(`   the full search itself, leading: ${[...rows].map(([habit, margins]) => `${habit} ${(margins.reduce((a, b) => a + b, 0) / margins.length).toFixed(1)}`).join(", ")} (mean margin a war)`);
  }
  // 2. networks taught; the one that gives up least on the wars kept out, taught again on all
  const records = readRecords();
  const wars = [...new Set(records.map((record) => record.w))].sort();
  const keptOut = new Set(wars.filter((_, at) => at % 6 === 5));
  const learn = looksFrom(records.filter((record) => !keptOut.has(record.w)));
  const check = looksFrom(records.filter((record) => keptOut.has(record.w)));
  let best = null;
  for (const settings of SETTINGS) {
    const net = trainNet(learn, { plans: PLAN_NAMES, epochs: EPOCHS, seed: gen + 1, ...settings });
    const score = scoreChooser(check, netChooser(net));
    say(`   network ${settings.hidden} units, temper ${settings.temper}: on the wars kept out it gives the search's best ${(100 * score.agree).toFixed(0)}% of the time, where clearly best ${(100 * score.clear).toFixed(0)}%, and gives up ${score.regret.toFixed(3)} (${since()})`);
    if (!best || score.regret < best.score.regret) best = { settings, score };
  }
  const challenger = { ...trainNet(looksFrom(records), { plans: PLAN_NAMES, epochs: EPOCHS, seed: gen + 1, ...best.settings }), trained: `${RUN} generation ${gen}: ${records.length} looks, ${best.settings.hidden} units, temper ${best.settings.temper}` };
  // 3. the gate
  const versus = await fairTable(GATE, HABIT_NAMES, { policy: challenger, search: SEARCH }, `${RUN}|gate`);
  const alone = await fairTable(GATE, HABIT_NAMES, { policy: challenger, search: null }, `${RUN}|gate`);
  const head = (await fairTable(GATE, ["policy"], { policy: challenger, search: SEARCH, rivalPolicy: champion ?? undefined, rivalSearch: champion ? SEARCH : null }, `${RUN}|gate`))[0];
  if (!state.championTable) state.championTable = await fairTable(GATE, HABIT_NAMES, { policy: champion ?? undefined, search: champion ? SEARCH : null }, `${RUN}|gate`);
  const reference = state.championTable;
  sayRows(`generation ${gen}: the challenger as a game has it (its network, its first ${SEARCH.shortlist} plans tried) on the theatres training never sees (${since()})`, versus);
  sayRows("   its network alone, trying nothing", alone);
  sayRows(`   head to head with the champion (${champion ? `generation ${state.championGen}` : "the plain staff"})`, [{ ...head, rival: "champion" }]);
  const scoreOf = (table, rival) => table.find((row) => row.rival === rival)?.score ?? 0;
  const noWorse = HABIT_NAMES.every((name) => scoreOf(versus, name) >= scoreOf(reference, name) - SLACK);
  const promoted = head.score > 0.5 && head.mean > 0 && noWorse;
  say(`   ${promoted ? "PROMOTED: the champion now" : "not promoted"} (head to head ${(100 * head.score).toFixed(0)}%, mean ${head.mean.toFixed(1)}; against every basic strategy no worse than the champion: ${noWorse ? "yes" : "no"})`);
  fs.writeFileSync(path.join(out, `challenger-${gen}.json`), JSON.stringify(challenger));
  state.history.push({ gen, looks: records.length, settings: best.settings, check: best.score, versus, alone, head, promoted, minutes: Math.round((Date.now() - started) / 60000) });
  if (promoted) {
    state.champion = challenger;
    state.championGen = gen;
    state.championTable = versus;
    fs.writeFileSync(path.join(out, "champion.json"), JSON.stringify(challenger));
  }
  state.gen = gen + 1;
  save();
}
await Promise.all([strength.close(), collector.close()]);
say(`done in ${since()}`);
