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

const readPending = () => {
  try {
    const value = JSON.parse(storage()?.getItem(PENDING_KEY) || "null");
    return { turns: Math.max(0, Number(value?.turns) || 0), outputTokens: Math.max(0, Number(value?.outputTokens) || 0) };
  } catch {
    return { turns: 0, outputTokens: 0 };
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

let flushing = null;
export const flushStats = async () => {
  if (flushing || !signedIn()) return flushing;
  const pending = readPending();
  if (!pending.turns && !pending.outputTokens) return null;
  flushing = (async () => {
    try {
      await cloudRequest("/v1/stats", { method: "POST", body: pending });
      // What came in meanwhile stays for the next batch.
      const now = readPending();
      writePending({ turns: Math.max(0, now.turns - pending.turns), outputTokens: Math.max(0, now.outputTokens - pending.outputTokens) });
    } catch (error) {
      if (!(error instanceof CloudError)) console.warn("[stats] not sent:", error?.message || error);
    } finally {
      flushing = null;
    }
  })();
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
      const summary = publicAchievementsOf(getAchievementProfile(), GLOBAL_ACHIEVEMENTS);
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
