// Open Historia — the forces engine's arena: training the commander's network.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/mind-train.mjs --run mind-2 --tune 12 --measure --write
//
//   --run name        where everything is kept (tools/forces-arena/runs/<name>/): stopped, the same command goes
//                     on from where it was
//   --rounds 2        rounds of wars fought with the teacher looking on
//   --more 27         how many theatres besides the arena's eight to train on (mind-pool.mjs MORE_PAIRS)
//   --teach-days 60   how long those wars are; --share 0.5, at how many of the looks the teacher looks on once
//                     the network leads; --look-days 8, for how many days the teacher tries a plan (planner.js
//                     LOOK_DAYS where none is given: longer shows more of what a plan leads to, and costs it)
//   --epochs 30, --how worth, --temper 0.15, --stay 0.05   the fitting (mind-net.mjs aimsOf)
//   --tune 12         generations of tuning on how its wars end (mind-es.mjs), 0 for none; --pop 8, --wars 40
//   --measure         the tables on the theatres the arena keeps back (mind-measure.mjs), with the plan picker
//                     (--policy file.json, else what plannerPolicy.js holds) in the same wars
//   --write           the network written to src/runtime/forces/mindWeights.js, for the game to load
//   --days 90, --workers 6, --from weights.json (a network to start from)
//
// The commander of src/runtime/forces/mind.js decides for every formation by itself, with a small network. This
// is where the network learns ("instead of a linear scoring model, what if it were a nn that you fed alot more
// much more detailed information to", the owner, 2026-11-15):
//
//   1. wars are fought on the training theatres against every basic strategy (arena.mjs HABITS), with a teacher
//      that tries every plan on a copy of the war at a look and says, formation by formation, what each plan has
//      that formation do and what the plan came to (mind-worker.mjs). In the first round the war goes by what
//      the best plan has each formation do; after it, by what the network itself decides, so that what is learnt
//      from is the wars the network really gets into;
//   2. the network is fitted to everything written down so far (mind-net.mjs): first with some theatres kept
//      out, to see how what it learns holds on a country it was not fitted to, then to all of it;
//   3. the network, deciding alone and trying nothing, fights every basic strategy on those theatres kept out;
//   4. then it is tuned on how its wars end, and kept if it stands better for it (mind-es.mjs);
//   5. and measured, once, on the theatres the arena keeps back (mind-measure.mjs).
//
// It runs at low priority on a few threads: the game is played on the same machine.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PLANS, REPO } from "./arena.mjs";
import { tune } from "./mind-es.mjs";
import { measureAll } from "./mind-measure.mjs";
import { aimsOf, fitNet, freshNet, joinRecords, measure, plainNet, shippedText, worthsOf } from "./mind-net.mjs";
import { MORE_PAIRS, argsOf, createPool, habitWars, here, lowPriority, marginsOf, readJson, readKept, rowsOf, say, sayWorth, theatresFor, writeJson, writeKept } from "./mind-pool.mjs";

const mind = await import(pathToFileURL(path.join(REPO, "src/runtime/forces/mind.js")).href);

const args = argsOf();
const RUN = args.value("run", "mind-2");
const ROUNDS = Number(args.value("rounds", 2));
const MORE = Number(args.value("more", MORE_PAIRS.length));
const TEACH_DAYS = Number(args.value("teach-days", 60));
const SHARE = Number(args.value("share", 0.5));
const LOOK_DAYS = Number(args.value("look-days", 0));
const DAYS = Number(args.value("days", 90));
const WORKERS = Number(args.value("workers", 6));
const EPOCHS = Number(args.value("epochs", 30));
const HOW = args.value("how", "worth");
const TEMPER = Number(args.value("temper", 0.15));
const STAY = Number(args.value("stay", 0.05));
const TUNE = Number(args.value("tune", 0));
const FROM = args.value("from", "");
const HIDDEN = [32, 16];

lowPriority();
const out = path.join(here, "runs", RUN);
fs.mkdirSync(out, { recursive: true });
const started = Date.now();
const seconds = (since = started) => `${Math.round((Date.now() - since) / 1000)} s`;
const percent = (share) => `${Math.round(share * 100)}%`;

// A run goes on only with what it was begun with: records of other wars, or of a network told other things,
// are not to be mixed in.
const settings = { more: MORE, teachDays: TEACH_DAYS, share: SHARE, lookDays: LOOK_DAYS, input: mind.INPUT_SIZE, candidates: mind.CANDIDATES.join(","), plans: PLANS.map((plan) => plan.name).join(","), from: FROM };
const settingsFile = path.join(out, "settings.json");
if (fs.existsSync(settingsFile)) {
  const before = JSON.stringify(readJson(settingsFile));
  if (before !== JSON.stringify(settings)) throw new Error(`runs/${RUN} was begun with other settings (${before}): give another --run name, or delete the folder to begin again`);
} else writeJson(settingsFile, settings);

const { train, fit, check, test, placeOf } = theatresFor({ more: MORE });
const pool = createPool(WORKERS);
console.log(`training ${RUN}: ${ROUNDS} rounds on ${train.length} theatres (${check.length} of them kept from the fitting), wars of ${TEACH_DAYS} days, ${pool.size} threads; a formation is told ${mind.INPUT_SIZE} numbers a candidate`);

const fitted = new Set(fit.map((pair) => placeOf.get(pair.join("|"))));
let weights = FROM ? readJson(path.isAbsolute(FROM) ? FROM : path.join(here, FROM)) : { trained: "", layers: [] };
const logFile = path.join(out, "log.json");
const log = fs.existsSync(logFile) ? readJson(logFile) : [];
const parts = [];

for (let round = 0; round < ROUNDS; round += 1) {
  // ---- the wars of the round, each kept as it ends ----
  const follow = mind.learnt(weights) ? "mind" : "labels";
  const wars = habitWars(train, { tag: `${RUN}|${round}`, turn: round, half: true, days: TEACH_DAYS });
  const kept = wars.map((war, at) => path.join(out, `round-${round}`, `${at}.bin`));
  const todo = wars.map((war, at) => at).filter((at) => !fs.existsSync(kept[at]));
  if (todo.length < wars.length) console.log(`round ${round}: ${wars.length - todo.length} of its ${wars.length} wars were fought before`);
  let done = 0;
  await pool.run(todo.map((at) => ({ ...wars[at], type: "collect", follow, share: follow === "mind" ? SHARE : 1, lookDays: LOOK_DAYS, weights })), {
    done: (answer, place) => {
      const record = { ...answer };
      delete record.id;
      writeKept(kept[todo[place]], record);
      done += 1;
      if (done % 20 === 0 || done === todo.length) console.log(`   round ${round}: ${done} of ${todo.length} wars fought (${seconds()})`);
    },
  });
  const results = kept.map((file) => readKept(file));
  say(`round ${round}: ${follow === "mind" ? "the network's own wars, the teacher looking on" : "wars fought by what the teacher's best plan has each formation do"} (${seconds()})`, rowsOf(wars, marginsOf(results)));
  results.forEach((result, at) => {
    if (!result.skipped && result.counts.length > 0) parts.push({ ...result, group: placeOf.get(wars[at].pair.join("|")) });
  });

  // ---- the fitting ----
  const weightsFile = path.join(out, `weights-${round + 1}.json`);
  if (fs.existsSync(weightsFile)) {
    weights = readJson(weightsFile);
    console.log(`   fitted before: ${weights.trained}`);
    continue;
  }
  const data = joinRecords(parts, mind.BASE_SIZE, mind.CANDIDATE_SIZE);
  const fitOn = [];
  const kept2 = [];
  for (let sample = 0; sample < data.samples; sample += 1) (fitted.has(data.groups[sample]) ? fitOn : kept2).push(sample);
  const all = Array.from({ length: data.samples }, (unused, sample) => sample);
  const aims = aimsOf(data, { how: HOW, temper: TEMPER, stay: STAY });
  // What the teacher had formations do, and how much there was to choose between its plans.
  const told = new Array(mind.CANDIDATES.length).fill(0);
  for (let sample = 0; sample < data.samples; sample += 1) told[data.kinds[data.starts[sample] + data.labels[sample]]] += 1;
  console.log(`   ${data.samples} formations' looks so far; the best plan had them: ${mind.CANDIDATES.map((name, at) => `${name} ${percent(told[at] / Math.max(1, data.samples))}`).filter((text) => !text.endsWith(" 0%")).join(", ")}`);
  const { worths, tops } = worthsOf(data, { stay: STAY });
  let clear = 0;
  for (let sample = 0; sample < data.samples; sample += 1) {
    // (The next best thing it could have done, against the best.)
    let next = -Infinity;
    for (let at = 0; at < data.counts[sample]; at += 1) {
      const worth = worths[data.starts[sample] + at];
      if (worth < tops[sample] && worth > next) next = worth;
    }
    if (tops[sample] - next > TEMPER) clear += 1;
  }
  console.log(`   in ${percent(clear / Math.max(1, data.samples))} of them one thing to do came out clearly ahead of the next (by more than ${TEMPER}); the rest count for little`);
  const fitStarted = Date.now();
  const options = { aims, epochs: EPOCHS, seed: 100 + round };
  const tried = fitNet(freshNet([mind.INPUT_SIZE, ...HIDDEN, 1], 20261115), data, fitOn, options);
  const onFit = measure(tried, data, fitOn, { slack: TEMPER, stay: STAY });
  const onKept = measure(tried, data, kept2, { slack: TEMPER, stay: STAY, kinds: mind.CANDIDATES.length });
  console.log(`   fitted to ${fit.length} theatres in ${seconds(fitStarted)}: its choice is the best plan's ${percent(onFit.right)} of the time and as good as the best ${percent(onFit.near)} (${onFit.short.toFixed(2)} short on average); on the ${check.length} theatres kept out, ${percent(onKept.right)} and ${percent(onKept.near)} (${onKept.short.toFixed(2)} short)`);
  console.log(`   on those kept out it chose: ${mind.CANDIDATES.map((name, at) => `${name} ${percent(onKept.chose[at])}`).filter((text) => !text.endsWith(" 0%")).join(", ")}`);
  // ---- how it fights, deciding alone, where it was not fitted ----
  // (The network fitted with those theatres kept out fights on them. The arena's own kept-back theatres are
  // for the end.)
  const tests = habitWars(check, { tag: `${RUN}|check|${round}`, days: DAYS });
  const without = plainNet(tried, `${RUN} round ${round + 1}, ${check.length} theatres kept out`);
  const rows = rowsOf(tests, marginsOf(await pool.run(tests.map((war) => ({ ...war, type: "duel", who: "mind", weights: without })))));
  say(`round ${round + 1}: the network deciding alone, on the ${check.length} theatres kept from its fitting (${seconds()})`, rows);
  sayWorth(rows);
  // And fitted to all of it: this is the network the round leaves.
  const net = fitNet(freshNet([mind.INPUT_SIZE, ...HIDDEN, 1], 20261115), data, all, options);
  weights = plainNet(net, `${RUN} round ${round + 1}: ${data.samples} formations' looks on ${train.length} theatres`);
  writeJson(weightsFile, weights);
  log.push({ round: round + 1, samples: data.samples, onFit: { right: onFit.right, near: onFit.near, short: onFit.short }, onKept: { right: onKept.right, near: onKept.near, short: onKept.short }, rows });
  writeJson(logFile, log);
}

// ---- tuned on how its wars end ----
if (TUNE > 0 && mind.learnt(weights)) {
  const tuned = await tune({ pool, weights, fit, check, out: path.join(out, "tune"), gens: TUNE, pop: Number(args.value("pop", 8)), wars: Number(args.value("wars", 40)), days: TEACH_DAYS, checkDays: DAYS, deep: args.has("deep"), name: RUN });
  weights = tuned.weights;
}
writeJson(path.join(out, "weights-final.json"), weights);

// ---- measured, once, where nothing was trained ----
if (args.has("measure")) {
  const file = args.value("policy", "");
  const policy = file ? readJson(path.isAbsolute(file) ? file : path.join(here, file)) : (await import(`${pathToFileURL(path.join(REPO, "src/runtime/forces/plannerPolicy.js")).href}?at=${Date.now()}`)).PLANNER_POLICY;
  writeJson(path.join(out, "measure.json"), await measureAll({ pool, weights, policy, pairs: test, days: DAYS, tag: `${RUN}|test` }));
}

if (args.has("write") && mind.learnt(weights)) {
  fs.writeFileSync(path.join(REPO, "src/runtime/forces/mindWeights.js"), shippedText(weights));
  console.log("written: src/runtime/forces/mindWeights.js");
}
await pool.close();
console.log(`done in ${seconds()}`);
