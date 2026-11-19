// Open Historia — the forces engine's arena: one war of a fair match, fought on a thread of its own.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// A job: { id, pair, learner (0 or 1: which country `who` leads), who, rival, size, days, era, seed, teacher,
// weights, rivalWeights, policy, rivalPolicy, search, rivalSearch }. `who` and `rival` each name a commander
// (commanderOf). Answers { id, margin, ms }, the margin as `who` stands, or { id, skipped } where the pair is no
// theatre.

import { pathToFileURL } from "node:url";
import path from "node:path";
import { parentPort } from "node:worker_threads";
import { HABITS, REPO, createCommander, duel, theatreOf } from "./arena.mjs";

const mind = await import(pathToFileURL(path.join(REPO, "src/runtime/forces/mind.js")).href);

// A commander by its name:
//   "teacher"      tries every plan on a copy of the war at every look, against each of the enemy's replies, and
//                  gives the best (planner.js rehearsePlans): the search, slow, training's only
//   "policy"       the plan picker as the game has it (plannerPolicy.js), or `policy` given
//   "mind"         the network (mind.js), with `weights`
//   a habit's name (planner.js HABITS)
export const commanderOf = (name, { teacher = null, weights = null, policy = null, search = null } = {}) => {
  if (name === "teacher") return createCommander({ teacher, follow: "teacher" });
  if (name === "policy") return createCommander({ ...(policy ? { policy } : {}), search });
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
    const learner = commanderOf(job.who, { teacher: job.teacher, weights: job.weights, policy: job.policy, search: job.search ?? null });
    const rival = commanderOf(job.rival, { teacher: job.rivalTeacher ?? job.teacher, weights: job.rivalWeights, policy: job.rivalPolicy, search: job.rivalSearch ?? null });
    const commands = job.learner === 0 ? [learner, rival] : [rival, learner];
    const fought = duel({ theatre, commands, sizes: [job.size, job.size], days: job.days, era: job.era, seed: job.seed });
    parentPort.postMessage({ id: job.id, margin: job.learner === 0 ? fought.margin : -fought.margin, ms: Date.now() - started });
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error?.stack || error) });
  }
});
