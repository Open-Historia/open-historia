/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The War workspace's worker: what the forces engine reads of the map being
// edited is worked out here (warPreviewWorkerCore.js), never on the editor's
// own thread. useWarPreview.js makes it, one for as long as the Workshop is
// open on the War workspace.
//
// The engine's core (Rust, WebAssembly: runtime/forces/core/forcesCoreReady.js)
// is loaded here before the first message is answered: in node it loads itself
// when first used, in a worker it must be fetched first, and without it every
// overlay, rehearsal and test fight failed ("The engine could not read this
// map."). Each message waits on that one load and is then answered as it came,
// in order, never waiting on the one before: a rehearsal's call-off is heard
// between its days.

import { readyForcesCore } from "../runtime/forces/core/forcesCoreReady.js";
import { answerPreview, createPreviewState } from "./warPreviewWorkerCore.js";

const state = createPreviewState();
const post = (reply) => self.postMessage(reply);

// The load, once. Where it fails the messages are still answered, and each that
// needs the engine fails, saying so; the reason is logged here once.
const coreReady = readyForcesCore().catch((error) => {
  console.error("[war preview] the forces engine's core could not be loaded:", error);
});

self.onmessage = (event) => {
  const message = event?.data ?? {};
  coreReady.then(() => answerPreview(message, { state, post }));
};
