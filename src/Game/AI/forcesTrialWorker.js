/*! Open Historia — a core the commanders' copies of the war are tried on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A Web Worker of the forces engine's pool (runtime/forces/trialPool.js, made in forcesApply.js): what it is sent
// (the map, a run's setting, a copy's packet, a job) is answered by answerTrial.

import { answerTrial } from "../../runtime/forces/trialPool.js";

const state = {};
self.onmessage = (event) => {
  const reply = answerTrial(state, event?.data);
  if (reply) self.postMessage(reply);
};
