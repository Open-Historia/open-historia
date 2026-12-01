/*! Open Historia — the worker a turn's land war is fought in, on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A Web Worker of its own (forcesApply.js makes it, one for the sitting): the
// page sends the map once ("map"), and each turn's war to fight ("forecast",
// "apply", "rehearse"); the war is fought here by forcesTurnCore.js, every
// morning told back ("day") so the player sees it go on, and its result sent
// back ("done", or "failed"). An "abort" stops a run at the end of its day.
// The forecast's checkpoints stay here, for the applied run of the same turn.
//
// The commanders' copies of the war are tried on cores of this worker's own
// (runtime/forces/trialPool.js), as many as the machine has to spare and room
// for, each with the map built again from the same regions.

import { buildAtlas } from "../../runtime/forces/atlas.js";
import { TRIAL_CORES_MOST, createTrialPool, trialCoresOf } from "../../runtime/forces/trialPool.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";

const state = {
  atlases: new Map(),
  aborted: new Set(),
  pool: null,
  poolKey: "",
};

const poolFor = (atlas) => {
  const made = atlas?.madeFrom;
  if (!made || typeof Worker === "undefined") return null;
  if (state.pool && state.poolKey === made.key) return state.pool;
  const size = trialCoresOf(self.navigator?.hardwareConcurrency, TRIAL_CORES_MOST, self.navigator?.deviceMemory);
  if (!(size > 0)) return null;
  state.pool?.close();
  state.poolKey = made.key;
  state.pool = createTrialPool({
    size,
    map: { regions: made.regions, options: made.options },
    spawn: () => new Worker(new URL("./forcesTrialWorker.js", import.meta.url), { type: "module", name: "openhistoria-forces-trials" }),
  });
  return state.pool;
};

self.onmessage = async (event) => {
  const message = event?.data ?? {};
  await answerTurn(message, {
    state,
    buildAtlas,
    poolFor,
    post: (reply) => self.postMessage(reply),
  });
};
