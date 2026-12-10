// Open Historia — the forces engine's arena: one war of a fair match, fought on a thread of its own.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// A job: { id, pair, learner (0 or 1: which country `who` leads), who, rival, size, days, era, seed, teacher,
// weights, rivalWeights, policy, rivalPolicy, search, rivalSearch, slip, every } (a pair [a, b, "joint"] fought with fleets and
// wings; `every` [who's days, the rival's] between their staffs' looks). `slip` ({ chance, reach }): `who`'s worse
// plans now and then, as a lower difficulty would have them (planner.js createCommander). `who` and `rival` each name a commander
// (commanderOf). Answers { id, margin, ms, picks }, the margin as `who` stands, or { id, skipped } where the pair is
// no theatre. `picks`: how often each of the two gave each plan ({ who: { plan: looks }, rival }), where it is a
// commander that chooses among plans; nothing for a habit.

import { pathToFileURL } from "node:url";
import path from "node:path";
import { parentPort } from "node:worker_threads";
import { HABITS, REPO, createCommander, duel, theatreOf } from "./arena.mjs";

const mind = await import(pathToFileURL(path.join(REPO, "tools/forces-arena/mind.js")).href);

// A commander by its name:
//   "teacher"      tries every plan on a copy of the war at every look, against each of the enemy's replies, and
//                  gives the best (planner.js rehearsePlans): the search, slow, training's only
//   "policy"       the plan picker as the game has it (plannerPolicy.js), or `policy` given
//   "mind"         the network (mind.js), with `weights`
//   a habit's name (planner.js HABITS)
export const commanderOf = (name, { teacher = null, weights = null, policy = null, search = null, tell = null, slip = null } = {}) => {
  if (name === "teacher") return createCommander({ teacher, follow: "teacher", tell });
  if (name === "policy") return createCommander({ ...(policy ? { policy } : {}), search, tell, slip });
  if (name === "mind") return mind.createMindCommander(weights ? { weights } : {});
  if (HABITS[name]) return HABITS[name];
  throw new Error(`no commander called "${name}"`);
};

parentPort?.on("message", (job) => {
  try {
    const theatre = theatreOf(job.pair);
    if (!theatre) {
      parentPort.postMessage({ id: job.id, skipped: true });
      return;
    }
    const started = Date.now();
    const picks = { who: {}, rival: {} };
    const count = (side) => ({ chosen }) => {
      picks[side][chosen] = (picks[side][chosen] ?? 0) + 1;
    };
    const learner = commanderOf(job.who, { teacher: job.teacher, weights: job.weights, policy: job.policy, search: job.search ?? null, tell: count("who"), slip: job.slip ?? null });
    const rival = commanderOf(job.rival, { teacher: job.rivalTeacher ?? job.teacher, weights: job.rivalWeights, policy: job.rivalPolicy, search: job.rivalSearch ?? null, tell: count("rival") });
    const commands = job.learner === 0 ? [learner, rival] : [rival, learner];
    // (A pair marked "joint" is fought with fleets and wings: arena.mjs JOINT_PAIRS. `every`, [who, rival]: the days each
    // side's staff lets pass between its looks, the difficulty's pace: edge.js forcesRethinkOf.)
    const every = Array.isArray(job.every) ? (job.learner === 0 ? job.every : [job.every[1], job.every[0]]) : null;
    const fought = duel({ theatre, commands, sizes: [job.size, job.size], days: job.days, era: job.era, seed: job.seed, joint: job.pair[2] === "joint", every });
    parentPort.postMessage({ id: job.id, margin: job.learner === 0 ? fought.margin : -fought.margin, ms: Date.now() - started, picks, ends: job.learner === 0 ? [fought.first, fought.second] : [fought.second, fought.first] });
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error?.stack || error) });
  }
});
