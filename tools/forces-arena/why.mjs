// Open Historia — the forces engine's arena: why a commander loses to a strategy, war by war.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/why.mjs --policy runs/forge-1/champion.json --against straight [--theatres test]
//        [--most 12] [--days 60] [--size 12] [--workers 4]
//
// The commander fights the strategy on every theatre from both countries (fair matches, as strength.mjs), the
// search looking on at every look (planner.js rehearsePlans). For each war: the margin, whether either capital
// fell, what the commander chose look by look, and what the search would have chosen; and in all, how often the
// two agreed, and what the search would have given where they did not. Where the commander loses and agreed with
// the search, the search itself has no answer; where it disagreed, it has not learnt the answer.

import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { argsOf, lowPriority } from "./mind-pool.mjs";
import { theatresNamed } from "./strength.mjs";

const args = argsOf();
lowPriority();
const policy = JSON.parse(fs.readFileSync(args.value("policy", "tools/forces-arena/runs/forge-1/champion.json"), "utf8"));
const habit = args.value("against", "straight");
const pairs = theatresNamed(args.value("theatres", "test"), Number(args.value("most", 12)));
const days = Number(args.value("days", 60));
const size = Number(args.value("size", 12));
const jobs = [];
pairs.forEach((pair, pairAt) => {
  for (const learner of [0, 1]) jobs.push({ pair, learner, habit, sizes: [size, size], days, era: [3, 2][pairAt % 2], seed: `why|${pair.join("-")}|${habit}`, policy, teacher: { days: 8 }, follow: "policy" });
});
const workers = Array.from({ length: Number(args.value("workers", 4)) }, () => new Worker(new URL("./worker.mjs", import.meta.url)));
const answers = await new Promise((resolve, reject) => {
  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  const feed = (worker) => {
    if (next >= jobs.length) return;
    const at = next;
    next += 1;
    worker.once("message", (answer) => {
      if (answer.error) return reject(new Error(answer.error));
      results[at] = answer;
      done += 1;
      if (done === jobs.length) resolve(results);
      else feed(worker);
    });
    worker.postMessage({ ...jobs[at], id: at });
  };
  for (const worker of workers) feed(worker);
});
await Promise.all(workers.map((worker) => worker.terminate()));

const bestOf = (values) => values.reduce((best, entry) => (!best || entry.value > best.value + 1e-9 ? entry : best), null)?.name ?? "keep";
let agreed = 0;
let looks = 0;
const missed = new Map();
const chosenAll = new Map();
const rows = [];
jobs.forEach((job, at) => {
  const answer = answers[at];
  if (!answer || answer.skipped) return;
  const seq = [];
  for (const record of answer.records) {
    const best = bestOf(record.values);
    looks += 1;
    chosenAll.set(record.chosen, (chosenAll.get(record.chosen) ?? 0) + 1);
    if (best === record.chosen) agreed += 1;
    else missed.set(`${record.chosen} -> ${best}`, (missed.get(`${record.chosen} -> ${best}`) ?? 0) + 1);
    seq.push(best === record.chosen ? record.chosen : `${record.chosen}(${best})`);
  }
  rows.push({ war: `${job.pair.join("-")} as ${job.pair[job.learner]}`, margin: answer.margin, seq });
});
rows.sort((one, other) => one.margin - other.margin);
for (const row of rows) console.log(`${row.margin >= 0 ? "+" : ""}${row.margin.toFixed(1).padStart(6)}  ${row.war.padEnd(34)} ${row.seq.join(" ")}`);
console.log(`\nlooks ${looks}; the commander gave what the search would have ${(100 * agreed / Math.max(1, looks)).toFixed(0)}% of the time`);
console.log(`what it gave: ${[...chosenAll].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ${count}`).join(", ")}`);
console.log(`where it did not (gave -> the search's): ${[...missed].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, count]) => `${name} ${count}`).join(", ")}`);
fs.mkdirSync(path.join("tools/forces-arena/runs/why"), { recursive: true });
fs.writeFileSync(path.join("tools/forces-arena/runs/why", `${habit}.json`), JSON.stringify({ rows, agreed, looks }, null, 1));
