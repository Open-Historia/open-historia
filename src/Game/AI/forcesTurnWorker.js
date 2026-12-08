/*! Open Historia — the worker a turn's land war is fought in, on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A Web Worker of its own (forcesApply.js makes it, one for the sitting): the
// page sends the map once ("map"), and each turn's war to fight ("forecast",
// "apply", "rehearse"); the war is fought here by forcesTurnCore.js, every
// morning told back ("day") so the player sees it go on, and its result sent
// back ("done", or "failed"). An "abort" stops a run at the end of its day.
// The forecast's checkpoints stay here, for the applied run of the same turn. A world at war in several places has
// its wars fought each in a theatre of its own, on cores of their own (theatresFor).

import { buildAtlas } from "../../runtime/forces/atlas.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";
import { createTheatrePool, theatreThreadsOf } from "../../runtime/forces/theatrePool.js";

const state = {
  atlases: new Map(),
  aborted: new Set(),
};

// The cores a war's theatres are fought on (runtime/forces/theatres.js), each a worker of its own
// (forcesTheatreWorker.js) with the map: as many as the device has cores and memory for (theatreThreadsOf), none on
// one with too few. Made the first time a war is fought on a map, kept a quarter of an hour (the forecast's theatres'
// checkpoints are kept on them for the applied run), and made again for another map.
const THEATRE_IDLE_MS = 15 * 60 * 1000;
let theatres = null;
const theatresFor = (atlas) => {
  const map = atlas?.madeFrom;
  if (!map) return null;
  if (theatres?.key === map.key) return theatres.pool;
  theatres?.pool?.close();
  theatres = null;
  const size = theatreThreadsOf({ cores: self.navigator?.hardwareConcurrency, memoryGb: self.navigator?.deviceMemory });
  if (!(size >= 2) || typeof Worker === "undefined") {
    theatres = { key: map.key, pool: null };
    return null;
  }
  const pool = createTheatrePool({
    size,
    idleMs: THEATRE_IDLE_MS,
    map,
    spawn: () => new Worker(new URL("./forcesTheatreWorker.js", import.meta.url), { type: "module", name: "openhistoria-forces-theatre" }),
  });
  theatres = { key: map.key, pool };
  return pool;
};

self.onmessage = async (event) => {
  const message = event?.data ?? {};
  await answerTurn(message, {
    state,
    buildAtlas,
    post: (reply) => self.postMessage(reply),
    theatres: theatresFor,
  });
};
