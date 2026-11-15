// Open Historia — the forces engine's arena: tuning the commander's network on how its wars end.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/mind-es.mjs --from runs/mind-2/weights-2.json [--run mind-2] [--gens 12] [--pop 8]
//                                       [--wars 40] [--days 60] [--workers 6] [--spread 0.05] [--pace 0.03] [--deep]
//
// mind-train.mjs fits the network to what a teacher would have had each formation do. That makes it as good as
// the teacher's plans at best, and the teacher only tries nine plans for eight days. Here the network is moved
// past that by the only thing that matters in the end: how the war stands when it is over. Each generation a
// handful of slightly changed networks (the numbers each unit adds and the last layer's weights, or with --deep
// every weight, moved a little this way and the same little the other way) fight the basic strategies in the
// same wars as each other, and the network is moved toward the changes that did better, by how the worst of its
// opponents and the lot of them came out together. The wars change from one generation to the next, so that it
// is not the luck of one set of wars that is learnt.
//
// At the end the tuned network and the one it started from fight the same wars on the theatres kept from the
// fitting (mind-pool.mjs theatresFor: `check`), and the tuned one is kept only if it stands better there. The
// arena's own kept-back theatres are not looked at: they are for measuring once, afterwards (mind-measure.mjs).
//
// Every generation is written down as it ends (runs/<run>/tune/gen-<n>.json): stopped, it goes on from the last.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { drawer } from "./mind-net.mjs";
import { argsOf, createPool, habitWars, here, lowPriority, marginsOf, readJson, rowsOf, say, sayDifference, sayWorth, theatresFor, worthOf, writeJson } from "./mind-pool.mjs";

// The network tuned: { weights, kept, before, after }.
//   pool         createPool(...)
//   weights      the network to start from
//   fit, check   the theatres it is tuned on, and those it is judged on at the end
//   out          the folder its generations are kept in
//   gens, pop    how many generations, of how many pairs of changed networks each
//   wars, days   how many wars each changed network fights a generation, and how long they are; checkDays, how
//                long the wars it is judged by at the end are
//   deep         every weight moved, and not only the numbers the units add and the last layer
export const tune = async ({ pool, weights: start, fit, check, out, gens = 12, pop = 8, wars = 40, days = 60, checkDays = 90, spread = 0.05, pace = 0.03, deep = false, name = "tune" }) => {
  const started = Date.now();
  const seconds = () => `${Math.round((Date.now() - started) / 1000)} s`;
  // What is moved.
  const places = [];
  start.layers.forEach((layer, at) => {
    for (let index = 0; index < layer.b.length; index += 1) places.push([at, "b", index]);
    if (deep || at + 1 === start.layers.length) for (let index = 0; index < layer.w.length; index += 1) places.push([at, "w", index]);
  });
  const moved = (weights, by, scale) => {
    const next = { trained: weights.trained, layers: weights.layers.map((layer) => ({ ...layer, w: [...layer.w], b: [...layer.b] })) };
    places.forEach(([at, part, index], place) => {
      next.layers[at][part][index] += scale * by[place];
    });
    return next;
  };
  console.log(`tuning ${name}: ${gens} generations of ${pop} pairs, ${places.length} numbers moved, ${wars} wars of ${days} days each on ${fit.length} theatres, ${pool.size} threads`);
  // Where it had got to, if it was stopped.
  let weights = start;
  let from = 0;
  const log = [];
  for (let gen = gens; gen >= 1; gen -= 1) {
    const file = path.join(out, `gen-${gen}.json`);
    if (!fs.existsSync(file)) continue;
    const kept = readJson(file);
    weights = kept.weights;
    log.push(...kept.log);
    from = gen;
    console.log(`   going on from generation ${gen}, kept in ${path.relative(here, file)}`);
    break;
  }
  for (let gen = from; gen < gens; gen += 1) {
    // The wars of this generation: a different part of the theatres, countries and sizes each time, the same
    // for every changed network of it.
    const all = habitWars(fit, { tag: `${name}|${gen}`, turn: gen, half: true, days });
    const stride = Math.max(1, Math.floor(all.length / wars));
    const judge = all.map((war, at) => all[(at + gen * 37) % all.length]).filter((war, at) => at % stride === 0).slice(0, wars);
    // (Changes drawn like the heights of people: most small, the same from the same generation.)
    const draw = drawer(424242 + gen * 7919);
    const bell = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, draw()))) * Math.cos(2 * Math.PI * draw());
    const noises = Array.from({ length: pop }, () => places.map(() => bell()));
    const jobs = [];
    for (const noise of noises) {
      for (const sign of [1, -1]) {
        const changed = moved(weights, noise, sign * spread);
        for (const war of judge) jobs.push({ ...war, type: "duel", who: "mind", weights: changed });
      }
    }
    const margins = marginsOf(await pool.run(jobs));
    const worths = [];
    for (let at = 0; at < 2 * pop; at += 1) worths.push(worthOf(rowsOf(judge, margins.slice(at * judge.length, (at + 1) * judge.length))));
    // Toward what did better: each change weighed by how its two ways came out, by their places among all of them.
    const order = worths.map((worth, at) => ({ worth, at })).sort((one, other) => one.worth - other.worth);
    const rank = new Array(worths.length);
    order.forEach((entry, place) => {
      rank[entry.at] = worths.length > 1 ? place / (worths.length - 1) - 0.5 : 0;
    });
    const step = places.map(() => 0);
    noises.forEach((noise, at) => {
      const pull = rank[2 * at] - rank[2 * at + 1];
      for (let place = 0; place < step.length; place += 1) step[place] += pull * noise[place];
    });
    weights = moved(weights, step, pace / pop);
    const best = Math.max(...worths);
    const mean = worths.reduce((sum, worth) => sum + worth, 0) / worths.length;
    console.log(`   generation ${gen + 1}: the best of them ${best.toFixed(1)}, all of them ${mean.toFixed(1)} (${seconds()})`);
    log.push({ gen: gen + 1, best, mean });
    writeJson(path.join(out, `gen-${gen + 1}.json`), { weights, log });
  }
  // Is it better? The same wars for both, on the theatres kept from the fitting.
  const tests = habitWars(check, { tag: `${name}|check`, days: checkDays });
  const before = marginsOf(await pool.run(tests.map((war) => ({ ...war, type: "duel", who: "mind", weights: start }))));
  const after = marginsOf(await pool.run(tests.map((war) => ({ ...war, type: "duel", who: "mind", weights }))));
  const beforeRows = rowsOf(tests, before);
  const afterRows = rowsOf(tests, after);
  say(`as it started, on the ${check.length} theatres kept from the fitting (${seconds()})`, beforeRows);
  sayWorth(beforeRows);
  say("after tuning, in the same wars", afterRows);
  sayWorth(afterRows);
  const difference = sayDifference("tuned less untuned, war by war", tests, after, before);
  const kept = worthOf(afterRows) > worthOf(beforeRows) && (difference["all of them"]?.mean ?? 0) > 0;
  console.log(kept ? "kept: it stands better where it was not fitted" : "not kept: it stands no better where it was not fitted");
  const tuned = kept ? { ...weights, trained: `${start.trained}; tuned ${gens} generations on how its wars ended` } : start;
  writeJson(path.join(out, "tuned.json"), { weights: tuned, kept, before: beforeRows, after: afterRows, log });
  return { weights: tuned, kept, before: beforeRows, after: afterRows };
};

// (Run as a command, and not loaded by another of the tools.)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = argsOf();
  const file = args.value("from", "");
  if (!file) throw new Error("--from <weights.json> is needed: the network to start from");
  lowPriority();
  const run = args.value("run", "mind-tune");
  const { fit, check } = theatresFor(args.value("more", "") ? { more: Number(args.value("more", "")) } : {});
  const pool = createPool(Number(args.value("workers", 6)));
  await tune({
    pool,
    weights: readJson(path.isAbsolute(file) ? file : path.join(here, file)),
    fit,
    check,
    out: path.join(here, "runs", run, "tune"),
    gens: Number(args.value("gens", 12)),
    pop: Number(args.value("pop", 8)),
    wars: Number(args.value("wars", 40)),
    days: Number(args.value("days", 60)),
    spread: Number(args.value("spread", 0.05)),
    pace: Number(args.value("pace", 0.03)),
    deep: args.has("deep"),
    name: run,
  });
  await pool.close();
}
