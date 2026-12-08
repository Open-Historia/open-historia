/*! Open Historia — the worker a turn's land war is fought in, on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A Web Worker of its own (forcesApply.js makes it, one for the sitting): the
// page sends the map once ("map"), and each turn's war to fight ("forecast",
// "apply", "rehearse"); the war is fought here by forcesTurnCore.js, every
// morning told back ("day") so the player sees it go on, and its result sent
// back ("done", or "failed"). An "abort" stops a run at the end of its day.
// The forecast's checkpoints stay here, for the applied run of the same turn.

import { buildAtlas } from "../../runtime/forces/atlas.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";

const state = {
  atlases: new Map(),
  aborted: new Set(),
};

self.onmessage = async (event) => {
  const message = event?.data ?? {};
  await answerTurn(message, {
    state,
    buildAtlas,
    post: (reply) => self.postMessage(reply),
  });
};
