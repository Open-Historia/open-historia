// Open Historia — the forces engine's arena: do the commander's candidates carry the teacher's plans?
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/mind-teacher.mjs [--theatres 8] [--days 60] [--workers 6] [--tag name] [--look-days 8]
//
// The network of src/runtime/forces/mind.js learns from a teacher that tries whole plans (planner.js PLANS), by
// being told which of a formation's candidates is what the best plan has that formation do. That only teaches
// what the plans are worth if the candidates can say what the plans order. So the same wars are fought twice
// here, the teacher leading both times: once giving its best plan whole, as planner.js gives it, and once giving
// every formation the candidate that plan has it do, as the network's commander would. Where the second comes
// out as well as the first, a network that did what the teacher says would fight as the teacher fights; where
// it comes out worse, something the plans order is being lost on the way (mind-worker.mjs labelOf, mind.js
// candidatesOf), and no amount of fitting will get it back.
//
// It also says what the teacher itself is worth against the basic strategies: the most a network can learn
// from it.

import { argsOf, createPool, habitWars, lowPriority, marginsOf, rowsOf, say, sayDifference, sayWorth, theatresFor } from "./mind-pool.mjs";

const args = argsOf();
lowPriority();
const pairs = theatresFor().train.slice(0, Number(args.value("theatres", 8)));
const days = Number(args.value("days", 60));
const pool = createPool(Number(args.value("workers", 6)));
const started = Date.now();
const wars = habitWars(pairs, { tag: args.value("tag", "teacher"), half: true, days });
const none = { trained: "", layers: [] };
const fought = async (follow) => marginsOf(await pool.run(wars.map((war) => ({ ...war, type: "collect", follow, share: 1, lookDays: Number(args.value("look-days", 0)), weights: none }))));
console.log(`${wars.length} wars of ${days} days on ${pairs.length} theatres, the teacher leading, ${pool.size} threads`);
const whole = await fought("teacher");
const wholeRows = rowsOf(wars, whole);
say(`its best plan given whole (${Math.round((Date.now() - started) / 1000)} s)`, wholeRows);
sayWorth(wholeRows);
const apiece = await fought("labels");
const apieceRows = rowsOf(wars, apiece);
say(`what its best plan has each formation do, given a formation at a time (${Math.round((Date.now() - started) / 1000)} s)`, apieceRows);
sayWorth(apieceRows);
sayDifference("a formation at a time less whole, war by war", wars, apiece, whole);
await pool.close();
