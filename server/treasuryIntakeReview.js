/*! Open Historia - explicit new-game review of scenario-authored fiscal cash. AGPL-3.0-or-later. */
// An untrusted scenario bundle cannot grant itself permission to activate an
// ongoing fiscal cash model. The human-facing new-game flow asks separately,
// and the fresh-game API binds that acknowledgement to the CURRENT scenario,
// its entire authored opening, and the final game date. This is NOT independent
// historical-source verification, a reviewer credential, or cryptographic
// authentication of the person operating the local application.
import { sha256 } from "@noble/hashes/sha2.js";
import { canonicalJson } from "./mapLogicFingerprint.js";

const fail = (message) => { throw new Error(`Treasury: ${message}`); };
const owns = (value, key) => Object.hasOwn(value ?? {}, key);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

// Pure, cross-platform digest of every source account, opening date, cash,
// rates, declared source identity, source scenario, and chosen game date.
// Sorting object keys avoids false mismatches after JSON storage round-trips.
export const treasuryIntakeReviewFor = (world, scenarioId, gameDate) => {
  if (!owns(world?.nationalTreasury, "settlement")) return null;
  if (typeof scenarioId !== "string" || !scenarioId.trim()
    || typeof gameDate !== "string" || !gameDate.trim()) {
    fail("missing scenario identity or game date for cash review");
  }
  const data = canonicalJson(["treasury-player-review-v1", scenarioId, gameDate, world.nationalTreasury]);
  return { version: 1, scenarioId, digest: hex(sha256(new TextEncoder().encode(data))) };
};

export const assertTreasuryIntakeReview = (world, scenarioId, gameDate, supplied) => {
  const expected = treasuryIntakeReviewFor(world, scenarioId, gameDate);
  if (expected === null) {
    if (supplied !== undefined) fail("unexpected cash review for a scenario without settlement");
    return;
  }
  if (!record(supplied) || Object.keys(supplied).length !== 3
    || supplied.version !== expected.version
    || supplied.scenarioId !== expected.scenarioId
    || supplied.digest !== expected.digest) {
    fail("explicit player review of the current scenario cash opening is required");
  }
};
