// Open Historia — the forces engine's arena: how strong a commander is, on fair matches.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/strength.mjs --who teacher [--against advance,straight,dig,encircle,plain]
//        [--theatres test|train|all] [--most 12] [--days 60] [--size 12] [--workers 8] [--tag name]
//        [--look-days 8] [--replies plain,advance,straight,dig,encircle] [--robust 0.5]
//        [--weights file.json] [--policy file.json] [--shortlist 3 --search-days 4 --search-replies plain,straight]
//        [--rival-shortlist 3] [--slip chance,reach] [--seed-tag name] [--every who,rival] [--rival-policy file.json]
//        (--theatres also joint, joint-all or gate: the joint theatres, fought with fleets and wings)
//
// "with army sizes unequal the bigger army wins ~100% whatever the strategy; strategy only shows with even armies"
// (what the arena found, 2026-11-15). So a match here is fair: the armies even, and every theatre fought twice,
// the two commanders changing countries, on the same seed. A theatre's two wars are scored together (the margin
// of one plus the margin of the other, as `who` stands), so whatever the land gives one country it gives each
// commander once: what is left is the commanders.
//
// For each rival: the theatres won, drawn and lost (by more than twice arena.mjs WON_BY over both wars), the mean
// of a theatre's two margins together with how far off it may be (two standard errors), and the score (a win 1, a
// draw half). Written to runs/strength/<tag>.json as well.
//
// It runs at low priority: the game is played on the same machine.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { JOINT_GATE, JOINT_PAIRS, PAIRS, WON_BY } from "./arena.mjs";
import { MORE_PAIRS, argsOf, lowPriority, theatresFor } from "./mind-pool.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// The theatres a measure is made on: those the training keeps back (test), those it trains on, or all; the joint
// theatres the training keeps back (joint: fought with fleets and wings, arena.mjs JOINT_GATE) or all of them
// (joint-all); or the land ones kept back and the joint ones kept back together (gate); or every one (everything). A joint theatre is a pair
// marked [a, b, "joint"].
export const jointOf = (pairs) => pairs.map((pair) => [pair[0], pair[1], "joint"]);
export const theatresNamed = (name, most) => {
  const sets = theatresFor();
  const cut = (chosen) => chosen.slice(0, most > 0 ? most : chosen.length);
  if (name === "joint") return jointOf(JOINT_GATE);
  if (name === "joint-all") return jointOf(JOINT_PAIRS);
  if (name === "gate") return [...cut(sets.test), ...jointOf(JOINT_GATE)];
  if (name === "everything") return [...PAIRS, ...MORE_PAIRS, ...jointOf(JOINT_PAIRS)];
  return cut(name === "train" ? sets.train : name === "all" ? [...PAIRS, ...MORE_PAIRS] : sets.test);
};

// A pool of threads running strength-worker.mjs jobs; `run(jobs, onEach)` answers their results in order.
export const createStrengthPool = (size) => {
  const workers = Array.from({ length: Math.max(1, size) }, () => new Worker(new URL("./strength-worker.mjs", import.meta.url)));
  const run = (jobs, onEach = null) => new Promise((resolve, reject) => {
    const results = new Array(jobs.length);
    let next = 0;
    let done = 0;
    if (jobs.length === 0) {
      resolve(results);
      return;
    }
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
        if (typeof onEach === "function") onEach(done, jobs.length, answer, at);
        if (done === jobs.length) resolve(results);
        else feed(worker);
      });
      worker.postMessage({ ...jobs[at], id: at });
    };
    for (const worker of workers) feed(worker);
  });
  return { run, size: workers.length, close: () => Promise.all(workers.map((worker) => worker.terminate())) };
};

// The wars of a match between `who` and each rival: every theatre, both countries.
export const matchJobs = ({ who, rivals, pairs, days = 60, size = 12, tag = "strength", ...rest }) => {
  const jobs = [];
  pairs.forEach((pair, pairAt) => {
    for (const rival of rivals) {
      for (const learner of [0, 1]) {
        jobs.push({ ...rest, pair, who, rival, learner, size, days, era: [3, 2][pairAt % 2], seed: `${tag}|${pair.join("-")}|${rival}` });
      }
    }
  });
  return jobs;
};

// The table of a match: by rival, from the jobs and their answers.
export const matchTable = (jobs, answers) => {
  const byRival = new Map();
  const seen = new Map();
  jobs.forEach((job, at) => {
    const answer = answers[at];
    if (!answer || answer.skipped) return;
    const key = `${job.rival}|${job.pair.join("-")}`;
    const entry = seen.get(key) ?? { rival: job.rival, margins: [] };
    entry.margins.push(answer.margin);
    seen.set(key, entry);
  });
  for (const { rival, margins } of seen.values()) {
    if (margins.length < 2) continue;
    const row = byRival.get(rival) ?? { rival, won: 0, drawn: 0, lost: 0, sums: [] };
    const sum = margins[0] + margins[1];
    if (sum > 2 * WON_BY) row.won += 1;
    else if (sum < -2 * WON_BY) row.lost += 1;
    else row.drawn += 1;
    row.sums.push(sum);
    byRival.set(rival, row);
  }
  return [...byRival.values()].map((row) => {
    const n = row.sums.length;
    const mean = row.sums.reduce((total, value) => total + value, 0) / Math.max(1, n);
    const spread = n > 1 ? Math.sqrt(row.sums.reduce((total, value) => total + (value - mean) ** 2, 0) / (n - 1)) : 0;
    return { rival: row.rival, theatres: n, won: row.won, drawn: row.drawn, lost: row.lost, score: (row.won + row.drawn / 2) / Math.max(1, n), mean, within: n > 1 ? (2 * spread) / Math.sqrt(n) : 0 };
  });
};

export const sayTable = (title, table) => {
  console.log(title);
  for (const row of table) {
    console.log(`   against ${row.rival.padEnd(10)} won ${String(row.won).padStart(3)}  drawn ${String(row.drawn).padStart(3)}  lost ${String(row.lost).padStart(3)}  of ${String(row.theatres).padStart(3)} theatres   score ${(100 * row.score).toFixed(0).padStart(3)}%   mean ${row.mean >= 0 ? "+" : ""}${row.mean.toFixed(1)} give or take ${row.within.toFixed(1)}`);
  }
};

const main = async () => {
  const args = argsOf();
  lowPriority();
  const who = args.value("who", "teacher");
  const rivals = args.value("against", "advance,straight,dig,encircle,plain").split(",").map((name) => name.trim()).filter(Boolean);
  const pairs = theatresNamed(args.value("theatres", "test"), Number(args.value("most", 12)));
  const days = Number(args.value("days", 60));
  const size = Number(args.value("size", 12));
  const tag = args.value("tag", `${who}-${Date.now()}`);
  const replies = args.value("replies", "");
  const teacher = { days: Number(args.value("look-days", 8)), replies: replies ? replies.split(",").map((name) => name.trim()) : null, robust: Number(args.value("robust", 0.5)) };
  const readJson = (file) => (file ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
  const weights = readJson(args.value("weights", ""));
  const policy = readJson(args.value("policy", ""));
  // The small search of the commander as a game has it (planner.js createCommander `search`), for --who policy.
  const shortlist = Number(args.value("shortlist", 0));
  const searchReplies = args.value("search-replies", "");
  const search = shortlist > 1 ? { shortlist, days: Number(args.value("search-days", 4)), ...(searchReplies ? { replies: searchReplies.split(",").map((name) => name.trim()), robust: Number(args.value("robust", 0.5)) } : {}) } : null;
  const pool = createStrengthPool(Number(args.value("workers", Math.min(8, Math.max(1, os.availableParallelism() - 6)))));
  // (And the rival's, where the rival is "policy": --who policy with no --shortlist against --rival-shortlist 3 is
  // the network alone against the network that searches.)
  const rivalShortlist = Number(args.value("rival-shortlist", 0));
  const rivalSearch = rivalShortlist > 1 ? { shortlist: rivalShortlist, days: Number(args.value("search-days", 4)) } : null;
  // (`who`'s worse plans now and then, as a lower difficulty would give them: planner.js createCommander `slip`.)
  const slipText = args.value("slip", "");
  const slip = slipText ? { chance: Number(slipText.split(",")[0]), reach: Number(slipText.split(",")[1]) } : null;
  // (The days `who`'s staff, and the rival's, let pass between their looks, as the difficulty's pace has them: edge.js
  // forcesRethinkOf. --every 20,5.)
  const everyText = args.value("every", "");
  const every = everyText ? everyText.split(",").map(Number) : null;
  // (The wars' seeds by --seed-tag where given: measures written under different tags fought on the same luck.)
  const jobs = matchJobs({ who, rivals, pairs, days, size, tag: args.value("seed-tag", tag), teacher, weights, policy, search, rivalSearch, slip, every, rivalPolicy: readJson(args.value("rival-policy", "")) ?? undefined });
  const started = Date.now();
  console.log(`${who}${who === "teacher" ? ` (looks ${teacher.days} days ahead${teacher.replies ? `, against ${teacher.replies.join(", ")}, robust ${teacher.robust}` : ", against the plain way"})` : ""}: ${jobs.length} wars of ${days} days, ${size} formations a side, on ${pairs.length} theatres, ${pool.size} threads`);
  let shown = 0;
  const out = path.join(here, "runs", "strength");
  fs.mkdirSync(out, { recursive: true });
  // (Each war as it is fought, so that a measure stopped half way has what it had.)
  const partial = path.join(out, `${tag}.partial.jsonl`);
  const answers = await pool.run(jobs, (done, all, answer, at) => {
    fs.appendFileSync(partial, `${JSON.stringify({ pair: jobs[at].pair, rival: jobs[at].rival, learner: jobs[at].learner, margin: answer.margin ?? null, ms: answer.ms ?? null, picks: answer.picks ?? null, ends: answer.ends ?? null })}\n`);
    if (done - shown >= Math.max(1, Math.round(all / 10)) || done === all) {
      shown = done;
      console.log(`   ${done} of ${all} wars (${Math.round((Date.now() - started) / 1000)} s)`);
    }
  });
  const table = matchTable(jobs, answers);
  sayTable(`${who}, fair matches (${Math.round((Date.now() - started) / 1000)} s):`, table);
  const ms = answers.filter((answer) => answer && !answer.skipped).map((answer) => answer.ms);
  console.log(`   a war took ${Math.round(ms.reduce((total, value) => total + value, 0) / Math.max(1, ms.length) / 100) / 10} s on average`);
  fs.writeFileSync(path.join(out, `${tag}.json`), JSON.stringify({ who, rivals, pairs, days, size, teacher, table, margins: jobs.map((job, at) => ({ pair: job.pair, rival: job.rival, learner: job.learner, margin: answers[at]?.margin ?? null, ms: answers[at]?.ms ?? null, picks: answers[at]?.picks ?? null })) }, null, 1));
  await pool.close();
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
