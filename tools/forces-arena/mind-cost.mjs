// Open Historia — the forces engine's arena: what a look costs the network commander.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/mind-cost.mjs [weights.json] [days]
//
// A look is everything the commander of tools/forces-arena/mind.js does for one country on one morning: the war
// read, every free formation's candidates made and told to the network, and the orders given. It happens once
// every few days a country (constants.js STAFF_EVERY_DAYS), in the middle of a day of the war. Timed here on
// real theatres, three ways:
//
//   leading        the network leads a country through a war: its looks as they come (fewer formations are
//                  free once it has sent some off)
//   every one free a country that only holds its lines is looked at every morning it looks, the decisions
//                  thrown away: every formation free and decided for, which is the most a look costs
//   the plan picker   planner.js's commander leading the same war, for comparison
//
// With no weights given (or "-"), a network of the real size with weights drawn at random stands in: what the
// sums cost does not depend on what the weights are.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { HABITS, PAIRS, REPO, createCommander, duel, theatreOf } from "./arena.mjs";
import { freshNet, plainNet } from "./mind-net.mjs";
import { readJson } from "./mind-pool.mjs";

const mind = await import(pathToFileURL(path.join(REPO, "tools/forces-arena/mind.js")).href);
const given = process.argv[2] && process.argv[2] !== "-" ? readJson(path.resolve(process.argv[2])) : null;
const days = Number(process.argv[3] || 60);
const weights = given ?? plainNet(freshNet([mind.INPUT_SIZE, 32, 16, 1], 5), "drawn at random, for timing");

const timed = (command) => {
  const took = [];
  const wrapped = (run, owner, posture) => {
    const started = performance.now();
    command(run, owner, posture);
    took.push(performance.now() - started);
  };
  wrapped.took = took;
  return wrapped;
};
// A country that holds its lines, looked at by the network every time it looks: nothing the network decides is given.
const shadowed = () => {
  const took = [];
  const decided = [];
  const command = (run, owner, posture) => {
    const started = performance.now();
    const decisions = mind.decideAll(mind.lookOf(run, owner, posture), weights);
    took.push(performance.now() - started);
    decided.push(decisions.length);
    HABITS.dig(run, owner, posture);
  };
  command.took = took;
  command.decided = decided;
  return command;
};
const report = (name, took, decided = null) => {
  const sorted = [...took].sort((a, b) => a - b);
  const mean = took.reduce((sum, value) => sum + value, 0) / Math.max(1, took.length);
  const later = took.slice(1);
  const each = decided ? `, ${(decided.reduce((sum, value) => sum + value, 0) / Math.max(1, decided.length)).toFixed(0)} formations a look, ${(took.reduce((sum, value) => sum + value, 0) / Math.max(1, decided.reduce((sum, value) => sum + value, 0))).toFixed(2)} ms a formation` : "";
  console.log(`   ${name.padEnd(16)} ${String(took.length).padStart(3)} looks: mean ${mean.toFixed(1)} ms, middle ${sorted[Math.floor(sorted.length / 2)]?.toFixed(1)} ms, the first ${took[0]?.toFixed(1)} ms, the longest after it ${later.length > 0 ? Math.max(...later).toFixed(1) : "-"} ms${each}`);
};
console.log(`a formation is told ${mind.INPUT_SIZE} numbers a candidate; the network: ${weights.layers.map((layer) => layer.into).join(" -> ")} -> 1`);
for (const pair of [PAIRS[0], PAIRS[1], PAIRS[7]]) {
  const theatre = theatreOf(pair);
  for (const sizes of [[12, 12], [40, 40]]) {
    const net = timed(mind.createMindCommander({ weights }));
    const shadow = shadowed();
    const picker = timed(createCommander());
    const started = performance.now();
    duel({ theatre, commands: [net, HABITS.advance], sizes, days, seed: "cost" });
    const war = performance.now() - started;
    duel({ theatre, commands: [shadow, HABITS.advance], sizes, days, seed: "cost" });
    duel({ theatre, commands: [picker, HABITS.advance], sizes, days, seed: "cost" });
    console.log(`${pair.join(" v ")}, ${sizes[0]} formations a side, ${theatre.atlas.regions.length} regions (the whole war of ${days} days: ${(war / days).toFixed(0)} ms a day)`);
    report("leading", net.took);
    report("every one free", shadow.took, shadow.decided);
    report("the plan picker", picker.took);
  }
}
