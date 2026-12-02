/*! Open Historia — how a coding agent's failure is told to the game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A driver fails with a HarnessError: what kind of failure it was, read off
// the protocol's own fields (an error code, a status, an exit), never off
// the words of a message, and the program's own message for the player.
//
// The kinds, and what the game's Fallback list makes of each
// (src/Game/AI/harnessConnection.js):
//   notInstalled  the program is not on this computer        -> unusable
//   signedOut     it needs its own sign-in                    -> unusable
//   usageLimit    the plan's allowance is used up             -> spent (until resetsAt when known)
//   rateLimited   asked to slow down                          -> rate limited
//   tooBig        the request does not fit its context window -> too big
//   busy          its service is overloaded                   -> busy
//   interrupted   the game cancelled it                       -> the call's own abort
//   timeout       no answer in time                           -> busy
//   failed        anything else, with its own message         -> busy
export const HARNESS_FAILURE_KINDS = Object.freeze([
  "notInstalled", "signedOut", "usageLimit", "rateLimited", "tooBig", "busy", "interrupted", "timeout", "failed",
]);

export class HarnessError extends Error {
  constructor(kind, message, { resetsAt = null, detail = null } = {}) {
    super(String(message || "The coding agent failed."));
    this.name = "HarnessError";
    this.kind = HARNESS_FAILURE_KINDS.includes(kind) ? kind : "failed";
    this.resetsAt = resetsAt;
    this.detail = detail;
  }
}

export const harnessError = (kind, message, extra) => new HarnessError(kind, message, extra);

// What goes back to the page: plain data.
export const describeFailure = (error) => (error instanceof HarnessError
  ? { kind: error.kind, message: error.message, ...(error.resetsAt ? { resetsAt: error.resetsAt } : {}) }
  : { kind: "failed", message: String(error?.message || error || "The coding agent failed.") });

// The last lines a program wrote to stderr: its own words when it exits
// without a protocol error.
export const createStderrTail = (limit = 4000) => {
  let tail = "";
  return {
    push(chunk) {
      tail = `${tail}${chunk}`;
      if (tail.length > limit) tail = tail.slice(-limit);
    },
    text() {
      return tail.trim();
    },
  };
};
