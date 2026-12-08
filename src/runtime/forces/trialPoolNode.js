/*! Open Historia — forces: a commander's copies of the war tried on node's other cores © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// trialPool.js in node (worker_threads): for the tests, the benchmarks and a
// run in node's own process. The game's pages use Web Workers
// (Game/AI/forcesTrialPool.js). Not imported by the game.
//
//   createNodeTrialPool({ size, regions, options, idleMs })   size: how many cores (all but two of the machine's
//                                                             where none is given); regions, options: the map's
//                                                             (atlas.js buildAtlas)

import os from "node:os";
import { Worker } from "node:worker_threads";
import { createTrialPool, trialCoresOf } from "./trialPool.js";

export const createNodeTrialPool = ({ size = trialCoresOf(os.availableParallelism?.() ?? os.cpus().length, 64), regions, options = {}, idleMs = 60000 } = {}) => createTrialPool({
  size,
  idleMs,
  map: { regions, options },
  spawn: () => {
    const worker = new Worker(new URL("./trialWorkerNode.js", import.meta.url));
    // (A Web Worker's shape, which the pool speaks to.)
    const core = { onmessage: null, onerror: null, onmessageerror: null, postMessage: (message) => worker.postMessage(message), terminate: () => worker.terminate() };
    worker.on("message", (data) => core.onmessage?.({ data }));
    worker.on("error", (error) => core.onerror?.(error));
    worker.on("messageerror", (error) => core.onmessageerror?.(error));
    return core;
  },
});
