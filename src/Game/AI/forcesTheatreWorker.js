/*! Open Historia — a core one theatre of a turn's land war is fought on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A Web Worker the land war's worker makes (forcesTurnWorker.js, through runtime/forces/theatrePool.js), one of a few:
// it is sent the map once ("map"), and then one theatre of a turn's war at a time ("theatre": runtime/forces/
// theatres.js), fought here the way the land war's worker would fight it (forcesTurnCore.js theatreTurn), each day's
// record of it told back ("day") and its part sent back ("done"). An "abort" stops it at the end of its day; a
// forecast's checkpoints of its theatres are kept here, for the applied run of the same turn, until "forget".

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
