/*! Open Historia — a core one theatre of a turn's land war is fought on, in node © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// forcesTheatreWorker.js as a worker_threads worker (runtime/forces/theatrePoolNode.js): for the tests and a turn's war
// fought in node's own process. Not imported by the game.

import { parentPort } from "node:worker_threads";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";

const state = {
  atlases: new Map(),
  aborted: new Set(),
};

parentPort.on("message", async (message) => {
  await answerTurn(message ?? {}, {
    state,
    buildAtlas,
    post: (reply) => parentPort.postMessage(reply),
  });
});
