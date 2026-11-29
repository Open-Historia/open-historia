/*! Open Historia — forces: one of node's cores a commander's copies of the war are tried on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A worker_threads worker of trialPoolNode.js: what it is sent is answered by trialPool.js answerTrial.

import { parentPort } from "node:worker_threads";
import { answerTrial } from "./trialPool.js";

const state = {};
parentPort.on("message", (message) => {
  const reply = answerTrial(state, message);
  if (reply) parentPort.postMessage(reply);
});
