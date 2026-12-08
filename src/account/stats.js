/*! Open Historia — the numbers the leaderboard shows, counted on the device and sent in batches © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Counted here, sent rarely (the free plan): a batch goes when ten turns have
// gathered, when the game is put away, and at the next start for what was
// left over. Nothing is counted while signed out.
//
//   turns         a time skip completed in this player's game (the turn the
//                 skip commits, gameplay.js "oh:turn-complete" with
//                 detail.skip), and a shared game's round landing on this
//                 player's screen.
//   output tokens what the player's AI wrote: the provider's own usage figure
//                 (telemetry.js, every finished request), or, for a provider
//                 that reports none, the answer's length / 4. Output only,
//                 as the owner asked.
//
// And the public half of the achievements: what this player has unlocked,
// with titles and dates, and their progress toward the ones that count across
// games. Public by design (the leaderboard's profiles show them); the profile
// itself stays in the vault like everything else.

import { CloudError, accountsOffered, cloudRequest, getAccountState } from "./session.js";
import { registerUpdateGuard } from "../runtime/emergencyUpdate.js";

const PENDING_KEY = "oh:stats:pending:v1";
const SENT_PROFILE_KEY = "oh:stats:profile-hash:v1";
const FLUSH_AT_TURNS = 10;
export const estimateTokens = (chars) => Math.max(0, Math.round((Number(chars) || 0) / 4));

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// What waits to be sent: loose counts, and the batch made of earlier counts
// that was sent and not yet acknowledged (sent again, under the same id,
// until it is: the server counts an id once, cloud/src/stats.js).
const count = (value) => Math.max(0, Number(value) || 0);
const readPending = () => {
  try {
    const value = JSON.parse(storage()?.getItem(PENDING_KEY) || "null");
    const batch = value?.batch && typeof value.batch.id === "string"
      ? { id: value.batch.id, turns: count(value.batch.turns), outputTokens: count(value.batch.outputTokens) }
      : null;
    return { turns: count(value?.turns), outputTokens: count(value?.outputTokens), batch };
  } catch {
    return { turns: 0, outputTokens: 0, batch: null };
  }
};
const writePending = (value) => {
  try {
    storage()?.setItem(PENDING_KEY, JSON.stringify(value));
  } catch {
    // counted again next time
  }
};

const signedIn = () => accountsOffered() && getAccountState().signedIn;

export const countTurn = () => {
  if (!signedIn()) return;
  const pending = readPending();
  pending.turns += 1;
  writePending(pending);
  if (pending.turns >= FLUSH_AT_TURNS) void flushStats();
};

export const countOutputTokens = (tokens) => {
  const value = Math.max(0, Math.round(Number(tokens) || 0));
  if (!value || !signedIn()) return;
  const pending = readPending();
  pending.outputTokens += value;
  writePending(pending);
};

const newBatchId = () => {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("").slice(0, 20);
};

// One flush at a time across the pages of this origin (the desktop's engine
// window shares the screen's storage), as session.js renews tokens.
const withFlushLock = (task) => (globalThis.navigator?.locks?.request ? globalThis.navigator.locks.request("oh-stats-flush", task) : task());

// Sent before an emergency update takes the game away (runtime/emergencyUpdate.js).
registerUpdateGuard({ save: () => flushStats() });

let flushing = null;
export const flushStats = async () => {
  if (flushing || !signedIn()) return flushing;
  flushing = withFlushLock(async () => {
    const pending = readPending();
    let batch = pending.batch;
    if (!batch) {
      if (!pending.turns && !pending.outputTokens) return;
      // The loose counts become a batch with an id, kept until acknowledged.
      batch = { id: newBatchId(), turns: pending.turns, outputTokens: pending.outputTokens };
      writePending({ turns: 0, outputTokens: 0, batch });
    }
    try {
      await cloudRequest("/v1/stats", { method: "POST", body: { turns: batch.turns, outputTokens: batch.outputTokens, batch: batch.id } });
      // What came in meanwhile stays loose for the next batch.
      const now = readPending();
      if (now.batch?.id === batch.id) writePending({ turns: now.turns, outputTokens: now.outputTokens, batch: null });
    } catch (error) {
      // Kept as it is: sent again, as the same batch, next time.
      if (!(error instanceof CloudError)) console.warn("[stats] not sent:", error?.message || error);
    }
  }).finally(() => {
    flushing = null;
  });
  return flushing;
};

// --- The public achievements -------------------------------------------------------

// The profile in the shape the server keeps public (cloud/src/stats.js).
export const publicAchievementsOf = (profile, globals) => {
  const byId = new Map(globals.map((def) => [def.id, def]));
  const unlocked = [];
  for (const [key, entry] of Object.entries(profile?.unlocked ?? {})) {
    if (key.startsWith("global:")) {
      const def = byId.get(key.slice(7));
      if (def) unlocked.push({ key, title: def.title, description: def.description, icon: def.icon || "", at: entry.at, ...(entry.date ? { date: entry.date } : {}) });
      continue;
    }
    const match = /^scenario:(.+):([^:]+)$/.exec(key);
    const copy = match ? profile.scenarios?.[match[1]] : null;
    const def = copy?.list?.find((row) => row.id === match[2]);
    if (def) unlocked.push({ key, title: def.title, description: def.description, icon: def.icon || "", at: entry.at, scenario: copy.name || "", ...(entry.date ? { date: entry.date } : {}) });
  }
  const progress = [];
  for (const def of globals) {
    const key = `global:${def.id}`;
    const target = Number(def.progress?.target) || 0;
    if (!target || def.progress?.scope !== "profile" || profile?.unlocked?.[key]) continue;
    const value = Number(profile?.progress?.[key]) || 0;
    if (value > 0) progress.push({ key, title: def.title, description: def.description, icon: def.icon || "", value, target });
  }
  unlocked.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { unlocked, progress, globalTotal: globals.length };
};

// The server takes a report of 128 KB (cloud/src/stats.js: the free plan
// gives a request little processor time). A profile with more than fits
// sends its newest unlocks: the list is newest first, so the oldest go.
export const PUBLIC_ACHIEVEMENTS_BYTES = 120 * 1024;
export const fitPublicAchievements = (summary, limit = PUBLIC_ACHIEVEMENTS_BYTES) => {
  const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
  if (size(summary) <= limit) return summary;
  const out = { ...summary, unlocked: [...summary.unlocked], progress: [...summary.progress] };
  while (size(out) > limit && (out.unlocked.length || out.progress.length)) {
    // Halve what is over, then one at a time: a few passes whatever the size.
    const list = out.unlocked.length ? out.unlocked : out.progress;
    list.length = size(out) > limit * 2 ? Math.floor(list.length / 2) : list.length - 1;
  }
  return out;
};

let publishing = null;
export const publishAchievements = async () => {
  if (publishing || !signedIn()) return publishing;
  publishing = (async () => {
    try {
      const [{ getAchievementProfile, loadAchievementProfile }, { GLOBAL_ACHIEVEMENTS }] = await Promise.all([
        import("../runtime/achievements/profileStore.js"),
        import("../runtime/achievements/globalAchievements.js"),
      ]);
      await loadAchievementProfile();
      const summary = fitPublicAchievements(publicAchievementsOf(getAchievementProfile(), GLOBAL_ACHIEVEMENTS));
      const text = JSON.stringify(summary);
      const stamp = `${getAccountState().account?.id}:${text.length}:${simpleHash(text)}`;
      if (storage()?.getItem(SENT_PROFILE_KEY) === stamp) return;
      await cloudRequest("/v1/profile/achievements", { method: "POST", body: summary });
      storage()?.setItem(SENT_PROFILE_KEY, stamp);
    } catch (error) {
      if (!(error instanceof CloudError)) console.warn("[stats] achievements not published:", error?.message || error);
    } finally {
      publishing = null;
    }
  })();
  return publishing;
};

// FNV-1a: only to tell whether the summary changed since it was last sent.
const simpleHash = (text) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
};

let started = false;
export const startStats = () => {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("oh:turn-complete", (event) => {
    if (event?.detail?.skip) countTurn();
  });
  window.addEventListener("oh:shared-round-landed", () => countTurn());
  window.addEventListener("oh:ai-generation-complete", (event) => {
    if (event?.detail?.ok !== false) countOutputTokens(event?.detail?.outputTokens);
  });
  let achievementsChanged = false;
  window.addEventListener("oh:achievement-unlocked", () => {
    achievementsChanged = true;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    void flushStats();
    if (achievementsChanged) {
      achievementsChanged = false;
      void publishAchievements();
    }
  });
  window.addEventListener("oh:account-changed", () => {
    if (signedIn()) void publishAchievements();
  });
  if (signedIn()) {
    void flushStats();
    void publishAchievements();
  }
};

// A scenario the player is about to publish to the hub, claimed for their
// account before the post exists (cloud/src/stats.js claimScenario), so its
// imports count toward their place on the leaderboard.
export const claimScenarioKey = async (key) => {
  if (!signedIn() || !key) return false;
  try {
    const answer = await cloudRequest("/v1/hub/claim", { method: "POST", body: { key: String(key) } });
    return Boolean(answer?.yours);
  } catch {
    return false;
  }
};
