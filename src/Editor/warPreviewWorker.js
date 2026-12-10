/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The War workspace's worker: what the forces engine reads of the map being
// edited is worked out here (warPreviewWorkerCore.js), never on the editor's
// own thread. useWarPreview.js makes it, one for as long as the Workshop is
// open on the War workspace.

import { answerPreview, createPreviewState } from "./warPreviewWorkerCore.js";

const state = createPreviewState();

self.onmessage = (event) => {
  answerPreview(event?.data ?? {}, { state, post: (reply) => self.postMessage(reply) });
};
