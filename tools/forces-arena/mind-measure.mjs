// Open Historia — the forces engine's arena: the commander's network and the plan picker, measured on the same wars.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/mind-measure.mjs [--weights runs/mind-2/weights-final.json] [--policy runs/league-1/policy-2.json]
//                                            [--days 90] [--workers 6] [--tag name] [--skip-picker] [--out file.json]
//
// Three tables, all from the theatres the arena keeps back (arena.mjs PAIRS after the first eight), which
// neither commander was trained on:
//
//   1. the network of src/runtime/forces/mind.js, deciding alone and trying nothing, against every basic strategy
//      (arena.mjs HABITS): both countries of every theatre, even and uneven armies, both eras;
//   2. the plan picker of planner.js in the very same wars (the same theatre, country, sizes, era and seed), and,
//      war by war, how much better or worse the network came out than it;
//   3. the two against each other.
//
// With no --weights it is the network the game ships (mindWeights.js); with no --policy, what plannerPolicy.js
// holds now. A network or a policy nobody has trained leads as the plain staff does, and the table says so.
//
// It runs at low priority on a few threads: the game is played on the same machine.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO } from "./arena.mjs";
import { SIZE_NAMES, argsOf, createPool, faceWars, habitWars, here, lowPriority, marginsOf, readJson, rowsOf, say, sayDifference, sayWorth, theatresFor, writeJson } from "./mind-pool.mjs";

// The tables, printed and given back: { network, picker, difference, faced }.
//   pool      createPool(...)
//   weights   the network; policy, the plan picker's (null: the picker is left out)
//   pairs     the theatres to measure on
export const measureAll = async ({ pool, weights, policy = null, pairs, days = 90, tag = "measure" }) => {
  const started = Date.now();
  const seconds = () => `${Math.round((Date.now() - started) / 1000)} s`;
  const wars = habitWars(pairs, { tag, days });
  console.log(`measuring on ${pairs.length} theatres, ${wars.length} wars of ${days} days against the basic strategies, ${pool.size} threads`);
  console.log(`   the network: ${weights?.trained || "not trained: it leads as the plain staff does"}`);
  if (policy) console.log(`   the plan picker: ${policy.trained || "not trained: it leads as the plain staff does"}`);
  const told = {};
  const network = marginsOf(await pool.run(wars.map((war) => ({ ...war, type: "duel", who: "mind", weights }))));
  told.network = rowsOf(wars, network);
  say(`\nthe network deciding alone (${seconds()})`, told.network);
  sayWorth(told.network);
  say("   by the size of its army", rowsOf(wars, network, (war) => SIZE_NAMES[war.pick]), "with ");
  if (!policy) return told;
  const picker = marginsOf(await pool.run(wars.map((war) => ({ ...war, type: "duel", who: "linear", policy }))));
  told.picker = rowsOf(wars, picker);
  say(`\nthe plan picker in the same wars (${seconds()})`, told.picker);
  sayWorth(told.picker);
  say("   by the size of its army", rowsOf(wars, picker, (war) => SIZE_NAMES[war.pick]), "with ");
  told.difference = sayDifference("\nthe network's margin less the plan picker's, war by war", wars, network, picker);
  const face = faceWars(pairs, { tag: `${tag}|face`, days });
  const faced = marginsOf(await pool.run(face.map((war) => ({ ...war, type: "duel", who: "mind", rival: "linear", weights, policy }))));
  told.faced = rowsOf(face, faced, () => "the plan picker");
  say(`\nthe network against the plan picker (${seconds()})`, told.faced);
  say("   by the size of the network's army", rowsOf(face, faced, (war) => SIZE_NAMES[war.pick]), "with ");
  return told;
};

// (Run as a command, and not loaded by another of the tools.)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = argsOf();
  lowPriority();
  const fresh = (file) => import(`${pathToFileURL(path.join(REPO, file)).href}?at=${Date.now()}`);
  const from = (file) => readJson(path.isAbsolute(file) ? file : path.join(here, file));
  const weights = args.value("weights", "") ? from(args.value("weights", "")) : (await fresh("src/runtime/forces/mindWeights.js")).MIND_WEIGHTS;
  const policy = args.has("skip-picker") ? null : args.value("policy", "") ? from(args.value("policy", "")) : (await fresh("src/runtime/forces/plannerPolicy.js")).PLANNER_POLICY;
  const pool = createPool(Number(args.value("workers", 6)));
  const told = await measureAll({ pool, weights, policy, pairs: theatresFor().test, days: Number(args.value("days", 90)), tag: args.value("tag", "measure") });
  if (args.value("out", "")) writeJson(path.resolve(args.value("out", "")), told);
  await pool.close();
}
