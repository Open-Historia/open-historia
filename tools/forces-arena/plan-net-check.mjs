// Open Historia — the forces engine's arena: does a network follow the search better than the weighted sums?
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/plan-net-check.mjs [--records runs/forge-1/records.jsonl] [--test-gen 3]
//
// Fitted to the looks of every generation but one and scored on that one's (other wars): how often each way of
// choosing gives what the search would, and how much it gives up.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURE_NAMES, PLANS } from "./arena.mjs";
import { argsOf } from "./mind-pool.mjs";
import { looksOf, netChooser, scoreChooser, trainNet } from "./plan-net.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = argsOf();
const records = fs.readFileSync(path.resolve(here, args.value("records", "runs/forge-1/records.jsonl")), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const testGen = Number(args.value("test-gen", Math.max(...records.map((record) => record.g))));
const plans = PLANS.map((plan) => plan.name);
const train = looksOf(records.filter((record) => record.g !== testGen), plans);
const test = looksOf(records.filter((record) => record.g === testGen), plans);
console.log(`${train.length} looks to learn from, ${test.length} to score on (generation ${testGen}); ${plans.length} plans, ${FEATURE_NAMES.length} readings`);

const say = (name, score) => console.log(`${name.padEnd(44)} the search's best ${(100 * score.agree).toFixed(0).padStart(3)}%   where clearly best ${(100 * score.clear).toFixed(0).padStart(3)}% (${(100 * score.clearShare).toFixed(0)}% of looks)   gives up ${score.regret.toFixed(3)}`);

// What any choice gives up, and the plain staff and "keep" always.
say("chance (the mean of all plans)", { agree: 1 / plans.length, clear: 1 / plans.length, clearShare: 0, regret: test.reduce((sum, look) => sum + Math.max(...look.values) - look.values.reduce((a, b) => a + b, 0) / look.values.length, 0) / test.length });
for (const name of ["keep", "plain", "advance", "hold"]) say(`always ${name}`, scoreChooser(test, () => plans.indexOf(name)));

// The weighted sums, as forge.mjs fits them: a ridge fit a plan of its value over keep's.
const RIDGE = 0.5;
const ridge = (rows, targets) => {
  const size = rows[0].length;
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
      for (let at = col; at <= size; at += 1) a[row][at] -= factor * a[col][at];
    }
  }
  return a.map((row) => row[size]);
};
const keepAt = plans.indexOf("keep");
const sums = plans.map((name, at) => (at === keepAt ? null : ridge(train.map((look) => look.x), train.map((look) => look.values[at] - look.values[keepAt]))));
for (const margin of [0, 0.2]) {
  say(`weighted sums (forge.mjs), margin ${margin}`, scoreChooser(test, (look) => {
    let best = keepAt;
    let most = margin;
    sums.forEach((weights, at) => {
      if (!weights) return;
      const worth = weights.reduce((sum, w, i) => sum + w * look.x[i], 0);
      if (worth > most) {
        most = worth;
        best = at;
      }
    });
    return best;
  }));
}

for (const settings of [{ hidden: 32, temper: 0.3 }, { hidden: 32, temper: 0.1 }, { hidden: 64, temper: 0.3 }, { hidden: 16, temper: 0.5 }]) {
  const started = Date.now();
  const net = trainNet(train, { plans, epochs: Number(args.value("epochs", 200)), ...settings });
  say(`network ${settings.hidden} units, temper ${settings.temper}`, scoreChooser(test, netChooser(net)));
  say(`   (on what it learnt from, ${Math.round((Date.now() - started) / 1000)} s)`, scoreChooser(train, netChooser(net)));
}
