// Open Historia — the forces engine's arena: how much the teacher's plans differ, and how much of that is luck.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/mind-luck.mjs [--pair 2] [--habit advance] [--days 45] [--learner 0] [--tries 4] [--look-days 8]
//
// Both commanders learn from a teacher that tries every plan (planner.js PLANS) on a copy of the war and calls
// the one that came out ahead the best. That only teaches something where the plans really come out
// differently. Here a war is fought with the teacher leading, and at every look each plan is tried on several
// copies that differ in nothing but their dice. Printed for every look: what each plan came to (the mean, and
// how far the same plan was from itself on other dice), and at the end how the two compare: by how much the
// same plan differs from itself, and by how much the best is ahead of the next.
//
// Where the second is no larger than the first, which plan is "best" is luck, and a learner fitted to it learns
// luck. (2026-11-15, Iran against Iraq, before the engine's formation rules: the same plan differed from itself
// by 0.05, and the best was ahead of the next by 0.03. Whole kinds of plan, those that attack, those that hold
// and leaving things be, did come out 0.2 to 0.6 apart at about one look in three, and by 2 and more at the
// opening, where doing nothing is the one thing that is clearly wrong.)

import path from "node:path";
import { pathToFileURL } from "node:url";
import { HABITS, PAIRS, PLANS, REPO, duel, standingOf, theatreOf } from "./arena.mjs";
import { argsOf } from "./mind-pool.mjs";

const load = (file) => import(pathToFileURL(path.join(REPO, file)).href);
const { LOOK_DAYS, copyOf, valueOf } = await load("src/runtime/forces/planner.js");
const { PLANNER_WEIGHTS } = await load("src/runtime/forces/plannerWeights.js");
const { createStaff, plainStaff, readWar } = await load("src/runtime/forces/staff.js");
const { nameKey } = await load("src/runtime/forces/parties.js");

const args = argsOf();
const pair = PAIRS[Number(args.value("pair", 2))];
const habit = args.value("habit", "advance");
const days = Number(args.value("days", 45));
const learner = Number(args.value("learner", 0));
const tries = Math.max(2, Number(args.value("tries", 4)));
const lookDays = Number(args.value("look-days", LOOK_DAYS));

// Everybody a country's war touches (as planner.js reads it: the helper is its own).
const everybodyIn = (run, owner) => {
  const names = new Map([[nameKey(owner), owner]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const troop of run.troops) {
      if (troop.gone || names.has(troop.key)) continue;
      for (const name of names.values()) {
        if (!run.relations.hostile(name, troop.owner) && !run.relations.together(name, troop.owner)) continue;
        names.set(troop.key, troop.owner);
        grew = true;
        break;
      }
    }
  }
  return names;
};
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const spreads = [];
const gaps = [];
const teacher = (run, owner, posture = "attack") => {
  if (run.copied) {
    plainStaff(run, owner, posture);
    return;
  }
  if (run.reserveOf(owner) > 0) run.callUp(owner, run.reserveOf(owner));
  const everybody = everybodyIn(run, owner);
  const before = standingOf(run, owner);
  const told = [];
  let best = null;
  for (const plan of PLANS) {
    const values = [];
    for (let seed = 0; seed < tries; seed += 1) {
      const copy = copyOf(run, everybody, { staff: createStaff({ players: [owner] }), seed: `${run.seed}|look|${run.day}|${plan.name}|${seed}` });
      plan.give(copy, owner, readWar(copy, owner), posture);
      for (let day = 0; day < lookDays; day += 1) copy.step();
      values.push(valueOf(PLANNER_WEIGHTS, before, standingOf(copy, owner)));
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const spread = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / (values.length - 1));
    spreads.push(spread);
    told.push({ name: plan.name, mean, spread });
    if (!best || mean > best.mean + 1e-9) best = { plan, mean };
  }
  const ranked = [...told].sort((one, other) => other.mean - one.mean);
  gaps.push(ranked[0].mean - ranked[1].mean);
  console.log(`day ${String(run.day).padStart(2)}: ${told.map((entry) => `${entry.name} ${entry.mean.toFixed(2)}±${entry.spread.toFixed(2)}`).join("  ")}  -> ${best.plan.name}`);
  best.plan.give(run, owner, readWar(run, owner), posture);
};
console.log(`${pair.join(" v ")}: the teacher leads ${pair[learner]} against "${habit}" for ${days} days, every plan tried ${tries} times for ${lookDays} days at every look`);
const result = duel({ theatre: theatreOf(pair), commands: learner === 0 ? [teacher, HABITS[habit]] : [HABITS[habit], teacher], sizes: [12, 12], days, seed: "luck" });
console.log(`it ended at a margin of ${(learner === 0 ? result.margin : -result.margin).toFixed(1)}`);
console.log(`the same plan on other dice differs from itself by ${middle(spreads).toFixed(2)} (the middle of ${spreads.length}); the best plan is ahead of the next by ${middle(gaps).toFixed(2)} (the middle of ${gaps.length} looks), and by ${Math.max(...gaps).toFixed(2)} at most`);
