// Open Historia — the forces engine's arena: one war fought on a thread of its own.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// A job is one duel (arena.mjs): { pair, learner (0 or 1: which country the commander has), habit, sizes, days,
// era, seed, policy, teacher?, follow?, margin? } (a pair [a, b, "joint"] fought with fleets and wings). The commander fights the habit. With `teacher` given, every
// look is recorded with what the teacher found each plan worth there: the records a training round is fitted to.

import { parentPort } from "node:worker_threads";
import { HABITS, createCommander, duel, theatreOf } from "./arena.mjs";

parentPort.on("message", (job) => {
  try {
    const theatre = theatreOf(job.pair);
    if (!theatre) {
      parentPort.postMessage({ id: job.id, skipped: true });
      return;
    }
    const records = [];
    const commander = createCommander({
      policy: job.policy,
      teacher: job.teacher ?? null,
      follow: job.follow ?? "policy",
      search: job.search ?? null,
      tell: job.teacher ? ({ features, detail, joint, values, chosen }) => records.push({ features, detail, joint, values, chosen }) : null,
    });
    // (One commander against another, where the job names a rival's policy in place of a habit.)
    const rival = job.rival ? createCommander({ policy: job.rival, search: job.rivalSearch ?? job.search ?? null }) : HABITS[job.habit];
    const commands = job.learner === 0 ? [commander, rival] : [rival, commander];
    // (A pair marked "joint" is fought with fleets and wings: arena.mjs JOINT_PAIRS.)
    const fought = duel({ theatre, commands, sizes: job.sizes, days: job.days, era: job.era, seed: job.seed, joint: job.pair[2] === "joint" });
    parentPort.postMessage({ id: job.id, margin: job.learner === 0 ? fought.margin : -fought.margin, records });
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error?.stack || error) });
  }
});
