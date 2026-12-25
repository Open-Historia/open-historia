/*! Open Historia — forces: the cores a war's theatres are fought on, in node © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// theatrePool.js in node (worker_threads): for the tests, the benchmarks and a war fought in node's own process. The
// game's pages use Web Workers (Game/AI/forcesTurnWorker.js). Not imported by the game.
//
//   createNodeTheatrePool({ size, url, map, idleMs })   size: how many workers (theatreThreadsOf the machine's cores and
//                                                       memory where none is given); url: the worker's module (a
//                                                       worker_threads module whose messages are answered as
//                                                       theatrePool.js says: Game/AI/forcesTheatreWorkerNode.js for a
//                                                       turn's war); map: { key, regions, options }

import os from "node:os";
import { Worker } from "node:worker_threads";
import { createTheatrePool, theatreThreadsOf } from "./theatrePool.js";

export const nodeTheatreThreads = (theatres = Infinity) => theatreThreadsOf({ cores: os.availableParallelism?.() ?? os.cpus().length, memoryGb: os.totalmem() / (1024 * 1024 * 1024), theatres });

export const createNodeTheatrePool = ({ size = nodeTheatreThreads(), url, map, idleMs = 60000, resourceLimits = undefined } = {}) => createTheatrePool({
  size,
  idleMs,
  map,
  spawn: () => {
    const worker = new Worker(url, resourceLimits ? { resourceLimits } : undefined);
    // (A Web Worker's shape, which the pool speaks to.)
    const core = { onmessage: null, onerror: null, onmessageerror: null, postMessage: (message) => worker.postMessage(message), terminate: () => worker.terminate() };
    worker.on("message", (data) => core.onmessage?.({ data }));
    worker.on("error", (error) => core.onerror?.(error));
    worker.on("messageerror", (error) => core.onmessageerror?.(error));
    return core;
  },
});
